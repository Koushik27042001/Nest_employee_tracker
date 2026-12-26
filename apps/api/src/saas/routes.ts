import { createHash, createHmac, randomBytes, randomInt } from "node:crypto";
import { parse } from "cookie";
import bcrypt from "bcrypt";
import type { CookieOptions, RequestHandler, Router } from "express";
import { z } from "zod";
import { sharedRateLimit } from "../rate-limit.ts";
import { firebaseSignIn, googleClientId, googleEmail, portalChallenge } from "../workforce/portal-auth.ts";
import { control, tenants } from "./platform.ts";
import { prepareOwner } from "./provision.ts";
import type { Platform } from "./platform.ts";

const email = z.email().max(180).toLowerCase();
const password = z.string().min(14).refine(v => Buffer.byteLength(v) <= 72);
const field = z.string().trim().min(1).max(180);
const registration = z.object({
  legalName: field, name: field, owner: field, phone: field.regex(/^[+()0-9 .-]{7,25}$/),
  businessType: field, address: field, country: field, email, password, code: z.string().regex(/^(?:\d{8}|[a-f0-9]{64})$/),
}).strict();
const googleInput = z.object({ credential: z.string().min(1).max(8192) }).strict();
const ownerLogin = z.union([googleInput, z.object({ email, password }).strict()]);
const cookieName = "nest.company";
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const bad = (message: string) => ({ error: { code: "COMPANY_ACCESS", message } });
const denied = bad("Company access is unavailable. Check your sign-in details or contact support.");
const limit = (name: string, count: number) => sharedRateLimit(name, count, 900000, "Please wait before trying again.");
const dummy = bcrypt.hashSync(randomBytes(24).toString("hex"), 12);

export async function resolveOwner(store: Platform, token: string, now: Date) {
  const session = await store.Session.findOne({ digest: digest(token), expiresAt: { $gt: now } });
  if (!session) return null;
  const { organization, user } = session;
  const [person, member, company, subscription, registry] = await Promise.all([
    store.PlatformUser.exists({ _id: user, active: true }),
    store.OrganizationMembership.exists({ organization, user, role: "owner", active: true }),
    store.Organization.findOne({ _id: organization, status: "active" }),
    store.Subscription.findOne({ organization, status: { $in: ["trial", "paid"] }, startsAt: { $lte: now }, endsAt: { $gt: now } }),
    store.TenantRegistry.findOne({ organization, version: 1 }),
  ]);
  if (!person || !member || !company || !subscription || !registry) return null;
  return { company, subscription, db: tenants.open(String(organization), registry.database) };
}

