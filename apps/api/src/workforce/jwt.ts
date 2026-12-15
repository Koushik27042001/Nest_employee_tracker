import { randomBytes, randomUUID } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";

export const jwtCookie = "nest.auth";
export const csrfCookie = "nest.csrf";
const idleSeconds = 30 * 60;
const absoluteSeconds = 12 * 60 * 60;
const scope = { issuer: "nest-workforce", audience: "nest-workforce-web" };
const claimsSchema = z.object({
  sub: z.string().regex(/^[a-f0-9]{24}$/u),
  jti: z.uuid(),
  exp: z.number().int(),
  absolute: z.number().int(),
  version: z.number().int().nonnegative(),
  csrf: z.string().regex(/^[a-f0-9]{64}$/u),
  adminVerified: z.literal(true).optional(),
});
export type AuthClaims = z.infer<typeof claimsSchema>;
export interface Revocations {
  has(id: string): Promise<boolean>;
  add(id: string, seconds: number): Promise<void>;
}
export const loginTime = (claims: AuthClaims) => new Date((claims.absolute - absoluteSeconds) * 1000);
export const nowSeconds = () => Math.floor(Date.now() / 1000);
export const newCsrfToken = () => randomBytes(32).toString("hex");

export function jwtAuth(secret: string) {
  const key = new TextEncoder().encode(secret);
  async function sign(claims: Omit<AuthClaims, "exp">) {
    const now = nowSeconds();
    const exp = Math.min(now + idleSeconds, claims.absolute);
    const token = await new SignJWT({ ...claims, exp })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuer(scope.issuer).setAudience(scope.audience).setIssuedAt(now).sign(key);
    return { token, maxAge: (exp - now) * 1000, csrf: claims.csrf };
  }
  return {
    issue(employeeId: string, version: number, adminVerified?: true) {
      return sign({
        sub: employeeId, version, jti: randomUUID(), csrf: newCsrfToken(), absolute: nowSeconds() + absoluteSeconds,
        ...(adminVerified ? { adminVerified } : {}),
      });
    },
    renew: sign,
    async verify(token: string | undefined) {
      if (!token) return null;
      try {
        const { payload } = await jwtVerify(token, key, { ...scope, algorithms: ["HS256"], typ: "JWT" });
        const claims = claimsSchema.safeParse(payload);
        if (claims.success && claims.data.exp <= claims.data.absolute && claims.data.absolute > nowSeconds()) return claims.data;
      } catch {
        // Invalid and expired tokens are treated as unauthenticated.
      }
      return null;
    },
    shouldRenew(claims: AuthClaims) {
      return claims.exp < claims.absolute && claims.exp - nowSeconds() <= idleSeconds / 2;
    },
  };
}
