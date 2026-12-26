import { expect, test } from "@playwright/test";

test("Super Admin can cancel, suspend, reactivate and delete from Employees", async ({ page }) => {
  const actions: string[] = [];
  const person = { employeeId: "E1", name: "Test Agent", email: "agent@example.org", department: "Support",
    team: "West", active: true, suspended: false };
  await page.route("**/api/v1/**", route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const send = (data: unknown) => route.fulfill({ json: { data } });
    if (path.endsWith("/auth/session")) return send({ role: "super-admin", name: "Admin", employeeId: "A1" });
    if (path.endsWith("/auth/csrf-token")) return send({ token: "test-token" });
    if (path.endsWith("/employees")) {
      const rows = actions.includes("delete") ? [] : [person];
      return send({ rows, total: rows.length, page: 1, hasNext: false });
    }
    if (path.endsWith("/admin/employees/E1/access")) {
      expect(req.method()).toBe("POST");
      expect(req.headers()["x-csrf-token"]).toBe("test-token");
      const { action } = req.postDataJSON();
      actions.push(action);
      person.active = action === "reactivate";
      person.suspended = action === "suspend";
      return route.fulfill({ status: 204 });
    }
    return send([]);
  });
  await page.goto("/");
  const row = page.getByRole("row").filter({ hasText: "Test Agent" });
  const dialog = page.getByRole("dialog");
  await row.getByText("Delete").click();
  await expect(dialog).toContainText("Test Agent");
  await dialog.getByText("Cancel").click();
  expect(actions).toEqual([]);
  for (const label of ["Suspend", "Reactivate", "Delete"]) {
    await row.getByText(label, { exact: true }).click();
    await dialog.getByRole("button", { name: label + " account" }).click();
    if (label !== "Delete") await expect(row.getByText(label === "Suspend" ? "Suspended" : "Active")).toBeVisible();
  }
  await expect(page.getByText("No employees match these filters.")).toBeVisible();
  expect(actions).toEqual(["suspend", "reactivate", "delete"]);
  await page.getByRole("button", { name: /Add employee/ }).click();
  await expect(page.getByRole("heading", { name: "Create employee account" })).toBeInViewport();
});
