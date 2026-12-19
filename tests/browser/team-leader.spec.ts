import { test, expect } from "@playwright/test";

test("team leader enters a different department when creating a direct report", async ({ page }) => {
  await page.route("**/api/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    const data = path.endsWith("/auth/session") ? {
      name: "Test Lead", employeeId: "TL001", role: "employee", roleCategory: "management",
      department: "Management", team: "West", roleKey: "team-leader", scope: "team",
      permissions: ["employee.create", "employee.view", "attendance.view"],
    } : path.endsWith("/employees/reporting-managers") ? []
      : path.endsWith("/auth/csrf-token") ? { token: "test" }
      : path.endsWith("/admin/employees") ? { ...route.request().postDataJSON(), password: "test-only", roleName: "Calling Agent" }
      : { rows: [], page: 1, total: 0, pageSize: 50 };
    return route.fulfill({ json: { data } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Employee accounts" }).click();
  const department = page.getByLabel("Department", { exact: true });
  await expect(department).toBeEditable();
  await expect(department).toHaveValue("");
  await department.fill("Sales");
  await page.getByLabel("Date of birth").fill("1990-08-16");
  await expect(page.getByLabel("Team", { exact: true })).not.toBeEditable();
  await page.getByLabel("New employee ID").fill("NEST-AGT-0020");
  await page.getByLabel("Full name").fill("Test Agent");
  await page.getByLabel("Official email").fill("agent@example.org");
  const sent = page.waitForRequest("**/api/v1/admin/employees");
  await page.getByRole("button", { name: "Create account and issue credentials" }).click();
  expect((await sent).postDataJSON()).toMatchObject({
    dateOfBirth: "1990-08-16", department: "Sales", team: "West", roleKey: "calling-agent", reportingManager: "TL001",
  });
  await expect(page.getByText("New sign-in credentials")).toBeVisible();
});

test("HR can add a missing birth date and see the birthday on the dashboard", async ({ page }) => {
  let dateOfBirth: string | null = null;
  const agent = { employeeId: "EMP1", name: "Test Agent", department: "Sales", team: "West",
    email: "agent@example.org", active: true, shift: { name: "Day", start: "09:00", end: "18:00" } };
  await page.route("**/api/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/employees/EMP1/date-of-birth")) {
      expect(route.request().method()).toBe("PUT");
      dateOfBirth = route.request().postDataJSON().dateOfBirth;
      return route.fulfill({ status: 204 });
    }
    const data = path.endsWith("/auth/session") ? {
      name: "Test HR", employeeId: "HR1", role: "employee", roleCategory: "management",
      roleKey: "hr", scope: "organization", permissions: ["employee.create", "employee.view", "employee.assign", "attendance.view"],
    } : path.endsWith("/employees/reporting-managers") ? []
      : path.endsWith("/auth/csrf-token") ? { token: "test" }
      : path.endsWith("/details") ? { employee: { ...agent, dateOfBirth }, sections: {} }
      : path.endsWith("/management/dashboard") ? {
        asOf: "2026-06-01T12:00:00Z", people: [], rows: [],
        birthdays: dateOfBirth === "1991-06-02" ? [{ employeeId: "EMP1", name: agent.name, department: "Sales",
          date: "2026-06-02", daysUntil: 1 }] : [],
      } : { rows: [agent], page: 1, total: 1, pageSize: 50 };
    return route.fulfill({ json: { data } });
  });
  await page.goto("/");
  const open = page.getByRole("button", { name: "View details" });
  await open.click();
  const field = page.getByLabel("Date of birth");
  await expect(field).toHaveValue("");
  await field.fill("1991-06-02");
  await page.getByRole("button", { name: "Save date of birth" }).click();
  await expect(page.getByText("Date of birth updated.")).toBeVisible();
  await page.reload();
  await open.click();
  await expect(field).toHaveValue("1991-06-02");
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  const reminders = page.getByRole("region", { name: "Upcoming birthdays" });
  await expect(reminders).toContainText("Test Agent");
  await expect(reminders).toContainText("Tomorrow");
  await expect(reminders).not.toContainText("1991");
});

test("agent leave is approved by the assigned TL and then the RM", async ({ page }) => {
  let roleKey = "team-leader";
  let status = "pending-tl";
  const permissions = ["employee.view", "attendance.view", "leave.create", "leave.view", "leave.approve", "leave.reject"];
  const leave = {
    _id: "0123456789abcdef01234567", leaveType: "Annual leave",
    startDate: "2026-12-20", endDate: "2026-12-21", reason: "Personal",
    employee: { employeeId: "AGT1", name: "Test Agent", team: "West" },
  };
  await page.route("**/api/v1/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/auth/session")) return route.fulfill({ json: { data: {
      name: roleKey === "team-leader" ? "Test Lead" : "Test RM", employeeId: "MGT1",
      role: "employee", roleCategory: "management", roleKey, scope: "team", permissions,
      department: "Sales", team: "West", shift: { name: "Day", start: "09:00", end: "18:00" },
    } } });
    if (url.pathname.endsWith("/auth/csrf-token")) return route.fulfill({ json: { data: { token: "test" } } });
    if (url.pathname.endsWith("/leaves") && route.request().method() === "GET") {
      return route.fulfill({ json: { data: [{ ...leave, status }] } });
    }
    if (url.pathname.endsWith(`/${leave._id}/approve`)) {
      expect(route.request().method()).toBe("POST");
      status = roleKey === "team-leader" ? "pending-rm" : "approved";
      return route.fulfill({ json: { data: { ...leave, status } } });
    }
    if (url.pathname.endsWith("/employees")) return route.fulfill({ json: { data: { rows: [], page: 1, total: 0, pageSize: 50 } } });
    return route.fulfill({ json: { data: [] } });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Leave requests" }).click();
  await expect(page.getByText("Requested by Test Agent · AGT1 · West")).toBeVisible();
  await page.getByRole("button", { name: "Approve leave" }).click();
  await expect(page.getByText("Leave approved by the Team Leader and sent to the RM for review.")).toBeVisible();
  expect(status).toBe("pending-rm");

  roleKey = "rm";
  await page.reload();
  await page.getByRole("button", { name: "Leave requests" }).click();
  await expect(page.getByText("Team Leader approved · waiting for RM review.")).toBeVisible();
  await page.getByRole("button", { name: "Approve leave" }).click();
  await expect(page.getByText("Leave request approved.")).toBeVisible();
  expect(status).toBe("approved");
});

