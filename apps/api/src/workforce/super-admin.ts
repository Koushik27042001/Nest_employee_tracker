import { z } from "zod";

const identitySchema = z.object({
  SUPER_ADMIN_ID: z.string().trim().toUpperCase().regex(/^NEST-MGT-\d{4,}$/u),
  SUPER_ADMIN_EMAIL: z.string().trim().toLowerCase().pipe(z.email()),
});
const timeOfDay = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u);
export const superAdminSeedSchema = identitySchema.extend({
  MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\//u),
  SUPER_ADMIN_ENABLED: z.literal("true"),
  SUPER_ADMIN_PASSWORD: z.string().min(20).refine((value) => Buffer.byteLength(value) <= 72),
  SUPER_ADMIN_NAME: z.string().trim().min(1).max(120),
  SUPER_ADMIN_DEPARTMENT: z.string().trim().min(1).max(120),
  SUPER_ADMIN_TEAM: z.string().trim().min(1).max(120),
  SUPER_ADMIN_SHIFT_NAME: z.string().trim().min(1).max(120),
  SUPER_ADMIN_SHIFT_START: timeOfDay,
  SUPER_ADMIN_SHIFT_END: timeOfDay,
}).refine((config) => config.SUPER_ADMIN_SHIFT_START !== config.SUPER_ADMIN_SHIFT_END, {
  path: ["SUPER_ADMIN_SHIFT_END"],
  message: "Shift start and end must differ",
});

export function superAdminIdentity(config: z.infer<typeof identitySchema>) {
  return { employeeId: config.SUPER_ADMIN_ID, email: config.SUPER_ADMIN_EMAIL };
}

export type SuperAdminIdentity = ReturnType<typeof superAdminIdentity>;

export function readSuperAdmin(env: NodeJS.ProcessEnv) {
  const enabled = z.enum(["true", "false"]).default("false").parse(env.SUPER_ADMIN_ENABLED);
  return enabled === "true" ? superAdminIdentity(identitySchema.parse(env)) : undefined;
}

export function matchesSuperAdmin(
  identity: SuperAdminIdentity | undefined,
  employee: { employeeId: string; email: string },
) {
  return Boolean(identity && employee.employeeId === identity.employeeId &&
    employee.email === identity.email);
}
