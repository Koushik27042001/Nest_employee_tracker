import express from "express";
import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import * as auth from "../workforce/portal-auth.ts";
import * as platform from "./platform.ts";
import { mountCompanies } from "./routes.ts";

vi.mock("../rate-limit.ts", () => ({
  sharedRateLimit: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("issues a signup proof only for the verified Google and Firebase identity", async () => {
  vi.stubEnv("PORTAL_TURNSTILE_SECRET", "");
  vi.stubEnv("GOOGLE_CLIENT_ID", "test.apps.googleusercontent.com");
  vi.stubEnv("FIREBASE_WEB_API_KEY", "fixture");
  const updateOne = vi.fn();
  vi.spyOn(platform, "control").mockReturnValue({ Verification: { updateOne } } as unknown as platform.Platform);
  vi.spyOn(auth, "googleEmail").mockResolvedValue("owner@gmail.com");
  const firebase = vi.spyOn(auth, "firebaseSignIn").mockResolvedValue("denied");
  const app = express();
  app.use(express.json());
  mountCompanies(app, "https://portal.example.org", "test", {});
  const post = (path: string) => request(app).post(path).send({ credential: "fixture" });
  await post("/company/google").expect(401);
  await post("/company/login").expect(401);
  expect(updateOne).not.toHaveBeenCalled();
  firebase.mockResolvedValue("verified");
  await request(app).post("/company/google").send({ credential: "fixture", email: "other@gmail.com" }).expect(401);
  const response = await post("/company/google").expect(200);
  expect(response.body.data.email).toBe("owner@gmail.com");
  expect(response.body.data.code).toMatch(/^[a-f0-9]{64}$/);
  expect(updateOne.mock.calls[0][0]).toEqual({ email: "owner@gmail.com" });
  expect(updateOne.mock.calls[0][1].$set.digest).not.toBe(response.body.data.code);
});
