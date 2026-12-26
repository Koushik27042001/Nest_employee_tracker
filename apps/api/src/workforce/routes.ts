import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { aegisRoutes } from "../aegis.ts";
import { myReviews } from "../website/controllers.ts";
import { publicRoutes, adminRoutes } from "../website/routes.ts";
import bcrypt from "bcrypt";
import { parse as parseCookie } from "cookie";
import { json, Router } from "express";
import pino from "pino";
import { z } from "zod";
import { employeeRateLimitKey, sharedRateLimit } from "../rate-limit.ts";
import { loginTime, csrfCookie, jwtAuth, jwtCookie, newCsrfToken, nowSeconds } from "./jwt.ts";
import type { AuthClaims, Revocations } from "./jwt.ts";
import { AccountActivationToken, Attendance, AuditLog, Employee, PasswordResetToken } from "./models.ts";
import { mountHRRoutes, recordActivity } from "./hr.ts";
import { mountPayrollRoutes } from "./payroll.ts";
import { mountManagementRoutes, workforceAccess } from "./management.ts";
import { mountExtendedRoutes } from "./modules.ts";
import { employeeProfile, mountProfileRoutes } from "./profile.ts";
import type { Cloudinary } from "../cloudinary.ts";
import { matchesSuperAdmin } from "./super-admin.ts";
import type { SuperAdminIdentity } from "./super-admin.ts";
import { attendanceTotals, businessDate } from "./time.ts";
import { passwordResetEmailConfigured, sendPasswordResetEmail } from "./password-reset-email.ts";
import { firebaseSignIn, googleClientId, googleEmail, portalChallenge } from "./portal-auth.ts";
import { mountCompanies } from "../saas/routes.ts";
import { control } from "../saas/platform.ts";

const passwordInput = z.string().min(1).refine((value) => Buffer.byteLength(value) <= 72);
const authInput = z.object({
  identifier: z.string().trim().min(1).max(254),
  password: passwordInput,
}).strict();
const changePasswordInput = z.object({
  currentPassword: passwordInput,
  newPassword: passwordInput.refine((value) => value.length >= 14),
}).strict().refine((input) => input.currentPassword !== input.newPassword);
const categories = ["Lunch Break", "Tea Break", "Short Break", "Personal Break", "Washroom Break", "Emergency Break", "Technical Break", "Other"] as const;
const breakInput = z.object({ category: z.enum(categories) }).strict();
const exitInput = z.object({ reason: z.string().trim().min(1).max(300).optional() }).strict();
const checkoutInput = exitInput.extend({ closeBreak: z.boolean().optional() });
const fullShift = 8 * 60 * 60 * 1000;
const dummyHash = bcrypt.hashSync(newCsrfToken(), 12);
const logger = pino();

function error(status: number, code: string, message: string) {
  return { status, body: { error: { code, message } } };
}
const conflict = error(409, "ATTENDANCE_CONFLICT", "Your attendance state changed or this action is unavailable. Refresh and try again.");
const invalid = error(400, "VALIDATION_ERROR", "Check the submitted fields and try again.");
const unauthorized = error(401, "UNAUTHENTICATED", "Sign in to continue.");

const attendanceProjection = "-employee -__v -createdAt -updatedAt";

