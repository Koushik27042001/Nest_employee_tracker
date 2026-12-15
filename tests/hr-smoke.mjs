import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const person = { _id: "a".repeat(24), name: "Test Employee", employeeId: "AGT001", team: "West", department: "Sales" };
  let hr = true;
  let slip;
  await page.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (!path.startsWith("/api/v1/")) {
      if (path !== "/" && !/^\/assets\/[\w.-]+$/.test(path)) return route.abort();
      return route.fulfill({ path: "apps/web/dist" + (path === "/" ? "/index.html" : path) });
    }
    const endpoint = path.slice(7);
    if (endpoint === "/hr/payroll" && request.method() === "PUT") {
      const body = request.postDataJSON();
      assert.equal(body.basic, 3500050);
      assert.equal(body.deductions, 50000);
      slip = { ...person, ...body, _id: "b".repeat(24), revision: 1, net: 3450050, gross: 3500050 };
    }
    if (endpoint.endsWith("/issue")) {
      assert.equal(request.postDataJSON().revision, 1);
      slip.issuedAt = new Date().toISOString();
    }
    const data = {
      "/auth/session": { ...person, role: "employee", roleKey: hr ? "hr" : "calling-agent",
        roleCategory: hr ? "management" : "agent", scope: hr ? "organization" : "self",
        permissions: ["attendance.view"], shift: { name: "General", start: "09:00", end: "18:00" } },
      "/attendance/overview": { record: null, history: [], serverTime: new Date().toISOString() },
      "/management/attendance": { employees: [] },
      "/auth/csrf-token": { token: "test" },
      "/hr/activity": url.searchParams.get("kind") === "sessions" ? Array.from({ length: 53 }, () => ({
        ...person, team: "=Example", action: "Sign in", at: "2026-12-01T04:00:00Z",
      })) : [{ ...person, businessDate: "2026-12-01", checkedInAt: "2026-12-01T04:00:00Z",
        totals: { net: 3600000, breaks: 0 }, status: "working" }],
      "/hr/payroll": request.method() === "PUT" ? slip : { people: [person], slips: slip ? [slip] : [] },
      "/payslips/me": slip?.issuedAt ? [slip] : [],
    }[endpoint] ?? slip;
    return route.fulfill({ json: { data } });
  });
  const click = name => page.getByRole("button", { name, exact: true }).click();
  await page.goto("https://portal.example.org/");
  await click("Employee activity");
  await page.getByText("of 53 records", { exact: false }).waitFor();
  const downloading = page.waitForEvent("download");
  await click("Download CSV");
  const csv = await readFile(await (await downloading).path(), "utf8");
  assert.equal(csv.split("\r\n").length, 54);
  assert.ok(csv.includes("'=Example") && csv.includes("2026-12-01 09:30:00"));
  await page.getByRole("combobox", { name: "Report" }).selectOption("attendance");
  await page.getByText("01:00:00", { exact: true }).waitFor();
  await click("Payroll");
  await page.getByRole("combobox", { name: "Employee" }).selectOption(person._id);
  await page.getByLabel("Basic pay").fill("35000.50");
  await page.getByLabel("Deductions").fill("500");
  await click("Save draft");
  await page.getByText("Draft payslip", { exact: false }).waitFor();
  await page.getByLabel("Bonus", { exact: true }).fill("2");
  assert.ok(await page.getByText("Save changes before issuing").isDisabled());
  await click("Refresh");
  await click("Review");
  page.once("dialog", dialog => dialog.accept());
  await click("Issue saved payslip");
  await page.getByText(/Payslip issued to/).waitFor();
  hr = false;
  await page.setViewportSize({ width: 375, height: 800 });
  await page.reload();
  await click("My payslips");
  await page.getByText(/34,500.50/).waitFor();
  assert.equal(await page.getByRole("button", { name: "Payroll" }).count(), 0);
  assert.ok(await page.locator(".payslip").evaluate(el => el.getBoundingClientRect().right <= innerWidth));
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.locator(".sidebar").isVisible(), false);
  assert.ok(await page.locator(".payslip").isVisible());
  assert.deepEqual(errors, []);
  console.log("HR reports, CSV, draft review, issue and personal payslip print view passed");
} finally {
  await browser.close();
}
