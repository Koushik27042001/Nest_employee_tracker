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

const requireHR: RequestHandler = (_request, response, next) => {
  const actor = response.locals.employee;
  if (actor.role === "super-admin" || (actor.role === "employee" && actor.workforceRole === "hr")) return next();
  response.status(403).json({ error: { code: "FORBIDDEN", message: "HR access is required." } });
};
export function mountHRRoutes(router: Router) {
  router.get("/hr/activity", requireHR, async (request, response) => {
    const query = z.object({ month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/u), kind: z.enum(["sessions", "attendance"]) }).safeParse(request.query);
    if (!query.success) return response.status(400).json({ error: { code: "INVALID_REPORT", message: "Choose a report and month." } });
    const { month, kind } = query.data;
    if (kind === "sessions") {
      const start = new Date(month + "-01T00:00:00+05:30");
      const [year, number] = month.split("-").map(Number);
      const end = new Date(Date.UTC(year, number, 1) - 330 * 60000);
      const rows = await Activity.find({ at: { $gte: start, $lt: end } }).sort({ at: -1 }).lean();
      // A reused employee ID must not bring back a deleted account's events.
      if (!rows.length) return response.json({ data: [] });
      const ids = [...new Set(rows.map(row => String(row.employee)))];
      const existing = await Employee.distinct("_id", { _id: { $in: ids } });
      const visible = new Set(existing.map(String));
      return response.json({ data: rows.filter(row => visible.has(String(row.employee))) });
    }
    const rows = await Attendance.find({ businessDate: { $gte: month + "-01", $lte: month + "-31" } })
      .sort({ businessDate: -1, checkedInAt: -1 })
      .populate<{ employee: Pick<InstanceType<typeof Employee>, "employeeId" | "name" | "team" | "department"> | null }>(
        "employee", "employeeId name team department -_id").lean();
    const now = new Date();
    response.json({ data: rows.filter(row => row.employee !== null).map(row => ({
      ...row.employee, businessDate: row.businessDate, checkedInAt: row.checkedInAt, checkedOutAt: row.checkedOutAt,
      status: row.status, totals: attendanceTotals(row, now), reason: row.earlyExitReason,
    })) });
  });

}
