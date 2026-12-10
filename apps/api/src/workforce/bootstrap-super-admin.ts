import bcrypt from "bcrypt";
import mongoose from "mongoose";
import { Employee } from "./models.ts";
import { matchesSuperAdmin, superAdminIdentity, superAdminSeedSchema } from "./super-admin.ts";

const config = superAdminSeedSchema.safeParse(process.env);
if (!config.success) {
  console.error("Invalid Super Admin bootstrap settings:", config.error.issues.map((issue) => issue.path.join(".")).join(", "));
  process.exit(1);
}

const settings = config.data;
const identity = superAdminIdentity(settings);
const profile = {
  employeeId: identity.employeeId,
  email: identity.email,
  name: settings.SUPER_ADMIN_NAME,
  department: settings.SUPER_ADMIN_DEPARTMENT,
  team: settings.SUPER_ADMIN_TEAM,
  shift: { name: settings.SUPER_ADMIN_SHIFT_NAME, start: settings.SUPER_ADMIN_SHIFT_START, end: settings.SUPER_ADMIN_SHIFT_END },
};

try {
  await mongoose.connect(settings.MONGODB_URI, { serverSelectionTimeoutMS: 7000, autoIndex: false });
  await Employee.createIndexes();
  const current = await Employee.findOne({ role: "super-admin" }).select("+passwordHash");
  const existingEmployee = await Employee.exists({
    role: { $ne: "super-admin" },
    $or: [{ employeeId: identity.employeeId }, { email: identity.email }],
  });
  if (existingEmployee) {
    console.error("Super Admin ID or email already belongs to an employee.");
    process.exitCode = 1;
  } else if (!current) {
    await Employee.create({
      ...profile,
      role: "super-admin",
      passwordHash: await bcrypt.hash(settings.SUPER_ADMIN_PASSWORD, 12),
    });
    console.log("Super Admin created.");
  } else {
    const changedPassword = !await bcrypt.compare(settings.SUPER_ADMIN_PASSWORD, current.passwordHash);
    const changedIdentity = !matchesSuperAdmin(identity, current);
    const revoke = changedPassword || changedIdentity || !current.active;
    const update = await Employee.updateOne({
      _id: current._id,
      role: "super-admin",
      authVersion: current.authVersion,
    }, {
      $set: {
        ...profile,
        active: true,
        ...(changedPassword ? { passwordHash: await bcrypt.hash(settings.SUPER_ADMIN_PASSWORD, 12) } : {}),
      },
      ...(revoke ? { $inc: { authVersion: 1 } } : {}),
    }, { runValidators: true });
    if (update.matchedCount !== 1) {
      console.error("The Super Admin changed during bootstrap. Run the command again.");
      process.exitCode = 1;
    } else {
      console.log(revoke ? "Super Admin updated. Previous sign-ins revoked." : "Super Admin settings verified.");
    }
  }
} catch {
  console.error("Could not bootstrap the Super Admin. Check MongoDB connectivity and account uniqueness.");
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
