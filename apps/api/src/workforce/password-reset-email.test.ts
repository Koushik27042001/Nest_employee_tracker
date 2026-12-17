import { afterEach, expect, it, vi } from "vitest";
import { sendPasswordResetEmail } from "./password-reset-email.ts";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("sends password reset email through the configured Resend sender", async () => {
  vi.stubEnv("RESEND_API_KEY", "test-api-key");
  vi.stubEnv("EMAIL_FROM", "NEST India <no-reply@example.org>");
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 202 }));

  await sendPasswordResetEmail("employee@example.org", "https://portal.example.org/#reset=abc123");

  expect(fetch).toHaveBeenCalledWith("https://api.resend.com/emails", expect.objectContaining({
    method: "POST",
    headers: expect.objectContaining({ Authorization: "Bearer test-api-key" }),
  }));
  const body = JSON.parse(String(fetch.mock.calls[0][1]?.body));
  expect(body).toMatchObject({
    from: "NEST India <no-reply@example.org>",
    to: ["employee@example.org"],
    subject: "Reset your NEST India password",
  });
  expect(body.text).toContain("https://portal.example.org/#reset=abc123");
});

it("surfaces Resend delivery failures", async () => {
  vi.stubEnv("RESEND_API_KEY", "test-api-key");
  vi.stubEnv("EMAIL_FROM", "NEST India <no-reply@example.org>");
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 401 }));

  await expect(sendPasswordResetEmail("employee@example.org", "https://portal.example.org/#reset=token"))
    .rejects.toThrow("Resend rejected the password reset email (HTTP 401).");
});

it("retries a temporary outage once with the same delivery key and link", async () => {
  vi.stubEnv("RESEND_API_KEY", "test-api-key");
  vi.stubEnv("EMAIL_FROM", "no-reply@example.org");
  const send = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 200 }));
  await sendPasswordResetEmail("employee@example.org", "https://portal.example.org/#reset=token");
  expect(send).toHaveBeenCalledTimes(2);
  const [first, second] = send.mock.calls.map(call => call[1]!);
  expect(first.headers).toMatchObject({ "Idempotency-Key": expect.any(String) });
  expect(second.headers).toEqual(first.headers);
  expect(second.body).toEqual(first.body);
});
