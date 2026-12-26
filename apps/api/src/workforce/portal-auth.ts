import { createRemoteJWKSet, jwtVerify } from "jose";
import type { RequestHandler } from "express";
import { z } from "zod";

const keys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

export function googleClientId() {
  const id = process.env.GOOGLE_CLIENT_ID?.trim();
  return id && id.endsWith(".apps.googleusercontent.com") && process.env.FIREBASE_WEB_API_KEY?.trim() ? id : null;
}

const firebaseAccount = z.object({
  providerId: z.literal("google.com"), localId: z.string().min(1),
  email: z.email(), emailVerified: z.literal(true), idToken: z.string().min(1),
  needConfirmation: z.literal(false).optional(),
});

// Only exchange credentials after verifying Google and checking workforce eligibility.
// Firebase tokens stay in this response scope. The browser receives only a NEST session.
export async function firebaseSignIn(credential: string, email: string, origin: string) {
  const key = process.env.FIREBASE_WEB_API_KEY?.trim();
  if (!key || !googleClientId()) return "unavailable";
  const url = new URL("https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp");
  url.searchParams.set("key", key);
  try {
    const response = await fetch(url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requestUri: origin + "/", returnSecureToken: true,
        postBody: new URLSearchParams({ id_token: credential, providerId: "google.com" }).toString(),
      }),
    });
    if (!response.ok) {
      const failure = await response.json() as { error?: { message?: string } };
      return ["USER_DISABLED", "INVALID_IDP_RESPONSE", "EMAIL_EXISTS", "INVALID_ID_TOKEN"].includes(failure.error?.message ?? "")
        ? "denied" : "unavailable";
    }
    const account = firebaseAccount.safeParse(await response.json());
    return account.success && account.data.email.toLowerCase() === email ? "verified" : "denied";
  } catch {
    return "unavailable";
  }
}

export async function googleEmail(credential: string) {
  const audience = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!audience) return null;
  try {
    const { payload } = await jwtVerify(credential, keys, {
      algorithms: ["RS256"], audience, issuer: ["accounts.google.com", "https://accounts.google.com"],
      requiredClaims: ["sub", "exp", "iat", "email"], maxTokenAge: "5m",
    });
    if (payload.email_verified !== true || typeof payload.email !== "string") return null;
    const email = payload.email.toLowerCase();
    if (!email.endsWith("@gmail.com") && !(typeof payload.hd === "string" && payload.hd)) return null;
    return email;
  } catch {
    return null;
  }
}

export function portalChallenge(origin: string, action: string): RequestHandler {
  return async (req, res, next) => {
    const secret = process.env.PORTAL_TURNSTILE_SECRET?.trim();
    const token = req.body?.captcha;
    if (req.body && typeof req.body === "object") delete req.body.captcha;
    if (!secret) return next();
    const reject = () => res.status(403).json({ error: { code: "CHALLENGE", message: "Please repeat the security check." } });
    if (typeof token !== "string" || !token || token.length > 2048) return reject();
    try {
      const result = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST", body: new URLSearchParams({ secret, response: token }), signal: AbortSignal.timeout(8000),
      });
      const data = await result.json() as { success?: boolean; hostname?: string; action?: string };
      if (!result.ok || data.success !== true || data.hostname !== new URL(origin).hostname || data.action !== action) return reject();
    } catch {
      return res.status(503).json({ error: { code: "CHALLENGE_OFFLINE", message: "Security check unavailable. Try again." } });
    }
    next();
  };
}
