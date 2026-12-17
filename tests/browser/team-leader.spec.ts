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
  await expect(page.getByLabel("Team", { exact: true })).not.toBeEditable();
  await page.getByLabel("New employee ID").fill("NEST-AGT-0020");
  await page.getByLabel("Full name").fill("Test Agent");
  await page.getByLabel("Official email").fill("agent@example.org");
  const sent = page.waitForRequest("**/api/v1/admin/employees");
  await page.getByRole("button", { name: "Create account and issue credentials" }).click();
  expect((await sent).postDataJSON()).toMatchObject({
    department: "Sales", team: "West", roleKey: "calling-agent", reportingManager: "TL001",
  });
  await expect(page.getByText("New sign-in credentials")).toBeVisible();
});
