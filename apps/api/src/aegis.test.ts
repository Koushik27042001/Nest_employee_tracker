import express from "express";
import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import { RateLimitCounter } from "./rate-limit.ts";
import { aegisRoutes, answer } from "./aegis.ts";
import { retrieve } from "./aegis-guides.ts";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("finds relevant public guides and keeps follow-up topics on the same surface", () => {
  expect(retrieve("website", "convert scanned PDFs to excel")[0].id).toBe("document-processing");
  expect(retrieve("website", "What services do you offer?")[0].id).toBe("services");
  expect(retrieve("portal", "download my salary slip")[0].id).toBe("payslips");
  expect(retrieve("portal", "Tell me more", "leave")[0].id).toBe("leave");
  expect(retrieve("website", "Tell me more", "leave")).toEqual([]);
});

it.each([
  ["Payroll guide", "payroll", "HR, Admin and Super Admin"],
  ["How do I generate payroll?", "payroll", "Generate selected (1)"],
  ["What are HD FD WO?", "payroll-days", "HD means half day"],
  ["How is my leave balance calculated?", "payroll-leave", "carry-forward"],
  ["Total salary and deductions", "payroll-totals", "Net payable"],
  ["Edit payroll draft", "payroll-draft", "Save draft changes"],
  ["My leave", "leave", "Leave requests"],
  ["Download a payslip", "payslips", "Save as PDF"],
])("answers %s from the portal guides without Gemini", async (question, id, detail) => {
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("GOOGLE_API_KEY", "");
  const result = await answer("portal", question);
  expect(result.sources[0].id).toBe(id);
  expect(result.answer).toContain(detail);
});

it("does not call Gemini without a key or for likely sensitive details", async () => {
  const call = vi.fn();
  vi.stubGlobal("fetch", call);
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("GOOGLE_API_KEY", "");
  expect((await answer("portal", "Apply for leave")).answer).toContain("Leave requests");
  vi.stubEnv("GEMINI_API_KEY", "test-only");
  await answer("portal", "I forgot my password");
  await answer("website", "contact me@example.org");

  expect(call).not.toHaveBeenCalled();
});

it("grounds generation in retrieved content and falls back during outages", async () => {
  vi.stubEnv("GEMINI_API_KEY", "test-only");
  const call = vi.fn().mockResolvedValueOnce(Response.json({ candidates: [{
    finishReason: "STOP", content: { parts: [{ text: JSON.stringify({answer:"Choose My payslips.",ids:["payslips"]}) }] },
  }] })).mockRejectedValueOnce(new Error("offline"));
  vi.stubGlobal("fetch", call);
  const result = await answer("portal", "download payslip");
  expect(result.mode).toBe("gemini");
  expect(call.mock.calls[0][0]).not.toContain("test-only");
  expect(call.mock.calls[0][1].headers["x-goog-api-key"]).toBe("test-only");
  expect(call.mock.calls[0][1].body).toContain("Save as PDF");
  expect(call.mock.calls[0][1].body).not.toContain("Market research");
  expect(result.sources[0].id).toBe("payslips");
  expect((await answer("portal", "download payslip")).mode).toBe("guide");
});

it("answers quote and invoice questions specifically even without a provider", async () => {
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("GOOGLE_API_KEY", "");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const quote = await answer("website", "How can I get a quotation for a CATI survey?");
  expect(quote.answer).toContain("number of interviews");
  expect(quote.sources.map(s => s.id)).toContain("contact");
  const invoice = await answer("website", "Which service converts scanned invoices into Excel spreadsheets?");
  expect(invoice.answer).toContain("invoice number");
  expect((await answer("website", "How much?", "document-processing")).answer).toContain("number of pages");
  expect((await answer("portal", "Who approves my leave?")).answer).toContain("Team Leader");
});

it("lets Gemini resolve paraphrases and follows the last known topic", async () => {
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("GOOGLE_API_KEY", "test-only");
  vi.stubEnv("GEMINI_MODEL", "models/gemini-3.6-flash");
  const call = vi.fn().mockResolvedValue(Response.json({ candidates: [{
    finishReason: "STOP", content: { parts: [{ thought: true, text: "ignore" },
      { text: JSON.stringify({ answer: "Choose the pay month first.", ids: ["payslips"] }) }] },
  }] }));
  vi.stubGlobal("fetch", call);
  const result = await answer("portal", "Nothing is appearing", "payslips");
  expect(result.mode).toBe("gemini");
  expect(result.answer).toBe("Choose the pay month first.");
  expect(call.mock.calls[0][1].body).toContain("My payslips");
  expect(call.mock.calls[0][0]).not.toContain("models/models/");
});

it("reports quota errors safely and rejects off-surface sources", async () => {
  vi.stubEnv("GEMINI_API_KEY", "private-test-value");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ candidates: [{
      finishReason: "STOP", content: { parts: [{ text: JSON.stringify({ answer: "Wrong", ids: ["leave"] }) }] },
    }] })));
  expect((await answer("website", "jobs")).mode).toBe("guide");
  expect((await answer("website", "jobs")).mode).toBe("guide");
  const logs = JSON.stringify(warn.mock.calls);
  expect(logs).toContain("quota_or_rate_limit");
  expect(logs).toContain("invalid_source");
  expect(logs).not.toMatch(/private-test-value|jobs/);
});

it("checks origins and rejects extra fields and oversized questions", async () => {
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("GOOGLE_API_KEY", "");
  vi.spyOn(RateLimitCounter, "findOneAndUpdate").mockReturnValue({ lean: async () => ({ hits: 1 }) } as never);
  const app = express();
  const origin = "https://nestindia.net";
  app.use("/chat", aegisRoutes("website", origin));
  const post = () => request(app).post("/chat").set("Origin", origin);
  await request(app).post("/chat").send({ question: "jobs" }).expect(403);
  await post().send({ question: "jobs", employee: "private" }).expect(400);
  await post().send({ question: "x".repeat(501) }).expect(400);
  const response = await post().send({ question: "jobs" }).expect(200);
  expect(response.body.data.sources[0].href).toBe("careers.html");
});
