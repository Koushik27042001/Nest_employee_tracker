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

it("does not call Gemini without a key, for unknown topics or likely sensitive details", async () => {
  const call = vi.fn();
  vi.stubGlobal("fetch", call);
  vi.stubEnv("GEMINI_API_KEY", "");
  expect((await answer("portal", "Apply for leave")).answer).toContain("Leave requests");
  vi.stubEnv("GEMINI_API_KEY", "test-only");
  await answer("portal", "I forgot my password");
  await answer("website", "contact me@example.org");
  await answer("website", "lunar eclipse");
  expect(call).not.toHaveBeenCalled();
});

it("grounds generation in retrieved content and falls back during outages", async () => {
  vi.stubEnv("GEMINI_API_KEY", "test-only");
  const call = vi.fn().mockResolvedValueOnce(Response.json({ candidates: [{
    finishReason: "STOP", content: { parts: [{ text: "Choose My payslips." }] },
  }] })).mockRejectedValueOnce(new Error("offline"));
  vi.stubGlobal("fetch", call);
  const result = await answer("portal", "download payslip");
  expect(result.mode).toBe("gemini");
  expect(call.mock.calls[0][0]).not.toContain("test-only");
  expect(call.mock.calls[0][1].headers["x-goog-api-key"]).toBe("test-only");
  expect(call.mock.calls[0][1].body).toContain("Save as PDF");
  expect(call.mock.calls[0][1].body).not.toContain("Leave requests");
  expect((await answer("portal", "download payslip")).mode).toBe("guide");
});

it("checks origins and rejects extra fields and oversized questions", async () => {
  vi.stubEnv("GEMINI_API_KEY", "");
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
