import express from "express";
import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import { Activity, mountHRRoutes, Payslip, recordActivity } from "./hr.ts";
import { Attendance, Employee } from "./models.ts";
import { mountPayrollRoutes, PayrollRecord } from "./payroll.ts";

const person = new Employee({ role: "employee", employeeId: "AGT1", name: "Sample Agent", department: "Sales", team: "West" });
function appFor(workforceRole: string, role = "employee") {
  const app = express();
  app.use(express.json(), (_request, response, next) => {
    response.locals.employee = { _id: person._id, employeeId: "HR01", role, workforceRole };
    next();
  });
  const router = express.Router();
  mountHRRoutes(router);
  mountPayrollRoutes(router);
  app.use(router);
  return app;
}
afterEach(() => vi.restoreAllMocks());

it.each(["hr", "admin"])("allows %s to prepare payroll with validated individual dates only", async role => {
  const app = appFor(role);
  const month = "2026-12";
  const overrides = { "2026-12-02": "HD" };
  vi.spyOn(Employee, "findOne").mockResolvedValue(null);
  await request(app).post("/payroll/preview").send({ month, employeeId: "UNKNOWN", overrides }).expect(404);
  await request(app).post("/payroll/generate").send({ month, employeeIds: ["A", "B"], overrides }).expect(400);
  await request(app).post("/payroll/generate").send({
    month, employeeIds: ["A"], overrides: { "2026-11-30": "FD" },
  }).expect(400);
  await request(app).post("/payroll/record/approve").send({}).expect(403);
});

it("denies payroll preparation to ordinary employees", async () => {
  const app = appFor("calling-agent");
  await request(app).post("/payroll/preview").send({}).expect(403);
  await request(app).post("/payroll/generate").send({}).expect(403);
});

it.each(["calling-agent", "team-leader", "admin", "floor-admin", "am"])("denies HR tools to %s", async role => {
  const app = appFor(role);
  await request(app).get("/hr/activity?kind=sessions&month=2026-12").expect(403);
});

it("allows Super Admin to inspect attendance activity", async () => {
  const app = appFor("super-admin", "super-admin");
  const rows = { sort: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([]) };
  const activity = vi.spyOn(Activity, "find").mockReturnValue(rows as never);
  try {
    await request(app).get("/hr/activity?kind=sessions&month=2026-12").expect(200);
    expect(activity).toHaveBeenCalled();
  } finally {
    activity.mockRestore();
  }
});

it("stores activity without credentials and filters events at IST month boundaries", async () => {
  const create = vi.spyOn(Activity, "create").mockResolvedValue([]);
  await recordActivity(person, "Sign in");
  await recordActivity(person, "Sign out", new Date(0));
  expect(create.mock.calls[0][0]).toMatchObject({ employeeId: "AGT1", action: "Sign in" });
  expect(create.mock.calls[1][0]).toMatchObject({ signedInAt: new Date(0), action: "Sign out" });
  expect(create.mock.calls[0][0]).not.toHaveProperty("passwordHash");
  const find = vi.spyOn(Activity, "find").mockReturnValue({ sort: vi.fn().mockReturnThis(), lean: async () => [] } as never);
  await request(appFor("hr")).get("/hr/activity?month=2026-12&kind=sessions").expect(200);
  expect(find.mock.calls[0][0]).toEqual({ at: {
    $gte: new Date("2026-11-30T18:30:00Z"), $lt: new Date("2026-12-31T18:30:00Z"),
  } });
});

it("hides deleted accounts even when the employee ID is reused", async () => {
  const previous = new Employee({ employeeId: person.employeeId });
  const old = { employee: previous._id, employeeId: person.employeeId, action: "Sign out" };
  const current = { employee: person._id, employeeId: person.employeeId, action: "Sign in" };
  vi.spyOn(Activity, "find").mockReturnValue({
    sort: vi.fn().mockReturnThis(), lean: async () => [old, current],
  } as never);
  const accounts = vi.spyOn(Employee, "distinct").mockResolvedValue([person._id] as never);
  const { body } = await request(appFor("hr")).get("/hr/activity?kind=sessions&month=2026-12").expect(200);
  expect(accounts).toHaveBeenCalledWith("_id", { _id: { $in: [String(previous._id), String(person._id)] } });
  expect(body.data).toEqual([{ ...current, employee: String(person._id) }]);
});

it("omits attendance rows with no remaining employee", async () => {
  vi.spyOn(Attendance, "find").mockReturnValue({
    sort: vi.fn().mockReturnThis(), populate: vi.fn().mockReturnThis(), lean: async () => [{ employee: null }],
  } as never);
  await request(appFor("hr")).get("/hr/activity?kind=attendance&month=2026-12").expect(200, { data: [] });
});

it("returns only the authenticated employee's published payslips", async () => {
  const record = { _id: person._id, month: "2026-12", status: "published" };
  const rows = { sort: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([record]) };
  const legacyRows = { sort: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([]) };
  const payrollFind = vi.spyOn(PayrollRecord, "find").mockReturnValue(rows as never);
  const legacyFind = vi.spyOn(Payslip, "find").mockReturnValue(legacyRows as never);

  const { body } = await request(appFor("calling-agent"))
    .get("/payslips/me?employee=someone-else").expect(200);

  expect(payrollFind).toHaveBeenCalledWith({ employee: person._id, status: "published" });
  expect(legacyFind).toHaveBeenCalledWith({ employee: person._id, issuedAt: { $ne: null } });
  expect(body.data).toMatchObject([{ _id: String(person._id), month: "2026-12", status: "published" }]);
});
