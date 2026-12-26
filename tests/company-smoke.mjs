// Run after the API build with a local mongod binary. Never reads the application's MongoDB URI.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import mongoose from "mongoose";
import request from "supertest";
import { createApp } from "../apps/api/dist/app.js";
import { workforceRoutes } from "../apps/api/dist/workforce/routes.js";
import { startPlatform, control, tenants } from "../apps/api/dist/saas/platform.js";
import { provision } from "../apps/api/dist/saas/provision.js";

const dir = await mkdtemp(join(tmpdir(), "nest-company-test-"));
const port = 29200 + Math.floor(Math.random() * 800);
const uri = "mongodb://127.0.0.1:" + port + "/nest_trial_test";
const mongo = spawn(process.env.MONGO_BINARY || "mongod", [
  "--bind_ip", "127.0.0.1", "--port", String(port), "--dbpath", dir, "--logpath", join(dir, "mongo.log"),
], { windowsHide: true });
let startupError;
mongo.on("error", error => { startupError = error; });
const originalFetch = globalThis.fetch;
const origin = "http://localhost:5193";
const secret = randomBytes(32).toString("hex");
let code;
const password = randomBytes(20).toString("hex");
const employeeEmail = "employee@example.org";
const run = async (args, extra) => {
  const child = spawn(process.execPath, args, { windowsHide: true, stdio: "inherit", env: { ...process.env, ...extra } });
  await new Promise((resolve, reject) => child.on("exit", status => status ? reject(new Error("Child failed " + status)) : resolve()));
};
let server;
let frontend;
try {
  const { readFile } = await import("node:fs/promises");
  for (let n = 0; n < 150; n++) {
    if (startupError || mongo.exitCode !== null) throw startupError || new Error("Test database failed to start");
    if ((await readFile(join(dir, "mongo.log"), "utf8").catch(() => "")).includes("Waiting for connections")) break;
    if (n === 149) throw new Error("Test database startup timed out");
    await wait(200);
  }
  await mongoose.connect(uri, { autoIndex: false });
  await startPlatform();
  process.env.COMPANY_WORKSPACES = "true";
  process.env.RESEND_API_KEY = "fixture";
  process.env.EMAIL_FROM = "test@example.org";
  delete process.env.PORTAL_TURNSTILE_SECRET;
  globalThis.fetch = async (url, options) => {
    if (String(url) !== "https://api.resend.com/emails") return originalFetch(url, options);
    code = JSON.parse(options.body).text.match(/\d{8}/)?.[0];
    return new Response("{}");
  };
  const app = createApp(origin, {
    mongo: async () => true, workforce: workforceRoutes({ secret, secure: false, origin,
      revocations: { has: async () => false, add: async () => {} } }),
  });
  const store = control();
  const register = async name => {
    const client = request.agent(app);
    const { token } = (await client.get("/api/v1/auth/csrf-token").expect(200)).body.data;
    const post = (path, data) => client.post("/api/v1/company/" + path).set("Origin", origin).set("X-CSRF-Token", token).send(data);
    const email = name + "@example.org";
    await post("code", { email }).expect(204);
    assert.ok(code);
    const profile = { name, legalName: name, owner: "Test Owner", email, password, code,
      address: "Example street", businessType: "Services", country: "India", phone: "1234567890" };
    await post("signup", { ...profile, code: "00000000" }).expect(400);
    await post("signup", profile).expect(204);
    await post("signup", profile).expect(400);
    await post("login", { email, password }).expect(204);
    await client.get("/api/v1/auth/session").expect(200, { data: null });
    await client.get("/api/v1/employees").expect(401);
    const company = await store.Organization.findOne({ email });
    const subscription = await store.Subscription.findOne({ organization: company._id });
    assert.equal(+subscription.endsAt - +subscription.startsAt, 7 * 86400000);
    await provision(company._id);
    assert.equal(await store.Subscription.countDocuments({ organization: company._id }), 1);
    return { post, company, get: () => client.get("/api/v1/company/workspace") };
  };
  const a = await register("alpha");
  const b = await register("bravo");
  const registry = await store.TenantRegistry.find();
  assert.equal(new Set(registry.map(x => x.database)).size, 2);
  assert.throws(() => tenants.open(String(a.company._id), "nest_saas_platform"));
  await a.post("departments", { name: "Engineering" }).expect(204);
  await b.post("departments", { name: "Sales" }).expect(204);
  await b.post("departments", { name: "Finance", organization: a.company.id }).expect(400);
  assert.deepEqual((await a.get().query({ tenantId: b.company.id }).expect(200)).body.data.departments, [{ name: "Engineering" }]);
  assert.deepEqual((await b.get().expect(200)).body.data.departments, [{ name: "Sales" }]);
  await store.Subscription.updateOne({ organization: b.company._id }, { endsAt: new Date(0) });
  await b.get().expect(403);
  await store.Organization.updateOne({ _id: a.company._id }, { status: "suspended" });
  await a.get().expect(403);
  await store.Organization.updateOne({ _id: a.company._id }, { status: "active" });
  await store.OrganizationMembership.updateOne({ organization: a.company._id }, { active: false });
  await a.get().expect(403);
  await store.OrganizationMembership.updateOne({ organization: a.company._id }, { active: true });
  await a.get().expect(200);
  await a.post("logout", {}).expect(204);
  await a.get().expect(403);
  console.log("Company signup, verification, isolation, trial, suspension and logout passed");
  if (process.argv.includes("--browser")) {
    await run(["apps/api/dist/workforce/bootstrap.js"], { MONGODB_URI: uri, SEED_EMPLOYEE_ID: "NEST-AGT-0999",
      SEED_EMPLOYEE_NAME: "Test Employee", SEED_EMPLOYEE_EMAIL: employeeEmail, SEED_EMPLOYEE_PASSWORD: password });
    server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    process.env.API_PROXY_TARGET = "http://127.0.0.1:" + server.address().port;
    const { createServer } = await import("vite");
    frontend = await createServer({ root: "apps/web", server: { port: 5193, strictPort: true } });
    await frontend.listen();
    await run(["node_modules/@playwright/test/cli.js", "test", "--workers=1", "--timeout=90000", "--reporter=line"],
      { E2E_WEB_PORT: "5193", E2E_EMPLOYEE_EMAIL: employeeEmail, E2E_EMPLOYEE_PASSWORD: password, CI: "" });
  }
} finally {
  globalThis.fetch = originalFetch;
  await frontend?.close();
  server?.close();
  await mongoose.disconnect();
  mongo.kill();
}
