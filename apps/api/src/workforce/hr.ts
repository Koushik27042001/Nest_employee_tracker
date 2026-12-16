import type { RequestHandler, Router } from "express";
import { model, Schema } from "mongoose";
import { z } from "zod";
import { Attendance, Employee } from "./models.ts";
import { attendanceTotals } from "./time.ts";

const identity = {
  employee: { type: Schema.Types.ObjectId, ref: "Employee", required: true },
  employeeId: { type: String, required: true },
  name: { type: String, required: true },
  department: { type: String, required: true },
  team: { type: String, required: true },
} as const;

function snapshot(person: InstanceType<typeof Employee>) {
  const { _id, employeeId, name, department, team } = person;
  return { employee: _id, employeeId, name, department, team };
}

const events = ["Sign in", "Sign out", "Sign out everywhere", "Password change"] as const;
const activitySchema = new Schema({
  ...identity,
  action: { type: String, enum: events, required: true },
  at: { type: Date, default: Date.now },
  signedInAt: Date,
});
activitySchema.index({ at: -1 });
export const Activity = model("EmployeeActivity", activitySchema);

export async function recordActivity(person: InstanceType<typeof Employee>, action: typeof events[number], signedInAt?: Date) {
  if (person.role === "super-admin") return;
  await Activity.create({ ...snapshot(person), action, signedInAt });
}

const paySchema = new Schema({
  ...identity,
  month: { type: String, required: true },
  basic: { type: Number, required: true },
  allowances: { type: Number, required: true },
  bonus: { type: Number, required: true },
  deductions: { type: Number, required: true },
  gross: { type: Number, required: true },
  net: { type: Number, required: true },
  note: String,
  revision: { type: Number, required: true },
  preparedBy: String,
  issuedBy: String,
  issuedAt: { type: Date, default: null },
}, { timestamps: true });
paySchema.index({ month: 1, employee: 1 }, { unique: true });
paySchema.index({ employee: 1, issuedAt: -1 });
export const Payslip = model("Payslip", paySchema);

const period = z.string().regex(/^20[0-9]{2}-(0[1-9]|1[0-2])$/u);
const amount = z.number().int().min(0).max(100_000_000_000);
const revision = z.number().int().nonnegative();
export const draftInput = z.object({
  employee: z.string().regex(/^[a-f0-9]{24}$/u), month: period, revision,
  basic: amount, allowances: amount, bonus: amount, deductions: amount,
  note: z.string().trim().max(500).default(""),
}).strict().transform(input => {
  const gross = input.basic + input.allowances + input.bonus;
  return { ...input, gross, net: gross - input.deductions };
}).refine(pay => pay.gross > 0 && pay.net >= 0);

const requireHR: RequestHandler = (_request, response, next) => {
  const actor = response.locals.employee;
  if (actor.role === "super-admin" || (actor.role === "employee" && actor.workforceRole === "hr")) return next();
  response.status(403).json({ error: { code: "FORBIDDEN", message: "HR access is required." } });
};
const invalid = { error: { code: "INVALID_PAYROLL", message: "Check the month and amounts. Earnings must be positive and cover all deductions." } };
const conflict = { error: { code: "PAYROLL_CHANGED", message: "This payslip changed or was already issued. Refresh and review it again." } };

export function mountHRRoutes(router: Router) {
  router.get("/hr/activity", requireHR, async (request, response) => {
    const query = z.object({ month: period, kind: z.enum(["sessions", "attendance"]) }).safeParse(request.query);
    if (!query.success) return response.status(400).json({ error: { code: "INVALID_REPORT", message: "Choose a report and month." } });
    const { month, kind } = query.data;
    if (kind === "sessions") {
      const start = new Date(month + "-01T00:00:00+05:30");
      const [year, number] = month.split("-").map(Number);
      const end = new Date(Date.UTC(year, number, 1) - 330 * 60000);
      const rows = await Activity.find({ at: { $gte: start, $lt: end } }).sort({ at: -1 }).lean();
      return response.json({ data: rows });
    }
    const rows = await Attendance.find({ businessDate: { $gte: month + "-01", $lte: month + "-31" } })
      .sort({ businessDate: -1, checkedInAt: -1 })
      .populate<{ employee: Pick<InstanceType<typeof Employee>, "employeeId" | "name" | "team" | "department"> | null }>(
        "employee", "employeeId name team department -_id").lean();
    const now = new Date();
    response.json({ data: rows.map(row => ({
      ...row.employee, businessDate: row.businessDate, checkedInAt: row.checkedInAt, checkedOutAt: row.checkedOutAt,
      status: row.status, totals: attendanceTotals(row, now), reason: row.earlyExitReason,
    })) });
  });

  router.get("/payslips/me", async (_request, response) => {
    const rows = await Payslip.find({ employee: response.locals.employee._id, issuedAt: { $ne: null } })
      .sort({ month: -1 }).lean();
    response.json({ data: rows });
  });
  router.get("/hr/payroll", requireHR, async (request, response) => {
    const month = period.safeParse(request.query.month);
    if (!month.success) return response.status(400).json(invalid);
    const [people, slips] = await Promise.all([
      Employee.find({ role: "employee", archived: { $ne: true } }).select("employeeId name team department").sort({ employeeId: 1 }).lean(),
      Payslip.find({ month: month.data }).sort({ employeeId: 1 }).lean(),
    ]);
    response.json({ data: { people, slips } });
  });
  router.put("/hr/payroll", requireHR, async (request, response) => {
    const input = draftInput.safeParse(request.body);
    if (!input.success) return response.status(400).json(invalid);
    const { employee, month, revision, ...amounts } = input.data;
    const person = await Employee.findOne({ _id: employee, role: "employee", archived: { $ne: true } });
    if (!person) return response.status(404).json({ error: { code: "NO_EMPLOYEE", message: "Employee unavailable." } });
    const draft = { ...amounts, ...snapshot(person), month, preparedBy: response.locals.employee.employeeId };
    try {
      const row = revision === 0 ? await Payslip.create({ ...draft, revision: 1 })
        : await Payslip.findOneAndUpdate({ employee, month, revision, issuedAt: null },
          { $set: draft, $inc: { revision: 1 } }, { new: true });
      if (!row) return response.status(409).json(conflict);
      response.json({ data: row });
    } catch (cause) {
      if (typeof cause === "object" && cause && "code" in cause && cause.code === 11000) return response.status(409).json(conflict);
      throw cause;
    }
  });
  router.post("/hr/payroll/:id/issue", requireHR, async (request, response) => {
    const input = z.object({ revision: revision.positive() }).strict().safeParse(request.body);
    const id = String(request.params.id);
    if (!input.success || !/^[a-f0-9]{24}$/u.test(id)) return response.status(400).json(invalid);
    const row = await Payslip.findOneAndUpdate({ _id: id, issuedAt: null, revision: input.data.revision },
      { $set: { issuedAt: new Date(), issuedBy: response.locals.employee.employeeId } }, { new: true });
    if (!row) return response.status(409).json(conflict);
    response.json({ data: row });
  });
}
