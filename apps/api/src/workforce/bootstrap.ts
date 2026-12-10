import bcrypt from "bcrypt";
import mongoose from "mongoose";
import { z } from "zod";
import { Employee } from "./models.ts";

const hhmm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u);
const config = z.object({
  MONGODB_URI: z.string().min(1),
  SEED_EMPLOYEE_ID: z.string().trim().toUpperCase().regex(/^NEST-(MGT|AGT)-\d{4,}$/u),
  SEED_EMPLOYEE_NAME: z.string().trim().min(1).max(120),
  SEED_EMPLOYEE_EMAIL: z.email().toLowerCase(),
  SEED_EMPLOYEE_PASSWORD: z.string().min(14).refine((value) => Buffer.byteLength(value) <= 72),
  SEED_DEPARTMENT: z.string().trim().min(1).default("Calling Operations"),
  SEED_TEAM: z.string().trim().min(1).default("Calling Agent Team"),
  SEED_DESIGNATION: z.string().trim().min(1).max(100).optional(),
  SEED_REPORTING_MANAGER: z.string().trim().min(1).max(120).optional(),
  SEED_JOINING_DATE: z.iso.date().optional(),
  SEED_EMPLOYMENT_TYPE: z.enum(["Full-time", "Part-time", "Contract", "Internship"]).optional(),
  SEED_WORK_MODE: z.enum(["On-site", "Hybrid", "Remote"]).optional(),
  SEED_SHIFT_NAME: z.string().trim().min(1).default("General shift"),
  SEED_SHIFT_START: hhmm.default("09:00"),
  SEED_SHIFT_END: hhmm.default("18:00"),
}).refine((value) => value.SEED_SHIFT_START !== value.SEED_SHIFT_END, { path: ["SEED_SHIFT_END"] })
  .safeParse(process.env);

if (!config.success) {
  console.error("Invalid bootstrap settings:", config.error.issues.map((issue) => issue.path.join(".")).join(", "));
  process.exit(1);
}
const settings = config.data;
try {
  await mongoose.connect(settings.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  await Employee.createIndexes();
  const result = await Employee.updateOne(
    { employeeId: settings.SEED_EMPLOYEE_ID },
    { $setOnInsert: {
      name: settings.SEED_EMPLOYEE_NAME,
      email: settings.SEED_EMPLOYEE_EMAIL,
      passwordHash: await bcrypt.hash(settings.SEED_EMPLOYEE_PASSWORD, 12),
      department: settings.SEED_DEPARTMENT,
      team: settings.SEED_TEAM,
      designation: settings.SEED_DESIGNATION,
      reportingManager: settings.SEED_REPORTING_MANAGER,
      joiningDate: settings.SEED_JOINING_DATE,
      employmentType: settings.SEED_EMPLOYMENT_TYPE,
      workMode: settings.SEED_WORK_MODE,
      shift: { name: settings.SEED_SHIFT_NAME, start: settings.SEED_SHIFT_START, end: settings.SEED_SHIFT_END },
    } },
    { upsert: true, runValidators: true, timestamps: { createdAt: true, updatedAt: false } },
  );
  console.log(result.upsertedCount ? "Employee account created." : "Employee account already exists.");
} catch {
  console.error("Could not bootstrap the employee account. Check connectivity and unique employee ID and email.");
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
