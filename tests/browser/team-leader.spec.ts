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
      roleKey: "hr", scope: "organization", permissions: ["employee.create", "employee.view", "employee.assign"],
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
