import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Request, RequestHandler, Response, Router } from "express";
import { isObjectIdOrHexString, model, Schema } from "mongoose";
import { z } from "zod";
import { Attendance, Employee, Holiday, LeaveBalance, LeavePolicy, LeaveRequest } from "./models.ts";
import { scopedEmployees, workforceAccess } from "./management.ts";
import { calculatePayroll } from "./payroll-calculation.ts";
import type { PayrollCalculation, PayrollDeductionRule } from "./payroll-calculation.ts";
import { Payslip } from "./hr.ts";

const money = z.number().int().min(0).max(100_000_000_000);
const periodSchema = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/u);
const dateSchema = z.iso.date();
const dayOverrides = z.record(dateSchema, z.enum(["FD", "HD", "WO", "A"]));
type DayOverrides = z.infer<typeof dayOverrides>;
function withinPeriod(overrides: DayOverrides, month: string) {
  return Object.keys(overrides).every(date => date.startsWith(month + "-"));
}
const componentCode = z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_-]{0,39}$/u);
const companySchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  legalName: z.string().trim().min(1).max(200),
  tagline: z.string().trim().max(200),
  website: z.string().trim().max(254),
  email: z.email().max(254),
  address: z.string().trim().max(1000),
  logoUrl: z.string().trim().max(500),
  authorizedDepartment: z.string().trim().max(120),
  registrations: z.array(z.strictObject({
    label: z.string().trim().min(1).max(80),
    value: z.string().trim().max(120),
  })).max(30),
});
const earningComponentSchema = z.strictObject({
  code: componentCode,
  label: z.string().trim().min(1).max(80),
  active: z.boolean(),
});
const deductionComponentSchema = z.strictObject({
  code: componentCode,
  label: z.string().trim().min(1).max(80),
  active: z.boolean(),
  calculation: z.enum(["fixed", "percentage", "loss_of_pay"]),
  rateBasisPoints: z.number().int().min(0).max(100_000).optional(),
  baseCodes: z.array(componentCode).max(50),
  thresholdPaise: money.optional(),
  maximumBasePaise: money.optional(),
  capPaise: money.optional(),
  prorate: z.boolean(),
  statutory: z.boolean(),
});
const settingsInput = z.strictObject({
  company: companySchema,
  calculationMethod: z.enum(["calendar_days", "working_days"]),
  weekOffDays: z.array(z.number().int().min(0).max(6)).max(7),
  holidayCalendar: z.string().trim().min(1).max(120),
  earningComponents: z.array(earningComponentSchema).max(50),
  deductionComponents: z.array(deductionComponentSchema).max(50),
  lossOfPayCode: componentCode.optional(),
  overtimeCode: componentCode.optional(),
}).superRefine((input, context) => {
  const earnings = new Set(input.earningComponents.map((item) => item.code));
  const deductions = new Set(input.deductionComponents.map((item) => item.code));
  if (earnings.size !== input.earningComponents.length || deductions.size !== input.deductionComponents.length) {
    context.addIssue({ code: "custom", message: "Component codes must be unique." });
  }
  for (const component of input.deductionComponents) {
    if (component.calculation === "percentage" && component.rateBasisPoints === undefined) {
      context.addIssue({ code: "custom", message: `${component.code} requires a configured rate.` });
    }
    if (component.calculation === "loss_of_pay" && component.rateBasisPoints !== undefined) {
      context.addIssue({ code: "custom", message: "Loss-of-pay deductions use the configured day calculation, not a rate." });
    }
    if (component.baseCodes.some((code) => !earnings.has(code))) {
      context.addIssue({ code: "custom", message: `${component.code} references an unknown earning component.` });
    }
  }
  if (input.lossOfPayCode && !input.deductionComponents.some((item) =>
    item.code === input.lossOfPayCode && item.calculation === "loss_of_pay")) {
    context.addIssue({ code: "custom", message: "Choose an active loss-of-pay deduction component." });
  }
  if (input.overtimeCode && !earnings.has(input.overtimeCode)) {
    context.addIssue({ code: "custom", message: "Choose an overtime earning component." });
  }
  if (new Set(input.weekOffDays).size !== input.weekOffDays.length) {
    context.addIssue({ code: "custom", message: "Weekly off days must be unique." });
  }
});

const settingsSchema = new Schema({
  _id: { type: String, default: "default" },
  company: { type: Schema.Types.Mixed, required: true },
  calculationMethod: { type: String, enum: ["calendar_days", "working_days"], required: true },
  weekOffDays: { type: [Number], default: [0, 6] },
  holidayCalendar: { type: String, required: true },
  earningComponents: { type: [Schema.Types.Mixed], default: [] },
  deductionComponents: { type: [Schema.Types.Mixed], default: [] },
  lossOfPayCode: String,
  overtimeCode: String,
  updatedBy: String,
}, { timestamps: true, versionKey: false });
export const PayrollSettings = model("PayrollSettings", settingsSchema);

const structureSchema = new Schema({
  employee: { type: Schema.Types.ObjectId, ref: "Employee", required: true, index: true },
  employeeId: { type: String, required: true },
  effectiveFrom: { type: String, required: true },
  effectiveTo: { type: String, default: null },
  revision: { type: Number, required: true, default: 1 },
  earnings: { type: [Schema.Types.Mixed], default: [] },
  fixedDeductions: { type: [Schema.Types.Mixed], default: [] },
  overtimeRatePaisePerHour: { type: Number, min: 0, default: 0 },
  privateDataEncrypted: { type: String, select: false },
  createdBy: String,
  updatedBy: String,
}, { timestamps: true });
structureSchema.index({ employee: 1, effectiveFrom: 1 }, { unique: true });
structureSchema.index({ employee: 1, effectiveFrom: -1, effectiveTo: 1 });
export const SalaryStructure = model("SalaryStructure", structureSchema);

const salaryRevisionSchema = new Schema({
  structure: { type: Schema.Types.ObjectId, ref: "SalaryStructure", required: true, index: true },
  revision: { type: Number, required: true },
  snapshot: { type: Schema.Types.Mixed, required: true },
  privateDataEncrypted: { type: String, select: false },
  changedBy: { type: String, required: true },
  reason: { type: String, maxlength: 500, default: "" },
}, { timestamps: true });
salaryRevisionSchema.index({ structure: 1, revision: 1 }, { unique: true });
export const SalaryRevision = model("SalaryRevision", salaryRevisionSchema);

const recordSchema = new Schema({
  employee: { type: Schema.Types.ObjectId, ref: "Employee", required: true, index: true },
  employeeId: { type: String, required: true },
  month: { type: String, required: true },
  revisionNumber: { type: Number, required: true, default: 1 },
  previousRecord: { type: Schema.Types.ObjectId, ref: "PayrollRecord" },
  batch: { type: Schema.Types.ObjectId, ref: "PayrollBatch" },
  status: { type: String, enum: ["draft", "pending_approval", "approved", "paid", "published"], required: true, default: "draft", index: true },
  companySnapshot: { type: Schema.Types.Mixed, required: true },
  employeeSnapshot: { type: Schema.Types.Mixed, required: true },
  salarySnapshot: { type: Schema.Types.Mixed, required: true },
  attendanceSnapshot: { type: Schema.Types.Mixed, required: true },
  leaveSnapshot: { type: [Schema.Types.Mixed], default: [] },
  earnings: { type: [Schema.Types.Mixed], default: [] },
  deductions: { type: [Schema.Types.Mixed], default: [] },
  grossPaise: { type: Number, required: true },
  deductionsPaise: { type: Number, required: true },
  netPaise: { type: Number, required: true },
  netAmountWords: { type: String, required: true },
  blockers: { type: [String], default: [] },
  warnings: { type: [String], default: [] },
  preparedBy: String,
  approvedBy: String,
  approvedAt: Date,
  publishedAt: Date,
  generatedAt: { type: Date, default: Date.now },
}, { timestamps: true });
recordSchema.index({ employee: 1, month: 1, revisionNumber: 1 }, { unique: true });
recordSchema.index({ month: 1, status: 1, employeeId: 1 });
export const PayrollRecord = model("PayrollRecord", recordSchema);