export function mountCompanies(router: Router, origin: string, secret: string, cookie: CookieOptions) {
  const proof = (address: string, code: string) => createHmac("sha256", secret).update("register:" + address + ":" + code).digest("hex");
  const token = (header?: string) => parse(header ?? "")[cookieName] ?? "";
  async function verifiedAddress(credential: string) {
    const address = googleClientId() && await googleEmail(credential);
    if (!address || !email.safeParse(address).success) return null;
    return await firebaseSignIn(credential, address, origin) === "verified" ? address : null;
  }
  const guard: RequestHandler = async (req, res, next) => {
    const context = await resolveOwner(control(), token(req.headers.cookie), new Date());
    if (!context) return res.status(403).json(denied);
    res.locals.workspace = context;
    next();
  };
  router.post("/company/google", limit("company-google", 8), portalChallenge(origin, "signup"), async (req, res) => {
    const input = googleInput.safeParse(req.body);
    const address = input.success && await verifiedAddress(input.data.credential);
    if (!address) return res.status(401).json(bad("Google verification failed. Try your company email instead."));
    // Exchange the Google credential for a short-lived, single-use registration proof.
    const code = randomBytes(32).toString("hex");
    await control().Verification.updateOne({ email: address }, {
      $set: { digest: proof(address, code), expiresAt: new Date(Date.now() + 600000), attempts: 0 },
    }, { upsert: true });
    res.set("Cache-Control", "no-store").json({ data: { email: address, code } });
  });
  router.post("/company/code", limit("company-code", 8), portalChallenge(origin, "signup"), async (req, res) => {
    const input = email.safeParse(req.body?.email);
    if (!input.success) return res.status(400).json(bad("Enter your company email."));
    const address = input.data;
    const key = process.env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM;
    const offline = bad("Email verification is unavailable. Please try later.");
    if (!key || !from) return res.status(503).json(offline);
    const code = String(randomInt(10000000, 100000000));
    const store = control();
    const existing = await store.Verification.exists({ email: address, updatedAt: { $gt: new Date(Date.now() - 60000) } });
    if (existing) return res.status(429).json(bad("Wait a minute before requesting another code."));
    await store.Verification.updateOne({ email: address }, {
      $set: { digest: proof(address, code), expiresAt: new Date(Date.now() + 600000), attempts: 0 },
    }, { upsert: true });
    try {
      const sent = await fetch("https://api.resend.com/emails", {
        method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ from, to: [address], subject: "Verify your NEST India company email",
          text: "Your sign-up code is " + code + ". It expires in 10 minutes. Do not share this code." }),
      });
      if (!sent.ok) return res.status(503).json(offline);
    } catch { return res.status(503).json(offline); }
    res.sendStatus(204);
  });

  router.post("/company/signup", limit("company-signup", 10), async (req, res) => {
    const input = registration.safeParse(req.body);
    if (!input.success) return res.status(400).json(bad("Check your company details, password and 8-digit verification code."));
    const { email: address, password: raw, owner, code, ...profile } = input.data;
    const store = control();
    const verified = await store.Verification.findOneAndDelete({
      email: address, digest: proof(address, code), expiresAt: { $gt: new Date() }, attempts: { $lt: 5 },
    });
    if (!verified) {
      await store.Verification.updateOne({ email: address, attempts: { $lt: 5 } }, { $inc: { attempts: 1 } });
      return res.status(400).json(bad("Incorrect or expired code. Request a new code after five attempts."));
    }
    const passwordHash = await bcrypt.hash(raw, 12);
    const person = await store.PlatformUser.findOneAndUpdate({ email: address }, {
      $setOnInsert: { email: address, name: owner, passwordHash, verifiedAt: new Date() },
    }, { upsert: true, returnDocument: "after" }).select("+passwordHash");
    if (!person.active || !await bcrypt.compare(raw, person.passwordHash)) return res.status(409).json(bad("This email is already registered. Sign in as a company owner."));
    const company = await store.Organization.findOneAndUpdate({ email: address }, {
      $setOnInsert: { ...profile, email: address },
    }, { upsert: true, returnDocument: "after" });
    if (!["pending", "provisioning", "failed"].includes(company.status)) {
      return res.status(409).json(bad("This workspace already exists. Sign in as a company owner."));
    }
    await prepareOwner(person._id, company._id);
    res.sendStatus(204);
  });

  router.post("/company/login", limit("company-login", 15), portalChallenge(origin, "company"), async (req, res) => {
    const input = ownerLogin.safeParse(req.body);
    if (!input.success) return res.status(401).json(denied);
    const login = input.data;
    const address = "credential" in login ? await verifiedAddress(login.credential) : login.email;
    if (!address) return res.status(401).json(denied);
    const store = control();
    const person = await store.PlatformUser.findOne({ email: address, active: true }).select("+passwordHash");
    if (("password" in login && !await bcrypt.compare(login.password, person?.passwordHash ?? dummy)) || !person) return res.status(401).json(denied);
    const company = await store.Organization.findOne({ email: address });
    if (!company) return res.status(409).json(bad("Complete company registration first."));
    if (["pending", "provisioning", "failed"].includes(company.status)) await prepareOwner(person._id, company._id);
    const raw = randomBytes(32).toString("hex");
    const maxAge = 30 * 60000;
    const session = await store.Session.create({ organization: company._id, user: person._id, digest: digest(raw), expiresAt: new Date(Date.now() + maxAge) });
    if (!await resolveOwner(store, raw, new Date())) {
      await session.deleteOne();
      return res.status(403).json(denied);
    }
    res.cookie(cookieName, raw, { ...cookie, maxAge }).sendStatus(204);
  });
  router.post("/company/logout", async (req, res) => {
    await control().Session.deleteOne({ digest: digest(token(req.headers.cookie)) });
    res.clearCookie(cookieName, cookie).sendStatus(204);
  });
  router.get("/company/workspace", guard, async (_req, res) => {
    const { db, company, subscription } = res.locals.workspace as NonNullable<Awaited<ReturnType<typeof resolveOwner>>>;
    const departments = await db.collection("departments").find({}, { projection: { name: 1, _id: 0 } }).sort({ name: 1 }).toArray();
    res.json({ data: { name: company.name, status: subscription.status, endsAt: subscription.endsAt, departments } });
  });
  router.post("/company/departments", guard, async (req, res) => {
    const input = z.object({ name: field }).strict().safeParse(req.body);
    if (!input.success) return res.status(400).json(bad("Enter a department name."));
    const { db } = res.locals.workspace as NonNullable<Awaited<ReturnType<typeof resolveOwner>>>;
    await db.collection("departments").updateOne({ key: input.data.name.toLowerCase() }, {
      $setOnInsert: { name: input.data.name, createdAt: new Date() },
    }, { upsert: true });
    res.sendStatus(204);
  });
}
