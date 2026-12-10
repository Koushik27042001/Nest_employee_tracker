import { raw } from "express";
import type { Router } from "express";
import sharp from "sharp";
import { z } from "zod";
import { employeeRateLimitKey, sharedRateLimit } from "../rate-limit.ts";
import { Employee } from "./models.ts";
import type { AuthClaims } from "./jwt.ts";

const phone = z.string().trim().max(24).refine((value) => {
  if (!/^\+?[\d ().-]+$/u.test(value)) return false;
  const digits = value.replace(/\D/gu, "");
  return digits.length >= 7 && digits.length <= 15;
});
const contactInput = z.object({
  mobile: phone.nullable(),
  personalEmail: z.string().trim().max(254).pipe(z.email()).nullable(),
  emergencyContact: z.object({
    name: z.string().trim().min(1).max(100),
    phone,
  }).strict().nullable(),
}).strict();
const acceptedImages = ["image/jpeg", "image/png", "image/webp"];

export function employeeProfile(employee: InstanceType<typeof Employee>) {
  const { employeeId, name, email, department, team, shift, designation, reportingManager,
    joiningDate, employmentType, workMode, personalEmail, mobile, emergencyContact,
    profilePhotoUpdatedAt } = employee;
  return {
    employeeId, name, email, department, team, shift, designation, reportingManager, joiningDate,
    role: employee.role ?? "employee",
    employmentType, workMode, personalEmail: personalEmail ?? null, mobile: mobile ?? null,
    status: employee.active ? "Active" : "Inactive",
    emergencyContact: emergencyContact?.name && emergencyContact.phone
      ? { name: emergencyContact.name, phone: emergencyContact.phone }
      : null,
    photoUpdatedAt: profilePhotoUpdatedAt ?? null,
  };
}

function employeeFilter({ sub, version }: AuthClaims) {
  return { _id: sub, active: true, authVersion: version };
}

function imageFormat(body: Buffer) {
  if (body.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "jpeg";
  if (body.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "png";
  if (body.toString("ascii", 0, 4) === "RIFF" && body.toString("ascii", 8, 12) === "WEBP") return "webp";
  return undefined;
}

export function mountProfileRoutes(router: Router) {
  router.patch("/profile/contact", async (request, response) => {
    const input = contactInput.safeParse(request.body);
    if (!input.success) {
      return response.status(400).json({ error: {
        code: "INVALID_CONTACT", message: "Enter a valid email and phone numbers. Provide both emergency contact fields or leave both blank.",
      } });
    }
    const employee = await Employee.findOneAndUpdate(
      employeeFilter(response.locals.claims),
      { $set: input.data },
      { returnDocument: "after", runValidators: true },
    );
    if (!employee) return response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Sign in to continue." } });
    response.json({ data: employeeProfile(employee) });
  });

  router.get("/profile/photo", async (_request, response) => {
    const employee = await Employee.findOne(employeeFilter(response.locals.claims)).select("profilePhoto");
    if (!employee?.profilePhoto) {
      return response.status(404).json({ error: { code: "PHOTO_NOT_FOUND", message: "No profile photo is available." } });
    }
    response.type("image/webp").send(employee.profilePhoto);
  });

  const photoLimit = sharedRateLimit("photo-upload", 12, 15 * 60_000, "Too many photo uploads. Try again later.", {
    keyGenerator: employeeRateLimitKey,
  });
  router.put("/profile/photo", photoLimit, raw({ type: acceptedImages, limit: "2mb" }), async (request, response) => {
    const body: unknown = request.body;
    if (!Buffer.isBuffer(body) || !imageFormat(body)) {
      return response.status(415).json({ error: { code: "UNSUPPORTED_PHOTO", message: "Choose a JPEG, PNG, or WebP image." } });
    }
    let photo: Buffer;
    try {
      photo = await sharp(body, { limitInputPixels: 16_000_000 })
        .rotate().resize(320, 320, { fit: "cover" }).webp({ quality: 82 }).toBuffer();
    } catch {
      return response.status(400).json({ error: { code: "INVALID_PHOTO", message: "Choose a readable image under 16 megapixels." } });
    }
    const employee = await Employee.findOneAndUpdate(
      employeeFilter(response.locals.claims),
      { $set: { profilePhoto: photo, profilePhotoUpdatedAt: new Date() } },
      { returnDocument: "after" },
    );
    if (!employee) return response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Sign in to continue." } });
    response.json({ data: employeeProfile(employee) });
  });

  router.delete("/profile/photo", async (_request, response) => {
    const employee = await Employee.findOneAndUpdate(
      employeeFilter(response.locals.claims),
      { $unset: { profilePhoto: "", profilePhotoUpdatedAt: "" } },
      { returnDocument: "after" },
    );
    if (!employee) return response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Sign in to continue." } });
    response.json({ data: employeeProfile(employee) });
  });
}
