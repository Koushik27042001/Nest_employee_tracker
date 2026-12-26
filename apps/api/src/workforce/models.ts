import { model, Schema } from "mongoose";
import type { SchemaDefinition } from "mongoose";

const employeeSchema = new Schema({
  employeeId: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  initialPasswordNonce: { type: String, select: false },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ["employee", "super-admin"], default: "employee", immutable: true },
  workforceRole: { type: String },
  active: { type: Boolean, required: true, default: true },
  archived: Boolean,
  suspended: Boolean,
  authVersion: { type: Number, required: true, default: 0 },
  department: { type: String, required: true },
  team: { type: String, required: true },
  designation: String,
  reportingManager: String,
  createdBy: String,
  projects: { type: [String], default: [] },
  dateOfBirth: { type: String, select: false },
  joiningDate: String,
  employmentType: String,
  workMode: String,
  personalEmail: String,
  mobile: String,
  emergencyContact: {
    name: String,
    phone: String,
  },
  profilePhoto: { type: Buffer, select: false },
  profilePhotoCloud: {
    type: new Schema({ assetId: { type: String, required: true }, publicId: { type: String, required: true } }, { _id: false }), select: false,
  },
  profilePhotoUpdatedAt: Date,
  mfaEnabled: { type: Boolean, default: false },
  mfaSecret: { type: String, select: false },
  activationRequired: { type: Boolean, default: false },
  shift: {
    name: { type: String, required: true },
    start: { type: String, required: true },
    end: { type: String, required: true },
  },
}, { timestamps: true });
employeeSchema.index({ role: 1 }, { unique: true, partialFilterExpression: { role: "super-admin" } });

const breakSchema = new Schema({
  category: { type: String, required: true },
  startedAt: { type: Date, required: true },
  endedAt: { type: Date, default: null },
}, { _id: false });

const attendanceSchema = new Schema({
  employee: { type: Schema.Types.ObjectId, required: true, ref: "Employee" },
  businessDate: { type: String, required: true },
  checkedInAt: { type: Date, required: true },
  checkedOutAt: { type: Date, default: null },
  earlyExitReason: { type: String, trim: true, maxlength: 300 },
  status: { type: String, enum: ["working", "on-break", "checked-out"], required: true },
  breaks: { type: [breakSchema], default: [] },
}, { timestamps: true });
attendanceSchema.index({ businessDate: -1, checkedInAt: -1 });
attendanceSchema.index({ employee: 1, businessDate: -1 }, { unique: true });
attendanceSchema.index({ employee: 1, checkedOutAt: 1 }, {
  unique: true,
  partialFilterExpression: { checkedOutAt: null },
});

export const Employee = model("Employee", employeeSchema);
export const Attendance = model("AttendanceRecord", attendanceSchema);

const auditSchema = new Schema({
  actorId: { type: String, required: true },
  action: { type: String, required: true, index: true },
  resourceType: { type: String, required: true, index: true },
  resourceId: { type: String },
  scope: { type: String },
  details: { type: Schema.Types.Mixed, default: {} },
  ip: String,
  userAgent: String,
}, { timestamps: true });
auditSchema.index({ createdAt: -1 });
auditSchema.index({ actorId: 1, action: 1, resourceType: 1, resourceId: 1 });
export const AuditLog = model("AuditLog", auditSchema);

const tokenSchema = new Schema({
  employee: { type: Schema.Types.ObjectId, required: true, ref: "Employee", index: true },
  digest: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
}, { timestamps: true });
tokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const PasswordResetToken = model("PasswordResetToken", tokenSchema);
export const AccountActivationToken = model("AccountActivationToken", tokenSchema);

const correctionSchema = new Schema({
  attendance: { type: Schema.Types.ObjectId, required: true, ref: "AttendanceRecord", index: true },
  employee: { type: Schema.Types.ObjectId, required: true, ref: "Employee", index: true },
  requestedBy: { type: Schema.Types.ObjectId, required: true, ref: "Employee" },
  requestedCheckedInAt: Date,
  requestedCheckedOutAt: Date,
  reason: { type: String, required: true, maxlength: 1000 },
  status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending", index: true },
  decisionBy: { type: Schema.Types.ObjectId, ref: "Employee" },
  decidedAt: Date,
  decisionNote: String,
}, { timestamps: true });
export const AttendanceCorrection = model("AttendanceCorrection", correctionSchema);

const resourceSchema = (nameFields: string[] = []): SchemaDefinition => {
  const fields: SchemaDefinition = {
    name: { type: String, required: true },
    description: { type: String, default: "" },
    active: { type: Boolean, default: true },
  };
  for (const field of nameFields) fields[field] = { type: String };
  return fields;
};
export const Department = model("Department", new Schema(resourceSchema(["code", "headEmployeeId"]), { timestamps: true }));
export const Team = model("Team", new Schema(resourceSchema(["department", "leaderEmployeeId"]), { timestamps: true }));
export const Project = model("Project", new Schema(resourceSchema(["department", "managerEmployeeId"]), { timestamps: true }));
export const Campaign = model("Campaign", new Schema(resourceSchema(["project", "managerEmployeeId"]), { timestamps: true }));

const shiftSchema = new Schema({
  name: { type: String, required: true },
  start: { type: String, required: true },
  end: { type: String, required: true },
  breakPolicy: { type: Schema.Types.Mixed, default: {} },
  holidayCalendar: { type: [String], default: [] },
  active: { type: Boolean, default: true },
}, { timestamps: true });
export const Shift = model("Shift", shiftSchema);
export const ShiftAssignment = model("ShiftAssignment", new Schema({
  employee: { type: Schema.Types.ObjectId, required: true, ref: "Employee", index: true },
  shift: { type: Schema.Types.ObjectId, required: true, ref: "Shift" },
  effectiveFrom: { type: String, required: true },
  effectiveTo: String,
}, { timestamps: true }));

