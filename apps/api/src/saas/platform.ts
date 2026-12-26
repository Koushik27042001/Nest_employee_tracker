import mongoose, { Schema } from "mongoose";
import type { Connection } from "mongoose";

const text = { type: String, required: true, trim: true, maxlength: 180 } as const;
const org = { type: Schema.Types.ObjectId, ref: "Organization", required: true, index: true } as const;
const user = { type: Schema.Types.ObjectId, ref: "PlatformUser", required: true } as const;
const money = { type: Number, min: 0, required: true, validate: Number.isSafeInteger } as const;
const expires = { type: Date, required: true, expires: 0 } as const;
const options = { timestamps: true, strict: "throw" } as const;
export const platformName = "nest_saas_platform";
export function tenantName(id: string) {
  if (!/^[0-9a-f]{24}$/.test(id)) throw new Error("Invalid organization identifier");
  return "nest_tenant_" + id;
}

export function models(db: Connection) {
  const membership = new Schema({
    organization: org, user, role: { type: String, enum: ["owner", "admin", "employee"], required: true },
    active: { type: Boolean, default: true },
  }, options);
  membership.index({ user: 1, organization: 1 }, { unique: true });
  return {
    Organization: db.model("Organization", new Schema({
      name: text, legalName: text, email: { ...text, lowercase: true, unique: true },
      phone: text, businessType: text, address: text, country: text,
      status: { type: String, enum: ["pending", "provisioning", "active", "failed", "suspended", "deletion_pending", "archived"], default: "pending", index: true },
    }, options)),
    TenantRegistry: db.model("TenantRegistry", new Schema({
      organization: { ...org, unique: true, immutable: true },
      database: { ...text, unique: true, immutable: true, match: /^nest_tenant_[a-f0-9]{24}$/ },
      version: { type: Number, min: 0, default: 0 },
    }, options)),
    PlatformUser: db.model("PlatformUser", new Schema({
      email: { ...text, lowercase: true, unique: true }, name: text, passwordHash: { ...text, select: false },
      verifiedAt: { type: Date, required: true }, active: { type: Boolean, default: true },
    }, options)),
    OrganizationMembership: db.model("OrganizationMembership", membership),
    SubscriptionPlan: db.model("SubscriptionPlan", new Schema({
      key: { ...text, unique: true }, name: text, includedSeats: { type: Number, required: true, min: 1 },
      monthlyPaise: money, extraSeatPaise: money,
    }, options)),
    Subscription: db.model("Subscription", new Schema({
      organization: { ...org, unique: true }, plan: { type: Schema.Types.ObjectId, ref: "SubscriptionPlan" },
      status: { type: String, enum: ["trial", "paid", "suspended", "cancelled", "expired"], required: true },
      startsAt: { type: Date, required: true }, endsAt: { type: Date, required: true, index: true },
    }, options)),
    Payment: db.model("Payment", new Schema({
      organization: org, providerId: { ...text, unique: true }, amountPaise: money,
      status: { type: String, enum: ["pending", "verified", "failed", "refunded"], required: true },
    }, options)),
    Invoice: db.model("Invoice", new Schema({
      organization: org, number: { ...text, unique: true }, totalPaise: money, payment: { type: Schema.Types.ObjectId, ref: "Payment" },
    }, options)),
    ProvisioningJob: db.model("ProvisioningJob", new Schema({
      organization: { ...org, unique: true }, user, attempts: { type: Number, default: 0 },
      state: { type: String, enum: ["pending", "running", "failed", "done"], default: "pending", index: true },
      leaseUntil: Date,
    }, options)),
    PlatformAuditLog: db.model("PlatformAuditLog", new Schema({ organization: org, user, action: text }, options)),
    WebhookEvent: db.model("WebhookEvent", new Schema({ providerEventId: { ...text, unique: true }, kind: text, processedAt: Date }, options)),
    PlatformSettings: db.model("PlatformSettings", new Schema({ key: { ...text, unique: true }, value: text }, options)),
    SupportTicket: db.model("PlatformSupportTicket", new Schema({
      organization: org, user, subject: text, status: { type: String, enum: ["open", "closed"], default: "open" },
    }, options)),
    Verification: db.model("Verification", new Schema({
      email: { ...text, unique: true }, digest: text, expiresAt: expires, attempts: { type: Number, min: 0, default: 0 },
    }, options)),
    Session: db.model("CompanySession", new Schema({ digest: { ...text, unique: true }, organization: org, user, expiresAt: expires }, options)),
  };
}

export type Platform = ReturnType<typeof models>;
let platform: Platform | undefined;
export function control() {
  if (!platform) throw new Error("Company platform unavailable");
  return platform;
}
export async function startPlatform(connection = mongoose.connection) {
  if (connection.name === platformName || connection.name.startsWith("nest_tenant_")) throw new Error("Reserved database name");
  const store = models(connection.useDb(platformName, { useCache: true }));
  for (const model of Object.values(store)) await model.createIndexes();
  platform = store;
}

// Db handles share the driver's connection pool. Eviction never closes a socket used by an in-flight request.
export class TenantDatabases {
  private cache = new Map<string, { db: mongoose.mongo.Db; last: number }>();
  private readonly connection: Connection;
  private readonly limit: number;
  constructor(connection: Connection, limit = 32) {
    this.connection = connection;
    this.limit = limit;
  }
  open(id: string, registered: string) {
    if (tenantName(id) !== registered || this.connection.readyState !== 1) throw new Error("Tenant unavailable");
    const now = Date.now();
    for (const [key, entry] of this.cache) if (now - entry.last > 300000) this.cache.delete(key);
    const db = this.cache.get(id)?.db ?? this.connection.getClient().db(registered);
    this.cache.delete(id);
    this.cache.set(id, { db, last: now });
    if (this.cache.size > this.limit) this.cache.delete(this.cache.keys().next().value!);
    return db;
  }
  clear() { this.cache.clear(); }
}

export const tenants = new TenantDatabases(mongoose.connection);
mongoose.connection.on("disconnected", () => tenants.clear());
