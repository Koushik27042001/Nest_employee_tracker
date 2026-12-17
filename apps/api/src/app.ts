import { randomUUID } from "node:crypto";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import type { ErrorRequestHandler, Router } from "express";
import { RateLimitStoreUnavailable } from "./rate-limit.ts";

export interface Dependencies {
  mongo: () => Promise<unknown>;
  websiteOrigin?: string;
  workforce?: Router;
  workforceReady?: () => boolean;
  readinessStage?: () => "connecting" | "indexing" | "checking" | "draining";
  trustProxy?: number;
}

export function createApp(webOrigin: string, dependencies: Dependencies) {
  const app = express();
  if (dependencies.trustProxy) app.set("trust proxy", dependencies.trustProxy);
  app.disable("x-powered-by");
  app.use((_request, response, next) => {
    response.setHeader("X-Request-Id", randomUUID());
    next();
  });
  app.use(helmet());
  app.use(cors((req, done) => done(null, /^\/api\/v1\/website\/public(?:\/|$)/i.test(req.path)
    ? { origin: dependencies.websiteOrigin ?? "https://nestindia.net", credentials: false }
    : { origin: webOrigin, credentials: true })));
  app.get("/health/live", (_request, response) => {
    response.json({ data: { status: "live" } });
  });
  app.get("/health/ready", async (_request, response) => {
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.resolve().then(dependencies.mongo),
        new Promise<never>((_resolve, reject) => {
          deadline = setTimeout(() => reject(new Error("Readiness deadline exceeded")), 2500);
        }),
      ]);
      response.json({ data: { status: "ready" } });
    } catch {
      response.status(503).json({ error: { code: "NOT_READY", message: "Service unavailable", stage: dependencies.readinessStage?.() } });
    } finally {
      clearTimeout(deadline);
    }
  });
  if (dependencies.workforce) {
    app.use("/api/v1", (_request, response, next) => {
      if (dependencies.workforceReady && !dependencies.workforceReady()) {
        return response.status(503).json({ error: { code: "NOT_READY", message: "Service unavailable" } });
      }
      next();
    }, dependencies.workforce);
  }
  app.use((_request, response) => {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });
  const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, next) => {
    if (response.headersSent) {
      next(error);
      return;
    }
    if (error instanceof RateLimitStoreUnavailable) {
      response.status(503).json({ error: { code: "NOT_READY", message: "Service temporarily unavailable. Try again shortly." } });
      return;
    }
    const status = typeof error === "object" && error !== null && "status" in error ? error.status : undefined;
    if (status === 400 || status === 413) {
      response.status(status).json({ error: { code: "INVALID_BODY", message: status === 413 ? "Request body too large" : "Invalid request body" } });
      return;
    }
    response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Internal server error" } });
  };
  app.use(errorHandler);
  return app;
}
