import { expect, it } from "vitest";
import { matchesSuperAdmin, readSuperAdmin } from "./super-admin.ts";

it("requires the configured identity and rejects disabled or mismatched identities", () => {
  const env = {
    SUPER_ADMIN_ENABLED: "true",
    SUPER_ADMIN_ID: "NEST-MGT-1234",
    SUPER_ADMIN_EMAIL: "test-admin@example.com",
  };
  const original = readSuperAdmin(env);
  if (!original) throw new Error("Expected configured admin");
  const employee = { employeeId: original.employeeId, email: original.email };
  expect(matchesSuperAdmin(original, employee)).toBe(true);
  expect(matchesSuperAdmin(readSuperAdmin({}), employee)).toBe(false);
  expect(matchesSuperAdmin(readSuperAdmin({ ...env, SUPER_ADMIN_EMAIL: "rotated@example.com" }), employee)).toBe(false);
  expect(() => readSuperAdmin({ SUPER_ADMIN_ENABLED: "true" })).toThrow();
});

it("does not enable Super Admin MFA from a legacy TOTP environment setting", () => {
  const identity = readSuperAdmin({
    SUPER_ADMIN_ENABLED: "true",
    SUPER_ADMIN_ID: "NEST-MGT-1234",
    SUPER_ADMIN_EMAIL: "test-admin@example.com",
    SUPER_ADMIN_TOTP_SECRET: "LEGACYSETTING",
  });
  expect(identity).toEqual({ employeeId: "NEST-MGT-1234", email: "test-admin@example.com" });
});
