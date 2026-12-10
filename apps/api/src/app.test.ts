import { Router } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { RateLimitStoreUnavailable } from "./rate-limit.ts";

const origin = "http://localhost:5173";
const healthy = async () => true;

describe("service health", () => {
  it("returns a request ID and a live response", async () => {
    const app = createApp(origin, { mongo: healthy });
    const response = await request(app).get("/health/live").expect(200);
    expect(response.body).toEqual({ data: { status: "live" } });
    expect(response.headers["x-request-id"]).toBeTruthy();
  });

  it("reports readiness when MongoDB is reachable", async () => {
    const app = createApp(origin, { mongo: healthy });
    await request(app).get("/health/ready").expect(200, { data: { status: "ready" } });
  });

  it("keeps the liveness probe available when a dependency fails", async () => {
    const app = createApp(origin, { mongo: async () => { throw new Error("private details"); } });
    const response = await request(app).get("/health/ready").expect(503);
    expect(response.text).not.toContain("private details");
    await request(app).get("/health/live").expect(200);
  });

  it("grants browser access to the configured origin", async () => {
    const app = createApp(origin, { mongo: healthy });
    await request(app).get("/health/live").set("Origin", origin).expect("Access-Control-Allow-Origin", origin);
    const denied = await request(app).get("/health/live").set("Origin", "https://example.org");
    expect(denied.headers["access-control-allow-origin"]).not.toBe("https://example.org");
  });
});

it("reports rate-limit store failures as a sanitized service outage", async () => {
  const workforce = Router();
  workforce.get("/probe", () => {
    throw new RateLimitStoreUnavailable(new Error("private details"));
  });
  const app = createApp(origin, { mongo: healthy, workforce });
  const response = await request(app).get("/api/v1/probe").expect(503);
  expect(response.body.error.code).toBe("NOT_READY");
  expect(response.text).not.toContain("private details");
  await request(app).get("/health/ready").expect(200);
});
