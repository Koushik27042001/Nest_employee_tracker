import { WebsiteRecord } from "./website/models.ts";
import mongoose from "mongoose";
import { setTimeout as delay } from "node:timers/promises";
import pino from "pino";
import { z } from "zod";
import { createApp } from "./app.ts";
import { createCloudinary } from "./cloudinary.ts";
import { RateLimitCounter } from "./rate-limit.ts";
import { Activity, Payslip } from "./workforce/hr.ts";
import { WorkforceRole } from "./workforce/management.ts";
import {
  AccountActivationToken, Announcement, Attendance, AttendanceCorrection, AuditLog, Campaign,
  CollectionRecord, Department, Employee, Holiday, JwtRevocation, LeaveBalance, LeavePolicy,
  LeaveRequest, Notification, PasswordResetToken, Project, Shift, ShiftAssignment,
  SupportTicket, SystemSetting, Team,
} from "./workforce/models.ts";
import { workforceRoutes } from "./workforce/routes.ts";
import { readSuperAdmin } from "./workforce/super-admin.ts";
import { payrollModels } from "./workforce/payroll.ts";
import { startPlatform } from "./saas/platform.ts";

const logger = pino();
const environment = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEBSITE_ORIGIN: z.url().refine(value => new URL(value).origin === value && /^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(value)).default("https://nestindia.net"),
  WEB_ORIGIN: z.url().refine((value) => /^https?:/u.test(value) && new URL(value).origin === value),
  CROSS_SITE_COOKIES: z.enum(["true", "false"]).default("false"),
  MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\//u),
  CLOUDINARY_URL: z.union([
    z.literal(""),
    z.url({ protocol: /^cloudinary$/ }).refine((value) => {
      const { hostname, username, password } = new URL(value);
      return Boolean(hostname && username && password);
    }),
  ]).optional(),
  JWT_SECRET: z.string().min(32),
  MONGODB_MAX_POOL_SIZE: z.coerce.number().int().min(5).max(100).default(20),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
}).refine((env) => env.NODE_ENV !== "production" || (env.WEB_ORIGIN.startsWith("https://") && env.WEBSITE_ORIGIN.startsWith("https://")), {
  path: ["WEB_ORIGIN"],
  message: "Production requires an HTTPS web origin",
}).safeParse(process.env);
if (!environment.success) {
  logger.error({ fields: environment.error.issues.map((issue) => issue.path.join(".")) }, "Invalid service configuration");
  process.exit(1);
}
const config = environment.data;
let superAdmin;
try {
  superAdmin = readSuperAdmin(process.env);
} catch {
  logger.error("Invalid Super Admin configuration. Check SUPER_ADMIN_ENABLED, SUPER_ADMIN_ID and SUPER_ADMIN_EMAIL.");
  process.exit(1);
}
let indexesReady = false;
let draining = false;
const workforce = workforceRoutes({
  cloudinary: config.CLOUDINARY_URL ? createCloudinary(config.CLOUDINARY_URL) : undefined,
  secret: config.JWT_SECRET,
  superAdmin,
  revocations: {
    async has(id) {
      return Boolean(await JwtRevocation.exists({ _id: id, expiresAt: { $gt: new Date() } }));
    },
    async add(id, seconds) {
      await JwtRevocation.updateOne(
        { _id: id },
        { $max: { expiresAt: new Date(Date.now() + seconds * 1000) } },
        { upsert: true },
      );
    },
  },
  secure: config.NODE_ENV === "production",
  origin: config.WEB_ORIGIN,
  websiteOrigin: config.WEBSITE_ORIGIN,
  partitionedCookies: config.CROSS_SITE_COOKIES === "true",
});
const app = createApp(config.WEB_ORIGIN, {
  websiteOrigin: config.WEBSITE_ORIGIN,
  trustProxy: config.TRUST_PROXY_HOPS,
  workforce,
  readinessStage: () => draining ? "draining" : mongoose.connection.readyState !== 1 ? "connecting" : indexesReady ? "checking" : "indexing",
  workforceReady: () => !draining && indexesReady && mongoose.connection.readyState === 1,
  mongo: async () => {
    if (draining || !indexesReady || mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
      throw new Error("MongoDB unavailable");
    }
    await mongoose.connection.db.command({ ping: 1 }, { timeoutMS: 2000 });
  },
});

