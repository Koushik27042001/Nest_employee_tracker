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

  it("reports the startup stage without exposing errors or losing portal CORS", async () => {
    const portal = "https://portal.nestindia.net";
    const app = createApp(portal, {
      mongo: async () => { throw new Error("private details"); },
      readinessStage: () => "connecting",
      workforce: Router(),
      workforceReady: () => false,
    });
    const probe = await request(app).get("/health/ready").expect(503);
    expect(probe.body.error.stage).toBe("connecting");
    expect(probe.text).not.toContain("private details");
    for (const path of ["session", "csrf-token"]) {
      await request(app).get("/api/v1/auth/" + path).set("Origin", portal)
        .expect(503).expect("Access-Control-Allow-Origin", portal).expect("Access-Control-Allow-Credentials", "true");
    }
  });

  it("grants browser access to the configured origin", async () => {
    const app = createApp(origin, { mongo: healthy });
    await request(app).get("/health/live").set("Origin", origin).expect("Access-Control-Allow-Origin", origin);
    const denied = await request(app).get("/health/live").set("Origin", "https://example.org");
    expect(denied.headers["access-control-allow-origin"]).not.toBe("https://example.org");
  });

  it("allows credentialed preflight requests from the portal", async () => {
    const portalOrigin = "https://portal.nestindia.net";
    const app = createApp(portalOrigin, { mongo: healthy });
    const response = await request(app)
      .options("/api/v1/auth/session")
      .set("Origin", portalOrigin)
      .set("Access-Control-Request-Method", "GET")
      .set("Access-Control-Request-Headers", "x-csrf-token");

    expect(response.status).toBe(204);
    expect(response.headers["access-control-allow-origin"]).toBe(portalOrigin);
    expect(response.headers["access-control-allow-credentials"]).toBe("true");
    expect(response.headers["access-control-allow-headers"]).toContain("x-csrf-token");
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
