import express from "express";
import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import { Activity, draftInput, mountHRRoutes, Payslip, recordActivity } from "./hr.ts";
import { Employee } from "./models.ts";

const person = new Employee({ role: "employee", employeeId: "AGT1", name: "Sample Agent", department: "Sales", team: "West" });
const draft = { employee: person.id, month: "2026-12", revision: 0, basic: 100001, allowances: 2500, bonus: 1, deductions: 300 };
function appFor(workforceRole: string, role = "employee") {
  const app = express();
  app.use(express.json(), (_request, response, next) => {
    response.locals.employee = { _id: person._id, employeeId: "HR01", role, workforceRole };
    next();
  });
  const router = express.Router();
  mountHRRoutes(router);
  app.use(router);
  return app;
}
afterEach(() => vi.restoreAllMocks());

it.each(["calling-agent", "team-leader", "admin", "floor-admin", "am"])("denies HR tools to %s", async role => {
  const app = appFor(role);
  await request(app).get("/hr/activity?kind=sessions&month=2026-12").expect(403);
  await request(app).get("/hr/payroll?month=2026-12").expect(403);
  await request(app).put("/hr/payroll").send(draft).expect(403);
  await request(app).post("/hr/payroll/" + person.id + "/issue").send({ revision: 1 }).expect(403);
});

it("allows Super Admin to inspect attendance activity and payroll", async () => {
  const app = appFor("super-admin", "super-admin");
  const rows = { sort: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([]) };
  const activity = vi.spyOn(Activity, "find").mockReturnValue(rows as never);
  const people = { select: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([]) };
  const employees = vi.spyOn(Employee, "find").mockReturnValue(people as never);
  const slips = vi.spyOn(Payslip, "find").mockReturnValue(rows as never);
  try {
    await request(app).get("/hr/activity?kind=sessions&month=2026-12").expect(200);
    await request(app).get("/hr/payroll?month=2026-12").expect(200);
    expect(activity).toHaveBeenCalled();
    expect(employees).toHaveBeenCalledWith({ role: "employee", archived: { $ne: true } });
    expect(slips).toHaveBeenCalledWith({ month: "2026-12" });
  } finally {
    activity.mockRestore();
    employees.mockRestore();
    slips.mockRestore();
  }
});

it("calculates integer paise and rejects invalid amounts, months and injected totals", () => {
  expect(draftInput.parse(draft)).toMatchObject({ gross: 102502, net: 102202 });
  for (const change of [{ basic: -1 }, { bonus: 1.5 }, { deductions: 102503 }, { net: 999 }, { month: "2026-13" }]) {
    expect(draftInput.safeParse({ ...draft, ...change }).success).toBe(false);
  }
});

it("saves one draft per employee and month, and locks the reviewed revision on issue", async () => {
  const app = appFor("hr");
  vi.spyOn(Employee, "findOne").mockResolvedValue(person);
  const create = vi.spyOn(Payslip, "create").mockResolvedValueOnce(new Payslip(draft) as never).mockRejectedValueOnce({ code: 11000 });
  await request(app).put("/hr/payroll").send(draft).expect(200);
  expect(create.mock.calls[0][0]).toMatchObject({ employee: person._id, revision: 1, preparedBy: "HR01", net: 102202 });
  await request(app).put("/hr/payroll").send(draft).expect(409);
  const update = vi.spyOn(Payslip, "findOneAndUpdate").mockResolvedValueOnce(new Payslip(draft)).mockResolvedValue(null);
  const path = "/hr/payroll/" + person.id + "/issue";
  await request(app).post(path).send({ revision: 1 }).expect(200);
  expect(update.mock.calls[0][0]).toEqual({ _id: person.id, revision: 1, issuedAt: null });
  expect(update.mock.calls[0][1]).toMatchObject({ $set: { issuedBy: "HR01", issuedAt: expect.any(Date) } });
  await request(app).post(path).send({ revision: 1 }).expect(409);
  await request(app).put("/hr/payroll").send({ ...draft, revision: 1 }).expect(409);
  expect(update.mock.calls[2][0]).toEqual({ employee: person.id, month: draft.month, revision: 1, issuedAt: null });
});

it("only loads issued payslips for the authenticated employee", async () => {
  const find = vi.spyOn(Payslip, "find").mockReturnValue({ sort: vi.fn().mockReturnThis(), lean: async () => [] } as never);
  await request(appFor("calling-agent")).get("/payslips/me?employee=other").expect(200);
  expect(find.mock.calls[0][0]).toEqual({ employee: person._id, issuedAt: { $ne: null } });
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
