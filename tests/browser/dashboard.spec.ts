import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("dashboard filters attendance, exports the full selection and opens records", async ({ page }) => {
  const now = new Date();
  const date = new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
  await page.route("**/api/v1/**", route => {
    const url = new URL(route.request().url());
    const businessDate = url.searchParams.get("to") ?? date;
    if (url.pathname.endsWith("/auth/session")) return route.fulfill({ json: { data: {
      role: "super-admin", name: "Test Admin", employeeId: "A1",
    } } });
    if (url.pathname.endsWith("/management/dashboard")) return route.fulfill({ json: { data: {
      birthdays: [{ employeeId: "EMP0", name: "Person 0", department: "Finance", date, daysUntil: 0 }],
      asOf: now, people: Array.from({ length: 21 }, (_, i) => ({
        id: "EMP" + i, name: "Person " + i, active: i !== 20, department: i ? "Sales" : "Finance",
        team: i ? "Support" : "Accounts",
        current: i === 1, completedToday: i === 0,
      })),
      rows: [
        { id: "EMP1", date: businessDate, start: now, status: url.searchParams.get("from") === "2025-01-01" ? "on-break" : "working", net: 3600000, breaks: 0 },
        { id: "EMP0", date: businessDate, start: now, end: now, status: "checked-out", net: 7200000, breaks: 0 },
      ],
    } } });
    return route.abort();
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  const dash = page.locator(".dash");
  await expect(dash.locator(".dash-pie")).toHaveText("50%");
  await expect(dash.getByText("Recorded working time 3.0 hours")).toBeVisible();
  const trend = dash.getByRole("slider", { name: "Attendance trend" });
  await trend.press("Home");
  await expect(trend).toHaveAttribute("aria-valuenow", "1");
  await trend.press("End");
  await expect(trend).toHaveAttribute("aria-valuetext", /Check-ins 2 · Completed 1/);
  for (const width of [320, 390, 641, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect.poll(() => trend.evaluate(svg =>
      Math.abs((svg as SVGSVGElement).viewBox.baseVal.width - svg.clientWidth)
    )).toBeLessThanOrEqual(1);
  }
  await page.getByRole("button", { name: "Ask Aegis", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Ask Aegis", exact: true })).toBeVisible();
  await expect(dash.getByText(/visit|review/i)).toHaveCount(0);
  await expect(dash.getByRole("region", { name: "Upcoming birthdays" })).toContainText("Person 0");
  await dash.getByText("Kanban board").click();
  const board = dash.getByRole("region", { name: "Attendance Kanban" });
  await expect(board.getByRole("region", { name: "Working" })).toContainText("EMP1 ");
  await expect(board.getByRole("region", { name: "Completed" })).toContainText("EMP0");
  await expect(board.getByRole("region", { name: "No check-in" }).getByRole("article")).toHaveCount(19);
  await board.getByRole("region", { name: "Working" }).getByText("Shift details").click();
  await expect(board.getByText("Breaks", { exact: false }).first()).toBeVisible();
  await dash.getByLabel("Business date").fill("2025-01-01");
  await expect(board.getByRole("region", { name: "On break" })).toContainText("EMP1 ");
  await dash.getByLabel("Department").selectOption("Finance");
  await expect(board.getByRole("article")).toHaveCount(1);
  await dash.getByLabel("Department").selectOption("");
  await dash.getByText("Back to dashboard").click();
  await expect(dash.locator(".dash-pie")).toHaveText("50%");
  await dash.getByRole("button", { name: "Next" }).click();
  await expect(dash.getByText("Page 2 of 2")).toBeVisible();
  const download = page.waitForEvent("download");
  await dash.getByRole("button", { name: "Summary CSV" }).click();
  expect((await readFile(await (await download).path(), "utf8")).split("\r\n")).toHaveLength(22);
  await dash.getByLabel("Group by").selectOption("Week");
  await dash.getByLabel("Department").selectOption("Finance");
  await expect(dash.locator(".dash-pie")).toHaveText("100%");
  await dash.getByPlaceholder("Name or employee ID").fill("EMP1");
  await expect(dash.getByText("No matching records.")).toBeVisible();
  await dash.getByPlaceholder("Name or employee ID").clear();
  await dash.getByText("View all attendance records").click();
  await expect(dash.getByRole("cell", { name: "EMP0" })).toBeVisible();
  await expect(dash.getByRole("cell", { name: "EMP1" })).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 812 });
  await dash.getByText("Back to dashboard").click();
  await expect(dash.locator(".dash-pie")).toHaveText("100%");
  await dash.getByText("Kanban board").click();
  await expect(board.getByRole("article")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("segments employee activity and refreshes live breaks without resetting filters", async ({ page }) => {
  let paused = false;
  const now = new Date();
  await page.clock.install({ time: now });
  await page.route("**/api/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/auth/session")) return route.fulfill({ json: { data: {
      role: "super-admin", name: "Test Admin", employeeId: "A1",
    } } });
    if (!path.endsWith("/management/dashboard")) return route.abort();
    return route.fulfill({ json: { data: { rows: [], asOf: now, people: [
      { id: "A", name: "Test Agent", department: "Management", category: "agent", active: true, current: true,
        team: "West",
        live: { status: paused ? "on-break" : "working", checkedInAt: now, since: now, breakCategory: paused ? "Tea Break" : undefined } },
      { id: "M", name: "Test Lead", department: "Sales", team: "East", category: "management", active: true, completedToday: true },
    ] } } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  const table = page.getByRole("region", { name: "Employee activity" });
  await table.getByRole("button", { name: /^Management/ }).click();
  await expect(table.getByRole("cell", { name: "Checked out" })).toBeVisible();
  await expect(table.getByText("Test Agent")).toHaveCount(0);
  await table.getByRole("button", { name: /^Agent/ }).click();
  await table.getByLabel("Live status").selectOption("Checked in");
  await expect(table.getByRole("cell", { name: "Working", exact: true })).toBeVisible();
  paused = true;
  await page.clock.fastForward(31000);
  await expect(table.getByText("Tea Break")).toBeVisible();
  await expect(table.getByRole("cell", { name: "On break" })).toBeVisible();
  await expect(table.getByLabel("Live status")).toHaveValue("Checked in");
  await expect(table.getByRole("button", { name: /^Agent/ })).toHaveAttribute("aria-pressed", "true");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Summary CSV" }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv).toContain("Tea Break");
  expect(csv).not.toContain("Test Lead");
  await table.getByLabel("Live status").selectOption("Working");
  await expect(table.getByText("No matching records.")).toBeVisible();
});

test("RM dashboard, collapsible navigation, and debounced command-palette search", async ({ page }) => {
  const now = new Date();
  const date = new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
  const employee = { employeeId: "AGT1", name: "Agent Smith", email: "agent@example.org", department: "Sales",
    team: "West", designation: "Support Agent", active: true, shift: { name: "Day", start: "09:00", end: "18:00" } };
  const searched: string[] = [];
  await page.route("**/api/v1/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/auth/session")) return route.fulfill({ json: { data: {
      name: "Test RM", employeeId: "RM1", role: "employee", roleCategory: "management",
      roleKey: "rm", scope: "team", permissions: ["employee.view", "attendance.view"],
      department: "Sales", team: "West",
    } } });
    if (url.pathname.endsWith("/management/dashboard")) return route.fulfill({ json: { data: {
      asOf: now, birthdays: [], people: [{ id: "AGT1", name: "Agent Smith", department: "Sales", team: "West",
        active: true, current: true, category: "agent", live: { status: "working", checkedInAt: now, since: now } }],
      rows: [{ id: "AGT1", date, start: now, status: "working", net: 3600000, breaks: 0 }],
    } } });
    if (url.pathname.endsWith("/employees/reporting-managers")) return route.fulfill({ json: { data: [] } });
    if (url.pathname.endsWith("/employees") && url.searchParams.has("search")) {
      searched.push(url.searchParams.get("search") ?? "");
      return route.fulfill({ json: { data: { rows: [employee], total: 1, page: 1, pageSize: 50, hasNext: false } } });
    }
    if (url.pathname.endsWith("/employees") || url.pathname.endsWith("/details")) {
      return route.fulfill({ json: { data: url.pathname.endsWith("/details")
        ? { employee, sections: { attendance: false, payroll: false, tickets: false, activity: false },
          attendance: [], payroll: [], tickets: [], activity: [] }
        : { rows: [employee], total: 1, page: 1, pageSize: 50, hasNext: false } } });
    }
    return route.abort();
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Attendance by team" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Employee activity timeline" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Search pages or employees.*Ctrl K/ })).toBeVisible();
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("button", { name: "Dashboard" })).toBeVisible();
  await expect(page.locator(".sidebar-collapsed .sidebar nav button[title='Dashboard'] svg")).toBeVisible();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search and navigate" });
  const search = palette.getByLabel("Search pages and employees");
  await search.pressSequentially("Agent", { delay: 30 });
  expect(searched).toEqual([]);
  await expect(palette.getByRole("button", { name: /Agent Smith/ })).toBeVisible();
  await expect.poll(() => searched).toEqual(["Agent"]);
  await palette.getByRole("button", { name: /Agent Smith/ }).click();
  await expect(page.getByRole("heading", { name: "Agent Smith · AGT1" })).toBeVisible();
  await expect(page.getByLabel("Search employees")).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.getByRole("button", { name: /Search pages or employees/ }).click();
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
});