const server = app.listen(config.PORT, "0.0.0.0", () => logger.info({ port: config.PORT }, "API listening"));
function shutdown() {
  if (draining) return;
  draining = true;
  const deadline = setTimeout(() => process.exit(1), 25_000);
  deadline.unref();
  server.close(() => {
    void mongoose.disconnect().then(() => process.exit(0), () => process.exit(1));
  });
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);

try {
  const connect = () => mongoose.connect(config.MONGODB_URI, {
    maxPoolSize: config.MONGODB_MAX_POOL_SIZE,
    minPoolSize: 0,
    waitQueueTimeoutMS: 10_000,
    maxIdleTimeMS: 60_000,
    serverSelectionTimeoutMS: 5000,
    autoIndex: false,
  });
  for (let attempt = 1; !draining; attempt++) {
    try {
      await connect();
      break;
    } catch (error) {
      const retryable = error instanceof mongoose.Error.MongooseServerSelectionError ||
        (error instanceof Error && "code" in error && ["EAI_AGAIN", "ETIMEOUT", "ECONNRESET", "ECONNREFUSED"].includes(String(error.code)));
      if (!retryable || attempt >= 5) throw error;
      logger.warn({ attempt }, "Database connection unavailable during startup, retrying");
      await delay(Math.min(1000 * 2 ** (attempt - 1), 8000));
    }
  }
  const indexCreations = [
    () => Activity.createIndexes(),
    () => Payslip.createIndexes(),
    () => Employee.createIndexes(),
    () => Attendance.createIndexes(),
    () => JwtRevocation.createIndexes(),
    () => RateLimitCounter.createIndexes(),
    () => WorkforceRole.createIndexes(),
    () => WebsiteRecord.createIndexes(),
    () => AccountActivationToken.createIndexes(),
    () => PasswordResetToken.createIndexes(),
    () => AuditLog.createIndexes(),
    () => AttendanceCorrection.createIndexes(),
    () => Department.createIndexes(),
    () => Team.createIndexes(),
    () => Project.createIndexes(),
    () => Campaign.createIndexes(),
    () => Shift.createIndexes(),
    () => ShiftAssignment.createIndexes(),
    () => Holiday.createIndexes(),
    () => LeaveBalance.createIndexes(),
    () => LeavePolicy.createIndexes(),
    () => LeaveRequest.createIndexes(),
    () => SupportTicket.createIndexes(),
    () => Notification.createIndexes(),
    () => Announcement.createIndexes(),
    () => CollectionRecord.createIndexes(),
    () => SystemSetting.createIndexes(),
    ...payrollModels.map((payrollModel) => () => payrollModel.createIndexes()),
  ];
  // Bound concurrency below the smallest supported pool size.
  for (let i = 0; !draining && i < indexCreations.length; i += 4) {
    await Promise.all(indexCreations.slice(i, i + 4).map(createIndexes => createIndexes()));
  }
  if (!draining) {
    if (process.env.COMPANY_WORKSPACES === "true") await startPlatform();
    indexesReady = true;
    logger.info("Workforce API ready");
  }
} catch (error) {
  const errorDetails = error instanceof Error
    ? {
      errorName: error.name,
      errorMessage: error.message.replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/giu, "[redacted MongoDB URI]"),
    }
    : { errorName: "UnknownError", errorMessage: "Unknown startup error" };
  logger.error(errorDetails, "Unable to connect to MongoDB or initialize indexes");
  process.exit(1);
}
