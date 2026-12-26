import type { RequestHandler, Router } from "express";
import { createHmac, randomBytes } from "node:crypto";
import bcrypt from "bcrypt";
import { model, Schema } from "mongoose";
import { birthDate, upcomingBirthdays } from "./birthdays.ts";
import { attendanceTotals, businessDate } from "./time.ts";
import { z } from "zod";
import { Attendance, AuditLog, Employee } from "./models.ts";

const scopes = ["self", "team", "department", "project", "organization"] as const;
const permissionActions = {
  website: ["manage"],
  employee: ["view", "create", "update", "delete", "assign", "export", "manage"],
  role: ["view", "create", "update", "delete", "assign", "manage"],
  attendance: ["view", "create", "update", "delete", "approve", "reject", "export", "manage"],
  break: ["view", "create", "update", "delete", "export", "manage"],
  department: ["view", "create", "update", "delete", "assign", "manage"],
  team: ["view", "create", "update", "delete", "assign", "manage"],
  project: ["view", "create", "update", "delete", "assign", "manage"],
  campaign: ["view", "create", "update", "delete", "assign", "manage"],
  shift: ["view", "create", "update", "delete", "assign", "manage"],
  leave: ["view", "create", "update", "delete", "approve", "reject", "export", "manage"],
  ticket: ["view", "create", "update", "delete", "approve", "reject", "assign", "export", "manage"],
  report: ["view", "export"],
  audit: ["view", "export"],
  settings: ["manage"],
  payroll: ["view", "structure.manage", "prepare", "approve", "pay", "publish", "settings", "audit", "correct", "overtime.manage", "export"],
  collection: ["view", "create", "update", "delete", "assign", "export", "manage"],
} as const;
const permissionKeys = Object.entries(permissionActions)
  .flatMap(([module, actions]) => actions.map((action) => `${module}.${action}`));
const adminPermissions = permissionKeys.filter(key => !/^(attendance|break)\./u.test(key));
const permissions = {
  "super-admin": adminPermissions,
  hr: [
    "employee.view", "employee.create", "employee.update", "employee.assign",
    "attendance.view", "attendance.update", "attendance.approve",
    "leave.view", "leave.approve", "leave.reject",
    "ticket.view", "ticket.update", "ticket.assign",
    "report.view", "report.export", "audit.view",
    "payroll.view", "payroll.structure.manage", "payroll.prepare",
  ],
  admin: [
    "payroll.view", "payroll.structure.manage", "payroll.prepare",
    "employee.view", "employee.create", "employee.update", "employee.assign",
    "department.view", "department.manage", "team.view", "team.manage",
    "project.view", "project.manage", "campaign.view", "campaign.manage",
    "shift.view", "shift.manage", "attendance.view", "ticket.view", "ticket.manage",
    "report.view", "report.export",
  ],
  "operations-head": [
    "employee.view", "attendance.view", "shift.view", "team.view", "project.view",
    "report.view", "report.export",
  ],
  "floor-admin": ["employee.view", "attendance.view"],
  am: ["employee.view", "attendance.view", "leave.view", "ticket.view"],
  "team-leader": [
    "employee.view", "employee.create", "attendance.view", "leave.view", "leave.approve", "leave.reject",
  ],
  rm: ["employee.view", "attendance.view", "leave.view", "leave.approve", "leave.reject"],
  collections: ["collection.view", "collection.manage", "report.view"],
  tech: [],
  "calling-agent": [
    "attendance.view", "attendance.create", "attendance.update",
    "break.view", "break.create", "break.update", "leave.create", "ticket.create", "ticket.update",
  ],
} as const satisfies Record<string, readonly string[]>;
const roleInput = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(400),
  category: z.enum(["management", "agent"]),
  scope: z.enum(scopes),
  permissions: z.array(z.enum(permissionKeys as [string, ...string[]])).max(permissionKeys.length).default([]),
}).strict();
const timeOfDay = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u);
const employeeAccountInput = z.object({
  employeeId: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{0,79}$/u),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  roleKey: z.string().min(1).max(80),
  department: z.string().trim().min(1).max(120),
  team: z.string().trim().min(1).max(120),
  dateOfBirth: birthDate.optional(),
  reportingManager: z.string().trim().max(80).nullable().optional(),
  shift: z.object({
    name: z.string().trim().min(1).max(120),
    start: timeOfDay,
    end: timeOfDay,
  }).strict().refine(({ start, end }) => start !== end),
}).strict();
const templates = [
  { key: "super-admin", name: "Super Admin", category: "management", scope: "organization" },
  { key: "hr", name: "HR", category: "management", scope: "organization" },
  { key: "admin", name: "Admin", category: "management", scope: "organization" },
  { key: "operations-head", name: "Operations Head", category: "management", scope: "department" },
  { key: "floor-admin", name: "Floor Admin", category: "management", scope: "team" },
  { key: "am", name: "AM (Assistant Manager)", category: "management", scope: "department" },
  { key: "team-leader", name: "Team Leader", category: "management", scope: "team" },
  { key: "rm", name: "RM (Reporting Manager)", category: "management", scope: "team" },
  { key: "collections", name: "Collection Department", category: "management", scope: "department" },
  { key: "tech", name: "Tech", category: "management", scope: "department" },
  { key: "calling-agent", name: "Calling Agent", category: "agent", scope: "self" },
] as const;

