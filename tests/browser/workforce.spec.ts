import { expect, test } from "@playwright/test";
import sharp from "sharp";

test("employee restores attendance and manages a private profile", async ({ page, request }) => {
  const email = process.env.E2E_EMPLOYEE_EMAIL;
  const password = process.env.E2E_EMPLOYEE_PASSWORD;
  if (!email || !password) throw new Error("Set E2E_EMPLOYEE_EMAIL and E2E_EMPLOYEE_PASSWORD for a fresh test employee.");

  async function signIn() {
    await page.getByLabel("Employee ID or official email").fill(email!);
    await page.getByLabel("Password", { exact: true }).fill(password!);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("heading", { name: /^Welcome back,/u })).toBeVisible();
  }

  await page.goto("/");
  await expect(page.getByRole("img", { name: "NEST India" })).toBeVisible();
  const favicon = await page.locator('link[rel="icon"]').getAttribute("href");
  expect(favicon).toBeTruthy();
  expect((await request.get(favicon!)).headers()["content-type"]).toContain("image/png");
  await signIn();
  await page.getByRole("button", { name: "Check in", exact: true }).click();
  await page.getByLabel("Break category").selectOption("Tea Break");
  await page.getByRole("button", { name: "Start break" }).click();
  await expect(page.getByRole("button", { name: "End break" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "End break" })).toBeVisible();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Check out and sign out" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "End break" })).toBeVisible();
  await page.getByRole("button", { name: "Check out", exact: true }).click();
  await dialog.getByLabel("Reason for leaving early").fill("Illness");
  await page.getByRole("dialog").getByRole("button", { name: "Check out", exact: true }).click();
  await expect(page.getByText("Checked out", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "My breaks" }).click();
  await expect(page.getByRole("cell", { name: "Tea Break" })).toBeVisible();

  await page.getByRole("button", { name: "My profile", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Employment details" })).toBeVisible();
  const csrf = (await (await page.request.get("/api/v1/auth/csrf-token")).json()).data.token;
  const writeHeaders = { Origin: new URL(page.url()).origin, "X-CSRF-Token": csrf };
  const forbiddenEdit = await page.request.patch("/api/v1/profile/contact", {
    headers: writeHeaders,
    data: { mobile: null, personalEmail: null, emergencyContact: null, designation: "Unauthorized change" },
  });
  expect(forbiddenEdit.status()).toBe(400);
  const invalidPhoto = await page.request.put("/api/v1/profile/photo", {
    headers: { ...writeHeaders, "Content-Type": "image/png" },
    data: Buffer.from("invalid image"),
  });
  expect(invalidPhoto.status()).toBe(415);
  await page.getByLabel("Personal email").fill("personal@example.com");
  await page.getByLabel("Mobile number").fill("+91 98765 43210");
  await page.getByLabel("Contact name").fill("Test Contact");
  await page.getByLabel("Contact phone").fill("+91 98765 43211");
  await page.getByRole("button", { name: "Save contact details" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Contact details saved." })).toBeVisible();

  const rawPhoto = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#f47b20" } }).png().toBuffer();
  await page.getByLabel("Upload photo").setInputFiles({ name: "profile.png", mimeType: "image/png", buffer: rawPhoto });
  await expect(page.getByText("Profile photo updated.", { exact: true })).toBeVisible();
  await expect.poll(() => page.locator(".avatar-large img").evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(320);
  const photoPath = await page.locator(".avatar-large img").getAttribute("src");
  expect((await request.get(photoPath!)).status()).toBe(401);

  await page.reload();
  await page.getByRole("button", { name: "My profile", exact: true }).click();
  await expect(page.getByLabel("Personal email")).toHaveValue("personal@example.com");
  await expect(page.getByLabel("Contact name")).toHaveValue("Test Contact");
  await expect(page.getByRole("button", { name: "Remove photo" })).toBeVisible();
  await page.getByRole("button", { name: "Remove photo" }).click();
  await expect(page.getByText("Profile photo removed.", { exact: true })).toBeVisible();
  await expect(page.locator(".avatar-large img")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { name: "Contact details" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
