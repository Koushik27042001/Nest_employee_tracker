import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../app.ts";
import { workforceRoutes } from "./routes.ts";
import { jwtAuth } from "./jwt.ts";
import { AuditLog, Attendance, Employee, LeaveRequest, PasswordResetToken } from "./models.ts";
import { Activity } from "./hr.ts";
import { WorkforceRole } from "./management.ts";
import * as providers from "./portal-auth.ts";

vi.mock("../rate-limit.ts", async importOriginal => ({
  ...await importOriginal<typeof import("../rate-limit.ts")>(),
  sharedRateLimit: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

const origin = "https://portal.example.org";
const secret = "x".repeat(64);
const identity = { employeeId: "NEST-MGT-0020", email: "manager@example.org" };
const sendResetEmail = vi.fn<(email: string, resetUrl: string) => Promise<void>>(() => Promise.resolve());
const app = createApp(origin, {
  mongo: async () => true,
  workforce: workforceRoutes({ origin, secure: true, secret, superAdmin: identity,
    revocations: { has: async () => false, add: async () => {} },
    sendPasswordResetEmail: sendResetEmail }),
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  sendResetEmail.mockClear();
});

it("exchanges an eligible Google credential with Firebase before creating the employee session", async () => {
  const client = "fixture.apps.googleusercontent.com";
  vi.stubEnv("GOOGLE_CLIENT_ID", client);
  vi.stubEnv("FIREBASE_WEB_API_KEY", "");
  await request(app).get("/api/v1/auth/providers").expect(200, { data: { googleClientId: null } });
  vi.stubEnv("FIREBASE_WEB_API_KEY", "fixture-key");
  await request(app).get("/api/v1/auth/providers").expect(200, { data: { googleClientId: client } });
  const employee = new Employee({ employeeId: "EMP1", name: "Test", email: "employee@example.org", role: "employee", active: true });
  const csrf = "a".repeat(64);
  const login = () => request(app).post("/api/v1/auth/login").set({
    Origin: origin, Cookie: "nest.csrf=" + csrf, "X-CSRF-Token": csrf,
  }).send({ credential: "google-token" });
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  vi.spyOn(providers, "googleEmail").mockResolvedValue(employee.email);
  const find = vi.spyOn(Employee, "findOne").mockResolvedValue(employee);
  const activity = vi.spyOn(Activity, "create").mockResolvedValue({} as never);
  find.mockResolvedValueOnce(null);
  await login().expect(401);
  expect(fetcher).not.toHaveBeenCalled();
  expect(find).toHaveBeenCalledWith(expect.objectContaining({ role: "employee", active: true, suspended: { $ne: true } }));
  const account = { email: employee.email, emailVerified: true, providerId: "google.com", localId: "uid", idToken: "firebase-token" };
  for (const invalid of [{ email: "another@example.org" }, { providerId: "password" }, { emailVerified: false }, { needConfirmation: true }]) {
    fetcher.mockResolvedValueOnce(Response.json({ ...account, ...invalid }));
    const denied = await login().expect(401);
    expect(denied.headers["set-cookie"]).toBeUndefined();
  }
  fetcher.mockRejectedValueOnce(new Error("unavailable"));
  await login().expect(503);
  expect(activity).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(Response.json({ ...account, refreshToken: "firebase-refresh" }));
  const result = await login().expect(200);
  expect(result.headers["set-cookie"]).toEqual(expect.arrayContaining([expect.stringContaining("nest.auth=")]));
  expect(result.text).not.toContain("firebase-token");
  expect(result.text).not.toContain("firebase-refresh");
  const [url, init] = fetcher.mock.calls.at(-1)!;
  expect(url.toString()).toBe("https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=fixture-key");
  expect(JSON.parse(init.body)).toEqual({ requestUri: origin + "/", returnSecureToken: true,
    postBody: "id_token=google-token&providerId=google.com" });
});

it("distinguishes signed-out startup from protected profile requests", async () => {
  await request(app).get("/api/v1/auth/session").expect(200, { data: null });
  await request(app).get("/api/v1/auth/me").expect(401);
  const actor = new Employee({ ...identity, role: "employee" });
  const session = await jwtAuth(secret).issue(actor.id, 0);
  const get = () => request(app).get("/api/v1/auth/session").set("Cookie", "nest.auth=" + session.token);
  vi.spyOn(Employee, "findOne").mockResolvedValueOnce(actor).mockResolvedValueOnce(null);
  expect((await get().expect(200)).body.data.employeeId).toBe(identity.employeeId);
  await get().expect(200, { data: null });
});

it("emails a hashed, expiring reset token without exposing account existence", async () => {
  const employee = { _id: "employee-id", email: "employee@example.org" };
  vi.spyOn(Employee, "findOne").mockReturnValue({
    select: vi.fn().mockResolvedValue(employee),
  } as never);
  const invalidateOld = vi.spyOn(PasswordResetToken, "updateMany").mockResolvedValue({ modifiedCount: 1 } as never);
  const createToken = vi.spyOn(PasswordResetToken, "create").mockResolvedValue({} as never);

  const response = await request(app)
    .post("/api/v1/auth/forgot-password")
    .send({ identifier: "AGT-100" })
    .expect(202);

  expect(response.body.data.message).toContain("registered work email");
  expect(invalidateOld).toHaveBeenCalledWith(
    { employee: employee._id, usedAt: null, createdAt: { $lt: expect.any(Date) }, digest: { $ne: expect.any(String) } },
    { $set: { usedAt: expect.any(Date) } },
  );
  expect(createToken).toHaveBeenCalledOnce();
  const stored = createToken.mock.calls[0][0];
  const emailedToken = new URL(sendResetEmail.mock.calls[0][1]).hash.slice("#reset=".length);
  expect(sendResetEmail).toHaveBeenCalledWith(employee.email, expect.stringContaining("#reset="));
  expect(emailedToken).toMatch(/^[a-f0-9]{64}$/u);
  expect(stored.digest).toMatch(/^[a-f0-9]{64}$/u);
  expect(stored.digest).not.toBe(emailedToken);
  expect(stored.expiresAt).toEqual(expect.any(Date));
  expect(Date.parse(String(stored.expiresAt))).toBeGreaterThan(Date.now());

  sendResetEmail.mockClear();
  vi.spyOn(Employee, "findOne").mockReturnValue({
    select: vi.fn().mockResolvedValue(null),
  } as never);
  const unknownAccount = await request(app)
    .post("/api/v1/auth/forgot-password")
    .send({ identifier: "unknown@example.org" })
    .expect(202);
  expect(unknownAccount.body).toEqual(response.body);
  expect(sendResetEmail).not.toHaveBeenCalled();
});

it("revokes only the undelivered reset token and keeps the public response neutral", async () => {
  const employee = { _id: "employee-id", email: "employee@example.org" };
  vi.spyOn(Employee, "findOne").mockReturnValue({ select: async () => employee } as never);
  const create = vi.spyOn(PasswordResetToken, "create").mockResolvedValue({} as never);
  const invalidate = vi.spyOn(PasswordResetToken, "updateMany").mockResolvedValue({} as never);
  sendResetEmail.mockRejectedValueOnce(new Error("Provider rejected request"));
  const response = await request(app).post("/api/v1/auth/forgot-password")
    .send({ identifier: employee.email }).expect(202);
  expect(response.body.data.message).not.toContain("have been sent");
  expect(invalidate).toHaveBeenCalledOnce();
  expect(invalidate.mock.calls[0][0]).toEqual({
    employee: employee._id, usedAt: null, digest: create.mock.calls[0][0].digest,
  });
});

it("reports password recovery unavailable before checking an account when email is unconfigured", async () => {
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("EMAIL_FROM", "");
  const unavailableApp = createApp(origin, {
    mongo: async () => true,
    workforce: workforceRoutes({
      origin,
      secure: true,
      secret,
      superAdmin: identity,
      revocations: { has: async () => false, add: async () => {} },
    }),
  });
  const findEmployee = vi.spyOn(Employee, "findOne");

  const response = await request(unavailableApp)
    .post("/api/v1/auth/forgot-password")
    .send({ identifier: "employee@example.org" })
    .expect(503);

  expect(response.body.error.code).toBe("PASSWORD_RESET_UNAVAILABLE");
  expect(findEmployee).not.toHaveBeenCalled();
});

it("consumes reset tokens atomically, changes the password, and rejects replay", async () => {
  const token = "a".repeat(64);
  const reset = { _id: "reset-id", employee: "employee-id" };
  vi.spyOn(PasswordResetToken, "findOne")
    .mockResolvedValueOnce(reset as never)
    .mockResolvedValueOnce(reset as never);
  vi.spyOn(PasswordResetToken, "findOneAndUpdate")
    .mockResolvedValueOnce(reset as never)
    .mockResolvedValueOnce(null);
  const updateEmployee = vi.spyOn(Employee, "updateOne").mockResolvedValue({ modifiedCount: 1 } as never);
  const invalidateRemaining = vi.spyOn(PasswordResetToken, "updateMany").mockResolvedValue({ modifiedCount: 1 } as never);
  const submit = () => request(app).post("/api/v1/auth/reset-password").send({
    token, newPassword: "a-new-password-long-enough",
  });

  await submit().expect(204);
  await submit().expect(400, {
    error: { code: "INVALID_OR_EXPIRED_TOKEN", message: "The reset link is invalid or expired." },
  });
  expect(updateEmployee).toHaveBeenCalledOnce();
  expect(updateEmployee.mock.calls[0][0]).toEqual({ _id: reset.employee, active: true });
  expect(updateEmployee.mock.calls[0][1]).toMatchObject({
    $set: { passwordHash: expect.not.stringMatching(/^a-new-password-long-enough$/u) },
    $inc: { authVersion: 1 },
  });
  expect(invalidateRemaining).toHaveBeenCalledOnce();
});

async function employeeSession() {
  vi.spyOn(Activity, "create").mockResolvedValue([]);
  const actor = new Employee({ ...identity, role: "employee", shift: { start: "09:00", end: "18:00" } });
  vi.spyOn(Employee, "findOne").mockResolvedValue(actor);
  const session = await jwtAuth(secret).issue(actor.id, 0);
  return (path: string) => request(app).post("/api/v1" + path).set({
    Cookie: "nest.auth=" + session.token, Origin: origin, "X-CSRF-Token": session.csrf,
  });
}

it.each(["/attendance/check-out", "/auth/logout", "/auth/logout-all"])(
  "requires a reason on %s and ends an open break with the shift", async path => {
    const post = await employeeSession();
    const now = Date.now();
    vi.spyOn(Attendance, "findOne").mockResolvedValue(new Attendance({
      checkedInAt: new Date(now - 9 * 3600000), status: "on-break",
      breaks: [{ startedAt: new Date(now - 3600000 - 1), category: "Lunch Break" }],
    }));
    const update = vi.spyOn(Attendance, "updateOne").mockResolvedValue({ modifiedCount: 1 } as never);
    const revoke = vi.spyOn(Employee, "updateOne").mockResolvedValue({ modifiedCount: 1 } as never);
    const body = path === "/attendance/check-out" ? { closeBreak: true } : {};
    expect((await post(path).send(body).expect(409)).body.error.code).toBe("EARLY_EXIT_REQUIRED");
    await post(path).send({ ...body, reason: "   " }).expect(400);
    expect(update).not.toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();
    await post(path).send({ ...body, reason: "  Sick  " }).expect(path === "/attendance/check-out" ? 200 : 204);
    expect(update.mock.calls[0][1]).toMatchObject({ $set: {
      status: "checked-out", earlyExitReason: "Sick", "breaks.$[active].endedAt": expect.any(Date),
    } });
  });

it("allows normal sign-out at eight net hours and honors a pending checkout confirmation", async () => {
  const post = await employeeSession();
  const now = Date.now();
  vi.spyOn(Attendance, "findOne").mockResolvedValue(new Attendance({
    checkedInAt: new Date(now - 9 * 3600000), status: "on-break",
    breaks: [{ startedAt: new Date(now - 3600000), category: "Lunch Break" }],
  }));
  const update = vi.spyOn(Attendance, "updateOne").mockResolvedValue({ modifiedCount: 1 } as never);
  await post("/auth/logout").send({}).expect(204);
  expect(update).not.toHaveBeenCalled();
  await post("/auth/logout").send({ reason: "Leaving" }).expect(204);
  expect(update.mock.calls[0][1]).toMatchObject({ $set: { status: "checked-out" } });
  expect(update.mock.calls[0][1]).not.toHaveProperty("$set.earlyExitReason");
});

it("records pre-check-in sign-out reasons and skips the prompt after checkout", async () => {
  const post = await employeeSession();
  vi.spyOn(Attendance, "findOne").mockResolvedValue(null);
  const exists = vi.spyOn(Attendance, "exists").mockResolvedValue(null);
  const audit = vi.spyOn(AuditLog, "create").mockResolvedValue([]);
  await post("/auth/logout").send({}).expect(409);
  await post("/auth/logout").send({ reason: "Emergency" }).expect(204);
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({ details: expect.objectContaining({ reason: "Emergency" }) }));
  exists.mockResolvedValue({ _id: new Employee()._id });
  await post("/auth/logout").send({}).expect(204);
  expect(audit).toHaveBeenCalledTimes(1);
});

it.each(["hr", "admin", "super-admin", "team-leader", "operations-head", "collections", "custom-manager", "calling-agent"])(
  "%s has role-appropriate attendance access and requests leave for their own ID", async workforceRole => {
    const admin = workforceRole === "super-admin";
    const actor = new Employee({ ...identity, workforceRole, role: admin ? "super-admin" : "employee",
      ...(workforceRole === "calling-agent" ? { reportingManager: "TL1" } : {}),
      shift: { name: "General", start: "09:00", end: "18:00" } });
    const employeeFind = vi.spyOn(Employee, "findOne").mockResolvedValue(actor);
    vi.spyOn(WorkforceRole, "findOne").mockReturnValue({ lean: async () => ({
      key: "custom-manager", category: "management", scope: "project", permissions: [], status: "active",
    }) } as never);
    const session = await jwtAuth(secret).issue(actor.id, 0, admin || undefined);
    const headers = { Cookie: "nest.auth="+session.token, Origin: origin, "X-CSRF-Token": session.csrf };
    const create = vi.spyOn(Attendance, "create").mockResolvedValue([]);
    const update = vi.spyOn(Attendance, "updateOne").mockResolvedValue({ modifiedCount: 1 } as never);
    vi.spyOn(LeaveRequest, "exists").mockResolvedValue(null);
    vi.spyOn(LeaveRequest.prototype, "save").mockResolvedValue(undefined);
    const post = (path: string) => request(app).post("/api/v1"+path).set(headers);
    if (admin) {
      const get = (path: string) => request(app).get("/api/v1"+path).set(headers);
      const { body } = await get("/auth/me").expect(200);
      expect(body.data.personalAttendance).toBe(false);
      expect(body.data.permissions).not.toContain("attendance.view");
      expect(body.data.permissions).not.toContain("break.create");
      for (const path of ["/attendance/overview", "/breaks/me", "/attendance/corrections", "/management/attendance", "/live/attendance"]) {
        await get(path).expect(403);
      }
      for (const path of ["/attendance/check-in", "/attendance/check-out", "/breaks/start", "/breaks/end", "/attendance/corrections"]) {
        await post(path).send({}).expect(403);
      }
      expect(create).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    } else {
      await post("/attendance/check-in").send({}).expect(201);
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ employee: actor.id }));
      vi.spyOn(Attendance, "findOne").mockResolvedValue(new Attendance({
        checkedInAt: new Date(Date.now() - 8 * 3600000), status: "working",
      }));
      await post("/attendance/check-out").send({}).expect(200);
      expect(update).toHaveBeenCalledWith(expect.objectContaining({ employee: actor.id }), expect.anything(), {});
    }
    if (workforceRole === "calling-agent") {
      const teamLeader = new Employee({
        employeeId: "TL1", workforceRole: "team-leader", reportingManager: "RM1",
        department: actor.department, team: actor.team,
      });
      const regionalManager = new Employee({
        employeeId: "RM1", workforceRole: "rm", department: actor.department, team: actor.team,
      });
      employeeFind.mockResolvedValueOnce(actor)
        .mockReturnValueOnce({ select: vi.fn().mockResolvedValue(teamLeader) } as never)
        .mockReturnValueOnce({ select: vi.fn().mockResolvedValue(regionalManager) } as never);
    }
    const result = await post("/leaves").send({
      leaveType: "Annual", startDate: "2027-01-12", endDate: "2027-01-13", reason: "Travel",
    }).expect(201);
    expect(result.body.data.employee).toBe(actor.id);
    if (workforceRole === "calling-agent") expect(result.body.data.status).toBe("pending-tl");
    if (["hr", "admin", "team-leader", "operations-head", "collections"].includes(workforceRole)) {
      expect(result.body.data.status).toBe("pending");
    }
    if (workforceRole === "hr") {
      const decision = vi.spyOn(LeaveRequest, "findOneAndUpdate").mockResolvedValue(null);
      await post("/leaves/"+result.body.data._id+"/approve").send({}).expect(404);
      expect(decision.mock.calls[0][0]).toMatchObject({ employee: { $ne: actor._id } });
    }
  });