const batchSchema = new Schema({
  month: { type: String, required: true, index: true },
  status: { type: String, enum: ["processing", "completed", "partial"], required: true },
  requestedBy: { type: String, required: true },
  requestedCount: { type: Number, required: true },
  createdCount: { type: Number, default: 0 },
  skipped: { type: [Schema.Types.Mixed], default: [] },
}, { timestamps: true });
export const PayrollBatch = model("PayrollBatch", batchSchema);

const paymentSchema = new Schema({
  record: { type: Schema.Types.ObjectId, ref: "PayrollRecord", required: true },
  amountPaise: { type: Number, required: true, min: 0 },
  paymentDate: { type: String, required: true },
  mode: { type: String, required: true },
  reference: { type: String, required: true },
  recordedBy: { type: String, required: true },
}, { timestamps: true });
// Older deployments already have a non-unique record_1 index. Keep it intact.
paymentSchema.index({ record: 1 }, { unique: true, name: "unique_payment_per_record" });
export const PaymentRecord = model("PaymentRecord", paymentSchema);

const correctionSchema = new Schema({
  record: { type: Schema.Types.ObjectId, ref: "PayrollRecord", required: true, index: true },
  employee: { type: Schema.Types.ObjectId, ref: "Employee", required: true },
  month: { type: String, required: true },
  reason: { type: String, required: true, maxlength: 1000 },
  candidate: { type: Schema.Types.Mixed, required: true },
  status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending" },
  requestedBy: { type: String, required: true },
  decidedBy: String,
  decidedAt: Date,
  decisionNote: String,
  resultingRecord: { type: Schema.Types.ObjectId, ref: "PayrollRecord" },
}, { timestamps: true });
correctionSchema.index({ status: 1, createdAt: -1 });
export const PayrollCorrection = model("PayrollCorrection", correctionSchema);

const payrollAuditSchema = new Schema({
  actorId: { type: String, required: true },
  action: { type: String, required: true },
  resourceType: { type: String, required: true },
  resourceId: String,
  details: { type: Schema.Types.Mixed, default: {} },
  ip: String,
}, { timestamps: true });
payrollAuditSchema.index({ createdAt: -1 });
payrollAuditSchema.index({ resourceType: 1, resourceId: 1, createdAt: -1 });
export const PayrollAuditLog = model("PayrollAuditLog", payrollAuditSchema);

const overtimeSchema = new Schema({
  employee: { type: Schema.Types.ObjectId, ref: "Employee", required: true, index: true },
  employeeId: { type: String, required: true },
  date: { type: String, required: true },
  minutes: { type: Number, required: true, min: 1, max: 1440 },
  reason: { type: String, required: true, maxlength: 500 },
  status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending", index: true },
  requestedBy: { type: String, required: true },
  decidedBy: String,
  decidedAt: Date,
  decisionNote: String,
}, { timestamps: true });
overtimeSchema.index({ employee: 1, date: 1, status: 1 });
export const PayrollOvertime = model("PayrollOvertime", overtimeSchema);

export const payrollModels = [
  PayrollSettings, SalaryStructure, SalaryRevision, PayrollRecord, PayrollBatch,
  PaymentRecord, PayrollCorrection, PayrollAuditLog, PayrollOvertime,
];

type SettingsValue = z.infer<typeof settingsInput>;
type EmployeeRow = InstanceType<typeof Employee>;
type PayrollPermission = "payroll.view" | "payroll.structure.manage" | "payroll.prepare" |
  "payroll.approve" | "payroll.pay" | "payroll.publish" | "payroll.settings" |
  "payroll.audit" | "payroll.correct" | "payroll.overtime.manage" | "payroll.export";

const defaultCompany = {
  name: "NEST India",
  legalName: "North Eastern Services for Technology",
  tagline: "Innovate. Transform. Grow.",
  website: "https://nestindia.net",
  email: "business@nestindia.net",
  address: "",
  logoUrl: "",
  authorizedDepartment: "Finance Department",
  registrations: [],
};
const defaultSettings: SettingsValue = {
  company: defaultCompany,
  calculationMethod: "calendar_days",
  weekOffDays: [0, 6],
  holidayCalendar: "default",
  earningComponents: [],
  deductionComponents: [],
};
const invalid = { error: { code: "INVALID_PAYROLL", message: "Check payroll settings, dates, and component amounts." } };

function dataKey() {
  const encoded = process.env.PAYROLL_DATA_ENCRYPTION_KEY;
  if (!encoded) return null;
  const key = Buffer.from(encoded, "base64");
  return key.length === 32 ? key : null;
}

function encryptPrivateData(value: Record<string, unknown>) {
  const key = dataKey();
  if (!key) throw new Error("PAYROLL_DATA_ENCRYPTION_KEY is missing or invalid.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(".");
}

function decryptPrivateData(value: string) {
  const key = dataKey();
  if (!key) return null;
  const [version, iv, tag, body] = value.split(".");
  if (version !== "v1" || !iv || !tag || !body) throw new Error("Encrypted payroll data has an unsupported format.");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  const plaintext = Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]);
  return JSON.parse(plaintext.toString("utf8")) as Record<string, unknown>;
}

function mask(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return "";
  const normalized = value.replace(/\s+/gu, "");
  return normalized.length <= 4 ? "*".repeat(normalized.length) : `${"*".repeat(normalized.length - 4)}${normalized.slice(-4)}`;
}

function isDuplicate(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

function audit(request: Request, actor: EmployeeRow, action: string, type: string, id?: string, details: Record<string, unknown> = {}) {
  return PayrollAuditLog.create({
    actorId: actor.employeeId,
    action,
    resourceType: type,
    resourceId: id,
    details,
    ip: request.ip,
  });
}

async function getSettings() {
  const stored = await PayrollSettings.findById("default").lean();
  if (!stored) return defaultSettings;
  return {
    ...defaultSettings,
    ...stored,
    company: { ...defaultCompany, ...(stored.company as object) },
  } as SettingsValue;
}

function hasPermission(actor: EmployeeRow, permissions: string[], permission: PayrollPermission) {
  return actor.role === "super-admin" || permissions.includes(permission);
}

function requirePayrollPermission(permission: PayrollPermission): RequestHandler {
  return async (_request, response, next) => {
    const actor = response.locals.employee as EmployeeRow;
    const access = await workforceAccess(actor);
    if (hasPermission(actor, access.permissions, permission)) {
      response.locals.payrollAccess = access;
      return next();
    }
    response.status(403).json({ error: { code: "FORBIDDEN", message: "Payroll permission is required." } });
  };
}

function requireAnyPayrollPermission(...permissions: PayrollPermission[]): RequestHandler {
  return async (_request, response, next) => {
    const actor = response.locals.employee as EmployeeRow;
    const access = await workforceAccess(actor);
    if (actor.role === "super-admin" || permissions.some((permission) => access.permissions.includes(permission))) {
      response.locals.payrollAccess = access;
      return next();
    }
    response.status(403).json({ error: { code: "FORBIDDEN", message: "Payroll permission is required." } });
  };
}

async function scopedEmployee(actor: EmployeeRow, employeeId: string) {
  const access = await workforceAccess(actor);
  return Employee.findOne({
    ...scopedEmployees(actor, access.scope),
    employeeId: employeeId.trim().toUpperCase(),
    role: "employee",
    archived: { $ne: true },
  });
}

function periodBounds(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return { first: `${month}-01`, last: `${month}-${String(lastDay).padStart(2, "0")}` };
}

function scheduledLeaveDays(from: string, to: string, weekOffDays: number[], holidayDates: Set<string>) {
  const weekOffs = new Set(weekOffDays);
  let total = 0;
  for (let cursor = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); cursor <= end; cursor += 86_400_000) {
    const date = new Date(cursor).toISOString().slice(0, 10);
    const weekday = new Date(cursor).getUTCDay();
    if (!weekOffs.has(weekday) && !holidayDates.has(date)) total++;
  }
  return total;
}

