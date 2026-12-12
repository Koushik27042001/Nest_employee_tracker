import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../app.ts";
import { workforceRoutes } from "./routes.ts";
import { jwtAuth } from "./jwt.ts";
import { Attendance, Employee, LeaveRequest } from "./models.ts";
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

it.each(["hr", "admin", "super-admin", "team-leader", "operations-head", "collections", "custom-manager", "calling-agent"])(
  "%s checks in and out and requests leave only for their own employee ID", async workforceRole => {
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
    await post("/attendance/check-in").send({}).expect(201);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ employee: actor.id }));
    await post("/attendance/check-out").send({}).expect(200);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ employee: actor.id }), expect.anything());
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