test("RM workforce roster shows agent attendance and break details", async ({ page }) => {
  let attendanceRequests = 0;
  let selectedTeamLeader = "";
  await page.route("**/api/v1/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/auth/session")) return route.fulfill({ json: { data: {
      name: "Test RM", employeeId: "RM1", role: "employee", roleCategory: "management",
      roleKey: "rm", scope: "team", permissions: ["employee.view", "attendance.view"],
      department: "Operations", team: "Support", shift: { name: "Day", start: "09:00", end: "18:00" },
    } } });
    if (url.pathname.endsWith("/management/attendance/team-leaders")) return route.fulfill({ json: { data: {
      date: "2026-12-18",
      teamLeaders: [{ employeeId: "TL1", name: "Team Lead", team: "Support", active: true, archived: false }],
      assignments: [{ teamLeaderId: "TL1", name: "Team Lead", assigned: 4, working: 2, onBreak: 1, checkedOut: 1, notCheckedIn: 0 }],
    } } });
    if (url.pathname.endsWith("/management/attendance")) {
      attendanceRequests += 1;
      selectedTeamLeader = url.searchParams.get("teamLeader") ?? "";
      return route.fulfill({ json: { data: {
        date: "2026-12-18", asOf: "2026-12-18T04:30:00.000Z", hasNext: false,
        employees: [{
          employeeId: "AGT1", name: "Test Agent", email: "agent@example.org", teamLeaderName: "Team Lead",
          designation: "Calling Agent", department: "Operations", team: "Support", active: true,
          attendanceStatus: "on-break", checkedInAt: "2026-12-18T03:30:00.000Z",
          checkedOutAt: null, shift: { name: "Day", start: "09:00", end: "18:00" },
          totals: { elapsed: 3_600_000, breaks: 300_000, net: 3_300_000 },
          breaks: [{ category: "Tea Break", startedAt: "2026-12-18T04:25:00.000Z", endedAt: null }],
        }],
      } } });
    }
    if (url.pathname.endsWith("/employees/AGT1/details")) return route.fulfill({ json: { data: {
      employee: {
        employeeId: "AGT1", name: "Test Agent", email: "agent@example.org",
        department: "Operations", team: "Support", designation: "Calling Agent",
        role: "employee", roleKey: "calling-agent", roleName: "Calling Agent", status: "Active",
        shift: { name: "Day", start: "09:00", end: "18:00" },
        personalEmail: null, mobile: null, emergencyContact: null,
      },
      sections: { attendance: true, payroll: false, tickets: false, activity: false },
      attendance: [{
        _id: "att-1", businessDate: "2026-12-18", checkedInAt: "2026-12-18T03:30:00.000Z",
        status: "on-break", totals: { elapsed: 3_600_000, breaks: 300_000, net: 3_300_000 },
      }],
      payroll: [], tickets: [], activity: [],
    } } });
    if (url.pathname.endsWith("/employees")) return route.fulfill({ json: { data: { rows: [], page: 1, total: 0, pageSize: 50 } } });
    return route.fulfill({ json: { data: [] } });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Workforce", exact: true }).click();
  const agentRow = page.getByRole("row").filter({ hasText: "AGT1" });
  const assignments = page.getByRole("region", { name: "Team Leader assignment summary" });
  await expect(assignments.getByRole("row").nth(1)).toContainText("4");
  await expect(assignments.getByRole("row").nth(1)).toContainText("2");
  await expect(agentRow).toContainText("On break");
  await expect(agentRow).toContainText("Team Lead");
  await expect(agentRow).toContainText("9:00");
  await expect(agentRow).toContainText("0h 55m");
  await expect(agentRow).toContainText("0h 5m");
  await expect(agentRow).toContainText("Tea Break");
  await expect(agentRow).toContainText("In progress");
  await expect(page.getByRole("columnheader", { name: "Net time" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Break time" })).toBeVisible();
  await expect(page.getByText(/Live status updated/u)).toBeVisible();
  await page.getByRole("combobox", { name: "Team Leader" }).selectOption("TL1");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect.poll(() => selectedTeamLeader).toBe("TL1");
  await page.getByRole("button", { name: "View details", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Test Agent · AGT1" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Attendance · latest 31 days" })).toBeVisible();

  const before = attendanceRequests;
  await page.getByRole("button", { name: "Workforce", exact: true }).click();
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect.poll(() => attendanceRequests).toBeGreaterThan(before);
});