function amountWords(valuePaise: number) {
  const ones = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
    "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  function underThousand(number: number): string {
    const parts: string[] = [];
    if (number >= 100) {
      parts.push(ones[Math.floor(number / 100)], "Hundred");
      number %= 100;
    }
    if (number >= 20) {
      parts.push(tens[Math.floor(number / 10)]);
      number %= 10;
    }
    if (number > 0) parts.push(ones[number]);
    return parts.join(" ");
  }
  function indian(value: number): string {
    if (value === 0) return "Zero";
    const parts: string[] = [];
    const groups: [number, string][] = [[10_000_000, "Crore"], [100_000, "Lakh"], [1_000, "Thousand"], [1, ""]];
    for (const [size, label] of groups) {
      const count = Math.floor(value / size);
      if (count) {
        parts.push(underThousand(count), label);
        value %= size;
      }
    }
    return parts.filter(Boolean).join(" ");
  }
  const rupees = Math.floor(valuePaise / 100);
  const paise = valuePaise % 100;
  return `${indian(rupees)} Rupees${paise ? ` and ${indian(paise)} Paise` : ""} Only`;
}

type PreviewResult = {
  employee: EmployeeRow;
  settings: SettingsValue;
  structure: Record<string, unknown> | null;
  calculation: PayrollCalculation;
  leaveSummary: Record<string, unknown>[];
  privateSnapshot: Record<string, unknown>;
  salarySnapshot: Record<string, unknown>;
  companySnapshot: Record<string, unknown>;
};

async function calculateEmployee(employee: EmployeeRow, month: string, overrides: DayOverrides = {}): Promise<PreviewResult> {
  const settings = await getSettings();
  const { first, last } = periodBounds(month);
  const structure = await SalaryStructure.findOne({
    employee: employee._id,
    effectiveFrom: { $lte: last },
    $or: [{ effectiveTo: null }, { effectiveTo: { $gte: first } }],
  }).sort({ effectiveFrom: -1 }).select("+privateDataEncrypted").lean() as Record<string, unknown> | null;
  const yearFirst = `${month.slice(0, 4)}-01-01`;
  const yearLast = `${month.slice(0, 4)}-12-31`;
  const [attendance, leaveRows, policies, holidays, yearHolidays, overtime, balances, previousBalances] = await Promise.all([
    Attendance.find({ employee: employee._id, businessDate: { $gte: first, $lte: last } })
      .select("businessDate checkedInAt checkedOutAt status breaks").lean(),
    LeaveRequest.find({ employee: employee._id, status: { $in: ["approved", "pending", "pending-tl", "pending-rm"] },
      startDate: { $lte: last }, endDate: { $gte: first } }).select("leaveType startDate endDate status").lean(),
    LeavePolicy.find({ active: true }).sort({ name: 1 }).lean(),
    Holiday.find({ active: true, holidayCalendar: { $in: [settings.holidayCalendar, "default"] }, date: { $gte: first, $lte: last } })
      .select("date").lean(),
    Holiday.find({ active: true, holidayCalendar: { $in: [settings.holidayCalendar, "default"] }, date: { $gte: yearFirst, $lte: yearLast } })
      .select("date").lean(),
    PayrollOvertime.find({ employee: employee._id, status: "approved", date: { $gte: first, $lte: last } })
      .select("minutes").lean(),
    LeaveBalance.find({ employee: employee._id, period: month.slice(0, 4) }).lean(),
    LeaveBalance.find({ employee: employee._id, period: String(Number(month.slice(0, 4)) - 1) }).lean(),
  ]);
  const policyMap = new Map(policies.map((policy) => [policy.name, policy.paid ?? true]));
  const approvedLeaves = leaveRows.filter((row) => row.status === "approved").map((row) => ({
    startDate: row.startDate,
    endDate: row.endDate,
    leaveType: row.leaveType,
    paid: policyMap.has(row.leaveType) ? policyMap.get(row.leaveType)! : null,
  }));
  const pendingLeaveDays = leaveRows.filter((row) => ["pending", "pending-tl", "pending-rm"].includes(row.status)).reduce((total, row) => {
    const lower = row.startDate > first ? row.startDate : first;
    const upper = row.endDate < last ? row.endDate : last;
    if (lower > upper) return total;
    return total + scheduledLeaveDays(lower, upper, settings.weekOffDays, new Set(holidays.map((item) => item.date)));
  }, 0);
  const salaryStructure = structure as {
    _id?: unknown; revision?: number; effectiveFrom?: string; effectiveTo?: string | null;
    earnings?: { code: string; amountPaise: number; prorate: boolean }[];
    fixedDeductions?: { code: string; amountPaise: number }[];
    overtimeRatePaisePerHour?: number; privateDataEncrypted?: string;
  } | null;
  const configuredRules = settings.deductionComponents as PayrollDeductionRule[];
  const calculation = calculatePayroll({
    period: month,
    overrides,
    method: settings.calculationMethod,
    weekOffDays: settings.weekOffDays,
    holidays: holidays.map((item) => item.date),
    earningCatalog: settings.earningComponents,
    deductionCatalog: configuredRules,
    lossOfPayCode: settings.lossOfPayCode,
    overtimeCode: settings.overtimeCode,
    overtimeRatePaisePerHour: salaryStructure?.overtimeRatePaisePerHour ?? 0,
    earnings: salaryStructure?.earnings ?? [],
    fixedDeductions: Object.fromEntries((salaryStructure?.fixedDeductions ?? []).map((item) => [item.code, item.amountPaise])),
    attendanceDates: attendance.map((item) => item.businessDate),
    approvedLeaves,
    pendingLeaveDays,
    approvedOvertimeMinutes: overtime.reduce((total, item) => total + item.minutes, 0),
  });
  if (!salaryStructure) calculation.blockers.unshift("No salary structure is effective for this period.");
  if (!settings.earningComponents.some((item) => item.active)) calculation.blockers.unshift("Configure at least one active earning component.");

  const currentBalanceMap = new Map(balances.map((item) => [item.leaveType, item]));
  const priorBalanceMap = new Map(previousBalances.map((item) => [item.leaveType, item]));
  const annualLeaves = await LeaveRequest.find({
    employee: employee._id, status: { $in: ["approved", "pending", "pending-tl", "pending-rm"] },
    startDate: { $lte: yearLast }, endDate: { $gte: yearFirst },
  }).select("leaveType startDate endDate status").lean();
  const leaveSummary = policies.map((policy) => {
    const row = currentBalanceMap.get(policy.name);
    const prior = priorBalanceMap.get(policy.name);
    const elapsedMonths = Number(month.slice(5, 7));
    const accrued = row?.accrued || (policy.accrualFrequency === "monthly"
      ? Math.round(policy.annualAllowance * elapsedMonths / 12 * 100) / 100
      : policy.annualAllowance);
    const approvedUsed = annualLeaves.filter((item) => item.leaveType === policy.name && item.status === "approved")
      .reduce((sum, item) => {
        const from = item.startDate > yearFirst ? item.startDate : yearFirst;
        const to = item.endDate < yearLast ? item.endDate : yearLast;
        if (!policy.paid || from > to) return sum;
        return sum + scheduledLeaveDays(from, to, settings.weekOffDays, new Set(yearHolidays.map((holiday) => holiday.date)));
      }, 0);
    const pending = annualLeaves.filter((item) => item.leaveType === policy.name &&
      ["pending", "pending-tl", "pending-rm"].includes(item.status))
      .reduce((sum, item) => {
        const from = item.startDate > yearFirst ? item.startDate : yearFirst;
        const to = item.endDate < yearLast ? item.endDate : yearLast;
        if (from > to) return sum;
        return sum + scheduledLeaveDays(from, to, settings.weekOffDays, new Set(yearHolidays.map((holiday) => holiday.date)));
      }, 0);
    const openingBalance = row?.openingBalance ?? 0;
    const carryForward = row?.carryForward ?? (policy.carryForward ? Math.max(0, prior?.balance ?? 0) : 0);
    const expired = row?.expired ?? 0;
    const available = Math.max(0, Math.round((openingBalance + accrued + carryForward - approvedUsed - expired) * 100) / 100);
    return {
      leaveType: policy.name,
      annualEntitlement: policy.annualAllowance,
      openingBalance,
      accrued,
      approvedLeaveConsumed: approvedUsed,
      pendingLeave: pending,
      carryForward,
      expired,
      currentAvailable: available,
      paid: policy.paid,
    };
  });
  let privateData: Record<string, unknown> = {};
  if (salaryStructure?.privateDataEncrypted) {
    privateData = decryptPrivateData(salaryStructure.privateDataEncrypted) ?? {};
  }
  const statutoryIds = (privateData.statutoryIds && typeof privateData.statutoryIds === "object")
    ? Object.fromEntries(Object.entries(privateData.statutoryIds).map(([key, value]) => [key, mask(value)]))
    : {};
  const privateSnapshot = {
    bankName: typeof privateData.bankName === "string" ? privateData.bankName : "",
    bankIfsc: typeof privateData.bankIfsc === "string" ? privateData.bankIfsc : "",
    bankAccountMasked: mask(privateData.bankAccount),
    statutoryIds,
  };
  return {
    employee,
    settings,
    structure: salaryStructure,
    calculation: {
      ...calculation,
      blockers: salaryStructure ? calculation.blockers : [...new Set(calculation.blockers)],
    },
    leaveSummary,
    privateSnapshot,
    salarySnapshot: {
      structureId: salaryStructure?._id ? String(salaryStructure._id) : null,
      revision: salaryStructure?.revision ?? null,
      effectiveFrom: salaryStructure?.effectiveFrom ?? null,
      effectiveTo: salaryStructure?.effectiveTo ?? null,
      calculationMethod: settings.calculationMethod,
      overtimeRatePaisePerHour: salaryStructure?.overtimeRatePaisePerHour ?? 0,
    },
    companySnapshot: { ...settings.company },
  };
}