async function finishShift(employee: InstanceType<typeof Employee>, input: z.infer<typeof checkoutInput>, logout?: AuthClaims) {
  const record = await Attendance.findOne({ employee: employee.id, checkedOutAt: null });
  const now = new Date();
  if (!record) {
    if (!logout) return conflict;
    const login = loginTime(logout);
    if (now.getTime() - login.getTime() >= fullShift || await Attendance.exists({
      employee: employee.id, checkedOutAt: { $ne: null },
      $or: [{ businessDate: businessDate(now, employee.shift!) }, { checkedOutAt: { $gte: login } }],
    })) return;
    if (!input.reason) return error(409, "LOGIN_REASON_REQUIRED", "Give a reason to sign out before checking in.");
    await AuditLog.create({ actorId: employee.employeeId, action: "employee.early-sign-out",
      resourceType: "session", details: { reason: input.reason, login } });
    return;
  }
  const early = attendanceTotals(record, now).net < fullShift;
  // A confirmed early sign-out still requests checkout if the clock crossed eight hours.
  if (logout && !early && !input.reason) return;
  if (!input.closeBreak && record.status === "on-break") return conflict;
  if (early && !input.reason) return error(409, "EARLY_EXIT_REQUIRED", "Give a reason to leave before eight working hours.");
  const result = await Attendance.updateOne({
    _id: record._id, employee: employee.id, checkedOutAt: null, updatedAt: record.updatedAt,
  }, { $set: {
    checkedOutAt: now, status: "checked-out",
    ...(early ? { earlyExitReason: input.reason } : {}),
    ...(record.status === "on-break" ? { "breaks.$[active].endedAt": now } : {}),
  } }, record.status === "on-break" ? { arrayFilters: [{ "active.endedAt": null }] } : {});
  if (!result.modifiedCount) return conflict;
}

function recentAttendance(employeeId: string) {
  return Attendance.find({ employee: employeeId })
    .sort({ businessDate: -1 }).limit(31).select(attendanceProjection).lean();
}

