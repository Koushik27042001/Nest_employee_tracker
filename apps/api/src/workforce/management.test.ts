import bcrypt from "bcrypt";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { mayDelegateRole, mountManagementRoutes, rosterEmployees, scopedEmployees, scopeAllowsDelegation, workforceAccess, WorkforceRole } from "./management.ts";
import { Attendance, AuditLog, Employee, Holiday, LeaveBalance, LeaveRequest, SupportTicket } from "./models.ts";
import { Activity } from "./hr.ts";
import { PayrollRecord } from "./payroll.ts";
import { mountExtendedRoutes } from "./modules.ts";

describe("role assignment boundaries", () => {
  it("excludes archived employees in every scope without filtering inactive employees", () => {
    const actor = new Employee({ department: "HR", team: "Management" });
    for (const scope of ["organization", "department", "team", "project", "self"]) {
      const filter = scopedEmployees(actor, scope);
      expect(filter.archived).toEqual({ $ne: true });
      expect(filter).not.toHaveProperty("active");
    }
  });

  it("limits delegation to the actor's access scope", () => {
    expect(scopeAllowsDelegation("department", "team")).toBe(true);
    expect(scopeAllowsDelegation("department", "organization")).toBe(false);
    expect(scopeAllowsDelegation("team", "department")).toBe(false);
    expect(scopeAllowsDelegation("project", "project")).toBe(true);
    expect(scopeAllowsDelegation("project", "department")).toBe(false);
  });

  it("allows only actor permissions or explicitly self-scoped employee permissions", () => {
    const hr = { scope: "organization", permissions: ["employee.assign", "attendance.view"] };
    expect(mayDelegateRole(hr, {
      scope: "self",
      permissions: ["attendance.view", "attendance.create", "ticket.create"],
    })).toBe(true);
    expect(mayDelegateRole(hr, {
      scope: "organization",
      permissions: ["employee.assign", "settings.manage"],
    })).toBe(false);
    expect(mayDelegateRole({ scope: "department", permissions: ["employee.assign"] }, {
      scope: "organization",
      permissions: ["employee.assign"],
    })).toBe(false);
  });
});

