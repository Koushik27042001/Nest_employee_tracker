import { afterEach, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { googleEmail, portalChallenge } from "./portal-auth.ts";

const verify = vi.hoisted(() => vi.fn());
vi.mock("jose", () => ({ createRemoteJWKSet: () => "google-keys", jwtVerify: verify }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  verify.mockReset();
});

it("accepts only verified Google-hosted addresses for the configured client", async () => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "client");
  verify.mockResolvedValueOnce({ payload: { email: "TEAM@example.org", hd: "example.org", email_verified: true } });
  expect(await googleEmail("token")).toBe("team@example.org");
  expect(verify).toHaveBeenCalledWith("token", "google-keys", expect.objectContaining({ audience: "client", algorithms: ["RS256"] }));
  verify.mockResolvedValueOnce({ payload: { email: "thirdparty@example.org", email_verified: true } });
  expect(await googleEmail("token")).toBeNull();
  verify.mockResolvedValueOnce({ payload: { email: "user@gmail.com", email_verified: false } });
  expect(await googleEmail("token")).toBeNull();
  verify.mockRejectedValueOnce(new Error("untrusted"));
  expect(await googleEmail("token")).toBeNull();
});

it("checks the Turnstile hostname and action and fails closed when unavailable", async () => {
  vi.stubEnv("PORTAL_TURNSTILE_SECRET", "fixture");
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const app = express();
  app.post("/", express.json(), portalChallenge("https://portal.example.org", "login"), (req, res) => res.json(req.body));
  const post = () => request(app).post("/").send({ captcha: "answer", identifier: "user" });
  await request(app).post("/").send({}).expect(403);
  for (const [hostname, action, status] of [
    ["wrong.example.org", "login", 403], ["portal.example.org", "signup", 403], ["portal.example.org", "login", 200],
  ] as const) {
    fetcher.mockResolvedValueOnce(Response.json({ success: true, hostname, action }));
    const response = await post().expect(status);
    if (status === 200) expect(response.body).toEqual({ identifier: "user" });
  }
  fetcher.mockRejectedValueOnce(new Error("offline"));
  await post().expect(503);
});
