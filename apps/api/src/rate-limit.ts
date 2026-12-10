import { createHash } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import type { Options, Store } from "express-rate-limit";
import { model, Schema } from "mongoose";
import type { AuthClaims } from "./workforce/jwt.ts";

const counterSchema = new Schema({
  _id: { type: String, required: true },
  hits: { type: Number, required: true },
  expiresAt: { type: Date, required: true },
}, { versionKey: false, bufferCommands: false });
counterSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RateLimitCounter = model("RateLimitCounter", counterSchema);

export class RateLimitStoreUnavailable extends Error {
  constructor(cause: unknown) {
    super("Rate limit store unavailable", { cause });
  }
}

function mongoStore(scope: string, windowMs: number): Store {
  function currentWindow(key: string) {
    const start = Math.floor(Date.now() / windowMs) * windowMs;
    const id = createHash("sha256").update(JSON.stringify([scope, key, start])).digest("hex");
    return { id, resetTime: new Date(start + windowMs) };
  }

  return {
    prefix: scope,
    async increment(key) {
      const { id, resetTime } = currentWindow(key);
      const increment = { $inc: { hits: 1 } };
      try {
        let counter;
        try {
          counter = await RateLimitCounter.findOneAndUpdate(
            { _id: id },
            { ...increment, $setOnInsert: { expiresAt: new Date(resetTime.getTime() + 60_000) } },
            { upsert: true, returnDocument: "after" },
          ).lean();
        } catch (error) {
          if (typeof error !== "object" || error === null || !("code" in error) || error.code !== 11000) throw error;
          counter = await RateLimitCounter.findOneAndUpdate({ _id: id }, increment, { returnDocument: "after" }).lean();
        }
        if (!counter) throw new Error("Rate limit counter missing");
        return { totalHits: counter.hits, resetTime };
      } catch (error) {
        throw new RateLimitStoreUnavailable(error);
      }
    },
    async decrement(key) {
      await RateLimitCounter.updateOne({ _id: currentWindow(key).id, hits: { $gt: 0 } }, { $inc: { hits: -1 } });
    },
    async resetKey(key) {
      await RateLimitCounter.deleteOne({ _id: currentWindow(key).id });
    },
  };
}

export function sharedRateLimit(
  scope: string,
  limit: number,
  windowMs: number,
  message: string,
  options: Pick<Partial<Options>, "keyGenerator" | "skip"> = {},
) {
  return rateLimit({
    ...options,
    identifier: scope,
    windowMs,
    limit,
    store: mongoStore(scope, windowMs),
    standardHeaders: "draft-8",
    legacyHeaders: false,
    passOnStoreError: false,
    message: { error: { code: "RATE_LIMITED", message } },
  });
}

export const employeeRateLimitKey: Options["keyGenerator"] = (_request, response) => {
  const claims: AuthClaims = response.locals.claims;
  return claims.sub;
};
