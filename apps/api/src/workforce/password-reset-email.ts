export function passwordResetEmailConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

export async function sendPasswordResetEmail(to: string, resetUrl: string) {
  const { RESEND_API_KEY, EMAIL_FROM } = process.env;
  if (!RESEND_API_KEY || !EMAIL_FROM) {
    throw new Error("Password reset email is not configured.");
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: EMAIL_FROM,
      to: [to],
      subject: "Reset your NEST India password",
      text: `We received a request to reset your NEST India workforce portal password.\n\nReset it using this link within 60 minutes:\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
      html: `<p>We received a request to reset your NEST India workforce portal password.</p><p><a href="${resetUrl}">Reset your password</a></p><p>This link expires in 60 minutes and can only be used once. If you did not request this, you can ignore this email.</p>`,
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    throw new Error(`Resend rejected the password reset email (HTTP ${response.status}).`);
  }
}