export function workforceRoutes(options: {
  secret: string;
  revocations: Revocations;
  secure: boolean;
  origin: string;
  websiteOrigin?: string;
  partitionedCookies?: boolean;
  cloudinary?: Cloudinary;
  superAdmin?: SuperAdminIdentity;
  sendPasswordResetEmail?: (to: string, resetUrl: string) => Promise<void>;
}) {
  const router = Router();
  const auth = jwtAuth(options.secret);
  const resetSourceLimit = sharedRateLimit(
    "password-reset-source", 20, 15 * 60_000, "Too many password reset requests. Try again later.",
  );
  const resetAccountLimit = sharedRateLimit(
    "password-reset-account", 5, 60 * 60_000, "Too many password reset requests. Try again later.",
    { keyGenerator: (request) => {
      const identifier = typeof request.body?.identifier === "string" ? request.body.identifier.trim().toLowerCase() : "";
      return `identifier:${identifier}`;
    } },
  );
  const resetTokenLimit = sharedRateLimit(
    "password-reset-token", 10, 15 * 60_000, "Too many password reset attempts. Try again later.",
  );
  const partitioned = options.secure && options.partitionedCookies === true;
  const cookie = { httpOnly: true, sameSite: partitioned ? "none" as const : "lax" as const, partitioned, secure: options.secure, path: "/" };
  router.use((_request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });
  router.use(sharedRateLimit("api-source", 2400, 60_000, "Too many requests. Wait a moment and try again."));
  router.use("/website/public/aegis", aegisRoutes("website", options.websiteOrigin ?? "https://nestindia.net"));
  router.use("/aegis", aegisRoutes("portal", options.origin));
  router.use("/website/public", publicRoutes(options.websiteOrigin ?? "https://nestindia.net"));
  router.use(json({ limit: "64kb" }));
  router.use(async (request, response, next) => {
    const cookies = parseCookie(request.headers.cookie ?? "");
    response.locals.claims = await auth.verify(cookies[jwtCookie]);
    response.locals.csrf = cookies[csrfCookie];
    next();
  });
  router.post("/auth/forgot-password", resetSourceLimit, resetAccountLimit, async (request, response) => {
    if (!options.sendPasswordResetEmail && !passwordResetEmailConfigured()) {
      logger.error("Password reset email is not configured");
      return response.status(503).json({
        error: { code: "PASSWORD_RESET_UNAVAILABLE", message: "Password reset is temporarily unavailable. Contact your administrator." },
      });
    }
    const input = z.object({ identifier: z.string().trim().min(1).max(254) }).strict().safeParse(request.body);
    if (input.success) {
      const employee = await Employee.findOne({
        $or: [{ employeeId: input.data.identifier.toUpperCase() }, { email: input.data.identifier.toLowerCase() }],
        active: true,
      }).select("_id email");
      if (employee) {
        const raw = randomBytes(32).toString("hex");
        const now = new Date();
        const digest = createHash("sha256").update(raw).digest("hex");
        await PasswordResetToken.create({
          employee: employee._id,
          digest,
          expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
        });
        const resetUrl = new URL("/", options.origin);
        resetUrl.hash = `reset=${raw}`;
        let accepted = false;
        try {
          await (options.sendPasswordResetEmail ?? sendPasswordResetEmail)(employee.email, resetUrl.href);
          accepted = true;
        } catch (cause) {
          logger.error({
            errorName: cause instanceof Error ? cause.name : "UnknownError",
            errorMessage: cause instanceof Error ? cause.message : "Unknown email delivery error",
            requestId: response.getHeader("X-Request-Id"),
          }, "Password reset email delivery failed");
        }
        // A provider outage must not revoke an earlier working link.
        await PasswordResetToken.updateMany(
          accepted
            ? { employee: employee._id, usedAt: null, createdAt: { $lt: now }, digest: { $ne: digest } }
            : { employee: employee._id, usedAt: null, digest },
          { $set: { usedAt: new Date() } },
        );
      }
    }
    response.status(202).json({ data: { message: "Check your registered work email and spam folder for a reset link. If it does not arrive within a few minutes, contact your administrator." } });
  });
  router.post("/auth/reset-password", resetTokenLimit, async (request, response) => {
    const input = z.object({
      token: z.string().regex(/^[a-f0-9]{64}$/u),
      newPassword: z.string().min(14).refine((value) => Buffer.byteLength(value) <= 72),
    }).strict().safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Invalid reset request." } });
    const digest = createHash("sha256").update(input.data.token).digest("hex");
    const now = new Date();
    const token = await PasswordResetToken.findOne({ digest, usedAt: null, expiresAt: { $gt: now } });
    if (!token) return response.status(400).json({ error: { code: "INVALID_OR_EXPIRED_TOKEN", message: "The reset link is invalid or expired." } });
    const passwordHash = await bcrypt.hash(input.data.newPassword, 12);
    const claimed = await PasswordResetToken.findOneAndUpdate(
      { _id: token._id, digest, usedAt: null, expiresAt: { $gt: now } },
      { $set: { usedAt: now } },
      { new: false },
    );
    if (!claimed) return response.status(400).json({ error: { code: "INVALID_OR_EXPIRED_TOKEN", message: "The reset link is invalid or expired." } });
    const updated = await Employee.updateOne(
      { _id: token.employee, active: true },
      { $set: { passwordHash }, $unset: { initialPasswordNonce: 1 }, $inc: { authVersion: 1 } },
    );
    if (!updated.modifiedCount) return response.status(400).json({ error: { code: "INVALID_OR_EXPIRED_TOKEN", message: "The reset link is invalid or expired." } });
    await PasswordResetToken.updateMany(
      { employee: token.employee, usedAt: null },
      { $set: { usedAt: now } },
    );
    response.sendStatus(204);
  });
  router.post("/auth/activate-account", async (request, response) => {
    const input = z.object({
      token: z.string().regex(/^[a-f0-9]{64}$/u),
      password: z.string().min(14).refine((value) => Buffer.byteLength(value) <= 72),
    }).strict().safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Invalid activation request." } });
    const digest = createHash("sha256").update(input.data.token).digest("hex");
    const now = new Date();
    const token = await AccountActivationToken.findOneAndUpdate(
      { digest, usedAt: null, expiresAt: { $gt: now } }, { $set: { usedAt: now } },
    );
    if (!token) return response.status(400).json({ error: { code: "INVALID_OR_EXPIRED_TOKEN", message: "The activation link is invalid or expired." } });
    const result = await Employee.updateOne(
      { _id: token.employee, active: false, activationRequired: true, role: { $ne: "super-admin" } },
      { $set: { passwordHash: await bcrypt.hash(input.data.password, 12), active: true, activationRequired: false }, $unset: { initialPasswordNonce: 1 }, $inc: { authVersion: 1 } },
    );
    if (!result.modifiedCount) return response.status(400).json({ error: { code: "INVALID_OR_EXPIRED_TOKEN", message: "The activation link is invalid or expired." } });
    response.sendStatus(204);
  });
  router.get("/auth/csrf-token", (_request, response) => {
    const claims: AuthClaims | null = response.locals.claims;
    const previous: string | undefined = response.locals.csrf;
    const token = claims?.csrf ?? (previous && /^[a-f0-9]{64}$/u.test(previous) ? previous : newCsrfToken());
    response.cookie(csrfCookie, token, { ...cookie, maxAge: 30 * 60_000 });
    response.json({ data: { token } });
  });
  router.use((request, response, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return next();
    const token = request.get("X-CSRF-Token");
    const claims: AuthClaims | null = response.locals.claims;
    const expected: string | undefined = claims?.csrf ?? response.locals.csrf;
    if (request.get("Origin") !== options.origin || !token || !expected ||
      Buffer.byteLength(token) !== Buffer.byteLength(expected) ||
      !timingSafeEqual(Buffer.from(token), Buffer.from(expected))) {
      response.status(403).json({ error: { code: "CSRF_INVALID", message: "Refresh the page and try again." } });
      return;
    }
    next();
  });
  const loginMessage = "Too many sign-in attempts. Try again later.";
  const loginSourceLimit = sharedRateLimit("login-source", 200, 15 * 60_000, loginMessage);
  const loginAccountLimit = sharedRateLimit("login-account", 15, 15 * 60_000, loginMessage, {
    keyGenerator: (_request, response) => response.locals.loginKey,
  });
  const companies = process.env.COMPANY_WORKSPACES === "true";
  if (companies) mountCompanies(router, options.origin, options.secret, cookie);
  else router.use("/company", (_request, response) => response.status(503).json({
    error: { code: "COMPANY_DISABLED", message: "Company registration is not enabled on this installation. Contact NEST India for access." },
  }));
  router.get("/auth/providers", (_request, response) => {
    response.json({ data: { googleClientId: googleClientId() } });
  });
  router.post("/auth/login", loginSourceLimit, portalChallenge(options.origin, "login"), async (request, response, next) => {
    const google = z.object({ credential: z.string().min(1).max(8192) }).strict().safeParse(request.body);
    if (google.success) {
      const email = googleClientId() && await googleEmail(google.data.credential);
      if (!email) return response.status(401).json({ error: { code: "GOOGLE_LOGIN", message: "Google sign-in could not be verified. Use your password instead." } });
      const employee = await Employee.findOne({ email, role: "employee", active: true, archived: { $ne: true },
        suspended: { $ne: true }, activationRequired: { $ne: true } });
      response.locals.loginEmployee = employee;
      response.locals.googleCredential = google.data.credential;
      response.locals.loginKey = employee ? `employee:${employee.id}` : `identifier:${email}`;
      return next();
    }
    const input = authInput.safeParse(request.body);
    if (!input.success) return response.status(invalid.status).json(invalid.body);
    const { identifier } = input.data;
    const employee = await Employee.findOne({
      $or: [{ employeeId: identifier.toUpperCase() }, { email: identifier.toLowerCase() }],
    }).select("+passwordHash");
    response.locals.loginEmployee = employee;
    response.locals.loginInput = input.data;
    response.locals.loginKey = employee ? `employee:${employee.id}` : `identifier:${identifier.toLowerCase()}`;
    next();
  }, loginAccountLimit, async (_request, response) => {
    const employee: InstanceType<typeof Employee> | null = response.locals.loginEmployee;
    if (response.locals.googleCredential) {
      const result = employee?.active && employee.role === "employee" && !employee.suspended && !employee.archived && !employee.activationRequired
        ? await firebaseSignIn(response.locals.googleCredential, employee.email, options.origin) : "denied";
      if (result === "unavailable") return response.status(503).json({
        error: { code: "FIREBASE_UNAVAILABLE", message: "Google sign-in is temporarily unavailable. Use your password instead." },
      });
      if (result !== "verified") return response.status(401).json({
        error: { code: "GOOGLE_LOGIN", message: "Use the Google account linked to your active employee email." },
      });
    } else if (!await bcrypt.compare(response.locals.loginInput.password, employee?.passwordHash ?? dummyHash)) {
      return response.status(401).json({ error: { code: "INVALID_CREDENTIALS", message: "Employee ID, email, or password is incorrect." } });
    }
    if (!employee?.active || employee.activationRequired) {
      return response.status(401).json({ error: { code: "INVALID_CREDENTIALS", message: "Employee ID, email, or password is incorrect." } });
    }
    if (employee.role === "super-admin" && !matchesSuperAdmin(options.superAdmin, employee)) {
      return response.status(401).json({ error: { code: "INVALID_CREDENTIALS", message: "Employee ID, email, or password is incorrect." } });
    }
    const issued = await auth.issue(employee.id, employee.authVersion, employee.role === "super-admin" ? true : undefined);
    await recordActivity(employee, "Sign in");
    response.cookie(jwtCookie, issued.token, { ...cookie, maxAge: issued.maxAge });
    response.cookie(csrfCookie, issued.csrf, { ...cookie, maxAge: issued.maxAge });
    response.clearCookie("nest.sid", cookie);
    response.json({ data: { employee: { ...employeeProfile(employee), ...await workforceAccess(employee) }, token: issued.csrf } });
  });
  router.post("/auth/logout", (_request, response, next) => {
    if (response.locals.claims) return next();
    response.clearCookie(jwtCookie, cookie).clearCookie(csrfCookie, cookie).sendStatus(204);
  });
  router.use(async (request, response, next) => {
    const claims: AuthClaims | null = response.locals.claims;
    const signedOut = () => request.method === "GET" && /^\/auth\/session\/?$/iu.test(request.path)
      ? response.json({ data: null })
      : response.status(unauthorized.status).json(unauthorized.body);
    if (!claims) return signedOut();
    const [revoked, employee] = await Promise.all([
      options.revocations.has(claims.jti),
      Employee.findOne({ _id: claims.sub, active: true, authVersion: claims.version }),
    ]);
    if (revoked || !employee || (employee.role === "super-admin" && (!claims.adminVerified || !matchesSuperAdmin(options.superAdmin, employee)))) {
      return signedOut();
    }
    response.locals.employee = employee;
    if (request.method === "GET" && auth.shouldRenew(claims)) {
      const renewed = await auth.renew(claims);
      response.cookie(jwtCookie, renewed.token, { ...cookie, maxAge: renewed.maxAge });
    }
    next();
  });
  router.use(sharedRateLimit("employee-write", 60, 60_000, "Too many changes. Wait a moment and try again.", {
    keyGenerator: employeeRateLimitKey,
    skip: (request) => ["GET", "HEAD", "OPTIONS"].includes(request.method),
  }));
  router.get(["/auth/session", "/auth/me"], async (_request, response) => {
    const employee: InstanceType<typeof Employee> = response.locals.employee;
    response.json({ data: { ...employeeProfile(employee), ...await workforceAccess(employee) } });
  });
  if (companies) router.get("/admin/companies", async (_request, response) => {
    if (response.locals.employee.role !== "super-admin") return response.sendStatus(403);
    const store = control();
    const now = new Date();
    const [total, trial, paid, suspended, recent] = await Promise.all([
      store.Organization.countDocuments(),
      store.Subscription.countDocuments({ status: "trial", endsAt: { $gt: now } }),
      store.Subscription.countDocuments({ status: "paid", endsAt: { $gt: now } }),
      store.Organization.countDocuments({ status: "suspended" }),
      store.Organization.find().select("name status createdAt").sort({ createdAt: -1 }).limit(25).lean(),
    ]);
    response.json({ data: { total, trial, paid, suspended, recent } });
  });
  router.get("/admin/status", (_request, response) => {
    const employee: InstanceType<typeof Employee> = response.locals.employee;
    if (employee.role !== "super-admin") {
      return response.status(403).json({ error: { code: "FORBIDDEN", message: "Super Admin access is required." } });
    }
    response.json({ data: { employeeId: employee.employeeId, role: employee.role, mfaRequired: false } });
  });
  router.get("/website/my-reviews", myReviews);
  router.use("/website/admin", adminRoutes(workforceAccess));
  const initialSecret = process.env.INITIAL_PASSWORD_SECRET || options.secret;
  router.use(["/attendance", "/breaks", "/management/attendance", "/live/attendance"], (_request, response, next) => {
    if (response.locals.employee.role !== "super-admin") return next();
    response.status(403).json({ error: { code: "FORBIDDEN", message: "Attendance and breaks are unavailable for Super Admin." } });
  });
  mountManagementRoutes(router, initialSecret);
  mountHRRoutes(router);
  mountPayrollRoutes(router);
  mountProfileRoutes(router, options.cloudinary);
  const passwordLimit = sharedRateLimit("password-change", 8, 15 * 60_000, "Too many password change attempts. Try again later.", {
    keyGenerator: employeeRateLimitKey,
  });
  router.post("/auth/change-password", passwordLimit, async (request, response) => {
    if (response.locals.employee.role === "super-admin") {
      return response.status(403).json({ error: { code: "MANAGED_CREDENTIAL", message: "The developer rotates the Super Admin password through the bootstrap command." } });
    }
    const input = changePasswordInput.safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: {
      code: "VALIDATION_ERROR", message: "Use a different password with at least 14 characters and at most 72 UTF-8 bytes.",
    } });
    const claims: AuthClaims = response.locals.claims;
    const filter = { _id: claims.sub, active: true, authVersion: claims.version };
    const employee = await Employee.findOne(filter).select("+passwordHash");
    if (!employee) return response.status(unauthorized.status).json(unauthorized.body);
    if (!await bcrypt.compare(input.data.currentPassword, employee.passwordHash)) {
      return response.status(400).json({ error: { code: "INVALID_PASSWORD", message: "The current password is incorrect." } });
    }
    const replacement = await bcrypt.hash(input.data.newPassword, 12);
    const updated = await Employee.updateOne(filter, { $set: { passwordHash: replacement }, $unset: { initialPasswordNonce: 1 }, $inc: { authVersion: 1 } });
    if (!updated.modifiedCount) return response.status(unauthorized.status).json(unauthorized.body);
    await recordActivity(employee, "Password change", loginTime(claims));
    response.clearCookie(jwtCookie, cookie).clearCookie(csrfCookie, cookie).sendStatus(204);
  });
  router.post(["/auth/logout", "/auth/logout-all"], async (request, response, next) => {
    if (response.locals.employee.role === "super-admin") return next();
    const input = exitInput.safeParse(request.body ?? {});
    if (!input.success) return response.status(invalid.status).json(invalid.body);
    const problem = await finishShift(response.locals.employee, { ...input.data, closeBreak: true }, response.locals.claims);
    if (problem) return response.status(problem.status).json(problem.body);
    next();
  });
  router.post("/auth/logout", async (_request, response) => {
    const claims: AuthClaims = response.locals.claims;
    await options.revocations.add(claims.jti, Math.max(1, claims.absolute - nowSeconds()));
    await recordActivity(response.locals.employee, "Sign out", loginTime(claims));
    response.clearCookie(jwtCookie, cookie).clearCookie(csrfCookie, cookie).sendStatus(204);
  });
  router.post("/auth/logout-all", async (_request, response) => {
    const claims: AuthClaims = response.locals.claims;
    await Employee.updateOne({ _id: claims.sub, authVersion: claims.version }, { $inc: { authVersion: 1 } });
    await recordActivity(response.locals.employee, "Sign out everywhere", loginTime(claims));
    response.clearCookie(jwtCookie, cookie).clearCookie(csrfCookie, cookie).sendStatus(204);
  });
  mountExtendedRoutes(router, options.cloudinary, initialSecret);
  router.use(["/attendance", "/breaks"], async (_request, response, next) => {
    const access = await workforceAccess(response.locals.employee);
    if (access.personalAttendance) return next();
    response.status(403).json({ error: { code: "FORBIDDEN", message: "Personal attendance is available in employee self-service." } });
  });
  router.get(["/attendance/current", "/attendance/overview"], async (request, response) => {
    const employee: InstanceType<typeof Employee> = response.locals.employee;
    const date = businessDate(new Date(), employee.shift!);
    const withHistory = !/^\/attendance\/current\/?$/iu.test(request.path);
    const [record, history] = await Promise.all([
      Attendance.findOne({
        employee: employee.id,
        $or: [{ checkedOutAt: null }, { businessDate: date }],
      }).sort({ checkedOutAt: 1 }).select(attendanceProjection).lean(),
      withHistory ? recentAttendance(employee.id) : [],
    ]);
    const now = new Date();
    response.json({ data: {
      record: record && { ...record, totals: attendanceTotals(record, now) },
      businessDate: date,
      serverTime: now,
      ...(withHistory ? { history: history.map((item) => ({ ...item, totals: attendanceTotals(item, now) })) } : {}),
    } });
  });
  router.get(["/attendance/me", "/breaks/me"], async (_request, response) => {
    const records = await recentAttendance(response.locals.employee.id);
    const now = new Date();
    response.json({ data: records.map((record) => ({ ...record, totals: attendanceTotals(record, now) })) });
  });
  router.post("/attendance/check-in", async (_request, response) => {
    const employee: InstanceType<typeof Employee> = response.locals.employee;
    const now = new Date();
    try {
      await Attendance.create({
        employee: response.locals.employee.id, businessDate: businessDate(now, employee.shift!),
        checkedInAt: now, checkedOutAt: null, status: "working",
      });
    } catch (cause) {
      if (typeof cause === "object" && cause !== null && "code" in cause && cause.code === 11000) {
        return response.status(conflict.status).json(conflict.body);
      }
      throw cause;
    }
    response.status(201).json({ data: { status: "working" } });
  });
  router.post("/breaks/start", async (request, response) => {
    const input = breakInput.safeParse(request.body);
    if (!input.success) return response.status(invalid.status).json(invalid.body);
    const result = await Attendance.updateOne({
      employee: response.locals.employee.id, checkedOutAt: null, status: "working",
    }, {
      $set: { status: "on-break" },
      $push: { breaks: { category: input.data.category, startedAt: new Date(), endedAt: null } },
    });
    if (!result.modifiedCount) return response.status(conflict.status).json(conflict.body);
    response.status(201).json({ data: { status: "on-break" } });
  });
  router.post("/breaks/end", async (_request, response) => {
    const result = await Attendance.updateOne({
      employee: response.locals.employee.id, checkedOutAt: null, status: "on-break", "breaks.endedAt": null,
    }, { $set: { status: "working", "breaks.$.endedAt": new Date() } });
    if (!result.modifiedCount) return response.status(conflict.status).json(conflict.body);
    response.json({ data: { status: "working" } });
  });
  router.post("/attendance/check-out", async (request, response) => {
    const input = checkoutInput.safeParse(request.body ?? {});
    if (!input.success) return response.status(invalid.status).json(invalid.body);
    const problem = await finishShift(response.locals.employee, input.data);
    if (problem) return response.status(problem.status).json(problem.body);
    response.json({ data: { status: "checked-out" } });
  });
  return router;
}
