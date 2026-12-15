import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import bcrypt from "bcrypt";
import mongoose from "mongoose";
import { Employee } from "../apps/api/src/workforce/models.ts";

const source = new URL(process.env.LOAD_TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017");
if (source.protocol !== "mongodb:" || !["localhost", "127.0.0.1", "[::1]"].includes(source.hostname)) {
  throw new Error("The load test requires a MongoDB instance on loopback.");
}
source.pathname = `/nest_load_${randomBytes(8).toString("hex")}`;
const mongoUri = source.toString();
const port = Number(process.env.LOAD_TEST_API_PORT ?? 4130);
const origins = [port, port + 1].map((value) => `http://127.0.0.1:${value}`);
let activeOrigins = [...origins];
const origin = "http://localhost:5173";
const password = randomBytes(24).toString("hex");
const jwtSecret = randomBytes(32).toString("hex");
const admin = {
  SUPER_ADMIN_ENABLED: "true",
  SUPER_ADMIN_ID: "NEST-MGT-0001",
  SUPER_ADMIN_EMAIL: "test-admin@example.com",
  SUPER_ADMIN_NAME: "Test Super Admin",
  SUPER_ADMIN_DEPARTMENT: "Administration",
  SUPER_ADMIN_TEAM: "Management",
  SUPER_ADMIN_SHIFT_NAME: "General shift",
  SUPER_ADMIN_SHIFT_START: "09:00",
  SUPER_ADMIN_SHIFT_END: "18:00",
};
const timings = new Map();
let clientNumber = 0;

function client() {
  const cookies = new Map();
  let csrf = "";
  let nextOrigin = clientNumber++;
  const cookieHeader = () => [...cookies.values()].join("; ");
  const send = async (path, expected, body, { backend, measure = true } = {}) => {
    const start = performance.now();
    const api = backend ?? activeOrigins[nextOrigin++ % activeOrigins.length];
    const response = await fetch(`${api}/api/v1${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        Origin: origin,
        Cookie: cookieHeader(),
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf,
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
    assert.ok([expected].flat().includes(response.status), `${path} on ${api} returned ${response.status}, expected ${expected}`);
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";")[0];
      const separator = pair.indexOf("=");
      const name = pair.slice(0, separator);
      if (pair.slice(separator + 1)) cookies.set(name, pair);
      else cookies.delete(name);
    }
    const payload = response.status === 204 ? undefined : await response.json();
    const data = payload?.data;
    if (data?.token) csrf = data.token;
    if (measure) {
      const samples = timings.get(path) ?? [];
      samples.push(performance.now() - start);
      timings.set(path, samples);
    }
    return { data, response, error: payload?.error };
  };
  return Object.assign(send, { cookieHeader });
}

const replicas = [];

async function waitForReady(api, server) {
  const deadline = performance.now() + 60_000;
  while (performance.now() < deadline && server.exitCode === null) {
    try {
      const response = await fetch(`${api}/health/ready`, { signal: AbortSignal.timeout(2000) });
      await response.text();
      if (response.ok) return;
    } catch {
      // The listener might still be starting.
    }
    await delay(250);
  }
  throw new Error(`Load-test API did not become ready at ${api}`);
}

async function stopReplica(replica) {
  if (replica.server.exitCode === null && replica.server.signalCode === null) replica.server.kill();
  await replica.exit;
}

async function verifySharedAuth(email) {
  const signIn = client();
  const [first, second] = origins;
  const options = (backend) => ({ backend, measure: false });
  await signIn("/auth/csrf-token", 200, undefined, options(first));
  await signIn("/auth/login", 200, { identifier: email, password }, options(second));
  await signIn("/auth/me", 200, undefined, options(first));
  await signIn("/admin/status", 403, undefined, options(second));
  const cookie = signIn.cookieHeader();
  await signIn("/auth/logout", 204, { reason: "Load test" }, options(second));
  const replay = await fetch(`${first}/api/v1/auth/me`, { headers: { Cookie: cookie }, signal: AbortSignal.timeout(5000) });
  assert.equal(replay.status, 401, "JWT revoked on one replica must be rejected by the other");
  await replay.text();
}

async function seedAdmin(adminPassword) {
  const command = spawn(process.execPath, ["apps/api/src/workforce/bootstrap-super-admin.ts"], {
    env: { ...process.env, ...admin, MONGODB_URI: mongoUri, SUPER_ADMIN_PASSWORD: adminPassword },
    stdio: ["ignore", "inherit", "inherit"],
  });
  const [status] = await once(command, "exit");
  assert.equal(status, 0, "Super Admin bootstrap failed");
}

async function verifySuperAdmin() {
  const send = client();
  const [first, second] = origins.map((backend) => ({ backend, measure: false }));
  const credentials = { identifier: admin.SUPER_ADMIN_ID, password };
  await send("/auth/csrf-token", 200, undefined, first);
  await send("/admin/status", 401, undefined, second);
  const denied = await send("/auth/login", 401, { ...credentials, password: "incorrect-password" }, second);
  assert.equal(denied.error.code, "INVALID_CREDENTIALS");
  await send("/auth/login", 200, credentials, first);
  const { data } = await send("/admin/status", 200, undefined, second);
  assert.equal(data.role, "super-admin");
  const replacement = randomBytes(24).toString("hex");
  await seedAdmin(replacement);
  await send("/admin/status", 401, undefined, first);
  await send("/auth/login", 401, credentials, first);
  await send("/auth/login", 200, {
    identifier: admin.SUPER_ADMIN_EMAIL,
    password: replacement,
  }, second);
  await send("/admin/status", 200, undefined, first);
  console.log("Super Admin password sign-in, cross-replica sessions, and password rotation verified.");
}

async function verifySharedLoginLimit(employee) {
  const probe = client();
  await probe("/auth/csrf-token", 200, undefined, { measure: false });
  const windowMs = 15 * 60_000;
  const remaining = windowMs - Date.now() % windowMs;
  if (remaining < 10_000) await delay(remaining + 100);
  const invalid = { identifier: employee.email, password: `wrong-${password}` };
  const attempts = await Promise.all(Array.from({ length: 16 }, (_, index) =>
    probe("/auth/login", [401, 429], { ...invalid, identifier: index % 2 ? employee.employeeId : employee.email }, {
      backend: origins[index % origins.length], measure: false,
    })));
  assert.equal(attempts.filter(({ response }) => response.status === 401).length, 15);
  const blocked = attempts.find(({ response }) => response.status === 429);
  assert.equal(blocked?.error.code, "RATE_LIMITED");
  assert.ok(Number(blocked.response.headers.get("retry-after")) > 0);
  const onOtherReplica = await probe("/auth/login", 429, { ...invalid, password }, {
    backend: blocked.response.url.startsWith(origins[0]) ? origins[1] : origins[0],
    measure: false,
  });
  assert.equal(onOtherReplica.error.code, "RATE_LIMITED");
}

try {
  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 });
  const passwordHash = await bcrypt.hash(password, 12);
  const employees = Array.from({ length: 51 }, (_, index) => ({
    employeeId: `NEST-AGT-${String(index + 1).padStart(4, "0")}`,
    name: `Load Employee ${index + 1}`,
    email: `load-${index + 1}@example.com`,
    passwordHash,
    department: "Calling Operations",
    team: "Load Test",
    shift: { name: "General shift", start: "09:00", end: "18:00" },
  }));
  await Employee.insertMany(employees);
  await seedAdmin(password);
  for (const api of origins) {
    const server = spawn(process.execPath, ["apps/api/src/server.ts"], {
      env: { ...process.env, ...admin, NODE_ENV: "test", PORT: new URL(api).port, MONGODB_URI: mongoUri, WEB_ORIGIN: origin, JWT_SECRET: jwtSecret },
      stdio: ["ignore", "inherit", "inherit"],
    });
    replicas.push({ server, exit: once(server, "exit") });
  }
  await Promise.all(replicas.map(({ server }, index) => waitForReady(origins[index], server)));
  await verifySharedAuth(employees[0].email);
  await verifySuperAdmin();
  await verifySharedLoginLimit(employees.at(-1));
  const users = employees.slice(0, 50).map((employee) => ({ employee, send: client() }));
  await Promise.all(users.map(({ send }) => send("/auth/csrf-token", 200)));
  await Promise.all(users.map(async ({ employee, send }) => {
    const { data: login } = await send("/auth/login", 200, { identifier: employee.email, password });
    assert.equal(login.employee.employeeId, employee.employeeId);
  }));
  await Promise.all(users.map(({ send }) => send("/attendance/check-in", 201, {})));
  await Promise.all(users.map(async ({ send }) => {
    const { data: overview } = await send("/attendance/overview", 200);
    assert.equal(overview.record.status, "working");
    assert.equal(overview.history.length, 1);
  }));
  activeOrigins = [origins[1]];
  await stopReplica(replicas[0]);
  await Promise.all(users.map(({ send }) => send("/attendance/check-out", 200, { reason: "Load test" })));
  await Promise.all(users.map(({ send }) => send("/auth/logout", 204, {})));

  console.log("Both replicas enforced the same login quota and JWT revocations.");
  console.log("50 concurrent employees completed sign-in, attendance, and sign-out after one replica went offline.");
  for (const [path, samples] of timings) {
    samples.sort((left, right) => left - right);
    const p95 = samples[Math.ceil(samples.length * 0.95) - 1];
    console.log(`${path} p95: ${Math.round(p95)} ms (${samples.length} requests)`);
  }
} finally {
  await Promise.all(replicas.map(stopReplica));
  if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}
