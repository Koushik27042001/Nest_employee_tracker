import { expect, test } from "@playwright/test";

test("HR manages payroll holidays from the sidebar and Super Admin has read-only access", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-17T10:00:00Z") });
  let holidays: { _id: string; date: string; name: string; holidayCalendar: string }[] = [
    { _id: "holiday-1", date: "2026-12-25", name: "Christmas", holidayCalendar: "default" },
  ];
  let created: { date: string; name: string; holidayCalendar: string } | undefined;

  await page.route("**/api/v1/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/auth/session")) return route.fulfill({ json: { data: {
      role: "employee", roleKey: "hr", roleCategory: "management", name: "Test HR", employeeId: "HR1",
    } } });
    if (url.pathname.endsWith("/auth/csrf-token")) return route.fulfill({ json: { data: { token: "test" } } });
    if (url.pathname.endsWith("/holidays")) {
      if (route.request().method() === "POST") {
        created = route.request().postDataJSON();
        holidays = [...holidays, { _id: "holiday-2", ...created }];
      }
      return route.fulfill({ json: { data: holidays } });
    }
    return route.abort();
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Holiday calendar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "December 2026" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add holiday", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Tuesday, 22 December 2026" }).click();
  await expect(page.getByLabel("Holiday date")).toHaveValue("2026-12-22");
  await page.getByLabel("Holiday name").fill("HR-selected holiday");
  await page.getByRole("button", { name: "Save holiday" }).click();
  await expect.poll(() => created).toEqual({
    date: "2026-12-22", name: "HR-selected holiday", holidayCalendar: "default",
  });
  await expect(page.getByRole("button", { name: "Edit HR-selected holiday" })).toBeVisible();

  await page.route("**/api/v1/auth/session", route => route.fulfill({ json: { data: {
    role: "super-admin", name: "Test Admin", employeeId: "A1",
  } } }));
  await page.reload();
  await page.getByRole("button", { name: "Holiday calendar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Holidays in 2026 (2)" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add holiday" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "View Christmas" })).toBeVisible();
  await expect(page.locator(".holiday-dialog")).toHaveCount(0);
});
