import { test, expect } from "@playwright/test";

test("direct login and signup links preserve the form on reload", async ({ page }) => {
  await page.route("**/api/v1/**", route => route.fulfill({ json: { data: null } }));
  for (const [path, name] of [["/login/", "Sign In"], ["/signup/?billing=monthly", "Sign Up"]]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  }
});

test("Google sign-in can recover when provider discovery fails", async ({ page }) => {
  await page.route("**/api/v1/**", route => route.fulfill({ json: { data: null } }));
  let requests = 0;
  await page.route("**/auth/providers", route => {
    requests++;
    return route.fulfill({ status: 401, json: { error: { message: "Sign in to continue." } } });
  });
  await page.goto("/login/");
  const retry = page.getByRole("button", { name: "Retry Google sign-in" });
  await expect(retry.locator("svg path")).toHaveCount(4);
  await retry.click();
  await expect.poll(() => requests).toBe(2);
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeEnabled();
});

test("Google button loads the Render client ID and submits a credential with CSRF", async ({ page }) => {
  await page.route("https://accounts.google.com/gsi/client", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.google = { accounts: { id: {
      initialize(options) { this.options = options; },
      renderButton(element) {
        const button = document.createElement("button");
        button.textContent = "Continue with Google";
        button.dataset.client = this.options.client_id;
        button.onclick = () => this.options.callback({credential:"test-google-id-token"});
        element.append(button);
      }
    } } };`,
  }));
  await page.route("**/api/v1/**", route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const send = (data: unknown) => route.fulfill({ json: { data } });
    if (path.endsWith("/auth/providers")) return send({ googleClientId: "fixture.apps.googleusercontent.com" });
    if (path.endsWith("/auth/csrf-token")) return send({ token: "csrf" });
    if (path.endsWith("/company/google") || path.endsWith("/company/login")) {
      expect(req.headers()["x-csrf-token"]).toBe("csrf");
      expect(req.postDataJSON()).toEqual({ credential: "test-google-id-token" });
      if (path.endsWith("/company/google")) return send({ email: "owner@example.org", code: "a".repeat(64) });
      return route.fulfill({ status: 204 });
    }
    if (path.endsWith("/company/workspace")) return send({ name: "Google test", status: "trial", endsAt: "2027-01-01", departments: [] });
    if (path.endsWith("/auth/login")) {
      expect(req.headers()["x-csrf-token"]).toBe("csrf");
      expect(req.postDataJSON()).toEqual({ credential: "test-google-id-token" });
      return route.fulfill({ status: 503, json: { error: { code: "FIREBASE_UNAVAILABLE", message: "Use your password instead." } } });
    }
    return send(null);
  });
  await page.goto("/");
  const button = page.getByRole("button", { name: "Continue with Google" });
  await expect(button).toHaveAttribute("data-client", "fixture.apps.googleusercontent.com");
  await button.click();
  await expect(page.getByRole("alert")).toContainText("Use your password instead.");
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeEnabled();
  await page.getByRole("link", { name: "Sign Up" }).click();
  await button.click();
  await expect(page.getByLabel("Company email")).toHaveValue("owner@example.org");
  await expect(page.getByLabel("Company email")).not.toBeEditable();
  await expect(page.getByLabel("Verification code")).toHaveCount(0);
  await expect(page.getByLabel("Legal company name")).toBeVisible();
  await page.getByRole("link", { name: "Company owner sign in" }).click();
  await button.click();
  await expect(page.getByRole("heading", { name: "Google test" })).toBeVisible();
});

test("illustrated sign in and company registration work at phone and desktop widths", async ({ page }) => {
  const departments: { name: string }[] = [];
  await page.route("**/api/v1/**", route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const send = (data: unknown) => route.fulfill({ json: { data } });
    if (path.endsWith("/auth/session")) return send(null);
    if (path.endsWith("/auth/providers")) return send({ googleClientId: null });
    if (path.endsWith("/auth/csrf-token")) return send({ token: "test" });
    if (path.endsWith("/company/workspace")) return send({ name: "Example Co", status: "trial", endsAt: "2027-01-01", departments });
    expect(req.headers()["x-csrf-token"]).toBe("test");
    if (path.endsWith("/company/code")) expect(req.postDataJSON().email).toBe("owner@example.org");
    if (path.endsWith("/company/signup")) expect(req.postDataJSON()).toMatchObject({ name: "Example Co", code: "12345678" });
    if (path.endsWith("/company/departments")) departments.push(req.postDataJSON());
    return route.fulfill({ status: 204 });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sign In" })).toBeVisible();
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const card = await page.locator(".login-panel").boundingBox();
    expect(Math.abs(card!.x + card!.width / 2 - width / 2)).toBeLessThan(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.getByRole("link", { name: "Sign Up" }).click();
  await page.getByLabel("Company email").fill("owner@example.org");
  await page.getByText("Send verification code").click();
  await page.getByLabel("Verification code").fill("12345678");
  for (const [label, value] of Object.entries({
    "Legal company name": "Example Co Ltd", "Company display name": "Example Co", "Your full name": "Test Owner",
    "Business phone": "1234567890", "Business type": "Software", "Country": "India", "Registered address": "Example street",
    "Password": "Test-Only-Password-123",
  })) await page.getByLabel(label).fill(value);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByText("Create company workspace").click();
  await page.getByRole("link", { name: "Company owner sign in" }).click();
  await page.getByLabel("Company email").fill("owner@example.org");
  await page.getByLabel("Password").fill("Test-Only-Password-123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Department name").fill("Engineering");
  await page.getByText("Add department").click();
  await expect(page.getByRole("listitem")).toHaveText("Engineering");
  await page.getByText("Sign out").click();
  await expect(page.getByRole("heading", { name: "Company sign in" })).toBeVisible();
});
