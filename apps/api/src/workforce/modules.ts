import { createHash, randomBytes } from "node:crypto";
import { isObjectIdOrHexString } from "mongoose";
import type { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import type { Cloudinary } from "../cloudinary.ts";
import { attachmentBody, readSubmission, saveSubmission, sendAttachment, uploadAttachment } from "./attachments.ts";
import {
  accountManager, activeManagementRoleKeys, canProvisionAccounts, assignableRole, employeeTextSearch, mayDelegateRole, provisionEmployee, rosterEmployees,
  resolveReportingManager, scopedEmployees, workforceAccess,
} from "./management.ts";
import { Activity } from "./hr.ts";
import { PayrollRecord } from "./payroll.ts";
import {
  AccountActivationToken, Announcement, AuditLog, AttendanceCorrection, Campaign,
  CollectionRecord, Department, Holiday, LeaveBalance, LeavePolicy, LeaveRequest,
  Notification, Project, Shift, ShiftAssignment, SupportTicket,
  SystemSetting, Team,
} from "./models.ts";
import { Employee, Attendance } from "./models.ts";
import { birthDate } from "./birthdays.ts";
import { attendanceTotals } from "./time.ts";

function audit(request: Request & { employeeId?: string }, action: string, resourceType: string, resourceId?: string, details?: unknown) {
  const employee = request.app.locals._unused as { employeeId?: string } | undefined;
  void AuditLog.create({
    actorId: request.employeeId ?? employee?.employeeId ?? "system",
    action,
    resourceType,
    resourceId,
    details: details ?? {},
    ip: request.ip,
    userAgent: request.get("User-Agent"),
  }).catch(() => undefined);
}

function requirePermission(permission: string) {
  return async (_request: Request, response: Response, next: NextFunction) => {
    const actor = response.locals.employee;
    const access = await workforceAccess(actor);
    if (actor.role === "super-admin" || access.permissions.includes(permission)) return next();
    response.status(403).json({ error: { code: "FORBIDDEN", message: "You do not have permission to perform this action." } });
  };
}

function paginatedQuery(query: Record<string, unknown>, pageSize = 50) {
  const page = z.coerce.number().int().min(1).max(100000).default(1).safeParse(query.page);
  if (!page.success) return null;
  return { page: page.data, pageSize };
}

async function visibleOwners(actor: InstanceType<typeof Employee>, permission: string) {
  const access = await workforceAccess(actor);
  if (actor.role === "super-admin" || (access.permissions.includes(permission) && access.scope === "organization")) return {};
  if (!access.permissions.includes(permission) || access.scope === "self") return { $in: [actor._id] };
  const employees = await Employee.find(scopedEmployees(actor, access.scope)).select("_id").lean();
  return { $in: [actor._id, ...employees.map(({ _id }) => _id)] };
}

async function leaveVisibility(actor: InstanceType<typeof Employee>, permission: string) {
  const access = await workforceAccess(actor);
  if (actor.role === "super-admin" || (access.permissions.includes(permission) && access.scope === "organization")) return {};
  if (access.roleKey === "team-leader" && access.permissions.includes(permission)) {
    return { $or: [{ assignedTeamLeader: actor._id }, { employee: actor._id }] };
  }
  if (access.roleKey === "rm" && access.permissions.includes(permission)) {
    return { $or: [{ assignedRegionalManager: actor._id }, { employee: actor._id }] };
  }
  const owners = await visibleOwners(actor, permission);
  return owners.$in ? { employee: owners } : {};
}

async function ticketVisibility(actor: InstanceType<typeof Employee>, permission: string, mine = false) {
  if (mine || actor.workforceRole === "team-leader") return { owner: actor._id };
  if (actor.role === "super-admin" || (actor.workforceRole === "hr" && permission === "ticket.view")) return {};
  const owners = await visibleOwners(actor, permission);
  return { $or: [
    { owner: actor._id }, { assignee: actor._id },
    { ...(owners.$in ? { owner: owners } : {}), confidential: { $ne: true } },
  ] };
}

export function mountExtendedRoutes(router: Router, cloudinary?: Cloudinary, initialSecret?: string) {
  router.get("/auth/sessions", async (_request, response) => {
    response.json({ data: { active: true, absoluteLifetimeMinutes: 720, renewalEnabled: true } });
  });

  router.post("/employees/:employeeId/activate", requirePermission("employee.update"), async (request, response) => {
    const employeeId = String(request.params.employeeId).toUpperCase();
    const actor = response.locals.employee;
    const access = await workforceAccess(actor);
    const employee = await Employee.findOne({
      ...scopedEmployees(actor, access.scope), employeeId, role: { $ne: "super-admin" },
      active: false, activationRequired: true,
    });
    if (!employee) return response.status(404).json({ error: { code: "EMPLOYEE_NOT_FOUND", message: "No pending employee matches that ID." } });
    if (actor.role !== "super-admin") {
      const target = await workforceAccess(employee);
      if (!mayDelegateRole(access, target)) return response.status(403).json({
        error: { code: "FORBIDDEN", message: "You cannot activate an employee with broader access than your own." },
      });
    }
    const raw = randomBytes(32).toString("hex");
    await AccountActivationToken.deleteMany({ employee: employee._id, usedAt: null });
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await AccountActivationToken.create({ employee: employee._id, digest: createHash("sha256").update(raw).digest("hex"), expiresAt });
    audit(request, "employee.activate", "employee", employeeId);
    response.status(202).json({ data: { activationRequired: true, token: raw, expiresAt } });
  });

  const employeeInput = z.object({
    employeeId: z.string().trim().toUpperCase().regex(/^NEST-(MGT|AGT)-\d{4,}$/u),
    name: z.string().trim().min(1).max(120),
    email: z.email().toLowerCase(),
    department: z.string().trim().min(1).max(120),
    team: z.string().trim().min(1).max(120),
    designation: z.string().trim().max(100).optional(),
    reportingManager: z.string().trim().max(80).nullable().optional(),
    joiningDate: z.iso.date().optional(),
    employmentType: z.enum(["Full-time", "Part-time", "Contract", "Internship"]).optional(),
    workMode: z.enum(["On-site", "Hybrid", "Remote"]).optional(),
    workforceRole: z.string().trim().max(80).optional(),
  }).strict();

  router.get("/employees", requirePermission("employee.view"), async (request, response) => {
    const query = z.object({
      page: z.coerce.number().int().min(1).max(100000).default(1),
      search: z.string().trim().max(120).optional(),
      department: z.string().trim().max(120).optional(),
      team: z.string().trim().max(120).optional(),
      status: z.enum(["active", "inactive"]).optional(),
    }).safeParse(request.query);
    if (!query.success) return response.status(400).json({ error: { code: "INVALID_FILTER", message: "Check the employee filters and try again." } });
    const employee = response.locals.employee;
    const access = await workforceAccess(employee);
    const filters: Record<string, unknown>[] = [await rosterEmployees(employee, access.scope)];
    if (query.data.department) filters.push({ department: query.data.department });
    if (query.data.team) filters.push({ team: query.data.team });
    if (query.data.status) filters.push({ active: query.data.status === "active" });
    if (query.data.search) filters.push(employeeTextSearch(query.data.search));
    const match = { $and: filters };
    const pageSize = 50;
    const page = query.data.page;
    const [rows, total] = await Promise.all([
      Employee.find(match as never).select("employeeId name email department team designation active suspended shift workforceRole")
        .sort({ employeeId: 1 }).skip((page - 1) * pageSize).limit(pageSize + 1).lean(),
      Employee.countDocuments(match as never),
    ]);
    response.json({ data: { rows: rows.slice(0, pageSize), total, page, pageSize, hasNext: rows.length > pageSize } });
  });

  router.get("/employees/reporting-managers", requirePermission("employee.view"), async (_request, response) => {
    const actor = response.locals.employee;
    const access = await workforceAccess(actor);
    const roleKeys = await activeManagementRoleKeys();
    const managers = await Employee.find({
      ...scopedEmployees(actor, access.scope), role: "employee", active: true, workforceRole: { $in: roleKeys },
    }).select("employeeId name department team").sort({ name: 1 }).limit(500).lean();
    response.json({ data: managers });
  });

  router.get("/employees/:employeeId/details", requirePermission("employee.view"), async (request, response) => {
    const actor = response.locals.employee;
    const access = await workforceAccess(actor);
    const employeeId = String(request.params.employeeId).trim().toUpperCase();
    const showBirthDate = canProvisionAccounts(actor, access);
    const employeeScope = await rosterEmployees(actor, access.scope);
    const person = await Employee.findOne({ ...employeeScope, employeeId })
      .select("employeeId name email department team designation reportingManager joiningDate employmentType workMode personalEmail mobile emergencyContact active shift workforceRole" + (showBirthDate ? " +dateOfBirth" : ""));
    if (!person) return response.status(404).json({ error: { code: "EMPLOYEE_NOT_FOUND", message: "Employee not found in your access scope." } });

    const targetAccess = await workforceAccess(person);
    const hrAccess = actor.role === "super-admin" || access.roleKey === "hr";
    const canViewAttendance = actor.role === "super-admin" || access.permissions.includes("attendance.view");
    const [attendance, payroll, tickets, activity] = await Promise.all([
      canViewAttendance ? Attendance.find({ employee: person._id }).sort({ businessDate: -1, checkedInAt: -1 })
        .limit(31).select("businessDate checkedInAt checkedOutAt status breaks earlyExitReason").lean() : [],
      hrAccess ? PayrollRecord.find({ employee: person._id }).sort({ month: -1, revisionNumber: -1 }).limit(24)
        .select("month grossPaise netPaise status publishedAt").lean() : [],
      hrAccess ? SupportTicket.find({ owner: person._id }).sort({ createdAt: -1 }).limit(50)
        .select("title description category status createdAt messages").lean() : [],
      hrAccess ? Activity.find({ employee: person._id }).sort({ at: -1 }).limit(50).lean() : [],
    ]);

    await AuditLog.create({
      actorId: actor.employeeId,
      action: "employee.details.view",
      resourceType: "employee",
      resourceId: person.employeeId,
    });

    const now = new Date();
    response.json({ data: {
      employee: {
        role: person.role,
        employeeId: person.employeeId, name: person.name, email: person.email,
        department: person.department, team: person.team, designation: person.designation,
        ...(showBirthDate ? { dateOfBirth: person.dateOfBirth ?? null } : {}),
        reportingManager: person.reportingManager, joiningDate: person.joiningDate,
        employmentType: person.employmentType, workMode: person.workMode, shift: person.shift,
        roleKey: targetAccess.roleKey, roleName: targetAccess.roleName,
        status: person.active ? "Active" : "Inactive",
        personalEmail: person.personalEmail ?? null, mobile: person.mobile ?? null,
        emergencyContact: person.emergencyContact?.name && person.emergencyContact.phone
          ? person.emergencyContact : null,
      },
      sections: {
        attendance: canViewAttendance, payroll: hrAccess, tickets: hrAccess, activity: hrAccess,
      },
      attendance: attendance.map((record) => ({ ...record, totals: attendanceTotals(record, now) })),
      payroll: payroll.map((row) => ({
        month: row.month,
        gross: row.grossPaise,
        net: row.netPaise,
        issuedAt: row.status === "published" ? row.publishedAt : undefined,
      })),
      tickets,
      activity,
    } });
  });

  router.post("/employees", requirePermission("employee.create"), async (request, response) => {
    const input = employeeInput.extend({ dateOfBirth: birthDate.optional() }).safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the employee details." } });
    const { workforceRole = "calling-agent", ...account } = input.data;
    const role = await assignableRole(workforceRole);
    if (!role) return response.status(400).json({ error: { code: "INVALID_ROLE", message: "Choose an active employee role." } });
    const actor = response.locals.employee;
    const access = await workforceAccess(actor);
    const inScope = access.roleKey === "team-leader" ? account.team === actor.team : access.scope === "organization" ||
      (account.department === actor.department && (access.scope === "department" ||
        (access.scope === "team" && account.team === actor.team)));
    if (actor.role !== "super-admin" && (!inScope ||
      (workforceRole !== "calling-agent" && (!access.permissions.includes("employee.assign") || !mayDelegateRole(access, role))))) {
      return response.status(403).json({ error: { code: "FORBIDDEN", message: "The employee or role is outside your access." } });
    }
    const reportingManager = await accountManager(actor, access, account.reportingManager);
    if (!reportingManager.valid) return response.status(400).json({
      error: { code: "INVALID_REPORTING_MANAGER", message: "Choose an active management employee within your access scope." },
    });
    try {
      const credentials = await provisionEmployee({
        ...account, reportingManager: reportingManager.employeeId ?? undefined, createdBy: actor.employeeId,
        shift: { name: "General shift", start: "09:00", end: "18:00" },
      }, workforceRole, actor.role === "super-admin" ? initialSecret : undefined);
      audit(request, "employee.create", "employee", credentials.employeeId);
      response.status(201).json({ data: { ...account, reportingManager: reportingManager.employeeId, ...credentials, workforceRole, roleName: role.name, active: true, activationRequired: false } });
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
        return response.status(409).json({ error: { code: "EMPLOYEE_EXISTS", message: "Employee ID or email already exists." } });
      }
      throw error;
    }
  });

  router.put("/employees/:employeeId", requirePermission("employee.update"), async (request, response) => {
    const input = employeeInput.omit({ workforceRole: true }).partial().safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the employee details." } });
    const actor = response.locals.employee;
    const { scope } = await workforceAccess(actor);
    if ((scope === "department" || scope === "team") &&
      ((input.data.department && input.data.department !== actor.department) ||
        (scope === "team" && input.data.team && input.data.team !== actor.team))) {
      return response.status(403).json({ error: { code: "FORBIDDEN", message: "The requested change is outside your access." } });
    }
    const employeeId = String(request.params.employeeId).trim().toUpperCase();
    const person = await Employee.findOne({
      ...scopedEmployees(actor, scope), employeeId, role: { $ne: "super-admin" },
    }).select("employeeId department team");
    if (!person) return response.status(404).json({ error: { code: "EMPLOYEE_NOT_FOUND", message: "Employee not found." } });
    const updateFields = { ...input.data };
    let clearReportingManager = false;
    if (input.data.reportingManager !== undefined) {
      const reportingManager = await resolveReportingManager(
        actor, scope, input.data.reportingManager, person.employeeId,
      );
      if (!reportingManager.valid) return response.status(400).json({
        error: { code: "INVALID_REPORTING_MANAGER", message: "Choose an active management employee within your access scope." },
      });
      if (reportingManager.employeeId) updateFields.reportingManager = reportingManager.employeeId;
      else {
        delete updateFields.reportingManager;
        clearReportingManager = true;
      }
    }
    const employee = await Employee.findOneAndUpdate(
      { ...scopedEmployees(actor, scope), employeeId, role: { $ne: "super-admin" } },
      {
        ...(Object.keys(updateFields).length ? { $set: updateFields } : {}),
        ...(clearReportingManager ? { $unset: { reportingManager: "" } } : {}),
      }, { new: true, runValidators: true },
    );
    if (!employee) return response.status(404).json({ error: { code: "EMPLOYEE_NOT_FOUND", message: "Employee not found." } });
    audit(request, "employee.update", "employee", employee.employeeId);
    response.json({ data: employee });
  });

  router.post("/attendance/corrections", requirePermission("attendance.create"), async (request, response) => {
    const input = z.object({
      attendanceId: z.string().min(1),
      checkedInAt: z.iso.datetime().optional(),
      checkedOutAt: z.iso.datetime().optional(),
      reason: z.string().trim().min(1).max(1000),
    }).strict().safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the correction details." } });
    const record = await Attendance.findById(input.data.attendanceId);
    if (!record) return response.status(404).json({ error: { code: "ATTENDANCE_NOT_FOUND", message: "Attendance record not found." } });
    const correction = await AttendanceCorrection.create({
      attendance: record._id,
      employee: record.employee,
      requestedBy: response.locals.employee._id,
      requestedCheckedInAt: input.data.checkedInAt ? new Date(input.data.checkedInAt) : undefined,
      requestedCheckedOutAt: input.data.checkedOutAt ? new Date(input.data.checkedOutAt) : undefined,
      reason: input.data.reason,
    });
    audit(request, "attendance.correction.request", "attendance-correction", String(correction._id));
    response.status(201).json({ data: correction });
  });

  router.get("/attendance/corrections", requirePermission("attendance.view"), async (_request, response) => {
    const actor = response.locals.employee;
    const filter = actor.workforceRole === "team-leader" ? { employee: actor._id } : {};
    response.json({ data: await AttendanceCorrection.find(filter).sort({ createdAt: -1 }).limit(200).lean() });
  });

  router.post("/attendance/corrections/:correctionId/:decision", requirePermission("attendance.approve"), async (request, response) => {
    const decision = z.enum(["approve", "reject"]).parse(request.params.decision === "approve" ? "approve" : "reject");
    const input = z.object({ note: z.string().trim().max(1000).optional() }).strict().safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Invalid decision." } });
    const correction = await AttendanceCorrection.findOne({ _id: request.params.correctionId, status: "pending" });
    if (!correction) return response.status(404).json({ error: { code: "CORRECTION_NOT_FOUND", message: "Correction not found or already decided." } });
    if (decision === "approve") {
      await Attendance.updateOne({ _id: correction.attendance }, {
        $set: {
          ...(correction.requestedCheckedInAt ? { checkedInAt: correction.requestedCheckedInAt } : {}),
          ...(correction.requestedCheckedOutAt ? { checkedOutAt: correction.requestedCheckedOutAt } : {}),
        },
      });
    }
    correction.status = decision === "approve" ? "approved" : "rejected";
    correction.decisionBy = response.locals.employee._id;
    correction.decidedAt = new Date();
    correction.decisionNote = input.data.note;
    await correction.save();
    audit(request, `attendance.correction.${decision}`, "attendance-correction", String(correction._id));
    response.json({ data: correction });
  });

  for (const [path, model, permission] of [
    ["/departments", Department, "department"], ["/teams", Team, "team"],
    ["/projects", Project, "project"], ["/campaigns", Campaign, "campaign"],
  ] as const) {
    router.get(path, requirePermission(`${permission}.view`), async (request, response) => {
      const paging = paginatedQuery(request.query as Record<string, unknown>);
      if (!paging) return response.status(400).json({ error: { code: "INVALID_PAGE", message: "Enter a valid page number." } });
      const rows = await model.find().sort({ name: 1 }).skip((paging.page - 1) * paging.pageSize).limit(paging.pageSize).lean();
      response.json({ data: { rows, page: paging.page, pageSize: paging.pageSize } });
    });
    router.post(path, requirePermission(`${permission}.create`), async (request, response) => {
      const input = z.object({ name: z.string().trim().min(1).max(120), description: z.string().trim().max(1000).default(""), active: z.boolean().default(true) }).passthrough().safeParse(request.body);
      if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the resource details." } });
      const row = await model.create(input.data);
      audit(request, `${permission}.create`, permission, String(row._id));
      response.status(201).json({ data: row });
    });
    router.put(`${path}/:id`, requirePermission(`${permission}.update`), async (request, response) => {
      const input = z.object({ name: z.string().trim().min(1).max(120).optional(), description: z.string().trim().max(1000).optional(), active: z.boolean().optional() }).passthrough().safeParse(request.body);
      if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the resource details." } });
      const row = await model.findByIdAndUpdate(request.params.id, { $set: input.data }, { new: true, runValidators: true });
      if (!row) return response.status(404).json({ error: { code: "RESOURCE_NOT_FOUND", message: "Resource not found." } });
      audit(request, `${permission}.update`, permission, String(row._id));
      response.json({ data: row });
    });
    router.delete(`${path}/:id`, requirePermission(`${permission}.delete`), async (request, response) => {
      const row = await model.findByIdAndUpdate(request.params.id, { $set: { active: false } }, { new: true });
      if (!row) return response.status(404).json({ error: { code: "RESOURCE_NOT_FOUND", message: "Resource not found." } });
      audit(request, `${permission}.delete`, permission, String(row._id));
      response.sendStatus(204);
    });
  }

  router.get("/shifts", requirePermission("shift.view"), async (_request, response) => {
    response.json({ data: await Shift.find().sort({ name: 1 }).lean() });
  });
  router.post("/shifts", requirePermission("shift.create"), async (request, response) => {
    const input = z.object({ name: z.string().trim().min(1).max(120), start: z.string().regex(/^[0-2]\d:[0-5]\d$/u), end: z.string().regex(/^[0-2]\d:[0-5]\d$/u), breakPolicy: z.record(z.string(), z.unknown()).optional(), holidayCalendar: z.array(z.string()).optional(), active: z.boolean().default(true) }).strict().safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the shift details." } });
    const row = await Shift.create(input.data);
    audit(request, "shift.create", "shift", String(row._id));
    response.status(201).json({ data: row });
  });
  router.put("/shifts/:shiftId/assignments", requirePermission("shift.assign"), async (request, response) => {
    const input = z.object({ employeeId: z.string().trim().min(1), effectiveFrom: z.iso.date(), effectiveTo: z.iso.date().optional() }).strict().safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the assignment." } });
    const employee = await Employee.findOne({ archived: { $ne: true }, employeeId: input.data.employeeId.toUpperCase() });
    if (!employee) return response.status(404).json({ error: { code: "EMPLOYEE_NOT_FOUND", message: "Employee not found." } });
    const shift = await Shift.findById(request.params.shiftId);
    if (!shift) return response.status(404).json({ error: { code: "SHIFT_NOT_FOUND", message: "Shift not found." } });
    const assignment = await ShiftAssignment.create({ employee: employee._id, shift: shift._id, effectiveFrom: input.data.effectiveFrom, effectiveTo: input.data.effectiveTo });
    response.status(201).json({ data: assignment });
  });
  // Holiday access is independent of HR's ability to edit shift assignments.
  const calendarAccess = (edit: boolean) => async (_request: Request, response: Response, next: NextFunction) => {
    const actor = response.locals.employee;
    const access = await workforceAccess(actor);
    if (access.roleKey === "hr" || (!edit && actor.role === "super-admin") ||
        (actor.role !== "super-admin" && access.permissions.includes(edit ? "shift.manage" : "shift.view"))) return next();
    response.status(403).json({ error: { code: "FORBIDDEN", message: "You do not have access to this holiday calendar action." } });
  };
  const holidayInput = z.object({
    date: z.iso.date(), name: z.string().trim().min(1).max(120),
    holidayCalendar: z.string().trim().min(1).max(120).default("default"),
    active: z.boolean().default(true),
  }).strict();
  const holidayMissing = { error: { code: "HOLIDAY_NOT_FOUND", message: "Holiday no longer exists. Refresh the calendar." } };
  const dateConflict = { error: { code: "HOLIDAY_EXISTS", message: "A holiday already exists on that date. Edit the existing holiday or choose another date." } };

  router.get("/holidays", calendarAccess(false), async (_request, response) => {
    response.json({ data: await Holiday.find({ active: true }).sort({ date: 1 }).lean() });
  });
  const saveHoliday = async (request: Request, response: Response) => {
    const input = holidayInput.safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the holiday name, date and calendar." } });
    const id = request.params.id;
    if (id && !isObjectIdOrHexString(id)) return response.status(404).json(holidayMissing);
    try {
      const row = await Holiday.findOneAndUpdate(
        id ? { _id: id, active: true } : { date: input.data.date, active: false },
        { $set: input.data }, { upsert: !id, new: true, runValidators: true, setDefaultsOnInsert: true },
      );
      if (!row) return response.status(404).json(holidayMissing);
      await AuditLog.create({ actorId: response.locals.employee.employeeId, action: id ? "holiday.update" : "holiday.create",
        resourceType: "holiday", resourceId: String(row._id), details: input.data });
      response.status(id ? 200 : 201).json({ data: row });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === 11000) return response.status(409).json(dateConflict);
      throw error;
    }
  };
  router.post("/holidays", calendarAccess(true), saveHoliday);
  router.put("/holidays/:id", calendarAccess(true), saveHoliday);
  router.delete("/holidays/:id", calendarAccess(true), async (request, response) => {
    const id = request.params.id;
    if (!isObjectIdOrHexString(id)) return response.status(404).json(holidayMissing);
    const row = await Holiday.findOneAndDelete({ _id: id, active: true });
    if (!row) return response.status(404).json(holidayMissing);
    await AuditLog.create({ actorId: response.locals.employee.employeeId, action: "holiday.remove",
      resourceType: "holiday", resourceId: String(row._id), details: { date: row.date, name: row.name, holidayCalendar: row.holidayCalendar } });
    response.sendStatus(204);
  });

  router.get("/leave/policies", requirePermission("leave.view"), async (_request, response) => {
    response.json({ data: await LeavePolicy.find().sort({ name: 1 }).lean() });
  });
  router.post("/leave/policies", requirePermission("leave.manage"), async (request, response) => {
    const input = z.object({
      name: z.string().trim().min(1).max(80),
      annualAllowance: z.number().min(0).max(366),
      carryForward: z.boolean().default(false),
      paid: z.boolean().default(true),
      accrualFrequency: z.enum(["annual", "monthly"]).default("annual"),
      active: z.boolean().default(true),
    }).strict().safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the leave policy." } });
    const row = await LeavePolicy.findOneAndUpdate({ name: input.data.name }, input.data, { upsert: true, new: true, setDefaultsOnInsert: true });
    response.status(201).json({ data: row });
  });
  router.get("/leave/balances/me", async (_request, response) => {
    response.json({ data: await LeaveBalance.find({ employee: response.locals.employee._id }).lean() });
  });
  router.post("/leaves", requirePermission("leave.create"), attachmentBody, async (request, response) => {
    const submission = await readSubmission(request, response);
    if (!submission) return;
    const input = z.object({ leaveType: z.string().trim().min(1).max(80), startDate: z.iso.date(), endDate: z.iso.date(), reason: z.string().trim().min(1).max(2000) }).strict().safeParse(submission.details);
    if (!input.success || input.data.endDate < input.data.startDate) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the leave dates." } });
    const overlap = await LeaveRequest.exists({
      employee: response.locals.employee._id,
      status: { $in: ["pending", "pending-tl", "pending-rm", "approved"] },
      startDate: { $lte: input.data.endDate }, endDate: { $gte: input.data.startDate },
    });
    if (overlap) return response.status(409).json({ error: { code: "LEAVE_OVERLAP", message: "An overlapping leave request already exists." } });
    const employee = response.locals.employee;
    const access = await workforceAccess(employee);
    let assignedTeamLeader: InstanceType<typeof Employee> | null = null;
    let assignedRegionalManager: InstanceType<typeof Employee> | null = null;
    if (access.roleCategory === "agent") {
      assignedTeamLeader = employee.reportingManager ? await Employee.findOne({
        employeeId: employee.reportingManager, active: true, archived: { $ne: true }, role: "employee",
      }).select("_id employeeId workforceRole reportingManager") : null;
      const teamLeaderAccess = assignedTeamLeader ? await workforceAccess(assignedTeamLeader) : null;
      if (!assignedTeamLeader || teamLeaderAccess?.roleKey !== "team-leader" || !assignedTeamLeader.reportingManager) {
        return response.status(400).json({
          error: { code: "LEAVE_APPROVAL_CHAIN_REQUIRED", message: "Your assigned Team Leader and Reporting Manager must be configured before applying for leave." },
        });
      }
      assignedRegionalManager = await Employee.findOne({
        employeeId: assignedTeamLeader.reportingManager, active: true, archived: { $ne: true }, role: "employee",
      }).select("_id employeeId workforceRole");
      const regionalManagerAccess = assignedRegionalManager ? await workforceAccess(assignedRegionalManager) : null;
      if (regionalManagerAccess?.roleKey !== "rm") {
        return response.status(400).json({
          error: { code: "LEAVE_APPROVAL_CHAIN_REQUIRED", message: "Your Team Leader must have an active RM assigned before applying for leave." },
        });
      }
    }
    const attachment = await uploadAttachment(submission.file, cloudinary, response);
    if (!attachment) return;
    const row = new LeaveRequest({
      ...input.data, ...attachment, employee: employee._id,
      ...(assignedTeamLeader && assignedRegionalManager ? {
        assignedTeamLeader: assignedTeamLeader._id,
        assignedRegionalManager: assignedRegionalManager._id,
        status: "pending-tl",
      } : {}),
      history: [{ action: "created", actor: employee._id }],
    });
    await saveSubmission(row, () => LeaveRequest.exists({ _id: row._id }), cloudinary);
    response.status(201).json({ data: row });
  });
  router.get("/leaves/me", async (_request, response) => {
    response.json({ data: await LeaveRequest.find({ employee: response.locals.employee._id }).sort({ createdAt: -1 }).lean() });
  });
  router.get("/leaves", requirePermission("leave.view"), async (_request, response) => {
    const actor = response.locals.employee;
    const rows = await LeaveRequest.find(await leaveVisibility(actor, "leave.view")).sort({ createdAt: -1 }).limit(200).lean();
    const employees = rows.length ? await Employee.find({ _id: { $in: rows.map(row => row.employee) } })
      .select("employeeId name team").lean() : [];
    const employeeById = new Map(employees.map(person => [String(person._id), person]));
    response.json({ data: rows.map(row => ({
      ...row,
      employee: employeeById.get(String(row.employee)) ?? row.employee,
    })) });
  });
  router.get("/leaves/:leaveId/attachment", async (request, response) => {
    const filter = await leaveVisibility(response.locals.employee, "leave.view");
    const row = isObjectIdOrHexString(request.params.leaveId)
      ? await LeaveRequest.findOne({ _id: request.params.leaveId, ...filter }).select("attachment +attachmentCloud")
      : null;
    await sendAttachment(response, cloudinary, row);
  });
  router.post("/leaves/:leaveId/:decision", requirePermission("leave.approve"), async (request, response) => {
    const input = z.object({ note: z.string().trim().max(1000).optional() }).strict().safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Invalid decision." } });
    const parsedDecision = z.enum(["approve", "reject", "cancel"]).safeParse(request.params.decision);
    if (!parsedDecision.success || !isObjectIdOrHexString(request.params.leaveId)) {
      return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Invalid leave decision." } });
    }
    const decision = parsedDecision.data;
    const actor = response.locals.employee;
    const access = await workforceAccess(actor);
    if (decision === "reject" && actor.role !== "super-admin" && !access.permissions.includes("leave.reject")) {
      return response.status(403).json({ error: { code: "FORBIDDEN", message: "You do not have permission to reject leave requests." } });
    }
    if (decision === "cancel" && ["team-leader", "rm"].includes(access.roleKey)) {
      return response.status(403).json({ error: { code: "FORBIDDEN", message: "Only HR or Super Admin can cancel a leave request." } });
    }
    if (["team-leader", "rm"].includes(access.roleKey) && decision !== "cancel") {
      const assigned: Record<string, unknown> = access.roleKey === "team-leader"
        ? { assignedTeamLeader: actor._id, status: "pending-tl" }
        : { assignedRegionalManager: actor._id, status: "pending-rm" };
      const isTeamLeader = access.roleKey === "team-leader";
      const status = decision === "reject" ? "rejected"
        : decision === "approve" && isTeamLeader ? "pending-rm" : "approved";
      const action = decision === "reject" ? "rejected"
        : isTeamLeader ? "team-leader-approved" : "rm-approved";
      const row = await LeaveRequest.findOneAndUpdate({
        _id: String(request.params.leaveId), ...assigned,
      }, {
        $set: { status },
        $push: { history: { action, actor: actor._id, note: input.data.note } },
      }, { new: true });
      if (!row) return response.status(404).json({
        error: { code: "LEAVE_NOT_FOUND", message: "Leave request not found, not assigned to you, or already reviewed." },
      });
      if (status === "approved") {
        const days = Math.round((Date.parse(row.endDate) - Date.parse(row.startDate)) / 86_400_000) + 1;
        await LeaveBalance.updateOne({ employee: row.employee, leaveType: row.leaveType, period: row.startDate.slice(0, 4) }, { $inc: { balance: -days } }, { upsert: true });
      }
      response.json({ data: row });
      return;
    }
    const owners = await visibleOwners(actor, "leave.approve");
    const status = decision === "approve" ? "approved" : decision === "reject" ? "rejected" : "cancelled";
    const row = await LeaveRequest.findOneAndUpdate({ _id: request.params.leaveId, status: "pending",
      employee: { ...(owners.$in ? owners : {}), $ne: actor._id } }, {
      $set: { status },
      $push: { history: { action: decision, actor: response.locals.employee._id, note: input.data.note } },
    }, { new: true });
    if (!row) return response.status(404).json({ error: { code: "LEAVE_NOT_FOUND", message: "Leave request not found or already decided." } });
    if (status === "approved") {
      const days = Math.round((Date.parse(row.endDate) - Date.parse(row.startDate)) / 86_400_000) + 1;
      await LeaveBalance.updateOne({ employee: row.employee, leaveType: row.leaveType, period: row.startDate.slice(0, 4) }, { $inc: { balance: -days } }, { upsert: true });
    }
    response.json({ data: row });
  });

  router.get("/tickets", async (request, response) => {
    const filter = await ticketVisibility(response.locals.employee, "ticket.view", request.query.mine === "true");
    response.json({ data: await SupportTicket.find(filter).sort({ createdAt: -1 }).limit(200).lean() });
  });
  router.get("/tickets/:ticketId/attachment", async (request, response) => {
    const filter = await ticketVisibility(response.locals.employee, "ticket.view");
    const row = isObjectIdOrHexString(request.params.ticketId)
      ? await SupportTicket.findOne({ _id: request.params.ticketId, ...filter }).select("attachment +attachmentCloud")
      : null;
    await sendAttachment(response, cloudinary, row);
  });
  router.post("/tickets", requirePermission("ticket.create"), attachmentBody, async (request, response) => {
    const submission = await readSubmission(request, response);
    if (!submission) return;
    const input = z.object({ title: z.string().trim().min(1).max(200), description: z.string().trim().min(1).max(5000), category: z.string().trim().max(80).default("General"), confidential: z.boolean().default(false) }).strict().safeParse(submission.details);
    if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the ticket details." } });
    const attachment = await uploadAttachment(submission.file, cloudinary, response);
    if (!attachment) return;
    const row = new SupportTicket({ ...input.data, ...attachment, owner: response.locals.employee._id, department: response.locals.employee.department });
    await saveSubmission(row, () => SupportTicket.exists({ _id: row._id }), cloudinary);
    response.status(201).json({ data: row });
  });
  router.post("/tickets/:ticketId/messages", requirePermission("ticket.update"), async (request, response) => {
    const input = z.object({ body: z.string().trim().min(1).max(5000) }).strict().safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Enter a message." } });
    const filter = await ticketVisibility(response.locals.employee, "ticket.update");
    const id = request.params.ticketId;
    const row = typeof id === "string" && isObjectIdOrHexString(id) && await SupportTicket.findOneAndUpdate({ _id: id, ...filter }, { $push: { messages: { author: response.locals.employee._id, body: input.data.body } } }, { new: true });
    if (!row) return response.status(404).json({ error: { code: "TICKET_NOT_FOUND", message: "Ticket not found." } });
    response.json({ data: row });
  });
  for (const [action, status] of [["resolve", "resolved"], ["reopen", "reopened"], ["close", "closed"]] as const) {
    router.post(`/tickets/:ticketId/${action}`, requirePermission("ticket.manage"), async (request, response) => {
      const filter = await ticketVisibility(response.locals.employee, "ticket.manage");
      const id = request.params.ticketId;
      const row = typeof id === "string" && isObjectIdOrHexString(id) && await SupportTicket.findOneAndUpdate({ _id: id, ...filter }, { $set: { status } }, { new: true });
      if (!row) return response.status(404).json({ error: { code: "TICKET_NOT_FOUND", message: "Ticket not found." } });
      response.json({ data: row });
    });
  }

  router.get("/notifications", async (_request, response) => {
    response.json({ data: await Notification.find({ recipient: response.locals.employee._id }).sort({ createdAt: -1 }).limit(100).lean() });
  });
  router.post("/notifications/:notificationId/read", async (request, response) => {
    const row = await Notification.findOneAndUpdate({ _id: request.params.notificationId, recipient: response.locals.employee._id }, { $set: { readAt: new Date() } }, { new: true });
    if (!row) return response.status(404).json({ error: { code: "NOTIFICATION_NOT_FOUND", message: "Notification not found." } });
    response.json({ data: row });
  });
  router.get("/announcements", async (_request, response) => {
    response.json({ data: await Announcement.find({ active: true, $or: [{ endsAt: null }, { endsAt: { $gt: new Date() } }] }).sort({ startsAt: -1 }).lean() });
  });
  router.post("/announcements", requirePermission("settings.manage"), async (request, response) => {
    const input = z.object({ title: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(5000), audience: z.array(z.string()).default(["organization"]), startsAt: z.iso.datetime().optional(), endsAt: z.iso.datetime().optional(), active: z.boolean().default(true) }).strict().safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the announcement." } });
    const row = await Announcement.create({ ...input.data, createdBy: response.locals.employee._id });
    response.status(201).json({ data: row });
  });

  router.get("/collections", requirePermission("collection.view"), async (_request, response) => {
    response.json({ data: await CollectionRecord.find().sort({ createdAt: -1 }).limit(200).lean() });
  });
  router.post("/collections", requirePermission("collection.create"), async (request, response) => {
    const input = z.object({ project: z.string().trim().max(120).optional(), campaign: z.string().trim().max(120).optional(), assigneeId: z.string().trim().max(80).optional(), accountReference: z.string().trim().min(1).max(120), amount: z.number().min(0).optional(), status: z.enum(["new", "in-progress", "promised", "paid", "closed"]).default("new"), notes: z.string().trim().max(5000).optional() }).strict().safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the collection record." } });
    const assignee = input.data.assigneeId ? await Employee.findOne({ archived: { $ne: true }, employeeId: input.data.assigneeId.toUpperCase() }) : null;
    const row = await CollectionRecord.create({ ...input.data, assignee: assignee?._id });
    response.status(201).json({ data: row });
  });

  router.get("/live/attendance", requirePermission("attendance.view"), async (_request, response) => {
    const now = new Date();
    const actor = response.locals.employee;
    const access = await workforceAccess(actor);
    const visibleEmployees = await Employee.find(await rosterEmployees(actor, access.scope)).select("_id").lean();
    const rows = await Attendance.find({ checkedOutAt: null, employee: { $in: visibleEmployees.map(person => person._id) } })
      .sort({ checkedInAt: -1 }).limit(500).lean();
    response.setHeader("Cache-Control", "no-store");
    response.json({ data: { serverTime: now, count: rows.length, records: rows } });
  });

  router.get("/reports/summary", requirePermission("report.view"), async (_request, response) => {
    const [employees, attendance, leaves, tickets] = await Promise.all([
      Employee.countDocuments({ active: true, role: { $ne: "super-admin" } }),
      response.locals.employee.role === "super-admin" ? undefined : Attendance.countDocuments({ checkedOutAt: null }),
      LeaveRequest.countDocuments({ status: { $in: ["pending", "pending-tl", "pending-rm"] } }),
      SupportTicket.countDocuments({ status: { $in: ["open", "in-progress", "reopened"] } }),
    ]);
    response.json({ data: { employees, activeAttendance: attendance, pendingLeaves: leaves, openTickets: tickets } });
  });
  router.get("/reports/export", requirePermission("report.export"), async (_request, response) => {
    const rows = await Employee.find({ archived: { $ne: true }, role: { $ne: "super-admin" } }).sort({ employeeId: 1 }).lean();
    const csv = ["Employee ID,Name,Email,Department,Team,Status", ...rows.map((row) => [row.employeeId, row.name, row.email, row.department, row.team, row.active ? "Active" : "Inactive"].map((value) => `"${String(value).replace(/"/gu, '""')}"`).join(","))].join("\n");
    response.setHeader("Content-Type", "text/csv; charset=utf-8");
    response.setHeader("Content-Disposition", 'attachment; filename="workforce.csv"');
    response.send(csv);
  });

  router.get("/audit-logs", requirePermission("audit.view"), async (request, response) => {
    const paging = paginatedQuery(request.query as Record<string, unknown>);
    if (!paging) return response.status(400).json({ error: { code: "INVALID_PAGE", message: "Enter a valid page number." } });
    const rows = await AuditLog.find().sort({ createdAt: -1 }).skip((paging.page - 1) * paging.pageSize).limit(paging.pageSize).lean();
    response.json({ data: { rows, page: paging.page, pageSize: paging.pageSize } });
  });

  router.get("/settings", requirePermission("settings.manage"), async (_request, response) => {
    response.json({ data: await SystemSetting.find().sort({ key: 1 }).lean() });
  });
  router.put("/settings/:key", requirePermission("settings.manage"), async (request, response) => {
    const input = z.object({ value: z.unknown() }).strict().safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "A setting value is required." } });
    const row = await SystemSetting.findOneAndUpdate({ key: z.string().trim().min(1).max(100).parse(request.params.key) }, { $set: { value: input.data.value, updatedBy: response.locals.employee._id } }, { upsert: true, new: true, setDefaultsOnInsert: true });
    audit(request, "settings.update", "setting", row.key);
    response.json({ data: row });
  });
}