const requireSuperAdmin: RequestHandler = (_request, response, next) => {
  if (response.locals.employee.role === "super-admin") return next();
  response.status(403).json({ error: { code: "FORBIDDEN", message: "Super Admin access is required." } });
};
const roleSchema = new Schema({
  key: { type: String, unique: true, required: true },
  name: { type: String, required: true },
  description: { type: String, default: "" },
  category: { type: String, enum: ["management", "agent"], required: true },
  scope: { type: String, enum: scopes, required: true },
  permissions: { type: [String], default: [] },
  status: { type: String, enum: ["active", "inactive"], default: "active", required: true },
  createdBy: { type: String, required: true },
}, { timestamps: true });
export const WorkforceRole = model("WorkforceRole", roleSchema);

export async function workforceAccess(employee: InstanceType<typeof Employee>) {
  const key = employee.role === "super-admin" ? "super-admin" : employee.workforceRole ?? "calling-agent";
  const template = templates.find((item) => item.key === key);
  const customRole = template ? null : await WorkforceRole.findOne({ key }).lean();
  const role = template ?? customRole;
  const active = !customRole || customRole.status === "active";
  const granted = new Set<string>(active ? customRole?.permissions ?? permissions[key as keyof typeof permissions] ?? [] : []);
  if (active && role?.category === "management") granted.add("leave.create");
  return {
    personalAttendance: key !== "super-admin" && active && (role?.category === "management" || role?.scope === "self"),
    roleKey: role?.key ?? "calling-agent",
    roleName: role?.name ?? "Calling Agent",
    roleCategory: role?.category ?? "agent",
    scope: role?.scope ?? "self",
    permissions: [...granted],
  };
}

