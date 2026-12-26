import type { Types } from "mongoose";
import { control, tenantName, tenants } from "./platform.ts";

export async function provision(organization: Types.ObjectId) {
  const store = control();
  const job = await store.ProvisioningJob.findOneAndUpdate({
    organization, $or: [{ state: { $in: ["pending", "failed"] } }, { state: "running", leaseUntil: { $lt: new Date() } }],
  }, { $set: { state: "running", leaseUntil: new Date(Date.now() + 120000) }, $inc: { attempts: 1 } }, { returnDocument: "after" });
  if (!job) return;
  const lease = { _id: job._id, attempts: job.attempts };
  try {
    const company = await store.Organization.findOneAndUpdate({
      _id: organization, status: { $in: ["pending", "provisioning", "failed"] },
    }, { $set: { status: "provisioning" } });
    if (!company) {
      await store.ProvisioningJob.updateOne(lease, { state: "done" });
      return;
    }
    const registry = await store.TenantRegistry.findOneAndUpdate({ organization }, {
      $setOnInsert: { organization, database: tenantName(String(organization)) },
    }, { upsert: true, returnDocument: "after" });
    const db = tenants.open(String(organization), registry.database);
    await db.command({ ping: 1 }, { timeoutMS: 3000 });
    await db.collection("employees").createIndex({ employeeId: 1 }, { unique: true });
    await db.collection("departments").createIndex({ key: 1 }, { unique: true });
    await db.collection("settings").createIndex({ key: 1 }, { unique: true });
    await db.collection("settings").updateOne({ key: "workspace" }, {
      $setOnInsert: { key: "workspace", name: company.name, roles: ["owner", "admin", "employee"], schemaVersion: 1 },
    }, { upsert: true });
    await store.TenantRegistry.updateOne({ organization }, { version: 1 });
    const member = { organization, user: job.user };
    await store.OrganizationMembership.updateOne(member, { $setOnInsert: { ...member, role: "owner", active: true } }, { upsert: true });
    const startsAt = new Date();
    await store.Subscription.updateOne({ organization }, { $setOnInsert: {
      organization, startsAt, endsAt: new Date(+startsAt + 7 * 86400000), status: "trial",
    } }, { upsert: true });
    await store.PlatformAuditLog.create({ ...member, action: "workspace.provisioned" });
    await store.Organization.updateOne({ _id: organization, status: "provisioning" }, { status: "active" });
    await store.ProvisioningJob.updateOne(lease, { state: "done" });
  } catch (cause) {
    await store.ProvisioningJob.updateOne(lease, { state: "failed" });
    throw cause;
  }
}

export async function prepareOwner(user: Types.ObjectId, organization: Types.ObjectId) {
  const store = control();
  await store.ProvisioningJob.updateOne({ organization }, {
    $setOnInsert: { organization, user, state: "pending" },
  }, { upsert: true });
  await provision(organization);
}
