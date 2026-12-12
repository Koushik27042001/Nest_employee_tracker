import type { RequestHandler } from "express";

export function publicGuard(origin: string): RequestHandler {
  return async (req, res, next) => {
    if (["GET","HEAD"].includes(req.method)) return next();
    if (req.method !== "POST" || req.get("Origin") !== origin || !req.is("application/json") ||
        req.get("Cookie") || req.body?.website) return res.sendStatus(403);
    const secret = process.env.TURNSTILE_SECRET;
    const token = req.body?.captcha;
    if (!secret) return res.status(503).json({ error: { message: "Submissions are temporarily unavailable." } });
    if (typeof token !== "string" || !token || token.length > 2048) return res.sendStatus(400);
    try {
      const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST", body: new URLSearchParams({ secret, response: token }), signal: AbortSignal.timeout(8000),
      });
      const result = await response.json() as { success: boolean; hostname: string };
      if (!response.ok || !result.success || result.hostname !== new URL(origin).hostname)
        return res.status(403).json({ error: { message: "Please repeat the security check." } });
    } catch {
      return res.sendStatus(503);
    }
    next();
  };
}