describe("employee account provisioning", { timeout: 60000 }, () => {
  const account = {
    employeeId: "nest-mgt-0020", email: "manager@example.org", name: "Test Manager",
    department: "Operations", team: "Support", roleKey: "hr",
    shift: { name: "General shift", start: "09:00", end: "18:00" },
  };

  function appFor(role: string, workforceRole = "calling-agent") {
    const app = express();
    app.use(express.json(), (_request, response, next) => {
      response.locals.employee = new Employee({ employeeId: "TL001", role, workforceRole, department: account.department, team: account.team });
      next();
    });
    const router = express.Router();
    mountManagementRoutes(router, "test-secret".repeat(4));
    mountExtendedRoutes(router);
    app.use(router);
    return app;
  }

  it("restricts account actions to Super Admin and protects the current account", async () => {
    await request(appFor("employee", "hr")).post("/admin/employees/E1/access").send({ action: "delete" }).expect(403);
    const app = appFor("super-admin");
    await request(app).post("/admin/employees/tl001/access").send({ action: "suspend" }).expect(403);
    await request(app).post("/admin/employees/E1/access").send({ action: "unknown" }).expect(400);
  });

  it("guards open shifts and reports, revokes sessions and audits account changes", async () => {
    const app = appFor("super-admin");
    const change = (action: string) => request(app).post("/admin/employees/E1/access").send({ action });
    const lookup = vi.spyOn(Employee, "findOne").mockReturnValue({
      select: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue({ _id: "id", authVersion: 3 }),
    } as never);
    const shift = vi.spyOn(Attendance, "exists").mockResolvedValueOnce({ _id: "open" } as never).mockResolvedValue(null);
    const reports = vi.spyOn(Employee, "exists").mockResolvedValueOnce({ _id: "agent" } as never).mockResolvedValue(null);
    const update = vi.spyOn(Employee, "updateOne").mockResolvedValue({ modifiedCount: 1 } as never);
    const audit = vi.spyOn(AuditLog, "create").mockResolvedValue({} as never);
    try {
      await change("suspend").expect(409);
      await change("delete").expect(409);
      expect(update).not.toHaveBeenCalled();
      for (const action of ["suspend", "reactivate", "delete"]) {
        await change(action).expect(204);
        expect(update).toHaveBeenLastCalledWith(expect.objectContaining({
          role: "employee", archived: { $ne: true }, employeeId: "E1", authVersion: 3,
          ...(action === "reactivate" && { suspended: true, active: false, activationRequired: { $ne: true } }),
        }), expect.objectContaining({
          $inc: { authVersion: 1 },
          $set: expect.objectContaining({ active: action === "reactivate", suspended: action === "suspend",
            ...(action === "delete" && { archived: true, activationRequired: false }) }),
        }));
        expect(audit).toHaveBeenLastCalledWith(expect.objectContaining({ actorId: "TL001", action: "employee." + action, resourceId: "E1" }));
      }
      update.mockResolvedValueOnce({ modifiedCount: 0 } as never);
      await change("reactivate").expect(409);
      expect(audit).toHaveBeenCalledTimes(3);
    } finally {
      for (const mock of [lookup, shift, reports, update, audit]) mock.mockRestore();
    }
  });

  function mockEmployeeCreationAudit(rows: { actorId: string; resourceId?: string }[] = []) {
    return vi.spyOn(AuditLog, "find").mockReturnValue({
      select: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue(rows),
    } as never);
  }

  it("lets HR manage payroll holidays while Super Admin can only read them", async () => {
    const hr = appFor("employee", "hr");
    const superAdmin = appFor("super-admin");
    const holidays = [{ _id: "holiday-1", date: "2026-12-25", name: "Christmas", holidayCalendar: "default" }];
    const query = { sort: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue(holidays) };
    const find = vi.spyOn(Holiday, "find").mockReturnValue(query as never);
    const update = vi.spyOn(Holiday, "findOneAndUpdate").mockResolvedValue(holidays[0] as never);
    const audit = vi.spyOn(AuditLog, "create").mockResolvedValue([] as never);
    try {
      const { body } = await request(hr).get("/holidays").expect(200);
      expect(body.data).toEqual(holidays);
      expect(find).toHaveBeenCalledWith({ active: true });

      await request(hr).post("/holidays").send({
        date: "2026-12-26", name: "Boxing Day", holidayCalendar: "default",
      }).expect(201);
      expect(update).toHaveBeenCalledWith(
        { date: "2026-12-26", active: false },
        { $set: { date: "2026-12-26", name: "Boxing Day", holidayCalendar: "default", active: true } },
        expect.objectContaining({ upsert: true, new: true, runValidators: true }),
      );
      expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "holiday.create" }));

      await request(superAdmin).get("/holidays").expect(200);
      await request(superAdmin).post("/holidays").send({
        date: "2026-12-27", name: "Holiday", holidayCalendar: "default",
      }).expect(403);
      await request(superAdmin).put("/holidays/0123456789abcdef01234567").send({
        date: "2026-12-27", name: "Holiday", holidayCalendar: "default",
      }).expect(403);
      await request(superAdmin).delete("/holidays/0123456789abcdef01234567").expect(403);
      expect(update).toHaveBeenCalledTimes(1);
      expect(audit).toHaveBeenCalledTimes(1);
    } finally {
      find.mockRestore();
      update.mockRestore();
      audit.mockRestore();
    }
  });

  it("limits birthday updates to authorized creators and the leader's agent roster", async () => {
    const url = "/employees/NEST-AGT-0010/date-of-birth";
    const payload = { dateOfBirth: "2000-02-29" };
    const tl = appFor("employee", "team-leader");
    const keys = vi.spyOn(WorkforceRole, "distinct").mockResolvedValue([] as never);
    const update = vi.spyOn(Employee, "updateOne").mockResolvedValue({ matchedCount: 1 } as never);
    const audit = vi.spyOn(AuditLog, "create").mockResolvedValue([] as never);
    try {
      await request(appFor("employee", "floor-admin")).put(url).send(payload).expect(403);
      await request(tl).put(url).send({ dateOfBirth: "2025-02-29" }).expect(400);
      await request(tl).put(url).send({ dateOfBirth: "2999-01-01" }).expect(400);
      await request(tl).put(url).send({ ...payload, role: "super-admin" }).expect(400);
      expect(update).not.toHaveBeenCalled();
      await request(tl).put(url).send(payload).expect(204);
      expect(update).toHaveBeenCalledWith(expect.objectContaining({
        employeeId: "NEST-AGT-0010", team: account.team, role: "employee", workforceRole: { $in: ["calling-agent", null] },
        $or: [{ department: account.department }, { reportingManager: "TL001" }],
      }), { $set: payload }, { runValidators: true });
      await request(appFor("employee", "hr")).put(url).send({ dateOfBirth: null }).expect(204);
      expect(update.mock.calls[1][1]).toEqual({ $unset: { dateOfBirth: 1 } });
      update.mockResolvedValueOnce({ matchedCount: 0 } as never);
      await request(tl).put(url).send(payload).expect(404);
      expect(audit).toHaveBeenCalledTimes(2);
    } finally {
      keys.mockRestore();
      update.mockRestore();
      audit.mockRestore();
    }
  });

  it("separates role categories and live breaks from the selected reporting dates", async () => {
    const now = new Date();
    const agent = new Employee({ employeeId: "A", department: "Management", workforceRole: "calling-agent" });
    const lead = new Employee({ employeeId: "L", workforceRole: "team-leader" });
    const custom = new Employee({ employeeId: "C", workforceRole: "custom-agent" });
    const query = (values: unknown[]) => ({
      select: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis(), lean: async () => values,
    });
    const people = vi.spyOn(Employee, "find").mockReturnValue(query([agent, lead, custom]) as never);
    const roles = vi.spyOn(WorkforceRole, "find").mockReturnValue(query([{ key: "custom-agent", category: "agent" }]) as never);
    const records = vi.spyOn(Attendance, "find").mockReturnValue(query([
      { employee: agent._id, businessDate: "2025-12-20", checkedInAt: now, status: "on-break",
        breaks: [{ startedAt: now, category: "Tea Break" }] },
      { employee: lead._id, businessDate: "2025-12-20", checkedOutAt: now },
      { employee: custom._id, businessDate: "2025-12-20", checkedInAt: now, status: "working", breaks: [] },
    ]) as never);
    try {
      const { body } = await request(appFor("super-admin")).get("/management/dashboard?from=2025-01-01&to=2025-01-31").expect(200);
      expect(body.data.rows).toEqual([]);
      expect(body.data.people).toMatchObject([
        { id: "A", category: "agent", current: true, live: { status: "on-break", breakCategory: "Tea Break", since: now.toISOString() } },
        { id: "L", category: "management", current: false, completedToday: true },
        { id: "C", category: "agent", current: true, live: { status: "working" } },
      ]);
    } finally {
      people.mockRestore();
      roles.mockRestore();
      records.mockRestore();
    }
  });

  it("restricts the dashboard to attendance viewers and validates the range", async () => {
    const path = "/management/dashboard?from=2026-01-01&to=2026-01-31";
    await request(appFor("employee", "tech")).get(path).expect(403);
    await request(appFor("super-admin")).get("/management/dashboard?from=2026-02-30&to=2026-03-01").expect(400);
    await request(appFor("super-admin")).get("/management/dashboard?from=2024-01-01&to=2026-03-01").expect(400);
  });

  it.each(["super-admin", "hr", "floor-admin", "team-leader", "rm"])("scopes dashboard rows for %s and subtracts breaks", async role => {
    const person = {
      _id: new Employee()._id, employeeId: "EMP1", name: "Test",
      department: account.department, team: account.team,
    };
    const query = (rows: unknown[]) => ({
      select: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue(rows),
    });
    const agents = vi.spyOn(WorkforceRole, "distinct").mockResolvedValue([] as never);
    const people = vi.spyOn(Employee, "find").mockReturnValue(query([person]) as never);
    const creationAudit = role === "rm"
      ? mockEmployeeCreationAudit([{ actorId: "EMP1", resourceId: "AGT1" }])
      : undefined;
    const records = vi.spyOn(Attendance, "find").mockReturnValue(query([
      { employee: person._id, businessDate: "2026-01-02", checkedInAt: new Date("2026-01-02T04:00Z"),
        checkedOutAt: new Date("2026-01-02T12:00Z"), status: "checked-out",
        breaks: [{ startedAt: new Date("2026-01-02T07:00Z"), endedAt: new Date("2026-01-02T07:30Z") }] },
      { employee: person._id, businessDate: "2026-02-01", checkedOutAt: null },
    ]) as never);
    try {
      const app = appFor(role === "super-admin" ? role : "employee", role);
      const { body } = await request(app).get("/management/dashboard?from=2026-01-01&to=2026-01-31").expect(200);
      if (role === "team-leader") {
        expect(people).toHaveBeenCalledWith(expect.objectContaining({
          team: account.team, $or: [{ department: account.department }, { reportingManager: "TL001" }],
          workforceRole: { $in: ["calling-agent", null] },
        }));
      } else if (role === "rm") {
        expect(people.mock.calls[1][0]).toEqual(expect.objectContaining({
          role: "employee", workforceRole: { $in: ["calling-agent", null] },
          $or: [
            { department: account.department, team: account.team },
            { reportingManager: "TL001" },
            { reportingManager: { $in: ["EMP1"] } },
            { createdBy: { $in: ["EMP1"] }, reportingManager: { $in: [null, ""] } },
            { employeeId: { $in: ["AGT1"] }, reportingManager: { $in: [null, ""] } },
          ],
        }));
      } else {
        expect(people).toHaveBeenCalledWith(role === "floor-admin"
          ? { archived: { $ne: true }, role: { $ne: "super-admin" }, department: account.department, team: account.team }
          : { archived: { $ne: true }, role: { $ne: "super-admin" } });
      }
      expect(records).toHaveBeenCalledWith(expect.objectContaining({ employee: { $in: [person._id] } }));
      expect(body.data.rows).toEqual([expect.objectContaining({ id: "EMP1", net: 27000000, breaks: 1800000 })]);
      expect(body.data.people[0]).toMatchObject({ id: "EMP1", team: account.team });
      expect(body.data.people[0].current).toBe(true);
    } finally {
      agents.mockRestore();
      people.mockRestore();
      creationAudit?.mockRestore();
      records.mockRestore();
    }
  });

  it.each([
    { roleKey: "hr", roleName: "HR", roleCategory: "management", employeeId: "NEST-MGT-0020" },
    { roleKey: "calling-agent", roleName: "Calling Agent", roleCategory: "agent", employeeId: "NEST-AGT-0020" },
  ])("issues credentials for $roleName and keeps the plaintext out of storage", async ({ roleKey, roleName, roleCategory, employeeId }) => {
    const create = vi.spyOn(Employee, "create").mockResolvedValueOnce(new Employee({ ...account, employeeId }) as never);
    try {
      const { body } = await request(appFor("super-admin")).post("/admin/employees")
        .send({ ...account, roleKey, employeeId: employeeId.toLowerCase() }).expect(201);
      expect(body.data).toMatchObject({ employeeId, roleName, email: account.email });
      const stored = create.mock.calls[0][0] as unknown as Record<string, string>;
      expect(stored).toMatchObject({ workforceRole: roleKey, employeeId });
      expect(stored).not.toHaveProperty("password");
      expect(await bcrypt.compare(body.data.password, stored.passwordHash)).toBe(true);
      expect(await workforceAccess(new Employee(stored))).toMatchObject({ roleKey, roleCategory });
    } finally {
      create.mockRestore();
    }
  });

  it("stores an active in-scope reporting manager on a new account", async () => {
    const manager = new Employee({
      employeeId: "NEST-MGT-0001", workforceRole: "hr", department: "Operations", team: "Support",
      shift: { name: "General", start: "09:00", end: "18:00" },
    });
    const findOne = vi.spyOn(Employee, "findOne").mockReturnValue({
      select: vi.fn().mockResolvedValue(manager),
    } as never);
    const create = vi.spyOn(Employee, "create").mockResolvedValueOnce(new Employee(account) as never);
    try {
      await request(appFor("super-admin")).post("/admin/employees")
        .send({ ...account, reportingManager: "nest-mgt-0001" }).expect(201);
      expect(create.mock.calls[0][0]).toMatchObject({
        reportingManager: "NEST-MGT-0001", createdBy: "TL001",
      });
    } finally {
      findOne.mockRestore();
      create.mockRestore();
    }
  });

  it("only reveals pending generated passwords to Super Admin and records each view", async () => {
    const app = appFor("super-admin");
    const create = vi.spyOn(Employee, "create").mockResolvedValueOnce(new Employee(account) as never);
    const audit = vi.spyOn(AuditLog, "create").mockResolvedValue([]);
    try {
      const result = await request(app).post("/admin/employees").send(account).expect(201);
      const stored = new Employee(create.mock.calls[0][0]);
      expect(stored.initialPasswordNonce).toHaveLength(64);
      const url = "/admin/initial-password/" + account.employeeId;
      const find = vi.spyOn(Employee, "findOne").mockReturnValue({
        select: async () => stored.initialPasswordNonce ? stored : null,
      } as never);
      vi.spyOn(Employee, "exists").mockResolvedValue({ _id: stored._id });
      await request(appFor("employee", "hr")).post(url).send({}).expect(403);
      expect(find).not.toHaveBeenCalled();
      const lookup = await request(app).post(url).send({}).expect(200);
      expect(lookup.body.data.password).toBe(result.body.data.password);
      expect(audit).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(audit.mock.calls)).not.toContain(result.body.data.password);
      stored.initialPasswordNonce = undefined;
      await request(app).post(url).send({}).expect(200, { data: { available: false } });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("lets HR issue team leader credentials but blocks broader roles", async () => {
    const app = appFor("employee", "hr");
    const create = vi.spyOn(Employee, "create")
      .mockResolvedValueOnce(new Employee(account) as never)
      .mockResolvedValueOnce(new Employee({ ...account, workforceRole: "tech" }) as never);
    const find = vi.spyOn(WorkforceRole, "find").mockReturnValue({
      sort: vi.fn().mockReturnThis(), lean: async () => [],
    } as never);
    try {
      const roles = await request(app).get("/admin/account-roles").expect(200);
      expect(roles.body.data.map((r: { key: string }) => r.key)).toEqual(["hr", "floor-admin", "am", "team-leader", "rm", "tech", "calling-agent"]);
      expect(roles.body.data).toEqual(expect.arrayContaining([
        { key: "floor-admin", name: "Floor Admin", category: "management", status: "active" },
        { key: "am", name: "AM (Assistant Manager)", category: "management", status: "active" },
        { key: "rm", name: "RM (Reporting Manager)", category: "management", status: "active" },
        { key: "tech", name: "Tech", category: "management", status: "active" },
      ]));
      const directoryQuery = {
        sort: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([]),
      };
      find.mockReturnValue(directoryQuery as never);
      const directory = await request(appFor("super-admin")).get("/admin/roles").expect(200);
      expect(directory.body.data).toEqual(expect.arrayContaining([
        expect.objectContaining({ key: "rm", name: "RM (Reporting Manager)", category: "management", scope: "team" }),
        expect.objectContaining({ key: "tech", name: "Tech", category: "management" }),
      ]));
      await request(app).post("/admin/employees").send({ ...account, roleKey: "team-leader" }).expect(201);
      const { body } = await request(app).post("/admin/employees")
        .send({ ...account, employeeId: "NEST-TECH-0020", roleKey: "tech" }).expect(201);
      expect(body.data.roleName).toBe("Tech");
      await request(app).post("/admin/employees").send({ ...account, roleKey: "admin" }).expect(403);
      await request(app).post("/admin/employees").send({ ...account, roleKey: "super-admin" }).expect(400);
      expect(create).toHaveBeenCalledTimes(2);
    } finally {
      create.mockRestore();
      find.mockRestore();
    }
  });

  it.each([
    { roleKey: "floor-admin", scope: "team" },
    { roleKey: "am", scope: "department" },
    { roleKey: "rm", scope: "team" },
    { roleKey: "tech", scope: "department" },
  ])("lets HR create a scoped $roleKey account without granting provisioning rights", async ({ roleKey, scope }) => {
    const create = vi.spyOn(Employee, "create").mockResolvedValueOnce(new Employee(account) as never);
    try {
      await request(appFor("employee", "hr")).post("/admin/employees").send({ ...account, roleKey }).expect(201);
      const stored = new Employee(create.mock.calls[0][0]);
      const access = await workforceAccess(stored);
      expect(access).toMatchObject({ roleKey, roleCategory: "management", scope });
      if (roleKey === "rm") {
        expect(access.permissions).toEqual(expect.arrayContaining(["employee.view", "attendance.view"]));
        expect(access.permissions).not.toContain("employee.create");
      }
      if (roleKey === "tech") {
        expect(access.permissions).not.toContain("employee.view");
        await request(appFor("employee", "tech")).get("/employees").expect(403);
        await request(appFor("employee", "tech")).get("/management/workforce").expect(403);
      }
      await request(appFor("employee", roleKey)).post("/admin/employees").send(account).expect(403);
      expect(create).toHaveBeenCalledTimes(1);
    } finally {
      create.mockRestore();
    }
  });

  it("allows TLs to issue only their own team's Calling Agent credentials", async () => {
    const tl = appFor("employee", "team-leader");
    const agent = { ...account, roleKey: "calling-agent", employeeId: "NEST-AGT-0090" };
    const create = vi.spyOn(Employee, "create").mockResolvedValueOnce(new Employee(agent) as never);
    try {
      const roles = await request(tl).get("/admin/account-roles").expect(200);
      expect(roles.body.data).toEqual([expect.objectContaining({ key: "calling-agent" })]);
      await request(tl).post("/admin/employees").send(agent).expect(201);
      await request(tl).post("/admin/employees").send(account).expect(403);
      await request(tl).post("/admin/employees").send({ ...agent, team: "Other" }).expect(403);
      await request(tl).post("/admin/employees").send({ ...agent, reportingManager: "OTHER" }).expect(400);
      await request(tl).put("/admin/employees/TEST/role").send({ roleKey: "hr" }).expect(403);
      expect(create).toHaveBeenCalledTimes(1);
      expect(create.mock.calls[0][0]).toMatchObject({ workforceRole: "calling-agent", team: account.team });
    } finally {
      create.mockRestore();
    }
  });

  it.each(["/admin/employees", "/employees"])("saves an agent in another department under the signed-in TL via %s", async path => {
    const tl = appFor("employee", "team-leader");
    const agent = { employeeId: "NEST-AGT-0091", name: "Test Agent", email: "agent@example.org", dateOfBirth: "1990-08-16",
      department: "Sales", team: account.team };
    const create = vi.spyOn(Employee, "create").mockResolvedValueOnce(new Employee(agent) as never);
    try {
      const input = path === "/employees" ? agent : { ...agent, roleKey: "calling-agent", shift: account.shift };
      await request(tl).post(path).send({ ...input, team: "Other" }).expect(403);
      await request(tl).post(path).send(input).expect(201);
      expect(create).toHaveBeenCalledOnce();
      expect(create.mock.calls[0][0]).toMatchObject({
        ...agent, reportingManager: "TL001", createdBy: "TL001", workforceRole: "calling-agent",
      });
    } finally {
      create.mockRestore();
    }
  });

  it("limits TL attendance to agent roles in the assigned team", async () => {
    const tl = appFor("employee", "team-leader");
    const keys = vi.spyOn(WorkforceRole, "distinct").mockResolvedValue(["custom-agent"] as never);
    const rows = vi.spyOn(Employee, "aggregate").mockResolvedValue([]);
    try {
      await request(tl).get("/management/attendance?search=Jane").expect(200);
      expect(keys).toHaveBeenCalledWith("key", { category: "agent" });
      expect(rows.mock.calls[0][0]?.[0]).toEqual({ $match: { $and: [
        { archived: { $ne: true }, role: "employee", team: "Support", $or: [{ department: "Operations" }, { reportingManager: "TL001" }],
          workforceRole: { $in: ["calling-agent", "custom-agent", null] } },
        { $or: ["employeeId", "name", "email", "department", "team", "designation"]
          .map(field => ({ [field]: { $regex: "Jane", $options: "i" } })) },
      ] } });
    } finally {
      keys.mockRestore();
      rows.mockRestore();
    }
  });

  it("returns RM agent check-in, checkout, break activity, and working totals", async () => {
    const rm = appFor("employee", "rm");
    const breakStartedAt = new Date(Date.now() - 20_000);
    const checkedInAt = new Date(Date.now() - 60_000);
    const leaders = vi.spyOn(Employee, "find").mockReturnValue({
      select: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([{ employeeId: "TL1", name: "Team Lead" }]),
    } as never);
    const creationAudit = mockEmployeeCreationAudit([{ actorId: "TL1", resourceId: "AGT1" }]);
    const agentRoles = vi.spyOn(WorkforceRole, "distinct").mockResolvedValue([] as never);
    const agentAttendance = vi.spyOn(Employee, "aggregate").mockResolvedValue([{
      employeeId: "AGT1", name: "Test Agent", email: "agent@example.org",
      department: "Operations", team: "Support", active: true, shift: account.shift,
      attendanceStatus: "on-break", checkedInAt, checkedOutAt: null,
      breaks: [{ category: "Tea Break", startedAt: breakStartedAt, endedAt: null }],
    }] as never);
    try {
      const { body } = await request(rm).get("/management/attendance").expect(200);
      expect(body.data.asOf).toBeTruthy();
      expect(body.data.employees[0]).toMatchObject({
        employeeId: "AGT1", attendanceStatus: "on-break", teamLeaderName: "Team Lead",
        breaks: [{ category: "Tea Break", startedAt: breakStartedAt.toISOString(), endedAt: null }],
      });
      expect(body.data.employees[0].totals).toMatchObject({
        breaks: expect.any(Number), elapsed: expect.any(Number), net: expect.any(Number),
      });
      expect(body.data.employees[0].totals.elapsed).toBeGreaterThan(50_000);
      expect(body.data.employees[0].totals.breaks).toBeGreaterThan(15_000);
      expect(agentAttendance.mock.calls[0]?.[0]?.[0]).toMatchObject({
        $match: { $and: [expect.objectContaining({
          workforceRole: { $in: ["calling-agent", null] },
          $or: expect.arrayContaining([
            { reportingManager: "TL001" }, { reportingManager: { $in: ["TL1"] } },
            { createdBy: { $in: ["TL1"] }, reportingManager: { $in: [null, ""] } },
            { employeeId: { $in: ["AGT1"] }, reportingManager: { $in: [null, ""] } },
          ]),
        })] },
      });
      const projection = agentAttendance.mock.calls[0]?.[0]?.[8];
      expect(projection && "$project" in projection ? projection.$project : undefined).toMatchObject({
        email: 1, shift: 1, checkedInAt: "$record.checkedInAt",
        checkedOutAt: "$record.checkedOutAt",
        breaks: { $ifNull: ["$record.breaks", []] },
      });
      expect(leaders).toHaveBeenCalledWith(expect.objectContaining({
        workforceRole: "team-leader", $or: expect.arrayContaining([
          { reportingManager: "TL001" },
          { department: "Operations", team: "Support" },
        ]),
      }));
    } finally {
      leaders.mockRestore();
      creationAudit.mockRestore();
      agentRoles.mockRestore();
      agentAttendance.mockRestore();
    }
  });

  it("returns per-Team-Leader agent totals and live attendance statuses to an RM", async () => {
    const rm = appFor("employee", "rm");
    const teamLeaders = [{ employeeId: "TL1", name: "Team Lead", team: "Support", active: true, archived: false }];
    const leaderQuery = {
      select: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue(teamLeaders),
    };
    const leaders = vi.spyOn(Employee, "find").mockReturnValue(leaderQuery as never);
    const creationAudit = mockEmployeeCreationAudit([{ actorId: "TL1", resourceId: "AGT1" }]);
    const agentRoles = vi.spyOn(WorkforceRole, "distinct").mockResolvedValue([] as never);
    const grouped = vi.spyOn(Employee, "aggregate").mockResolvedValue([
      { _id: "TL1", assigned: 3, working: 1, onBreak: 1, checkedOut: 1, notCheckedIn: 0 },
      { _id: "__direct__", assigned: 1, working: 0, onBreak: 0, checkedOut: 0, notCheckedIn: 1 },
    ] as never);
    try {
      const { body, headers } = await request(rm)
        .get("/management/attendance/team-leaders?date=2026-12-18").expect(200);
      expect(body.data).toMatchObject({
        date: "2026-12-18",
        teamLeaders,
        assignments: [
          { teamLeaderId: "TL1", name: "Team Lead", assigned: 3, working: 1, onBreak: 1, checkedOut: 1, notCheckedIn: 0 },
          { teamLeaderId: null, name: "Direct to RM", assigned: 1, working: 0, onBreak: 0, checkedOut: 0, notCheckedIn: 1 },
        ],
      });
      expect(headers["cache-control"]).toContain("no-store");
      expect(creationAudit).toHaveBeenCalledWith({
        actorId: { $in: ["TL1"] }, action: "employee.create", resourceType: "employee",
      });
      expect(grouped.mock.calls[0]?.[0]?.[0]).toMatchObject({ $match: {
        archived: { $ne: true }, role: "employee", workforceRole: { $in: ["calling-agent", null] },
      } });
      expect(grouped.mock.calls[0]?.[0]?.[0]).toMatchObject({ $match: {
        $or: expect.arrayContaining([
          { createdBy: { $in: ["TL1"] }, reportingManager: { $in: [null, ""] } },
          { employeeId: { $in: ["AGT1"] }, reportingManager: { $in: [null, ""] } },
        ]),
      } });
      expect(grouped.mock.calls[0]?.[0]?.[3]).toMatchObject({
        $group: { _id: { $switch: { branches: expect.arrayContaining([{
          case: { $and: [
            { $eq: [{ $ifNull: ["$reportingManager", null] }, null] },
            { $or: [
              { $eq: ["$createdBy", "TL1"] },
              { $in: ["$employeeId", ["AGT1"]] },
            ] },
          ] },
          then: "TL1",
        }]) } } },
      });
      expect(leaders).toHaveBeenCalledWith(expect.objectContaining({ workforceRole: "team-leader" }));
    } finally {
      leaders.mockRestore();
      creationAudit.mockRestore();
      agentRoles.mockRestore();
      grouped.mockRestore();
    }
  });

  it("prevents non-RMs and out-of-scope leaders from filtering agent attendance", async () => {
    await request(appFor("employee", "team-leader"))
      .get("/management/attendance?teamLeader=TL1").expect(403);
    await request(appFor("employee", "team-leader"))
      .get("/management/attendance/team-leaders").expect(403);

    const rm = appFor("employee", "rm");
    const leaderQuery = {
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([{ employeeId: "TL1", name: "Team Lead" }]),
    };
    const leaders = vi.spyOn(Employee, "find").mockReturnValue(leaderQuery as never);
    const creationAudit = mockEmployeeCreationAudit();
    const grouped = vi.spyOn(Employee, "aggregate").mockResolvedValue([] as never);
    const agentRoles = vi.spyOn(WorkforceRole, "distinct").mockResolvedValue([] as never);
    try {
      await request(rm).get("/management/attendance?teamLeader=OTHER").expect(403);
      expect(grouped).not.toHaveBeenCalled();
      await request(rm).get("/management/attendance?teamLeader=TL1").expect(200);
      expect(grouped.mock.calls[0]?.[0]?.[0]).toMatchObject({
        $match: { $and: expect.arrayContaining([
          { $or: expect.arrayContaining([{ reportingManager: "TL1" }]) },
        ]) },
      });
    } finally {
      leaders.mockRestore();
      creationAudit.mockRestore();
      grouped.mockRestore();
      agentRoles.mockRestore();
    }
  });

  it("searches the employee directory within the team leader's scope", async () => {
    const tl = appFor("employee", "team-leader");
    const keys = vi.spyOn(WorkforceRole, "distinct").mockResolvedValue([] as never);
    const query = {
      select: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis(), skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([]),
    };
    const find = vi.spyOn(Employee, "find").mockReturnValue(query as never);
    const count = vi.spyOn(Employee, "countDocuments").mockResolvedValue(0 as never);
    try {
      await request(tl).get("/employees?search=Jane&department=Operations&status=active").expect(200);
      expect(find.mock.calls[0][0]).toEqual({ $and: [
        { archived: { $ne: true }, role: "employee", team: "Support", $or: [{ department: "Operations" }, { reportingManager: "TL001" }],
          workforceRole: { $in: ["calling-agent", null] } },
        { department: "Operations" },
        { active: true },
        { $or: ["employeeId", "name", "email", "department", "team", "designation"]
          .map(field => ({ [field]: { $regex: "Jane", $options: "i" } })) },
      ] });
      expect(query.select).toHaveBeenCalledWith("employeeId name email department team designation active suspended shift workforceRole");
      expect(count).toHaveBeenCalledTimes(1);
    } finally {
      find.mockRestore();
      count.mockRestore();
      keys.mockRestore();
    }
  });

  it("offers only active management employees as reporting-manager choices", async () => {
    const hr = appFor("employee", "hr");
    const keys = vi.spyOn(WorkforceRole, "distinct").mockResolvedValue(["custom-manager"] as never);
    const query = {
      select: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([]),
    };
    const find = vi.spyOn(Employee, "find").mockReturnValue(query as never);
    try {
      await request(hr).get("/employees/reporting-managers").expect(200);
      expect(find.mock.calls[0][0]).toMatchObject({
        archived: { $ne: true }, role: "employee", active: true,
        workforceRole: { $in: expect.arrayContaining(["hr", "team-leader", "custom-manager"]) },
      });
      expect(query.select).toHaveBeenCalledWith("employeeId name department team");
    } finally {
      keys.mockRestore();
      find.mockRestore();
    }
  });

  it("limits employee detail access to the assigned team and keeps payroll and tickets HR-only", async () => {
    const tl = appFor("employee", "team-leader");
    const keys = vi.spyOn(WorkforceRole, "distinct").mockResolvedValue([] as never);
    const target = new Employee({
      employeeId: "NEST-AGT-0010", dateOfBirth: "1992-06-03", name: "Team Agent", email: "agent@example.org",
      department: "Operations", team: "Support", workforceRole: "calling-agent",
      shift: { name: "Day", start: "09:00", end: "18:00" },
    });
    const select = vi.fn().mockResolvedValue(target);
    const findOne = vi.spyOn(Employee, "findOne").mockReturnValue({ select } as never);
    const attendanceQuery = {
      sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([]),
    };
    const attendance = vi.spyOn(Attendance, "find").mockReturnValue(attendanceQuery as never);
    const audit = vi.spyOn(AuditLog, "create").mockResolvedValue([] as never);
    const payroll = vi.spyOn(PayrollRecord, "find");
    const tickets = vi.spyOn(SupportTicket, "find");
    const activity = vi.spyOn(Activity, "find");
    try {
      const { body } = await request(tl).get("/employees/nest-agt-0010/details").expect(200);
      expect(findOne.mock.calls[0][0]).toEqual({
        archived: { $ne: true }, team: account.team, $or: [{ department: account.department }, { reportingManager: "TL001" }],
        role: "employee", workforceRole: { $in: ["calling-agent", null] },
        employeeId: "NEST-AGT-0010",
      });
      expect(body.data.sections).toEqual({ attendance: true, payroll: false, tickets: false, activity: false });
      expect(body.data.employee.dateOfBirth).toBe("1992-06-03");
      expect(body.data.employee.mobile).toBeNull();
      expect(attendance).toHaveBeenCalledWith({ employee: target._id });
      expect(payroll).not.toHaveBeenCalled();
      expect(tickets).not.toHaveBeenCalled();
      expect(activity).not.toHaveBeenCalled();
      expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "employee.details.view", resourceId: target.employeeId }));
    } finally {
      findOne.mockRestore();
      attendance.mockRestore();
      audit.mockRestore();
      payroll.mockRestore();
      tickets.mockRestore();
      activity.mockRestore();
      keys.mockRestore();
    }
  });

  it("allows an RM to open agent details through an inactive assigned Team Leader", async () => {
    const rm = appFor("employee", "rm");
    const target = new Employee({
      employeeId: "NEST-AGT-0099", dateOfBirth: "1992-06-03", name: "Remote Team Agent",
      email: "agent@example.org", department: "Customer Care", team: "Survey",
      workforceRole: "calling-agent", reportingManager: "LEAD1",
      shift: { name: "Day", start: "09:00", end: "18:00" },
    });
    const leaders = vi.spyOn(Employee, "find").mockReturnValue({
      select: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([
        { employeeId: "LEAD1", active: false, archived: true },
      ]),
    } as never);
    const creationAudit = mockEmployeeCreationAudit();
    const roles = vi.spyOn(WorkforceRole, "distinct").mockResolvedValue([] as never);
    const findOne = vi.spyOn(Employee, "findOne").mockReturnValue({
      select: vi.fn().mockResolvedValue(target),
    } as never);
    const attendanceQuery = {
      sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([]),
    };
    const attendance = vi.spyOn(Attendance, "find").mockReturnValue(attendanceQuery as never);
    const audit = vi.spyOn(AuditLog, "create").mockResolvedValue([] as never);
    try {
      const { body } = await request(rm).get("/employees/NEST-AGT-0099/details").expect(200);
      expect(leaders).toHaveBeenCalledWith({
        role: "employee", workforceRole: "team-leader",
        $or: [
          { reportingManager: "TL001" },
          { department: "Operations", team: "Support" },
        ],
      });
      expect(findOne.mock.calls[0]?.[0]).toMatchObject({
        employeeId: "NEST-AGT-0099", workforceRole: { $in: ["calling-agent", null] },
        $or: expect.arrayContaining([
          { reportingManager: "TL001" },
          { reportingManager: { $in: ["LEAD1"] } },
        ]),
      });
      expect(body.data.employee.name).toBe("Remote Team Agent");
      expect(body.data.sections).toEqual({ attendance: true, payroll: false, tickets: false, activity: false });
      expect(attendance).toHaveBeenCalledWith({ employee: target._id });
    } finally {
      leaders.mockRestore();
      creationAudit.mockRestore();
      roles.mockRestore();
      findOne.mockRestore();
      attendance.mockRestore();
      audit.mockRestore();
    }
  });

  it("lets HR change an employee's reporting manager and stores the canonical employee ID", async () => {
    const hr = appFor("employee", "hr");
    const target = new Employee({
      employeeId: "NEST-AGT-0012", name: "Managed Employee", email: "managed@example.org",
      department: "Operations", team: "Support", workforceRole: "calling-agent",
      shift: { name: "Day", start: "09:00", end: "18:00" },
    });
    const manager = new Employee({
      employeeId: "NEST-MGT-0012", name: "Manager", email: "manager@example.org",
      department: "Operations", team: "Support", workforceRole: "hr",
      shift: { name: "Day", start: "09:00", end: "18:00" },
    });
    const findOne = vi.spyOn(Employee, "findOne")
      .mockReturnValueOnce({ select: vi.fn().mockResolvedValue(target) } as never)
      .mockReturnValueOnce({ select: vi.fn().mockResolvedValue(manager) } as never);
    const update = vi.spyOn(Employee, "findOneAndUpdate").mockResolvedValue(target as never);
    const audit = vi.spyOn(AuditLog, "create").mockResolvedValue([] as never);
    try {
      await request(hr).put("/employees/nest-agt-0012").send({ reportingManager: "nest-mgt-0012" }).expect(200);
      expect(update).toHaveBeenCalledWith(
        { archived: { $ne: true }, role: { $ne: "super-admin" }, employeeId: "NEST-AGT-0012" },
        { $set: { reportingManager: "NEST-MGT-0012" } },
        { new: true, runValidators: true },
      );
      expect(audit).toHaveBeenCalled();
    } finally {
      findOne.mockRestore();
      update.mockRestore();
      audit.mockRestore();
    }
  });

  it("includes attendance, payroll, support tickets and activity in HR Tech employee details", async () => {
    const hr = appFor("employee", "hr");
    const target = new Employee({
      employeeId: "NEST-TECH-0011", name: "Tech Employee", email: "tech-employee@example.org",
      department: "Operations", team: "Support", workforceRole: "tech",
      shift: { name: "Day", start: "09:00", end: "18:00" },
    });
    vi.spyOn(Employee, "findOne").mockReturnValue({ select: vi.fn().mockResolvedValue(target) } as never);
    const query = () => ({
      sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([]),
    });
    const attendance = vi.spyOn(Attendance, "find").mockReturnValue(query() as never);
    const payroll = vi.spyOn(PayrollRecord, "find").mockReturnValue(query() as never);
    const tickets = vi.spyOn(SupportTicket, "find").mockReturnValue(query() as never);
    const activity = vi.spyOn(Activity, "find").mockReturnValue(query() as never);
    const audit = vi.spyOn(AuditLog, "create").mockResolvedValue([] as never);
    try {
      const { body } = await request(hr).get("/employees/nest-tech-0011/details").expect(200);
      expect(body.data.sections).toEqual({ attendance: true, payroll: true, tickets: true, activity: true });
      expect(attendance).toHaveBeenCalledWith({ employee: target._id });
      expect(payroll).toHaveBeenCalledWith({ employee: target._id });
      expect(tickets).toHaveBeenCalledWith({ owner: target._id });
      expect(activity).toHaveBeenCalledWith({ employee: target._id });
      expect(audit).toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("filters live attendance to agent IDs for team leaders", async () => {
    const id = new Employee()._id;
    const keys = vi.spyOn(WorkforceRole, "distinct").mockResolvedValue([] as never);
    const agents = vi.spyOn(Employee, "find").mockReturnValue({
      select: vi.fn().mockReturnThis(), lean: async () => [{ _id: id }],
    } as never);
    const live = vi.spyOn(Attendance, "find").mockReturnValue({
      sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), lean: async () => [],
    } as never);
    try {
      await request(appFor("employee", "team-leader")).get("/live/attendance").expect(200);
      expect(agents.mock.calls[0][0]).toEqual({
        archived: { $ne: true }, role: "employee", team: "Support", $or: [{ department: "Operations" }, { reportingManager: "TL001" }],
        workforceRole: { $in: ["calling-agent", null] },
      });
      expect(live.mock.calls[0][0]).toEqual({ checkedOutAt: null, employee: { $in: [id] } });
    } finally {
      keys.mockRestore();
      agents.mockRestore();
      live.mockRestore();
    }
  });

  it("keeps leave decisions and other employees' tickets with HR, including confidential tickets", async () => {
    const tl = appFor("employee", "team-leader");
    const hr = appFor("employee", "hr");
    const chain = { sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), lean: async () => [] };
    const tickets = vi.spyOn(SupportTicket, "find").mockReturnValue(chain as never);
    const leaves = vi.spyOn(LeaveRequest, "find").mockReturnValue(chain as never);
    try {
      await request(tl).get("/leaves").expect(200);
      expect(leaves.mock.calls[0][0]).toEqual({ $or: [
        { assignedTeamLeader: expect.anything() }, { employee: expect.anything() },
      ] });
      await request(tl).post("/leaves/123/approve").send({}).expect(400);
      await request(tl).get("/tickets").expect(200);
      expect(tickets.mock.calls[0][0]).toEqual({ owner: expect.anything() });
      await request(hr).get("/tickets").expect(200);
      await request(hr).get("/leaves").expect(200);
      expect(tickets.mock.calls[1][0]).toEqual({});
      expect(leaves.mock.calls[1][0]).toEqual({});
    } finally {
      tickets.mockRestore();
      leaves.mockRestore();
    }
  });

  it("routes agent leave through the assigned Team Leader and RM", async () => {
    const agent = new Employee({
      employeeId: "AGT1", name: "Test Agent", email: "agent@example.org",
      department: "Operations", team: "Support", reportingManager: "TL1",
    });
    const teamLeader = new Employee({
      employeeId: "TL1", name: "Test Lead", email: "lead@example.org",
      department: "Operations", team: "Support", workforceRole: "team-leader", reportingManager: "RM1",
    });
    const regionalManager = new Employee({
      employeeId: "RM1", name: "Test RM", email: "rm@example.org",
      department: "Operations", team: "Support", workforceRole: "rm",
    });
    const app = express();
    app.use(express.json(), (_request, response, next) => { response.locals.employee = agent; next(); });
    const router = express.Router();
    mountExtendedRoutes(router);
    app.use(router);
    const findOne = vi.spyOn(Employee, "findOne")
      .mockReturnValueOnce({ select: vi.fn().mockResolvedValue(teamLeader) } as never)
      .mockReturnValueOnce({ select: vi.fn().mockResolvedValue(regionalManager) } as never);
    const exists = vi.spyOn(LeaveRequest, "exists").mockResolvedValue(null as never);
    const save = vi.spyOn(LeaveRequest.prototype, "save").mockResolvedValue(undefined as never);
    try {
      const { body } = await request(app).post("/leaves").send({
        leaveType: "Annual", startDate: "2026-12-20", endDate: "2026-12-21", reason: "Personal",
      }).expect(201);
      expect(body.data.status).toBe("pending-tl");
      expect(body.data.assignedTeamLeader).toBe(String(teamLeader._id));
      expect(body.data.assignedRegionalManager).toBe(String(regionalManager._id));
      expect(findOne).toHaveBeenCalledTimes(2);
      expect(exists).toHaveBeenCalledWith(expect.objectContaining({
        status: { $in: ["pending", "pending-tl", "pending-rm", "approved"] },
      }));
      expect(save).toHaveBeenCalledOnce();
    } finally {
      findOne.mockRestore();
      exists.mockRestore();
      save.mockRestore();
    }
  });

  it("moves an agent leave request from TL review to RM review, then finalizes it", async () => {
    const id = new Employee()._id.toString();
    const teamLeader = new Employee({
      employeeId: "TL1", name: "Test Lead", email: "lead@example.org",
      department: "Operations", team: "Support", workforceRole: "team-leader",
    });
    const regionalManager = new Employee({
      employeeId: "RM1", name: "Test RM", email: "rm@example.org",
      department: "Operations", team: "Support", workforceRole: "rm",
    });
    const makeApp = (actor: InstanceType<typeof Employee>) => {
      const app = express();
      app.use(express.json(), (_request, response, next) => { response.locals.employee = actor; next(); });
      const router = express.Router();
      mountExtendedRoutes(router);
      app.use(router);
      return app;
    };
    const update = vi.spyOn(LeaveRequest, "findOneAndUpdate")
      .mockResolvedValueOnce(new LeaveRequest({ _id: id, status: "pending-rm" }) as never)
      .mockResolvedValueOnce(new LeaveRequest({
        _id: id, status: "approved", employee: new Employee()._id, leaveType: "Annual",
        startDate: "2026-12-20", endDate: "2026-12-21",
      }) as never);
    const balance = vi.spyOn(LeaveBalance, "updateOne").mockResolvedValue({ modifiedCount: 1 } as never);
    try {
      const tlResult = await request(makeApp(teamLeader)).post(`/leaves/${id}/approve`).send({}).expect(200);
      expect(tlResult.body.data.status).toBe("pending-rm");
      expect(update.mock.calls[0][0]).toMatchObject({
        _id: id, assignedTeamLeader: teamLeader._id, status: "pending-tl",
      });
      expect(update.mock.calls[0]?.[1]).toMatchObject({ $set: { status: "pending-rm" } });

      const rmResult = await request(makeApp(regionalManager)).post(`/leaves/${id}/approve`).send({}).expect(200);
      expect(rmResult.body.data.status).toBe("approved");
      expect(update.mock.calls[1][0]).toMatchObject({
        _id: id, assignedRegionalManager: regionalManager._id, status: "pending-rm",
      });
      expect(update.mock.calls[1]?.[1]).toMatchObject({ $set: { status: "approved" } });
      expect(balance).toHaveBeenCalledOnce();
    } finally {
      update.mockRestore();
      balance.mockRestore();
    }
  });

  it("limits the RM roster to agents reporting through assigned Team Leaders regardless of the leader account status", async () => {
    const rm = new Employee({ employeeId: "RM1", department: "Operations", team: "Support", workforceRole: "rm" });
    const leaders = vi.spyOn(Employee, "find").mockReturnValue({
      select: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([{ employeeId: "TL1", active: false, archived: true }]),
    } as never);
    const creationAudit = mockEmployeeCreationAudit();
    const agentRoles = vi.spyOn(WorkforceRole, "distinct").mockResolvedValue(["custom-agent"] as never);
    try {
      const query = await rosterEmployees(rm, "team");
      expect(query).toEqual({
        archived: { $ne: true }, role: "employee",
        $or: [
          { department: "Operations", team: "Support" },
          { reportingManager: "RM1" },
          { reportingManager: { $in: ["TL1"] } },
          { createdBy: { $in: ["TL1"] }, reportingManager: { $in: [null, ""] } },
        ],
        workforceRole: { $in: ["calling-agent", "custom-agent", null] },
      });
      expect(leaders).toHaveBeenCalledWith({
        role: "employee", workforceRole: "team-leader",
        $or: [
          { reportingManager: "RM1" },
          { department: "Operations", team: "Support" },
        ],
      });
    } finally {
      leaders.mockRestore();
      creationAudit.mockRestore();
      agentRoles.mockRestore();
    }
  });

  it("excludes ordinary employees and the Super Admin target role", async () => {
    await request(appFor("employee")).post("/admin/employees").send(account).expect(403);
    await request(appFor("super-admin")).post("/admin/employees").send({ ...account, roleKey: "super-admin" }).expect(400);
  });

  it("keeps a custom agent role in the agent category", async () => {
    const find = vi.spyOn(WorkforceRole, "findOne").mockReturnValueOnce({
      lean: async () => ({
        key: "support-agent", name: "Support Agent", category: "agent", scope: "self", permissions: ["attendance.view"], status: "active",
      }),
    } as never);
    try {
      const access = await workforceAccess(new Employee({ workforceRole: "support-agent" }));
      expect(access).toMatchObject({ roleKey: "support-agent", roleCategory: "agent", scope: "self" });
    } finally {
      find.mockRestore();
    }
  });

  it("rejects privileged role creation and direct role updates through the older employee API", async () => {
    const { employeeId, email, name, department, team, roleKey } = account;
    await request(appFor("super-admin")).post("/employees")
      .send({ employeeId, email, name, department, team, workforceRole: "super-admin" }).expect(400);
    await request(appFor("super-admin")).put(`/employees/${employeeId}`).send({ workforceRole: roleKey }).expect(400);
  });
});
