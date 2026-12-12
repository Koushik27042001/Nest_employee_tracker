// Run after building apps/web with the default base path.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  let record = null;
  let available = true;
  let role = "HR";
  const managers = ["Admin","Operations Head","Team Leader","Collections","Custom Manager"];
  const writes = [];
  await page.route("**/*", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (!path.startsWith("/api/v1/")) {
      if (path !== "/" && !/^\/assets\/[\w.-]+$/.test(path)) return route.abort();
      return route.fulfill({ path: "apps/web/dist" + (path === "/" ? "/index.html" : path) });
    }
    const endpoint = path.slice(7);
    if (role === "Super Admin" && /\/(attendance|breaks)\b/.test(endpoint)) errors.push(endpoint);
    if (req.method() === "POST") writes.push(endpoint);
    const now = new Date().toISOString();
    if (endpoint === "/attendance/check-in") record = { checkedInAt: now, status: "working", breaks: [] };
    if (endpoint === "/attendance/check-out") record = { ...record, checkedOutAt: now, totals: { elapsed: 1, breaks: 0, net: 1 }, status: "checked-out" };
    const data = {
      "/auth/me": { name: "Test HR", employeeId: "HR001", role: role === "Super Admin" ? "super-admin" : "employee", roleCategory: "management",
        scope: "organization", roleName: role, shift: { name:"Day",start:"09:00",end:"18:00" },
        permissions: role === "Collections" || role === "Custom Manager" ? ["leave.create"] : ["employee.create","employee.assign","attendance.view","leave.create","leave.view"] },
      "/admin/initial-password/MGT001": req.method() === "GET" ? { available } :
        { employeeId:"MGT001",email:"test@example.org",password:"test-value" },
      "/management/workforce": { employees: [], hasNext: false },
      "/management/attendance": { employees: [] },
      "/auth/csrf-token": { token:"test" },
      "/admin/account-roles": [{key:"team-leader",category:"management",name:"Team Leader",status:"active"}],
      "/admin/employees": { employeeId:"MGT001",roleName:"Team Leader",password:"example" },
      "/attendance/overview": { record,history:[],businessDate:now.slice(0,10),serverTime:now },
    }[endpoint] ?? [];
    return route.fulfill({ json: { data } });
  });
  await page.goto("https://portal.example.org/");
  const click = name => page.getByRole("button", { name, exact:true }).click();
  const fill = async values => {
    for (const [key,value] of Object.entries(values)) await page.locator('[name="'+key+'"]').fill(value);
  };
  await page.getByRole("heading", { name: "My attendance today" }).waitFor();
  const checkIn = page.getByRole("button", {name:"Check in",exact:true});
  await checkIn.waitFor();
  assert.ok((await checkIn.boundingBox()).y < 720);
  await page.setViewportSize({ width:390, height:844 });
  assert.ok((await checkIn.boundingBox()).y < 844);
  await click("Check in");
  await click("Check out");
  await page.getByText(/Checked out at/).waitFor();
  await page.setViewportSize({ width:1280, height:720 });
  await click("Employee accounts");
  await page.getByLabel("Employee role").selectOption("team-leader");
  await fill({employeeId:"MGT001",name:"Test Leader",email:"test@example.org",department:"Test",team:"Sales"});
  await click("Create account and issue credentials");
  await page.getByText("New sign-in credentials").waitFor();
  await click("My attendance");
  await click("Management dashboard");
  await click("Leave requests");
  await fill({leaveType:"Annual",startDate:"2027-01-12",endDate:"2027-01-13",reason:"Travel"});
  await click("Submit leave request");
  await page.getByText("Leave request submitted.").waitFor();
  await click("View my leave requests");
  await page.getByText("My leave requests", { exact:true }).waitFor();
  assert.deepEqual(writes, ["/attendance/check-in","/attendance/check-out","/admin/employees","/leaves"]);
  for (role of managers) {
    record = null;
    await page.reload();
    await checkIn.waitFor();
    await click("Check in");
    await click("Check out");
    await page.getByText(/Checked out at/).waitFor();
    console.log(role, "attendance passed");
  }
  role = "Super Admin";
  await page.reload();
  await page.getByRole("heading", { name: "Employee directory" }).waitFor();
  assert.equal(await page.getByRole("button", { name: /attendance|break|check in|check out/i }).count(), 0);
  await click("Initial passwords");
  await fill({ employeeId:"MGT001" });
  await click("Show initial password");
  await page.getByLabel("Initial password", { exact:true }).waitFor();
  available = false;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByLabel("Initial password", { exact:true }).waitFor({ state:"detached" });
  assert.deepEqual(errors, []);
  console.log("HR account, attendance and leave smoke test passed");
} finally {
  await browser.close();
}