function isDuplicate(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

type WorkforceAccess = Awaited<ReturnType<typeof workforceAccess>>;

export function canProvisionAccounts(actor: InstanceType<typeof Employee>, access: WorkforceAccess) {
  return actor.role === "super-admin" || (access.permissions.includes("employee.create") &&
    (access.roleKey === "team-leader" || (access.scope === "organization" && access.permissions.includes("employee.assign"))));
}

function requirePermission(permission: string): RequestHandler {
  return async (_request, response, next) => {
    const actor: InstanceType<typeof Employee> = response.locals.employee;
    const access = await workforceAccess(actor);
    if (actor.role === "super-admin" || access.permissions.includes(permission)) {
      response.locals.workforceAccess = access;
      return next();
    }
    response.status(403).json({ error: { code: "FORBIDDEN", message: "You do not have permission to perform this action." } });
  };
}

export function scopedEmployees(actor: InstanceType<typeof Employee>, scope: string) {
  const visible = { archived: { $ne: true }, role: { $ne: "super-admin" as const } };
  if (scope === "organization") return visible;
  if (scope === "department") return { ...visible, department: actor.department };
  if (scope === "team") return { ...visible, department: actor.department, team: actor.team };
  if (scope === "project") return { ...visible, projects: { $in: actor.projects ?? [] } };
  return { _id: actor._id, archived: visible.archived };
}

export function employeeTextSearch(value: string) {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const expression = { $regex: escaped, $options: "i" };
  return { $or: ["employeeId", "name", "email", "department", "team", "designation"]
    .map((field) => ({ [field]: expression })) };
}

// Team Leaders and RMs can read attendance for agents in their assigned reporting scope.
async function reportingTeamLeaders(actor: InstanceType<typeof Employee>) {
  if (actor.role === "super-admin" || actor.workforceRole !== "rm") return [];
  const leaders = await Employee.find({
    role: "employee", workforceRole: "team-leader",
    $or: [
      { reportingManager: actor.employeeId },
      { department: actor.department, team: actor.team },
    ],
  }).select("employeeId name department team active archived").lean();
  if (!leaders.length) return leaders.map(leader => ({ ...leader, createdEmployeeIds: [] as string[] }));
  const created = await AuditLog.find({
    actorId: { $in: leaders.map(leader => leader.employeeId) },
    action: "employee.create",
    resourceType: "employee",
  }).select("actorId resourceId").lean();
  const createdByLeader = new Map<string, Set<string>>();
  for (const entry of created) {
    if (!entry.resourceId) continue;
    const employeeIds = createdByLeader.get(entry.actorId) ?? new Set<string>();
    employeeIds.add(entry.resourceId.toUpperCase());
    createdByLeader.set(entry.actorId, employeeIds);
  }
  return leaders.map(leader => ({
    ...leader,
    createdEmployeeIds: [...(createdByLeader.get(leader.employeeId) ?? [])],
  }));
}

export async function rosterEmployees(actor: InstanceType<typeof Employee>, scope: string) {
  if (actor.role === "super-admin") return scopedEmployees(actor, scope);
  if (actor.workforceRole === "team-leader") {
    const agents = await WorkforceRole.distinct("key", { category: "agent" });
    return {
      archived: { $ne: true }, role: "employee" as const, team: actor.team,
      $or: [{ department: actor.department }, { reportingManager: actor.employeeId }],
      workforceRole: { $in: ["calling-agent", ...agents, null] },
    };
  }
  if (actor.workforceRole === "rm") {
    const [agents, leaders] = await Promise.all([
      WorkforceRole.distinct("key", { category: "agent" }),
      reportingTeamLeaders(actor),
    ]);
    const leaderIds = leaders.map(({ employeeId }) => employeeId);
    const createdEmployeeIds = leaders.flatMap(({ createdEmployeeIds }) => createdEmployeeIds);
    return {
      archived: { $ne: true }, role: "employee" as const,
      $or: [
        { department: actor.department, team: actor.team },
        { reportingManager: actor.employeeId },
        { reportingManager: { $in: leaderIds } },
        { createdBy: { $in: leaderIds }, reportingManager: { $in: [null, ""] } },
        ...(createdEmployeeIds.length ? [{
          employeeId: { $in: createdEmployeeIds }, reportingManager: { $in: [null, ""] },
        }] : []),
      ],
      workforceRole: { $in: ["calling-agent", ...agents, null] },
    };
  }
  return scopedEmployees(actor, scope);
}

export function scopeAllowsDelegation(actorScope: string, targetScope: string) {
  if (actorScope === "organization") return true;
  if (actorScope === "department") return ["self", "team", "department"].includes(targetScope);
  if (actorScope === "team") return ["self", "team"].includes(targetScope);
  if (actorScope === "project") return ["self", "project"].includes(targetScope);
  return targetScope === "self";
}

const selfScopedPermissions = new Set([
  "attendance.create", "attendance.update", "break.view", "break.create", "break.update",
  "leave.create", "ticket.create", "ticket.update",
]);

export function mayDelegateRole(
  actor: { scope: string; permissions: string[] },
  target: { scope: string; permissions: string[] },
) {
  return scopeAllowsDelegation(actor.scope, target.scope) &&
    target.permissions.every((permission) => actor.permissions.includes(permission) ||
      (target.scope === "self" && selfScopedPermissions.has(permission)));
}

export async function assignableRole(key: string) {
  if (key === "super-admin") return null;
  const template = templates.find((role) => role.key === key);
  if (template) return { ...template, permissions: [...permissions[template.key]] };
  return WorkforceRole.findOne({ key, status: "active" }).lean();
}

export async function activeManagementRoleKeys() {
  const builtIn = templates.filter((role) => role.category === "management").map((role) => role.key);
  const custom = await WorkforceRole.distinct("key", { category: "management", status: "active" });
  return [...new Set([...builtIn, ...custom])];
}

export function accountManager(actor: InstanceType<typeof Employee>, access: WorkforceAccess, requested?: string | null) {
  if (access.roleKey === "team-leader") {
    if (requested && requested.toUpperCase() !== actor.employeeId) return { valid: false as const };
    return { valid: true as const, employeeId: actor.employeeId };
  }
  return resolveReportingManager(actor, access.scope, requested);
}

export async function resolveReportingManager(
  actor: InstanceType<typeof Employee>, scope: string, value: string | null | undefined, targetEmployeeId?: string,
) {
  const employeeId = value?.trim().toUpperCase();
  if (!employeeId) return { valid: true as const, employeeId: null };
  const manager = await Employee.findOne({
    ...scopedEmployees(actor, scope), employeeId, active: true, role: "employee",
  }).select("employeeId workforceRole");
  if (!manager || manager.employeeId === targetEmployeeId) return { valid: false as const };
  const access = await workforceAccess(manager);
  if (access.roleCategory !== "management" || !await assignableRole(access.roleKey)) {
    return { valid: false as const };
  }
  return { valid: true as const, employeeId: manager.employeeId };
}

// A per-account nonce is removed atomically with any replacement of the bcrypt hash.
function initialPassword(secret: string, employeeId: string, nonce: string) {
  return createHmac("sha256", secret).update(JSON.stringify(["nest.initial-password.v1", employeeId, nonce])).digest("base64url");
}

export async function provisionEmployee(
  account: Omit<z.infer<typeof employeeAccountInput>, "roleKey"> & { createdBy?: string },
  roleKey: string,
  secret?: string,
) {
  const initialPasswordNonce = secret ? randomBytes(32).toString("hex") : undefined;
  const password = secret && initialPasswordNonce
    ? initialPassword(secret, account.employeeId, initialPasswordNonce)
    : randomBytes(24).toString("base64url");
  const passwordHash = await bcrypt.hash(password, 12);
  const employee = await Employee.create({ ...account, passwordHash, initialPasswordNonce, workforceRole: roleKey });
  return { employeeId: employee.employeeId, email: employee.email, password };
}

export function mountManagementRoutes(router: Router, secret?: string) {
  router.post("/admin/employees/:employeeId/access", requireSuperAdmin, async (request, response) => {
    const input = z.object({ action: z.enum(["suspend", "reactivate", "delete"]) }).strict().safeParse(request.body);
    if (!input.success) return response.status(400).json({
      error: { code: "INVALID_ACTION", message: "Choose a valid account action." },
    });
    const { action } = input.data;
    const employeeId = String(request.params.employeeId).trim().toUpperCase();
    const actorId = response.locals.employee.employeeId;
    if (employeeId === actorId.toUpperCase()) return response.status(403).json({
      error: { code: "FORBIDDEN", message: "You cannot change your own access." },
    });
    const target = { employeeId, role: "employee" as const, archived: { $ne: true } };
    const person = await Employee.findOne(target).select("_id authVersion").lean();
    if (!person) return response.status(404).json({
      error: { code: "EMPLOYEE_NOT_FOUND", message: "Employee account not found." },
    });
    if (action === "delete" && await Employee.exists({ reportingManager: employeeId, archived: { $ne: true } })) {
      return response.status(409).json({ error: {
        code: "HAS_REPORTS", message: "Reassign this employee’s direct reports before deleting their account.",
      } });
    }
    if (action !== "reactivate" && await Attendance.exists({ employee: person._id, checkedOutAt: null })) {
      return response.status(409).json({ error: {
        code: "SHIFT_OPEN", message: "This employee must check out before you suspend or delete the account.",
      } });
    }
    const state = action === "delete" ? {} : {
      active: action === "suspend", activationRequired: { $ne: true },
      ...(action === "reactivate" && { suspended: true }),
    };
    const result = await Employee.updateOne({ ...target, ...state, _id: person._id, authVersion: person.authVersion }, {
      $set: action === "delete" ? { active: false, archived: true, suspended: false, activationRequired: false }
        : { active: action === "reactivate", suspended: action === "suspend" },
      ...(action === "delete" && { $unset: { initialPasswordNonce: 1 } }),
      $inc: { authVersion: 1 },
    });
    if (!result.modifiedCount) return response.status(409).json({
      error: { code: "ACCOUNT_CHANGED", message: "Account status changed. Refresh the directory and try again." },
    });
    await AuditLog.create({ actorId, action: "employee." + action, resourceType: "employee", resourceId: employeeId });
    response.sendStatus(204);
  });

  const pending = { active: true, role: "employee" as const, initialPasswordNonce: { $exists: true } };
  router.get("/admin/initial-password/:id", requireSuperAdmin, async (request, response) => {
    const employeeId = String(request.params.id).trim().toUpperCase();
    const available = Boolean(secret && await Employee.exists({ ...pending, employeeId }));
    response.json({ data: { available } });
  });
  router.post("/admin/initial-password/:id", requireSuperAdmin, async (request, response) => {
    const employeeId = String(request.params.id).trim().toUpperCase();
    const employee = await Employee.findOne({ ...pending, employeeId }).select("+initialPasswordNonce +passwordHash");
    const nonce = employee?.initialPasswordNonce;
    const unavailable = { data: { available: false } };
    if (!employee || !secret || !nonce) return response.json(unavailable);
    const password = initialPassword(secret, employeeId, nonce);
    if (!await bcrypt.compare(password, employee.passwordHash)) return response.json(unavailable);
    await AuditLog.create({ actorId: response.locals.employee.employeeId, action: "employee.initial-password.view",
      resourceType: "employee", resourceId: employeeId });
    if (!await Employee.exists({ ...pending, _id: employee._id, initialPasswordNonce: nonce }))
      return response.json(unavailable);
    response.json({ data: { available: true, employeeId, email: employee.email, password } });
  });
  router.put("/employees/:employeeId/date-of-birth", requirePermission("employee.create"), async (request, response) => {
    const actor: InstanceType<typeof Employee> = response.locals.employee;
    const access: WorkforceAccess = response.locals.workforceAccess;
    if (!canProvisionAccounts(actor, access)) {
      return response.status(403).json({ error: { code: "FORBIDDEN", message: "Employee account creation access required." } });
    }
    const input = z.object({ dateOfBirth: birthDate.nullable() }).strict().safeParse(request.body);
    if (!input.success) return response.status(400).json({
      error: { code: "INVALID_BIRTH_DATE", message: "Enter a valid date of birth that is not in the future." },
    });
    const employeeId = String(request.params.employeeId).trim().toUpperCase();
    const { dateOfBirth } = input.data;
    const result = await Employee.updateOne(
      { ...await rosterEmployees(actor, access.scope), employeeId },
      dateOfBirth ? { $set: { dateOfBirth } } : { $unset: { dateOfBirth: 1 } },
      { runValidators: true },
    );
    if (!result.matchedCount) return response.status(404).json({
      error: { code: "EMPLOYEE_NOT_FOUND", message: "Employee not found in your access scope." },
    });
    await AuditLog.create({ actorId: actor.employeeId, action: "employee.date-of-birth.update", resourceType: "employee", resourceId: employeeId });
    response.sendStatus(204);
  });
  router.get("/management/dashboard", requirePermission("attendance.view"), async (request, response) => {
    const actor: InstanceType<typeof Employee> = response.locals.employee;
    const access: WorkforceAccess = response.locals.workforceAccess;
    const range = z.object({ from: z.iso.date(), to: z.iso.date() }).safeParse(request.query);
    if (!range.success || range.data.from > range.data.to || Date.parse(range.data.to) - Date.parse(range.data.from) > 365 * 86400000) {
      return response.status(400).json({ error: { code: "INVALID_RANGE", message: "Select a date range of up to 366 days." } });
    }
    const { from, to } = range.data;
    const staff = await Employee.find(await rosterEmployees(actor, access.scope))
      .select("employeeId name department team active workforceRole +dateOfBirth").sort({ employeeId: 1 }).lean();
    const categories = new Map<string, "agent" | "management">(templates.map(role => [role.key, role.category]));
    const customKeys = [...new Set(staff.map(person => person.workforceRole || "calling-agent"))]
      .filter(key => !categories.has(key));
    if (customKeys.length) {
      const roles = await WorkforceRole.find({ key: { $in: customKeys } }).select("key category").lean();
      for (const role of roles) categories.set(role.key, role.category);
    }
    const ids = new Map(staff.map(person => [String(person._id), person.employeeId]));
    const now = new Date();
    const today = businessDate(now, { start: "00:00", end: "23:59" });
    const midnight = new Date(today + "T00:00:00+05:30");
    const records = await Attendance.find({
      employee: { $in: staff.map(person => person._id) },
      $or: [{ businessDate: { $gte: from, $lte: to } }, { checkedOutAt: { $gte: midnight } }, { checkedOutAt: null }],
    }).select("employee businessDate checkedInAt checkedOutAt status breaks").sort({ checkedInAt: -1 }).lean();
    const current = new Map<string, { status: "working" | "on-break"; since: Date; checkedInAt: Date; breakCategory?: string }>();
    const completed = new Set<string>();
    const rows = [];
    for (const record of records) {
      const id = ids.get(String(record.employee));
      if (!id) continue;
      if (!record.checkedOutAt) {
        const pause = record.breaks?.find(item => !item.endedAt);
        current.set(id, {
          status: pause || record.status === "on-break" ? "on-break" : "working",
          since: pause?.startedAt ?? record.checkedInAt,
          checkedInAt: record.checkedInAt,
          breakCategory: pause?.category,
        });
      } else if (record.checkedOutAt >= midnight && record.checkedOutAt <= now) completed.add(id);
      if (record.businessDate < from || record.businessDate > to) continue;
      const totals = attendanceTotals(record, now);
      rows.push({ id, date: record.businessDate, start: record.checkedInAt, end: record.checkedOutAt,
        status: record.status, net: totals.net, breaks: totals.breaks });
    }
    response.set("Cache-Control", "private, no-store").json({ data: {
      asOf: now, rows, birthdays: upcomingBirthdays(staff, today),
      people: staff.map(({ employeeId: id, name, department, team, active, workforceRole }) => ({
        id, name, department, team, active, category: categories.get(workforceRole || "calling-agent") ?? "unknown",
        current: current.has(id), live: current.get(id), completedToday: completed.has(id),
      })),
    } });
  });
  router.get("/management/workforce", requirePermission("employee.view"), async (request, response) => {
    const actor: InstanceType<typeof Employee> = response.locals.employee;
    const { scope }: WorkforceAccess = response.locals.workforceAccess;
    const page = z.coerce.number().int().min(1).max(100000).default(1).safeParse(request.query.page);
    if (!page.success) return response.status(400).json({ error: { code: "INVALID_PAGE", message: "Enter a valid page number." } });
    const employees = await Employee.aggregate<{
      employeeId: string; name: string; department: string; team: string; active: boolean; workforceRole?: string;
    }>([
      { $match: await rosterEmployees(actor, scope) },
      { $sort: { employeeId: 1 } },
      { $skip: (page.data - 1) * 50 },
      { $limit: 51 },
      { $project: { _id: 0, employeeId: 1, name: 1, department: 1, team: 1, active: 1, workforceRole: 1 } },
    ]);
    const rows = employees.slice(0, 50);
    response.json({ data: {
      hasNext: employees.length > 50,
      employees: rows,
    } });
  });

  router.get("/management/attendance/team-leaders", requirePermission("attendance.view"), async (request, response) => {
    const actor: InstanceType<typeof Employee> = response.locals.employee;
    const access: WorkforceAccess = response.locals.workforceAccess;
    if (access.roleKey !== "rm") {
      return response.status(403).json({ error: { code: "FORBIDDEN", message: "RM reporting scope is required." } });
    }
    const input = z.object({ date: z.iso.date().optional() }).strict().safeParse(request.query);
    if (!input.success) return response.status(400).json({
      error: { code: "INVALID_FILTER", message: "Choose a valid business date." },
    });
    const date = input.data.date ?? businessDate(new Date(), { start: "00:00", end: "23:59" });
    const [teamLeaders, employeeScope] = await Promise.all([
      reportingTeamLeaders(actor),
      rosterEmployees(actor, access.scope),
    ]);
    const leaderIds = teamLeaders.map(leader => leader.employeeId);
    const grouped = await Employee.aggregate<{
      _id: string; assigned: number; working: number; onBreak: number; checkedOut: number; notCheckedIn: number;
    }>([
      { $match: employeeScope },
      { $lookup: {
        from: Attendance.collection.name,
        let: { employeeId: "$_id" },
        pipeline: [{ $match: { $expr: { $and: [
          { $eq: ["$employee", "$$employeeId"] },
          { $eq: ["$businessDate", date] },
        ] } } }, { $limit: 1 }, { $project: { status: 1 } }],
        as: "dailyAttendance",
      } },
      { $addFields: { attendanceStatus: { $ifNull: [
        { $arrayElemAt: ["$dailyAttendance.status", 0] }, "not-checked-in",
      ] } } },
      { $group: {
        _id: { $switch: {
          branches: [
            { case: { $in: ["$reportingManager", leaderIds] }, then: "$reportingManager" },
            { case: { $eq: ["$reportingManager", actor.employeeId] }, then: "__direct__" },
            ...teamLeaders.map(leader => ({
              case: { $and: [
                { $eq: [{ $ifNull: ["$reportingManager", null] }, null] },
                { $or: [
                  { $eq: ["$createdBy", leader.employeeId] },
                  { $in: ["$employeeId", leader.createdEmployeeIds] },
                ] },
              ] },
              then: leader.employeeId,
            })),
          ],
          default: "__other__",
        } },
        assigned: { $sum: 1 },
        working: { $sum: { $cond: [{ $eq: ["$attendanceStatus", "working"] }, 1, 0] } },
        onBreak: { $sum: { $cond: [{ $eq: ["$attendanceStatus", "on-break"] }, 1, 0] } },
        checkedOut: { $sum: { $cond: [{ $eq: ["$attendanceStatus", "checked-out"] }, 1, 0] } },
        notCheckedIn: { $sum: { $cond: [{ $eq: ["$attendanceStatus", "not-checked-in"] }, 1, 0] } },
      } },
    ]);
    const counts = new Map(grouped.map(row => [row._id, row] as const));
    const countFor = (id: string) => {
      const row = counts.get(id);
      return {
        assigned: row?.assigned ?? 0, working: row?.working ?? 0, onBreak: row?.onBreak ?? 0,
        checkedOut: row?.checkedOut ?? 0, notCheckedIn: row?.notCheckedIn ?? 0,
      };
    };
    const assignments: {
      teamLeaderId: string | null; name: string; assigned: number;
      working: number; onBreak: number; checkedOut: number; notCheckedIn: number;
    }[] = teamLeaders.map(leader => ({
      teamLeaderId: leader.employeeId, name: leader.name, ...countFor(leader.employeeId),
    }));
    for (const [id, name] of [["__direct__", "Direct to RM"], ["__other__", "Unassigned / other manager"]] as const) {
      if (counts.has(id)) assignments.push({ teamLeaderId: null, name, ...countFor(id) });
    }
    response.set("Cache-Control", "private, no-store").json({ data: {
      date,
      teamLeaders: teamLeaders.map(({ employeeId, name, team, active, archived }) => ({
        employeeId, name, team, active, archived: Boolean(archived),
      })),
      assignments,
    } });
  });

  router.get("/management/attendance", requirePermission("attendance.view"), async (request, response) => {
    const actor: InstanceType<typeof Employee> = response.locals.employee;
    const access: WorkforceAccess = response.locals.workforceAccess;
    const input = z.object({
      page: z.coerce.number().int().min(1).max(100000).default(1),
      date: z.iso.date().optional(),
      department: z.string().trim().max(120).optional(),
      team: z.string().trim().max(120).optional(),
      employeeId: z.string().trim().max(80).optional(),
      search: z.string().trim().max(120).optional(),
      teamLeader: z.string().trim().min(1).max(80).optional(),
      status: z.enum(["working", "on-break", "checked-out", "not-checked-in"]).optional(),
    }).safeParse(request.query);
    if (!input.success) return response.status(400).json({ error: { code: "INVALID_FILTER", message: "Check the attendance filters and try again." } });
    if (input.data.teamLeader && access.roleKey !== "rm") return response.status(403).json({
      error: { code: "FORBIDDEN", message: "Only RMs can filter the roster by Team Leader." },
    });
    const teamLeaders = access.roleKey === "rm" ? await reportingTeamLeaders(actor) : [];
    const teamLeaderId = input.data.teamLeader?.toUpperCase();
    const selectedTeamLeader = teamLeaderId
      ? teamLeaders.find(leader => leader.employeeId === teamLeaderId)
      : undefined;
    if (teamLeaderId && !selectedTeamLeader) {
      return response.status(403).json({ error: { code: "FORBIDDEN", message: "That Team Leader is outside your reporting scope." } });
    }
    const dateParts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date());
    const businessDate = `${dateParts.find((part) => part.type === "year")?.value}-${dateParts.find((part) => part.type === "month")?.value}-${dateParts.find((part) => part.type === "day")?.value}`;
    const date = input.data.date ?? businessDate;
    const employeeFilters = [
      await rosterEmployees(actor, access.scope),
      ...(input.data.department ? [{ department: input.data.department }] : []),
      ...(input.data.team ? [{ team: input.data.team }] : []),
      ...(input.data.employeeId ? [{ employeeId: input.data.employeeId.toUpperCase() }] : []),
      ...(input.data.search ? [employeeTextSearch(input.data.search)] : []),
      ...(selectedTeamLeader ? [{ $or: [
        { reportingManager: teamLeaderId },
        { createdBy: selectedTeamLeader.employeeId, reportingManager: { $in: [null, ""] } },
        ...(selectedTeamLeader.createdEmployeeIds.length ? [{
          employeeId: { $in: selectedTeamLeader.createdEmployeeIds },
          reportingManager: { $in: [null, ""] },
        }] : []),
      ] }] : []),
    ];
    const match = { $and: employeeFilters };
    const statusMatch = input.data.status ? { attendanceStatus: input.data.status } : {};
    const rows = await Employee.aggregate<{
      employeeId: string; name: string; department: string; team: string; active: boolean;
      workforceRole?: string; reportingManager?: string; createdBy?: string;
      attendanceStatus: string; checkedInAt?: Date; checkedOutAt?: Date;
      breaks?: { category: string; startedAt: Date; endedAt?: Date | null }[];
    }>([
      { $match: match },
      { $lookup: {
        from: Attendance.collection.name,
        let: { employeeId: "$_id" },
        pipeline: [{ $match: { $expr: { $and: [
          { $eq: ["$employee", "$$employeeId"] },
          { $eq: ["$businessDate", date] },
        ] } } }, { $limit: 1 }],
        as: "dailyAttendance",
      } },
      { $addFields: { record: { $arrayElemAt: ["$dailyAttendance", 0] } } },
      { $addFields: { attendanceStatus: { $ifNull: ["$record.status", "not-checked-in"] } } },
      { $match: statusMatch },
      { $sort: { employeeId: 1 } },
      { $skip: (input.data.page - 1) * 50 },
      { $limit: 51 },
      { $project: {
        _id: 0, employeeId: 1, name: 1, department: 1, team: 1, active: 1, reportingManager: 1, createdBy: 1,
        workforceRole: 1, attendanceStatus: 1,
        ...(actor.workforceRole === "team-leader" || actor.workforceRole === "rm"
          ? { email: 1, shift: 1, designation: 1 } : {}),
        checkedInAt: "$record.checkedInAt", checkedOutAt: "$record.checkedOutAt",
        breaks: { $ifNull: ["$record.breaks", []] },
      } },
    ]);
    const asOf = new Date();
    response.json({ data: {
      date,
      asOf,
      hasNext: rows.length > 50,
      employees: rows.slice(0, 50).map(row => ({
        ...row,
        ...(access.roleKey === "rm" ? {
          teamLeaderName: (teamLeaders.find(leader => leader.employeeId === row.reportingManager) ??
            (!row.reportingManager ? teamLeaders.find(leader =>
              leader.employeeId === row.createdBy || leader.createdEmployeeIds.includes(row.employeeId)) : undefined))?.name ??
            (row.reportingManager === actor.employeeId ? "Direct to RM" : "Unassigned / other manager"),
        } : {}),
        breaks: row.breaks ?? [],
        ...(row.checkedInAt ? {
          totals: attendanceTotals({
            checkedInAt: row.checkedInAt,
            checkedOutAt: row.checkedOutAt,
            breaks: row.breaks ?? [],
          }, asOf),
        } : {}),
      })),
    } });
  });

  router.get("/admin/permissions", requirePermission("role.manage"), (_request, response) => {
    response.json({ data: Object.entries(permissionActions).map(([module, actions]) => ({ module, actions })) });
  });
  router.get("/admin/roles", requirePermission("role.manage"), async (_request, response) => {
    const roles = await WorkforceRole.find().sort({ name: 1 }).select("-_id -__v").lean();
    response.json({ data: [
      ...templates.map((role) => ({
        ...role,
        description: "",
        permissions: permissions[role.key as keyof typeof permissions],
        status: "active",
        createdBy: "system",
        createdAt: null,
        updatedAt: null,
      })),
      ...roles,
    ] });
  });
  router.post("/admin/roles", requireSuperAdmin, async (request, response) => {
    const input = roleInput.safeParse(request.body);
    if (!input.success || (input.data.category === "agent" && input.data.scope !== "self")) {
      return response.status(400).json({ error: { code: "INVALID_ROLE", message: "Check the role details. Agent roles use self access." } });
    }
    const key = input.data.name.replace(/[^\p{L}\p{N}\p{M}]+/gu, "-")
      .replace(/^-|-$/gu, "").toLowerCase().slice(0, 80);
    if (!key || templates.some((role) => role.key === key)) {
      return response.status(409).json({ error: { code: "ROLE_NAME_RESERVED", message: "Choose another role name." } });
    }
    try {
      const role = await WorkforceRole.create({
        ...input.data, key, createdBy: response.locals.employee.employeeId,
      });
      response.status(201).json({ data: {
        key: role.key, ...input.data, status: role.status, createdBy: role.createdBy,
        createdAt: role.createdAt, updatedAt: role.updatedAt,
      } });
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      response.status(409).json({ error: { code: "ROLE_EXISTS", message: "A role with that name already exists." } });
    }
  });
  router.get("/admin/account-roles", requirePermission("employee.create"), async (_request, response) => {
    const access: WorkforceAccess = response.locals.workforceAccess;
    if (access.roleKey === "team-leader") {
      return response.json({ data: templates.filter(role => role.key === "calling-agent")
        .map(({ key, category, name }) => ({ key, category, name, status: "active" })) });
    }
    if (access.scope !== "organization" || !access.permissions.includes("employee.assign")) return response.sendStatus(403);
    const custom = await WorkforceRole.find({ status: "active" }).sort({ name: 1 }).lean();
    const builtIn = templates.map(role => ({ ...role, status: "active", permissions: [...permissions[role.key]] }));
    const roles = [...builtIn, ...custom].filter(role =>
      role.key !== "super-admin" && (response.locals.employee.role === "super-admin" || mayDelegateRole(access, role)));
    response.json({ data: roles.map(({ key, category, name, status }) => ({ key, category, name, status })) });
  });
  router.post("/admin/employees", requirePermission("employee.create"), async (request, response) => {
    const input = employeeAccountInput.safeParse(request.body);
    if (!input.success) {
      return response.status(400).json({ error: { code: "INVALID_ACCOUNT", message: "Enter a valid employee ID, name, email, department, team, and shift with different start and end times." } });
    }
    const { roleKey, ...account } = input.data;
    const role = await assignableRole(roleKey);
    if (!role) {
      return response.status(400).json({ error: { code: "INVALID_ROLE", message: "Choose an active employee role." } });
    }
    const access: WorkforceAccess = response.locals.workforceAccess;
    const actor: InstanceType<typeof Employee> = response.locals.employee;
    const allowed = access.roleKey === "team-leader"
      ? roleKey === "calling-agent" && account.team === actor.team
      : actor.role === "super-admin" || (access.scope === "organization" &&
        access.permissions.includes("employee.assign") && mayDelegateRole(access, role));
    if (!allowed) {
      return response.status(403).json({ error: { code: "FORBIDDEN", message: "You cannot issue credentials for this role." } });
    }
    const reportingManager = await accountManager(actor, access, account.reportingManager);
    if (!reportingManager.valid) return response.status(400).json({
      error: { code: "INVALID_REPORTING_MANAGER", message: "Choose an active management employee within your access scope." },
    });
    try {
      const credentials = await provisionEmployee({
        ...account, reportingManager: reportingManager.employeeId ?? undefined, createdBy: actor.employeeId,
      }, roleKey, response.locals.employee.role === "super-admin" ? secret : undefined);
      return response.status(201).json({ data: { ...credentials, roleName: role.name } });
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      return response.status(409).json({ error: { code: "EMPLOYEE_EXISTS", message: "That ID or email already belongs to an account. Use Assign role for an existing employee." } });
    }
  });
  router.put("/admin/employees/:employeeId/role", requirePermission("employee.assign"), async (request, response) => {
    const input = z.object({ roleKey: z.string().min(1).max(80) }).strict().safeParse(request.body);
    if (!input.success || input.data.roleKey === "super-admin") {
      return response.status(400).json({ error: { code: "INVALID_ROLE", message: "Choose an assignable role." } });
    }
    const targetRole = await assignableRole(input.data.roleKey);
    if (!targetRole) {
      return response.status(400).json({ error: { code: "INVALID_ROLE", message: "Choose an assignable role." } });
    }
    const actor: InstanceType<typeof Employee> = response.locals.employee;
    const actorAccess: WorkforceAccess = response.locals.workforceAccess;
    if (actor.role !== "super-admin") {
      if (!mayDelegateRole(actorAccess, targetRole)) {
        return response.status(403).json({ error: { code: "FORBIDDEN", message: "You cannot assign a role with broader access than your own." } });
      }
    }
    const employee = await Employee.findOneAndUpdate({
      ...scopedEmployees(actor, actorAccess.scope),
      employeeId: String(request.params.employeeId).trim().toUpperCase(), role: { $ne: "super-admin" },
    }, { $set: { workforceRole: input.data.roleKey }, $inc: { authVersion: 1 } });
    if (!employee) {
      return response.status(404).json({ error: { code: "EMPLOYEE_NOT_FOUND", message: "No assignable employee matches that ID. To issue new credentials, use Create employee account." } });
    }
    response.sendStatus(204);
  });
}
