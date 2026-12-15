import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const api = process.env.SMOKE_API_URL ?? "http://localhost:4000";
const origin = process.env.SMOKE_WEB_ORIGIN ?? "http://localhost:5173";
const identifier = process.env.SEED_EMPLOYEE_EMAIL;
const password = process.env.SEED_EMPLOYEE_PASSWORD;
assert.ok(identifier && password, "Set seed credentials before running the smoke test.");

function client() {
  const cookies = new Map();
  let token = "";
  const cookieHeader = () => [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  const send = async (path, expected, body, csrf = true) => {
    const response = await fetch(`${api}/api/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { Cookie: cookieHeader(), Origin: origin, "Content-Type": "application/json", "X-CSRF-Token": csrf ? token : "" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.ok([expected].flat().includes(response.status), `${path} returned ${response.status}; expected ${expected}`);
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";")[0];
      const separator = pair.indexOf("=");
      const name = pair.slice(0, separator);
      const value = pair.slice(separator + 1);
      if (name === "nest.auth" && value) {
        assert.match(cookie, /; HttpOnly(?:;|$)/iu);
        assert.match(cookie, /; SameSite=Lax(?:;|$)/iu);
      }
      if (value) cookies.set(name, value);
      else cookies.delete(name);
    }
    if (response.status === 204) return { status: 204 };
    const payload = await response.json();
    if (payload.data?.token) token = payload.data.token;
    return { status: response.status, data: payload.data };
  };
  return Object.assign(send, { cookieHeader });
}

const employee = client();
await employee("/attendance/current", 401);
await employee("/auth/csrf-token", 200);
await employee("/auth/login", 403, { identifier, password }, false);
await employee("/auth/login", 401, { identifier, password: "wrong password" });
const login = await employee("/auth/login", 200, { identifier, password });
assert.equal(login.data.employee.email, identifier.toLowerCase());
assert.ok(!("passwordHash" in login.data.employee));
assert.match(employee.cookieHeader(), /nest\.auth=[\w-]+\.[\w-]+\.[\w-]+/u);
assert.equal((await employee("/attendance/current", 200)).data.record, null);
await employee("/attendance/check-out", 409, {});
const checkIns = await Promise.all([
  employee("/attendance/check-in", [201, 409], {}),
  employee("/attendance/check-in", [201, 409], {}),
]);
assert.deepEqual(checkIns.map(({ status }) => status).sort(), [201, 409]);
const breaks = await Promise.all([
  employee("/breaks/start", [201, 409], { category: "Tea Break" }),
  employee("/breaks/start", [201, 409], { category: "Tea Break" }),
]);
assert.deepEqual(breaks.map(({ status }) => status).sort(), [201, 409]);
await employee("/attendance/check-out", 409, {});
await employee("/auth/logout", 409, {});
await employee("/auth/logout-all", 409, {});
assert.equal((await employee("/attendance/current", 200)).data.record.status, "on-break");
await employee("/breaks/end", 200, {});
await employee("/breaks/start", 201, { category: "Lunch Break" });
await employee("/attendance/check-out", 409, { closeBreak: true });
await employee("/attendance/check-out", 200, { closeBreak: true, reason: "Illness" });
const attendance = (await employee("/attendance/me", 200)).data[0];
assert.equal(attendance.status, "checked-out");
assert.equal(attendance.earlyExitReason, "Illness");
const revokedCookie = employee.cookieHeader();
await employee("/auth/logout", 204, {});
const revokedResponse = await fetch(`${api}/api/v1/auth/me`, { headers: { Cookie: revokedCookie } });
assert.equal(revokedResponse.status, 401);
await employee("/auth/csrf-token", 200);
await employee("/auth/login", 200, { identifier, password });
assert.ok(attendance.breaks.every(({ endedAt }) => Boolean(endedAt)));
assert.ok(attendance.totals.net >= 0);

const secondDevice = client();
await secondDevice("/auth/csrf-token", 200);
await secondDevice("/auth/login", 200, { identifier, password });
await employee("/auth/logout-all", 204, {});
await secondDevice("/auth/me", 401);

await employee("/auth/csrf-token", 200);
await employee("/auth/login", 200, { identifier, password });
await secondDevice("/auth/csrf-token", 200);
await secondDevice("/auth/login", 200, { identifier, password });
const newPassword = randomBytes(20).toString("hex");
await employee("/auth/change-password", 400, { currentPassword: "wrong password", newPassword });
await employee("/auth/change-password", 204, { currentPassword: password, newPassword });
await secondDevice("/auth/me", 401);
await employee("/auth/csrf-token", 200);
await employee("/auth/login", 401, { identifier, password });
await employee("/auth/login", 200, { identifier, password: newPassword });
console.log("Workforce smoke check passed.");
