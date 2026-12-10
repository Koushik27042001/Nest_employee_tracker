import { randomBytes } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { jwtAuth } from "./jwt.ts";

const employeeId = "507f1f77bcf86cd799439011";
const auth = jwtAuth(randomBytes(32).toString("hex"));

afterEach(() => { vi.useRealTimers(); });

it("issues verifiable claims and rejects signatures from another key", async () => {
  const { token, csrf } = await auth.issue(employeeId, 2);
  await expect(auth.verify(token)).resolves.toMatchObject({ sub: employeeId, version: 2, csrf });
  await expect(jwtAuth(randomBytes(32).toString("hex")).verify(token)).resolves.toBeNull();
});

it("expires access tokens and keeps renewed credentials within the sign-in lifetime", async () => {
  vi.useFakeTimers();
  const start = new Date("2026-12-09T00:00:00Z");
  vi.setSystemTime(start);
  const { token } = await auth.issue(employeeId, 0);
  const claims = await auth.verify(token);
  if (!claims) throw new Error("Expected valid claims");
  vi.setSystemTime(start.getTime() + 20 * 60_000);
  expect(auth.shouldRenew(claims)).toBe(true);
  const renewed = await auth.renew(claims);
  vi.setSystemTime(start.getTime() + 31 * 60_000);
  await expect(auth.verify(token)).resolves.toBeNull();
  await expect(auth.verify(renewed.token)).resolves.toMatchObject({ jti: claims.jti, absolute: claims.absolute });
  vi.setSystemTime(start.getTime() + 12 * 60 * 60_000);
  await expect(auth.verify(renewed.token)).resolves.toBeNull();
});