function buildRecordData(preview: PreviewResult, actor: EmployeeRow, month: string) {
  const { calculation } = preview;
  return {
    employee: preview.employee._id,
    employeeId: preview.employee.employeeId,
    month,
    status: "draft" as const,
    companySnapshot: preview.companySnapshot,
    employeeSnapshot: {
      employeeId: preview.employee.employeeId,
      name: preview.employee.name,
      email: preview.employee.email,
      designation: preview.employee.designation ?? "",
      department: preview.employee.department,
      team: preview.employee.team,
      joiningDate: preview.employee.joiningDate ?? "",
      employmentType: preview.employee.employmentType ?? "",
      ...preview.privateSnapshot,
    },
    salarySnapshot: preview.salarySnapshot,
    attendanceSnapshot: {
      periodDays: calculation.periodDays,
      workingDays: calculation.workingDays,
      weeklyOffDays: calculation.weeklyOffDays,
      publicHolidays: calculation.publicHolidays,
      presentDays: calculation.presentDays,
      fullDays: calculation.fullDays,
      halfDays: calculation.halfDays,
      dailyCodes: calculation.dailyCodes,
      overrides: calculation.overrides,
      pendingLeaveDays: calculation.pendingLeaveDays,
      paidLeaveDays: calculation.paidLeaveDays,
      unpaidLeaveDays: calculation.unpaidLeaveDays,
      absentDays: calculation.absentDays,
      payableDays: calculation.payableDays,
      denominatorDays: calculation.denominatorDays,
      overtimeMinutes: calculation.overtimeMinutes,
    },
    leaveSnapshot: preview.leaveSummary,
    earnings: calculation.earnings,
    deductions: calculation.deductions,
    grossPaise: calculation.grossPaise,
    deductionsPaise: calculation.deductionsPaise,
    netPaise: calculation.netPaise,
    netAmountWords: amountWords(calculation.netPaise),
    blockers: calculation.blockers,
    warnings: calculation.warnings,
    preparedBy: actor.employeeId,
  };
}

function safeSettings(value: SettingsValue) {
  return value;
}

function serializedStructure(row: Record<string, unknown>) {
  return {
    _id: String(row._id),
    employeeId: row.employeeId,
    effectiveFrom: row.effectiveFrom,
    effectiveTo: row.effectiveTo ?? null,
    revision: row.revision,
    earnings: row.earnings,
    fixedDeductions: row.fixedDeductions,
    overtimeRatePaisePerHour: row.overtimeRatePaisePerHour,
    privateDataConfigured: Boolean(row.privateDataEncrypted),
    privateDataMasked: row.privateDataEncrypted && dataKey()
      ? (() => {
        const value = decryptPrivateData(String(row.privateDataEncrypted));
        if (!value) return null;
        const ids = value.statutoryIds && typeof value.statutoryIds === "object"
          ? Object.fromEntries(Object.entries(value.statutoryIds).map(([key, item]) => [key, mask(item)]))
          : {};
        return { bankName: value.bankName ?? "", bankIfsc: value.bankIfsc ?? "",
          bankAccount: mask(value.bankAccount), statutoryIds: ids };
      })()
      : null,
  };
}

async function latestRecords(query: Record<string, unknown>) {
  const rows = await PayrollRecord.find(query).sort({ revisionNumber: -1, createdAt: -1 }).lean();
  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const key = `${String(row.employee)}:${row.month}`;
    if (!latest.has(key)) latest.set(key, row);
  }
  return [...latest.values()];
}

async function recordInScope(actor: EmployeeRow, recordId: string) {
  if (!isObjectIdOrHexString(recordId)) return null;
  const access = await workforceAccess(actor);
  const record = await PayrollRecord.findById(recordId);
  if (!record) return null;
  const employee = await Employee.findOne({
    ...scopedEmployees(actor, access.scope),
    _id: record.employee,
    role: "employee",
  }).select("_id");
  return employee ? record : null;
}

function conflict(response: Response, message = "Payroll record changed or is not in the required status. Refresh and retry.") {
  return response.status(409).json({ error: { code: "PAYROLL_CONFLICT", message } });
}

