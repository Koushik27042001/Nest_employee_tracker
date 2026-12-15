import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../app.ts";
import { workforceRoutes } from "./routes.ts";
import { jwtAuth } from "./jwt.ts";
import { AuditLog, Attendance, Employee, LeaveRequest } from "./models.ts";
import { Activity } from "./hr.ts";
import { WorkforceRole } from "./management.ts";

vi.mock("../rate-limit.ts", async importOriginal => ({
  ...await importOriginal<typeof import("../rate-limit.ts")>(),
  sharedRateLimit: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

const origin = "https://portal.example.org";
const secret = "x".repeat(64);
const identity = { employeeId: "NEST-MGT-0020", email: "manager@example.org" };
const app = createApp(origin, {
  mongo: async () => true,
  workforce: workforceRoutes({ origin, secure: true, secret, superAdmin: identity,
    revocations: { has: async () => false, add: async () => {} } }),
});
afterEach(() => vi.restoreAllMocks());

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
      shift: { name: "General", start: "09:00", end: "18:00" } });
    vi.spyOn(Employee, "findOne").mockResolvedValue(actor);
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
    const result = await post("/leaves").send({
      leaveType: "Annual", startDate: "2027-01-12", endDate: "2027-01-13", reason: "Travel",
    }).expect(201);
    expect(result.body.data.employee).toBe(actor.id);
    if (workforceRole === "hr") {
      const decision = vi.spyOn(LeaveRequest, "findOneAndUpdate").mockResolvedValue(null);
      await post("/leaves/"+result.body.data._id+"/approve").send({}).expect(404);
      expect(decision.mock.calls[0][0]).toMatchObject({ employee: { $ne: actor._id } });
    }
  });
