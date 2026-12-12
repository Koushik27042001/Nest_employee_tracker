import { WebsiteRecord, submissions } from "./models.ts";

export async function accept(kind: string, input: unknown, employeeName: (id: string) => Promise<string | undefined>) {
  if (!Object.hasOwn(submissions, kind)) return null;
  const parsed = submissions[kind as keyof typeof submissions].safeParse(input);
  if (!parsed.success) return null;
  const fields = parsed.data;
  if ("employeeId" in fields) {
    const displayName = await employeeName(fields.employeeId);
    if (!displayName) return null;
    Object.assign(fields, { displayName });
  }
  const resume = "resume" in fields && fields.resume ? Buffer.from(fields.resume,"base64") : undefined;
  if ("resume" in fields) delete fields.resume;
  if (resume) Object.assign(fields, { hasResume: true });
  await WebsiteRecord.create({ kind, fields, resume, history: [{ actor: "public", action: "submitted" }] });
  if (!("inquiryType" in fields)) return { saved: true, message: "Thank you. Your submission has been received." };
  const { RESEND_API_KEY, EMAIL_FROM } = process.env;
  let emailSent = false;
  if (RESEND_API_KEY && EMAIL_FROM) {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST", headers: { Authorization: "Bearer " + RESEND_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ from: EMAIL_FROM, to: ["business@nestindia.net"], reply_to: fields.email,
          subject: "NEST website enquiry", text: JSON.stringify(fields, null, 2) }), signal: AbortSignal.timeout(8000),
      });
      emailSent = response.ok;
    } catch { /* The enquiry is already saved. The website offers a manual mail link. */ }
  }
  return { saved: true, emailSent, message: "Your enquiry has been saved." };
}
