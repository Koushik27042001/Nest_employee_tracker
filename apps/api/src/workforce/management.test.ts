import bcrypt from "bcrypt";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { mayDelegateRole, mountManagementRoutes, scopeAllowsDelegation, workforceAccess, WorkforceRole } from "./management.ts";
import { Employee } from "./models.ts";
import { mountExtendedRoutes } from "./modules.ts";

describe("role assignment boundaries", () => {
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

describe("employee account provisioning", () => {
  const account = {
    employeeId: "nest-mgt-0020", email: "manager@example.org", name: "Test Manager",
    department: "Operations", team: "Support", roleKey: "hr",
    shift: { name: "General shift", start: "09:00", end: "18:00" },
  };

  function appFor(role: string) {
    const app = express();
    app.use(express.json(), (_request, response, next) => {
      response.locals.employee = new Employee({ role });
      next();
    });
    const router = express.Router();
    mountManagementRoutes(router);
    mountExtendedRoutes(router);
    app.use(router);
    return app;
  }

  it.each([
    { roleKey: "hr", roleName: "HR", roleCategory: "management", employeeId: "NEST-MGT-0020" },
    { roleKey: "calling-agent", roleName: "Calling Agent", roleCategory: "agent", employeeId: "NEST-AGT-0020" },
  ])("issues credentials for $roleName and stores only the hash", async ({ roleKey, roleName, roleCategory, employeeId }) => {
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

  it("reserves provisioning for Super Admin and excludes the Super Admin role", async () => {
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