export const Holiday = model("Holiday", new Schema({
  date: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  holidayCalendar: { type: String, default: "default" },
  active: { type: Boolean, default: true },
}, { timestamps: true }));

const leaveBalanceSchema = new Schema({
  employee: { type: Schema.Types.ObjectId, required: true, ref: "Employee", index: true },
  leaveType: { type: String, required: true },
  period: { type: String, required: true },
  balance: { type: Number, required: true, min: 0, default: 0 },
  openingBalance: { type: Number, min: 0, default: 0 },
  accrued: { type: Number, min: 0, default: 0 },
  approvedUsed: { type: Number, min: 0, default: 0 },
  pending: { type: Number, min: 0, default: 0 },
  carryForward: { type: Number, min: 0, default: 0 },
  expired: { type: Number, min: 0, default: 0 },
}, { timestamps: true });
leaveBalanceSchema.index({ employee: 1, leaveType: 1, period: 1 }, { unique: true });
export const LeaveBalance = model("LeaveBalance", leaveBalanceSchema);
const attachmentFields = {
  attachment: { type: new Schema({ name: { type: String, required: true }, size: { type: Number, required: true } }, { _id: false }) },
  attachmentCloud: {
    type: new Schema({ assetId: { type: String, required: true }, publicId: { type: String, required: true } }, { _id: false }), select: false,
  },
};

export const LeaveRequest = model("LeaveRequest", new Schema({
  ...attachmentFields,
  employee: { type: Schema.Types.ObjectId, required: true, ref: "Employee", index: true },
  assignedTeamLeader: { type: Schema.Types.ObjectId, ref: "Employee", index: true },
  assignedRegionalManager: { type: Schema.Types.ObjectId, ref: "Employee", index: true },
  leaveType: { type: String, required: true },
  startDate: { type: String, required: true },
  endDate: { type: String, required: true },
  reason: { type: String, required: true, maxlength: 2000 },
  status: { type: String, enum: ["pending", "pending-tl", "pending-rm", "approved", "rejected", "cancelled"], default: "pending", index: true },
  history: { type: [new Schema({
    action: { type: String, required: true },
    actor: { type: Schema.Types.ObjectId, required: true, ref: "Employee" },
    note: String,
    at: { type: Date, default: Date.now },
  }, { _id: false })], default: [] },
}, { timestamps: true }));
LeaveRequest.schema.index({ assignedTeamLeader: 1, status: 1, createdAt: -1 });
LeaveRequest.schema.index({ assignedRegionalManager: 1, status: 1, createdAt: -1 });
export const LeavePolicy = model("LeavePolicy", new Schema({
  name: { type: String, required: true, unique: true },
  annualAllowance: { type: Number, required: true, min: 0 },
  carryForward: { type: Boolean, default: false },
  paid: { type: Boolean, default: true },
  accrualFrequency: { type: String, enum: ["annual", "monthly"], default: "annual" },
  active: { type: Boolean, default: true },
}, { timestamps: true }));

export const SupportTicket = model("SupportTicket", new Schema({
  ...attachmentFields,
  title: { type: String, required: true },
  description: { type: String, required: true },
  category: { type: String, default: "General" },
  owner: { type: Schema.Types.ObjectId, required: true, ref: "Employee", index: true },
  assignee: { type: Schema.Types.ObjectId, ref: "Employee", index: true },
  department: String,
  confidential: { type: Boolean, default: false },
  status: { type: String, enum: ["open", "in-progress", "resolved", "reopened", "closed"], default: "open", index: true },
  messages: { type: [new Schema({
    author: { type: Schema.Types.ObjectId, required: true, ref: "Employee" },
    body: { type: String, required: true, maxlength: 5000 },
    createdAt: { type: Date, default: Date.now },
  }, { _id: true })], default: [] },
}, { timestamps: true }));

export const Notification = model("Notification", new Schema({
  recipient: { type: Schema.Types.ObjectId, required: true, ref: "Employee", index: true },
  title: { type: String, required: true },
  body: { type: String, required: true },
  type: { type: String, default: "info" },
  readAt: { type: Date, default: null },
}, { timestamps: true }));
Notification.schema.index({ recipient: 1, createdAt: -1 });

export const Announcement = model("Announcement", new Schema({
  title: { type: String, required: true },
  body: { type: String, required: true },
  audience: { type: [String], default: ["organization"] },
  startsAt: { type: Date, default: Date.now },
  endsAt: Date,
  active: { type: Boolean, default: true },
  createdBy: { type: Schema.Types.ObjectId, required: true, ref: "Employee" },
}, { timestamps: true }));

export const CollectionRecord = model("CollectionRecord", new Schema({
  project: String,
  campaign: String,
  assignee: { type: Schema.Types.ObjectId, ref: "Employee", index: true },
  accountReference: { type: String, required: true },
  amount: { type: Number, min: 0 },
  status: { type: String, enum: ["new", "in-progress", "promised", "paid", "closed"], default: "new", index: true },
  notes: { type: String, maxlength: 5000 },
}, { timestamps: true }));

export const SystemSetting = model("SystemSetting", new Schema({
  key: { type: String, required: true, unique: true },
  value: { type: Schema.Types.Mixed, required: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: "Employee" },
}, { timestamps: true }));

const jwtRevocationSchema = new Schema({
  _id: { type: String, required: true },
  expiresAt: { type: Date, required: true },
}, { versionKey: false });
jwtRevocationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const JwtRevocation = model("JwtRevocation", jwtRevocationSchema);