export function mountPayrollRoutes(router: Router) {
  router.get("/payroll/settings", requireAnyPayrollPermission("payroll.view", "payroll.structure.manage", "payroll.settings"),
    async (_request, response) => response.json({ data: safeSettings(await getSettings()) }));

  router.put("/payroll/settings", requirePayrollPermission("payroll.settings"), async (request, response) => {
    const input = settingsInput.safeParse(request.body);
    if (!input.success) return response.status(400).json(invalid);
    const actor = response.locals.employee as EmployeeRow;
    const access = await workforceAccess(actor);
    if (actor.role !== "super-admin" && access.scope !== "organization") {
      return response.status(403).json({ error: { code: "FORBIDDEN", message: "Organization scope is required to change payroll settings." } });
    }
    const row = await PayrollSettings.findByIdAndUpdate("default", {
      $set: { ...input.data, _id: "default", updatedBy: actor.employeeId },
    }, { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true });
    await audit(request, actor, "payroll.settings.update", "payroll-settings", "default");
    response.json({ data: safeSettings(row.toObject() as SettingsValue) });
  });

  router.get("/payroll/employees", requireAnyPayrollPermission("payroll.view", "payroll.structure.manage", "payroll.prepare", "payroll.overtime.manage"),
    async (request, response) => {
      const query = z.strictObject({
        search: z.string().trim().max(120).optional(),
        department: z.string().trim().max(120).optional(),
        team: z.string().trim().max(120).optional(),
        designation: z.string().trim().max(120).optional(),
        employmentType: z.string().trim().max(80).optional(),
      }).safeParse(request.query);
      if (!query.success) return response.status(400).json(invalid);
      const actor = response.locals.employee as EmployeeRow;
      const access = await workforceAccess(actor);
      const filters: Record<string, unknown>[] = [
        scopedEmployees(actor, access.scope), { role: "employee", active: true, archived: { $ne: true } },
      ];
      for (const key of ["department", "team", "designation", "employmentType"] as const) {
        if (query.data[key]) filters.push({ [key]: query.data[key] });
      }
      if (query.data.search) {
        const expression = query.data.search.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
        filters.push({ $or: ["employeeId", "name", "email"].map((key) =>
          ({ [key]: { $regex: expression, $options: "i" } })) });
      }
      const rows = await Employee.find({ $and: filters })
        .select("employeeId name email department team designation joiningDate employmentType")
        .sort({ employeeId: 1 }).limit(2000).lean();
      response.json({ data: rows });
    });

  router.get("/payroll/structures", requirePayrollPermission("payroll.structure.manage"), async (request, response) => {
    const actor = response.locals.employee as EmployeeRow;
    const employeeId = z.string().trim().min(1).max(80).safeParse(request.query.employeeId);
    if (!employeeId.success) return response.status(400).json(invalid);
    const employee = await scopedEmployee(actor, employeeId.data);
    if (!employee) return response.status(404).json({ error: { code: "EMPLOYEE_NOT_FOUND", message: "Employee not found in your access scope." } });
    const rows = await SalaryStructure.find({ employee: employee._id }).sort({ effectiveFrom: -1 })
      .select("+privateDataEncrypted").lean() as Record<string, unknown>[];
    response.json({ data: rows.map(serializedStructure) });
  });

  router.put("/payroll/structures/:employeeId", requirePayrollPermission("payroll.structure.manage"), async (request, response) => {
    const input = z.strictObject({
      effectiveFrom: dateSchema,
      effectiveTo: dateSchema.nullable().optional(),
      revision: z.number().int().nonnegative().optional(),
      earnings: z.array(z.strictObject({ code: componentCode, amountPaise: money, prorate: z.boolean() })).max(50),
      fixedDeductions: z.array(z.strictObject({ code: componentCode, amountPaise: money })).max(50),
      overtimeRatePaisePerHour: money,
      bankName: z.string().trim().max(120).optional(),
      bankIfsc: z.string().trim().max(20).optional(),
      bankAccount: z.string().trim().max(40).optional(),
      statutoryIds: z.record(z.string().trim().min(1).max(80), z.string().trim().max(120)).optional(),
      reason: z.string().trim().max(500).default(""),
    }).safeParse(request.body);
    if (!input.success || (input.data.effectiveTo && input.data.effectiveTo < input.data.effectiveFrom)) {
      return response.status(400).json(invalid);
    }
    const actor = response.locals.employee as EmployeeRow;
    const employee = await scopedEmployee(actor, String(request.params.employeeId));
    if (!employee) return response.status(404).json({ error: { code: "EMPLOYEE_NOT_FOUND", message: "Employee not found in your access scope." } });
    const settings = await getSettings();
    const earnings = new Set(settings.earningComponents.filter((item) => item.active).map((item) => item.code));
    const deductions = new Set(settings.deductionComponents
      .filter((item) => item.active && item.calculation === "fixed").map((item) => item.code));
    if (input.data.earnings.some((item) => !earnings.has(item.code)) ||
        input.data.fixedDeductions.some((item) => !deductions.has(item.code)) ||
        new Set(input.data.earnings.map((item) => item.code)).size !== input.data.earnings.length ||
        new Set(input.data.fixedDeductions.map((item) => item.code)).size !== input.data.fixedDeductions.length) {
      return response.status(400).json({ error: { code: "INVALID_COMPONENT", message: "Use unique, active component codes from payroll settings." } });
    }
    const existing = await SalaryStructure.findOne({ employee: employee._id, effectiveFrom: input.data.effectiveFrom })
      .select("+privateDataEncrypted");
    if (input.data.revision !== undefined && input.data.revision !== (existing?.revision ?? 0)) return conflict(response);
    const end = input.data.effectiveTo ?? "9999-12-31";
    const overlap = await SalaryStructure.exists({
      employee: employee._id,
      effectiveFrom: { $lte: end },
      $or: [{ effectiveTo: null }, { effectiveTo: { $gte: input.data.effectiveFrom } }],
      ...(existing ? { _id: { $ne: existing._id } } : {}),
    });
    if (overlap) return response.status(409).json({ error: { code: "SALARY_DATE_OVERLAP", message: "Salary structure effective dates cannot overlap." } });
    const startMonth = input.data.effectiveFrom.slice(0, 7);
    const endMonth = input.data.effectiveTo?.slice(0, 7) ?? "9999-12";
    if (await PayrollRecord.exists({ employee: employee._id, month: { $gte: startMonth, $lte: endMonth } })) {
      return response.status(409).json({ error: { code: "PAYROLL_ALREADY_GENERATED", message: "Create a future effective-dated revision; a generated payroll snapshot cannot be changed." } });
    }
    const privateData = {
      bankName: input.data.bankName,
      bankIfsc: input.data.bankIfsc,
      bankAccount: input.data.bankAccount,
      statutoryIds: input.data.statutoryIds ?? {},
    };
    const hasPrivateValues = Object.values(privateData).some((value) =>
      typeof value === "string" ? value.length > 0 : Object.values(value ?? {}).some((item) => item.length > 0));
    if (hasPrivateValues && !dataKey()) {
      return response.status(503).json({ error: { code: "PAYROLL_ENCRYPTION_UNAVAILABLE", message: "Configure PAYROLL_DATA_ENCRYPTION_KEY before saving bank or statutory identifiers." } });
    }
    let encrypted = existing?.privateDataEncrypted;
    if (hasPrivateValues) encrypted = encryptPrivateData(privateData);
    const nextRevision = (existing?.revision ?? 0) + 1;
    const structureData = {
      employee: employee._id,
      employeeId: employee.employeeId,
      effectiveFrom: input.data.effectiveFrom,
      effectiveTo: input.data.effectiveTo ?? null,
      revision: nextRevision,
      earnings: input.data.earnings,
      fixedDeductions: input.data.fixedDeductions,
      overtimeRatePaisePerHour: input.data.overtimeRatePaisePerHour,
      privateDataEncrypted: encrypted,
      updatedBy: actor.employeeId,
      ...(!existing ? { createdBy: actor.employeeId } : {}),
    };
    const row = existing
      ? await SalaryStructure.findOneAndUpdate({ _id: existing._id, revision: existing.revision }, { $set: structureData },
        { new: true, runValidators: true })
      : await SalaryStructure.create(structureData);
    if (!row) return conflict(response);
    await SalaryRevision.create({
      structure: row._id,
      revision: nextRevision,
      snapshot: { ...structureData, privateDataEncrypted: undefined },
      privateDataEncrypted: encrypted,
      changedBy: actor.employeeId,
      reason: input.data.reason,
    });
    await audit(request, actor, "payroll.structure.save", "salary-structure", String(row._id), {
      employeeId: employee.employeeId, revision: nextRevision, effectiveFrom: row.effectiveFrom,
    });
    const safe = await SalaryStructure.findById(row._id).select("+privateDataEncrypted").lean() as Record<string, unknown>;
    response.status(existing ? 200 : 201).json({ data: serializedStructure(safe) });
  });

  router.get("/payroll/preview", requirePayrollPermission("payroll.view"), async (request, response) => {
    const query = z.strictObject({ month: periodSchema, employeeId: z.string().trim().min(1).max(80) }).safeParse(request.query);
    if (!query.success) return response.status(400).json(invalid);
    const actor = response.locals.employee as EmployeeRow;
    const employee = await scopedEmployee(actor, query.data.employeeId);
    if (!employee) return response.status(404).json({ error: { code: "EMPLOYEE_NOT_FOUND", message: "Employee not found in your access scope." } });
    const preview = await calculateEmployee(employee, query.data.month);
    const record = buildRecordData(preview, actor, query.data.month);
    response.json({ data: record });
  });

  router.post("/payroll/preview", requirePayrollPermission("payroll.prepare"), requirePayrollPermission("payroll.view"), async (request, response) => {
    const input = z.strictObject({
      month: periodSchema, employeeId: z.string().trim().min(1).max(80), overrides: dayOverrides,
    }).safeParse(request.body);
    if (!input.success || !withinPeriod(input.data.overrides, input.data.month)) return response.status(400).json(invalid);
    const actor = response.locals.employee as EmployeeRow;
    const { month, employeeId, overrides } = input.data;
    const employee = await scopedEmployee(actor, employeeId);
    if (!employee) return response.sendStatus(404);
    const preview = await calculateEmployee(employee, month, overrides);
    const { attendanceSnapshot, leaveSnapshot, grossPaise, deductionsPaise, netPaise, deductions, blockers, warnings } =
      buildRecordData(preview, actor, month);
    response.json({ data: {
      employeeSnapshot: { name: employee.name }, attendanceSnapshot, leaveSnapshot,
      grossPaise, deductionsPaise, netPaise, deductions, blockers, warnings,
    } });
  });

  router.post("/payroll/generate", requirePayrollPermission("payroll.prepare"), async (request, response) => {
    const input = z.strictObject({
      month: periodSchema,
      overrides: dayOverrides.optional(),
      employeeIds: z.array(z.string().trim().min(1).max(80)).max(500).optional(),
    }).safeParse(request.body);
    if (!input.success) return response.status(400).json(invalid);
    const actor = response.locals.employee as EmployeeRow;
    const access = await workforceAccess(actor);
    if (input.data.overrides && (input.data.employeeIds?.length !== 1 ||
      !withinPeriod(input.data.overrides, input.data.month))) return response.status(400).json(invalid);
    const employees = await Employee.find({
      ...scopedEmployees(actor, access.scope),
      role: "employee",
      active: true,
      archived: { $ne: true },
      ...(input.data.employeeIds ? { employeeId: { $in: input.data.employeeIds.map((id) => id.toUpperCase()) } } : {}),
    }).select("employeeId name email department team designation joiningDate employmentType").sort({ employeeId: 1 }).limit(501).lean();
    if (input.data.employeeIds && employees.length !== new Set(input.data.employeeIds.map((id) => id.toUpperCase())).size) {
      return response.status(404).json({ error: { code: "EMPLOYEE_NOT_FOUND", message: "One or more selected employees are unavailable in your access scope." } });
    }
    if (employees.length > 500) return response.status(400).json({ error: { code: "BATCH_TOO_LARGE", message: "Generate no more than 500 employees in one batch." } });
    const batch = await PayrollBatch.create({
      month: input.data.month,
      status: "processing",
      requestedBy: actor.employeeId,
      requestedCount: employees.length,
    });
    const skipped: { employeeId: string; reason: string }[] = [];
    let createdCount = 0;
    for (const employee of employees) {
      if (await PayrollRecord.exists({ employee: employee._id, month: input.data.month })) {
        skipped.push({ employeeId: employee.employeeId, reason: "Payroll already exists for this period." });
        continue;
      }
      const preview = await calculateEmployee(employee as unknown as EmployeeRow, input.data.month, input.data.overrides);
      const document = buildRecordData(preview, actor, input.data.month);
      try {
        await PayrollRecord.create({ ...document, batch: batch._id, revisionNumber: 1 });
        createdCount++;
      } catch (cause) {
        if (isDuplicate(cause)) skipped.push({ employeeId: employee.employeeId, reason: "Payroll was created concurrently." });
        else throw cause;
      }
    }
    batch.createdCount = createdCount;
    batch.skipped = skipped;
    batch.status = skipped.length ? "partial" : "completed";
    await batch.save();
    await audit(request, actor, "payroll.batch.generate", "payroll-batch", String(batch._id), {
      month: batch.month, requestedCount: batch.requestedCount, createdCount, skippedCount: skipped.length,
    });
    response.status(201).json({ data: { batch, createdCount, skipped } });
  });

  router.get("/payroll", requirePayrollPermission("payroll.view"), async (request, response) => {
    const query = z.strictObject({
      month: periodSchema,
      status: z.enum(["draft", "pending_approval", "approved", "paid", "published"]).optional(),
      employee: z.string().trim().max(120).optional(),
      department: z.string().trim().max(120).optional(),
      team: z.string().trim().max(120).optional(),
      designation: z.string().trim().max(120).optional(),
      employmentType: z.string().trim().max(80).optional(),
      page: z.coerce.number().int().min(1).max(10000).default(1),
    }).safeParse(request.query);
    if (!query.success) return response.status(400).json(invalid);
    const actor = response.locals.employee as EmployeeRow;
    const access = await workforceAccess(actor);
    const filters: Record<string, unknown>[] = [scopedEmployees(actor, access.scope), { role: "employee", archived: { $ne: true } }];
    for (const key of ["department", "team", "designation", "employmentType"] as const) {
      const value = query.data[key];
      if (value) filters.push({ [key]: value });
    }
    if (query.data.employee) {
      const escaped = query.data.employee.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
      filters.push({ $or: ["employeeId", "name"].map((key) => ({ [key]: { $regex: escaped, $options: "i" } })) });
    }
    const people = await Employee.find({ $and: filters }).select("_id").lean();
    const ids = people.map((person) => person._id);
    const recordFilter = {
      month: query.data.month,
      employee: { $in: ids },
    };
    const summaryRecords = await latestRecords(recordFilter);
    const allLatest = query.data.status
      ? summaryRecords.filter((row) => row.status === query.data.status)
      : summaryRecords;
    const count = allLatest.length;
    const records = allLatest.slice((query.data.page - 1) * 50, query.data.page * 50);
    const summary = {
      totalEmployees: people.length,
      grossPaise: summaryRecords.reduce((sum, row) => sum + row.grossPaise, 0),
      deductionsPaise: summaryRecords.reduce((sum, row) => sum + row.deductionsPaise, 0),
      netPaise: summaryRecords.reduce((sum, row) => sum + row.netPaise, 0),
      pending: summaryRecords.filter((row) => row.status === "draft" || row.status === "pending_approval").length,
      approved: summaryRecords.filter((row) => row.status === "approved").length,
      paid: summaryRecords.filter((row) => row.status === "paid").length,
      published: summaryRecords.filter((row) => row.status === "published").length,
      blockers: summaryRecords.filter((row) => row.blockers.length > 0).length,
    };
    const paymentRows = await PaymentRecord.find({ record: { $in: records.map((row) => row._id) } }).lean();
    const paymentsByRecord = new Map<string, typeof paymentRows>();
    for (const payment of paymentRows) {
      const key = String(payment.record);
      paymentsByRecord.set(key, [...(paymentsByRecord.get(key) ?? []), payment]);
    }
    response.json({ data: {
      records: records.map((row) => ({ ...row, payments: paymentsByRecord.get(String(row._id)) ?? [] })),
      summary, total: count, page: query.data.page, pageSize: 50, hasNext: count > query.data.page * 50,
    } });
  });

  router.get("/payroll/batches", requirePayrollPermission("payroll.view"), async (request, response) => {
    const month = periodSchema.safeParse(request.query.month);
    if (!month.success) return response.status(400).json(invalid);
    const actor = response.locals.employee as EmployeeRow;
    const rows = await PayrollBatch.find({ month: month.data }).sort({ createdAt: -1 }).limit(100).lean();
    const access = await workforceAccess(actor);
    const scoped = access.scope === "organization" || actor.role === "super-admin"
      ? rows
      : rows.filter((row) => row.requestedBy === actor.employeeId);
    response.json({ data: scoped });
  });

  router.post("/payroll/:recordId/refresh", requirePayrollPermission("payroll.prepare"), async (request, response) => {
    const actor = response.locals.employee as EmployeeRow;
    const record = await recordInScope(actor, String(request.params.recordId));
    if (!record || record.status !== "draft") return conflict(response);
    const employee = await scopedEmployee(actor, record.employeeId);
    if (!employee) return response.sendStatus(404);
    const input = z.strictObject({ overrides: dayOverrides.optional() }).safeParse(request.body ?? {});
    if (!input.success) return response.status(400).json(invalid);
    const overrides = input.data.overrides ?? record.attendanceSnapshot.overrides ?? {};
    if (!withinPeriod(overrides, record.month)) return response.status(400).json(invalid);
    const preview = await calculateEmployee(employee, record.month, overrides);
    const data = buildRecordData(preview, actor, record.month);
    const updated = await PayrollRecord.findOneAndUpdate(
      { _id: record._id, status: "draft", updatedAt: record.updatedAt },
      { $set: { ...data, batch: record.batch, revisionNumber: record.revisionNumber, previousRecord: record.previousRecord } },
      { new: true },
    );
    if (!updated) return conflict(response);
    await audit(request, actor, "payroll.draft.refresh", "payroll-record", String(record._id));
    response.json({ data: updated });
  });

  router.post("/payroll/:recordId/submit", requirePayrollPermission("payroll.prepare"), async (request, response) => {
    const actor = response.locals.employee as EmployeeRow;
    const record = await recordInScope(actor, String(request.params.recordId));
    if (!record || record.status !== "draft" || record.blockers.length) return conflict(response, "Resolve all payroll validation blockers before submission.");
    const updated = await PayrollRecord.findOneAndUpdate({ _id: record._id, status: "draft", updatedAt: record.updatedAt },
      { $set: { status: "pending_approval" } }, { new: true });
    if (!updated) return conflict(response);
    await audit(request, actor, "payroll.submit", "payroll-record", String(record._id));
    response.json({ data: updated });
  });

  router.post("/payroll/:recordId/approve", requirePayrollPermission("payroll.approve"), async (request, response) => {
    const actor = response.locals.employee as EmployeeRow;
    const record = await recordInScope(actor, String(request.params.recordId));
    if (!record || record.status !== "pending_approval" || record.blockers.length) return conflict(response);
    if (record.preparedBy === actor.employeeId && actor.role !== "super-admin") {
      return response.status(403).json({ error: { code: "SEPARATION_OF_DUTIES", message: "A payroll preparer cannot approve their own payroll record." } });
    }
    const updated = await PayrollRecord.findOneAndUpdate({ _id: record._id, status: "pending_approval", updatedAt: record.updatedAt },
      { $set: { status: "approved", approvedBy: actor.employeeId, approvedAt: new Date() } }, { new: true });
    if (!updated) return conflict(response);
    await audit(request, actor, "payroll.approve", "payroll-record", String(record._id));
    response.json({ data: updated });
  });

  router.post("/payroll/:recordId/pay", requirePayrollPermission("payroll.pay"), async (request, response) => {
    const input = z.strictObject({
      paymentDate: dateSchema,
      mode: z.enum(["bank_transfer", "cash", "cheque", "other"]),
      reference: z.string().trim().min(1).max(120),
    }).safeParse(request.body);
    if (!input.success) return response.status(400).json(invalid);
    const actor = response.locals.employee as EmployeeRow;
    const record = await recordInScope(actor, String(request.params.recordId));
    if (!record || record.status !== "approved") return conflict(response);
    let payment;
    try {
      payment = await PaymentRecord.create({
        record: record._id,
        amountPaise: record.netPaise,
        paymentDate: input.data.paymentDate,
        mode: input.data.mode,
        reference: input.data.reference,
        recordedBy: actor.employeeId,
      });
    } catch (cause) {
      if (isDuplicate(cause)) return conflict(response, "A payment has already been recorded for this payroll revision.");
      throw cause;
    }
    const updated = await PayrollRecord.findOneAndUpdate({ _id: record._id, status: "approved", updatedAt: record.updatedAt },
      { $set: { status: "paid" } }, { new: true });
    if (!updated) {
      await PaymentRecord.deleteOne({ _id: payment._id });
      return conflict(response);
    }
    await audit(request, actor, "payroll.payment.record", "payment-record", String(payment._id), {
      payrollRecordId: String(record._id), amountPaise: payment.amountPaise, mode: payment.mode,
    });
    response.json({ data: { record: updated, payment } });
  });

  router.post("/payroll/:recordId/publish", requirePayrollPermission("payroll.publish"), async (request, response) => {
    const actor = response.locals.employee as EmployeeRow;
    const record = await recordInScope(actor, String(request.params.recordId));
    if (!record || record.status !== "paid") return conflict(response);
    const updated = await PayrollRecord.findOneAndUpdate({ _id: record._id, status: "paid", updatedAt: record.updatedAt },
      { $set: { status: "published", publishedAt: new Date() } }, { new: true });
    if (!updated) return conflict(response);
    await audit(request, actor, "payroll.publish", "payroll-record", String(record._id));
    response.json({ data: updated });
  });

  router.get("/payroll/:recordId", requirePayrollPermission("payroll.view"), async (request, response) => {
    const actor = response.locals.employee as EmployeeRow;
    const record = await recordInScope(actor, String(request.params.recordId));
    if (!record) return response.sendStatus(404);
    const payments = await PaymentRecord.find({ record: record._id }).sort({ createdAt: 1 }).lean();
    response.json({ data: { ...record.toObject(), payments } });
  });

  router.get("/payroll/:recordId/revisions", requirePayrollPermission("payroll.audit"), async (request, response) => {
    const actor = response.locals.employee as EmployeeRow;
    const record = await recordInScope(actor, String(request.params.recordId));
    if (!record) return response.sendStatus(404);
    const rows = await PayrollRecord.find({ employee: record.employee, month: record.month })
      .sort({ revisionNumber: -1 }).lean();
    response.json({ data: rows });
  });

  router.get("/payroll/structures/:structureId/revisions", requirePayrollPermission("payroll.structure.manage"), async (request, response) => {
    const structureId = String(request.params.structureId);
    if (!isObjectIdOrHexString(structureId)) return response.status(400).json(invalid);
    const actor = response.locals.employee as EmployeeRow;
    const structure = await SalaryStructure.findById(structureId).select("employee");
    if (!structure) return response.sendStatus(404);
    const access = await workforceAccess(actor);
    const employee = await Employee.findOne({ ...scopedEmployees(actor, access.scope), _id: structure.employee }).select("_id");
    if (!employee) return response.sendStatus(404);
    const rows = await SalaryRevision.find({ structure: structure._id }).sort({ revision: -1 })
      .select("revision snapshot changedBy reason createdAt").lean();
    response.json({ data: rows });
  });

  router.post("/payroll/:recordId/corrections", requirePayrollPermission("payroll.prepare"), async (request, response) => {
    const input = z.strictObject({ reason: z.string().trim().min(1).max(1000) }).safeParse(request.body);
    if (!input.success) return response.status(400).json(invalid);
    const actor = response.locals.employee as EmployeeRow;
    const record = await recordInScope(actor, String(request.params.recordId));
    if (!record || !["approved", "paid", "published"].includes(record.status)) return conflict(response);
    const employee = await scopedEmployee(actor, record.employeeId);
    if (!employee) return response.sendStatus(404);
    const preview = await calculateEmployee(employee, record.month, record.attendanceSnapshot.overrides);
    if (preview.calculation.blockers.length) {
      return response.status(409).json({ error: { code: "PAYROLL_BLOCKED", message: "Resolve payroll blockers before requesting a correction.", details: preview.calculation.blockers } });
    }
    const candidate = buildRecordData(preview, actor, record.month);
    const correction = await PayrollCorrection.create({
      record: record._id,
      employee: record.employee,
      month: record.month,
      reason: input.data.reason,
      candidate,
      requestedBy: actor.employeeId,
    });
    await audit(request, actor, "payroll.correction.request", "payroll-correction", String(correction._id), {
      payrollRecordId: String(record._id), reason: input.data.reason,
    });
    response.status(201).json({ data: correction });
  });

  router.post("/payroll/corrections/:correctionId/resolve", requirePayrollPermission("payroll.correct"), async (request, response) => {
    const input = z.strictObject({
      decision: z.enum(["approve", "reject"]),
      note: z.string().trim().max(1000).default(""),
    }).safeParse(request.body);
    if (!input.success || !isObjectIdOrHexString(String(request.params.correctionId))) return response.status(400).json(invalid);
    const actor = response.locals.employee as EmployeeRow;
    const correction = await PayrollCorrection.findOne({ _id: request.params.correctionId, status: "pending" });
    if (!correction) return conflict(response);
    const original = await recordInScope(actor, String(correction.record));
    if (!original) return response.sendStatus(404);
    let resultingRecord;
    if (input.data.decision === "approve") {
      const candidate = correction.candidate as Record<string, unknown>;
      const revisionNumber = await PayrollRecord.countDocuments({ employee: correction.employee, month: correction.month }) + 1;
      resultingRecord = await PayrollRecord.create({
        ...candidate,
        employee: correction.employee,
        employeeId: original.employeeId,
        month: correction.month,
        revisionNumber,
        previousRecord: original._id,
        status: "draft",
      });
    }
    correction.status = input.data.decision === "approve" ? "approved" : "rejected";
    correction.decidedBy = actor.employeeId;
    correction.decidedAt = new Date();
    correction.decisionNote = input.data.note;
    correction.resultingRecord = resultingRecord?._id;
    await correction.save();
    await audit(request, actor, `payroll.correction.${input.data.decision}`, "payroll-correction", String(correction._id), {
      payrollRecordId: String(original._id), resultingRecordId: resultingRecord ? String(resultingRecord._id) : undefined,
    });
    response.json({ data: { correction, resultingRecord } });
  });

  router.get("/payroll/corrections", requireAnyPayrollPermission("payroll.audit", "payroll.correct"), async (request, response) => {
    const status = z.enum(["pending", "approved", "rejected"]).optional().safeParse(request.query.status);
    if (!status.success) return response.status(400).json(invalid);
    const actor = response.locals.employee as EmployeeRow;
    const rows = await PayrollCorrection.find(status.data ? { status: status.data } : {})
      .sort({ createdAt: -1 }).limit(200).lean();
    const visible: typeof rows = [];
    for (const row of rows) {
      if (await recordInScope(actor, String(row.record))) visible.push(row);
    }
    response.json({ data: visible });
  });

  router.post("/payroll/overtime", requirePayrollPermission("payroll.overtime.manage"), async (request, response) => {
    const input = z.strictObject({
      employeeId: z.string().trim().min(1).max(80),
      date: dateSchema,
      minutes: z.number().int().min(1).max(1440),
      reason: z.string().trim().min(1).max(500),
    }).safeParse(request.body);
    if (!input.success) return response.status(400).json(invalid);
    const actor = response.locals.employee as EmployeeRow;
    const employee = await scopedEmployee(actor, input.data.employeeId);
    if (!employee) return response.status(404).json({ error: { code: "EMPLOYEE_NOT_FOUND", message: "Employee not found in your access scope." } });
    const row = await PayrollOvertime.create({
      employee: employee._id,
      employeeId: employee.employeeId,
      date: input.data.date,
      minutes: input.data.minutes,
      reason: input.data.reason,
      requestedBy: actor.employeeId,
    });
    await audit(request, actor, "payroll.overtime.request", "payroll-overtime", String(row._id), {
      employeeId: employee.employeeId, date: row.date, minutes: row.minutes,
    });
    response.status(201).json({ data: row });
  });

  router.get("/payroll/overtime", requireAnyPayrollPermission("payroll.view", "payroll.overtime.manage"), async (request, response) => {
    const query = z.strictObject({ month: periodSchema, status: z.enum(["pending", "approved", "rejected"]).optional() })
      .safeParse(request.query);
    if (!query.success) return response.status(400).json(invalid);
    const actor = response.locals.employee as EmployeeRow;
    const access = await workforceAccess(actor);
    const people = await Employee.find(scopedEmployees(actor, access.scope)).select("_id").lean();
    const { first, last } = periodBounds(query.data.month);
    const rows = await PayrollOvertime.find({
      employee: { $in: people.map((item) => item._id) },
      date: { $gte: first, $lte: last },
      ...(query.data.status ? { status: query.data.status } : {}),
    }).sort({ date: -1, employeeId: 1 }).limit(500).lean();
    response.json({ data: rows });
  });

  router.post("/payroll/overtime/:overtimeId/decision", requirePayrollPermission("payroll.overtime.manage"), async (request, response) => {
    const input = z.strictObject({
      decision: z.enum(["approve", "reject"]),
      note: z.string().trim().max(500).default(""),
    }).safeParse(request.body);
    const overtimeId = String(request.params.overtimeId);
    if (!input.success || !isObjectIdOrHexString(overtimeId)) return response.status(400).json(invalid);
    const actor = response.locals.employee as EmployeeRow;
    const row = await PayrollOvertime.findOne({ _id: overtimeId, status: "pending" });
    if (!row) return conflict(response);
    const employee = await scopedEmployee(actor, row.employeeId);
    if (!employee) return response.sendStatus(404);
    row.status = input.data.decision === "approve" ? "approved" : "rejected";
    row.decidedBy = actor.employeeId;
    row.decidedAt = new Date();
    row.decisionNote = input.data.note;
    await row.save();
    await audit(request, actor, `payroll.overtime.${input.data.decision}`, "payroll-overtime", String(row._id), {
      employeeId: row.employeeId, date: row.date, minutes: row.minutes,
    });
    response.json({ data: row });
  });

  router.get("/payroll/audit", requirePayrollPermission("payroll.audit"), async (request, response) => {
    const query = z.strictObject({ month: periodSchema.optional(), page: z.coerce.number().int().min(1).max(10000).default(1) })
      .safeParse(request.query);
    if (!query.success) return response.status(400).json(invalid);
    const filter: Record<string, unknown> = {};
    if (query.data.month) {
      const { first, last } = periodBounds(query.data.month);
      filter.createdAt = {
        $gte: new Date(`${first}T00:00:00+05:30`),
        $lt: new Date(Date.parse(`${last}T00:00:00+05:30`) + 86_400_000),
      };
    }
    const actor = response.locals.employee as EmployeeRow;
    const access = await workforceAccess(actor);
    if (actor.role !== "super-admin" && access.scope !== "organization") filter.actorId = actor.employeeId;
    const rows = await PayrollAuditLog.find(filter).sort({ createdAt: -1 })
      .skip((query.data.page - 1) * 50).limit(51).lean();
    response.json({ data: { rows: rows.slice(0, 50), page: query.data.page, hasNext: rows.length > 50 } });
  });

  router.get("/payroll/:recordId/print-data", requirePayrollPermission("payroll.view"), async (request, response) => {
    const actor = response.locals.employee as EmployeeRow;
    const record = await recordInScope(actor, String(request.params.recordId));
    if (!record || !["paid", "published"].includes(record.status)) return response.sendStatus(404);
    const payments = await PaymentRecord.find({ record: record._id }).sort({ createdAt: 1 }).lean();
    response.json({ data: { ...record.toObject(), payments } });
  });

  router.get("/payslips/me", async (_request, response) => {
    const employee = response.locals.employee as EmployeeRow;
    const [records, legacy] = await Promise.all([
      PayrollRecord.find({ employee: employee._id, status: "published" }).sort({ month: -1, revisionNumber: -1 }).lean(),
      Payslip.find({ employee: employee._id, issuedAt: { $ne: null } }).sort({ month: -1 }).lean(),
    ]);
    const latest = new Map<string, Record<string, unknown>>();
    for (const record of records) if (!latest.has(record.month)) latest.set(record.month, record);
    for (const row of legacy) {
      if (latest.has(row.month)) continue;
      latest.set(row.month, {
        _id: row._id,
        month: row.month,
        status: "published",
        publishedAt: row.issuedAt,
        companySnapshot: defaultCompany,
        employeeSnapshot: {
          employeeId: row.employeeId, name: row.name, department: row.department, team: row.team,
          designation: "", joiningDate: "", employmentType: "",
        },
        attendanceSnapshot: {},
        leaveSnapshot: [],
        earnings: [
          { code: "basic", label: "Basic pay", amountPaise: row.basic },
          { code: "allowances", label: "Allowances", amountPaise: row.allowances },
          { code: "bonus", label: "Bonus", amountPaise: row.bonus },
        ],
        deductions: [{ code: "deductions", label: "Deductions", amountPaise: row.deductions, statutory: false }],
        grossPaise: row.gross,
        deductionsPaise: row.deductions,
        netPaise: row.net,
        netAmountWords: amountWords(row.net),
        payments: [],
      });
    }
    response.json({ data: [...latest.values()] });
  });
}
