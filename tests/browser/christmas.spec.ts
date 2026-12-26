import { test, expect } from "@playwright/test";

test("Christmas greeting follows December in India and respects motion preferences", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-30T18:30:00Z"));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  let user = "";
  await page.route("**/api/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/auth/session")) return route.fulfill({ json: { data: user ? {
      employeeId: "TEST", name: "Test User", role: user, shift: { name: "Day", start: "09:00", end: "18:00" },
    } : null } });
    if (path.endsWith("/management/dashboard")) return route.fulfill({ json: { data: {
      people: [], rows: [], asOf: new Date(),
    } } });
    if (path.endsWith("/attendance/overview")) return route.fulfill({ json: { data: {
      serverTime: new Date(), record: null, history: [],
    } } });
    return route.fulfill({ json: { data: { rows: [], page: 1, total: 0, pageSize: 50 } } });
  });
  await page.goto("/");
  const greeting = page.getByRole("region", { name: "Christmas greeting" });
  await expect(greeting).toContainText("Merry Christmas!");
  await greeting.getByRole("button", { name: "Pause snowfall" }).click();
  await expect(greeting.locator("i").first()).toHaveCSS("animation-play-state", "paused");
  await page.getByLabel("Employee ID or official email").fill("TEST");
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  user = "employee";
  await page.reload();
  await greeting.getByRole("button", { name: "Resume snowfall" }).click();
  await expect(greeting.locator("i").first()).toHaveCSS("animation-play-state", "running");
  await page.getByRole("button", { name: "My attendance", exact: true }).click();
  await expect(greeting).toHaveCount(0);
  user = "super-admin";
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect(greeting).toBeVisible();
  await expect(greeting.locator(".christmas-snow")).toBeHidden();
  await expect(greeting.getByRole("button")).toHaveCount(0);
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await expect(greeting).toBeVisible();
  user = "";
  await page.clock.setFixedTime(new Date("2026-12-31T18:30:00Z"));
  await page.reload();
  await expect(page.locator(".portal-art img")).toHaveCount(2);
  await expect(page.locator(".portal-art img").first()).toBeVisible();
  await expect(greeting).toHaveCount(0);
});
