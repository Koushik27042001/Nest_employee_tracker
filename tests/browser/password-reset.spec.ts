import { test, expect } from "@playwright/test";

test("request recovery and open the emailed link in the current tab", async ({ page }) => {
  const token = "a".repeat(64);
  await page.route("**/api/v1/auth/session", route => route.fulfill({ json: { data: null } }));
  await page.route("**/api/v1/auth/forgot-password", route => {
    expect(route.request().postDataJSON()).toEqual({ identifier: "EMP001" });
    return route.fulfill({ status: 202, json: { data: { message: "Check your registered work email." } } });
  });
  await page.route("**/api/v1/auth/reset-password", route => {
    expect(route.request().postDataJSON().token).toBe(token);
    return route.fulfill({ status: 204 });
  });
  await page.goto("/");
  await page.getByLabel("Employee ID or official email").fill("EMP001");
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page.getByRole("status")).toContainText("registered work email");
  await page.evaluate(value => { window.location.hash = "reset=" + value; }, token);
  await page.getByLabel("New password", { exact: true }).fill("Example-only-password1");
  await page.getByLabel("Confirm new password").fill("Example-only-password1");
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(page.getByRole("heading", { name: "Password updated" })).toBeVisible();
  expect(page.url()).not.toContain(token);
});
