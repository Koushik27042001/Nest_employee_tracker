import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export function passwordResetEmailConfigured() {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim());
}

export async function sendPasswordResetEmail(to: string, resetUrl: string) {
  const RESEND_API_KEY = process.env.RESEND_API_KEY?.trim();
  const EMAIL_FROM = process.env.EMAIL_FROM?.trim();
  if (!RESEND_API_KEY || !EMAIL_FROM) {
    throw new Error("Password reset email is not configured.");
  }

  const options = {
    method: "POST",
    headers: { "Idempotency-Key": randomUUID(), Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: EMAIL_FROM,
      to: [to],
      subject: "Reset your NEST India password",
      text: `We received a request to reset your NEST India workforce portal password.\n\nReset it using this link within 60 minutes:\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
      html: `<p>We received a request to reset your NEST India workforce portal password.</p><p><a href="${resetUrl}">Reset your password</a></p><p>This link expires in 60 minutes and can only be used once. If you did not request this, you can ignore this email.</p>`,
    }),
  };
  // Reuse the same key if the provider accepted the first request but the reply was lost.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await delay(1000);
    let response;
    try {
      response = await fetch("https://api.resend.com/emails", { ...options, signal: AbortSignal.timeout(8000) });
    } catch {
      if (!attempt) continue;
      throw new Error("Password reset email provider did not respond.");
    }
    if (response.ok) return;
    if (!attempt && (response.status === 429 || response.status >= 500)) continue;
    throw new Error("Resend rejected the password reset email (HTTP " + response.status + ").");
  }
}
