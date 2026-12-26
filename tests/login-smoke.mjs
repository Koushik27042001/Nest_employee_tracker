// Run after building apps/web. No real credentials or network requests are used.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" });
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    page.setDefaultTimeout(8000);
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    let attempts = 0;
    let sessionChecks = 0;
    await page.route("**/*", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/" || /^\/assets\/[\w.-]+$/.test(path)) {
        return route.fulfill({ path: "apps/web/dist" + (path === "/" ? "/index.html" : path) });
      }
      if (path.endsWith("/auth/session")) {
        sessionChecks++;
        if (sessionChecks === 1) return route.fulfill({ status: 503, body: "Starting up" });
        return route.fulfill({ json: { data: null } });
      }
      if (path.endsWith("/auth/csrf-token")) return route.fulfill({ json: { data: { token: "test" } } });
      if (path.endsWith("/auth/login")) {
        attempts++;
        await pending;
      }
      return route.fulfill({ status: 401, json: { error: { message: "Sign-in failed" } } });
    });
    await page.goto("https://portal.example.org/");
    await page.getByRole("button", { name: "Retry session" }).click();
    await page.locator("#login-identifier").fill("TEST");
    await page.locator("#login-password").fill("test-password");
    const button = page.locator(".login-submit");
    await button.click();
    await button.locator(".login-spinner").waitFor();
    assert.ok(await button.isDisabled());
    assert.equal(await button.evaluate(node => node.getAnimations({ subtree: true })
      .filter(animation => animation instanceof CSSAnimation).length), 1);
    await page.keyboard.press("Enter");
    release();
    await page.getByRole("alert").waitFor();
    assert.equal(sessionChecks, 2);
    assert.equal(attempts, 1);
    assert.ok(await button.isEnabled());
    assert.equal(await button.locator(".login-spinner").count(), 0);
    await page.close();
    console.log("Sign-in loading and retry passed at width", width);
  }
} finally {
  await browser.close();
}
