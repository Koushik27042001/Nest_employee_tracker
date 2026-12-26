import { expect, test } from "@playwright/test";

test("one session check per attempt and recovery from a gateway outage", async ({ page }) => {
  let checks = 0;
  await page.route("**/api/v1/auth/session", route => ++checks === 1
    ? route.fulfill({ status: 503, contentType: "text/html", body: "Service unavailable" })
    : route.fulfill({ json: { data: null } }));
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Session verification");
  await expect(page.getByLabel("Employee ID or official email")).toBeVisible();
  expect(checks).toBe(1);
  await page.getByRole("button", { name: "Retry session" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByLabel("Employee ID or official email")).toBeVisible();
  expect(checks).toBe(2);
});

test("attendance and leave failures stay local and leave can recover", async ({ page }) => {
  let offline = true;
  await page.route("**/api/v1/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/auth/session")) return route.fulfill({ json: { data: {
      name: "Test Employee", employeeId: "E1", role: "employee", permissions: ["leave.create", "ticket.create"],
      shift: { name: "Day", start: "09:00", end: "18:00" },
    } } });
    if (url.pathname.endsWith("/attendance/overview")) return route.abort();
    if (offline && url.pathname.endsWith("/leaves/me")) return route.fulfill({
      status: 503, json: { error: { code: "NOT_READY", message: "Service unavailable" } },
    });
    return route.fulfill({ json: { data: [] } });
  });
  
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Attendance service");
  await page.getByRole("button", { name: "Leave requests" }).click();
  await expect(page.getByRole("alert")).toContainText("Leave requests service");
  offline = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("No leave requests yet.")).toBeVisible();
  await page.getByRole("button", { name: "Support tickets" }).click();
  await expect(page.getByText("No support tickets yet.")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});
