import { raw } from "express";
import type { Router } from "express";
import sharp from "sharp";
import { z } from "zod";
import { employeeRateLimitKey, sharedRateLimit } from "../rate-limit.ts";
import { Employee } from "./models.ts";
import type { AuthClaims } from "./jwt.ts";
import type { Cloudinary, CloudinaryAsset } from "../cloudinary.ts";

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

export function mountProfileRoutes(router: Router, cloudinary?: Cloudinary) {
  async function removeCloudPhoto(asset?: { publicId?: string } | null) {
    if (!cloudinary || !asset?.publicId) return;
    const publicId = asset.publicId;
    try {
      await cloudinary.remove(publicId, "image");
    } catch {
      console.warn("Could not remove Cloudinary profile photo", publicId);
    }
  }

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
    const employee = await Employee.findOne(employeeFilter(response.locals.claims)).select("+profilePhoto +profilePhotoCloud");
    const assetId = employee?.profilePhotoCloud?.assetId;
    if (!assetId && !employee?.profilePhoto) {
      return response.status(404).json({ error: { code: "PHOTO_NOT_FOUND", message: "No profile photo is available." } });
    }
    let photo = employee?.profilePhoto;
    if (assetId) {
      try {
        if (!cloudinary) throw new Error("Cloudinary is unavailable");
        photo = await cloudinary.download(assetId);
      } catch {
        return response.status(503).json({ error: { code: "PHOTO_STORAGE_UNAVAILABLE", message: "Photo storage is unavailable." } });
      }
    }
    response.setHeader("Cache-Control", "private, no-store");
    response.type("image/webp").send(photo);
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
    let asset: CloudinaryAsset | undefined;
    if (cloudinary) {
      try {
        asset = await cloudinary.upload(photo, "image/webp", "image");
      } catch {
        return response.status(503).json({ error: { code: "PHOTO_STORAGE_UNAVAILABLE", message: "Photo storage is unavailable. Try again later." } });
      }
    }
    const updatedAt = new Date();
    const employee = await Employee.findOneAndUpdate(
      employeeFilter(response.locals.claims),
      asset ? { $set: { profilePhotoCloud: asset, profilePhotoUpdatedAt: updatedAt }, $unset: { profilePhoto: "" } }
        : { $set: { profilePhoto: photo, profilePhotoUpdatedAt: updatedAt }, $unset: { profilePhotoCloud: "" } },
      { returnDocument: "before" },
    ).select("+profilePhotoCloud");
    if (!employee) {
      await removeCloudPhoto(asset);
      return response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Sign in to continue." } });
    }
    await removeCloudPhoto(employee.profilePhotoCloud);
    employee.profilePhotoUpdatedAt = updatedAt;
    response.json({ data: employeeProfile(employee) });
  });

  router.delete("/profile/photo", async (_request, response) => {
    const employee = await Employee.findOneAndUpdate(
      employeeFilter(response.locals.claims),
      { $unset: { profilePhoto: "", profilePhotoCloud: "", profilePhotoUpdatedAt: "" } },
      { returnDocument: "before" },
    ).select("+profilePhotoCloud");
    if (!employee) return response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Sign in to continue." } });
    await removeCloudPhoto(employee.profilePhotoCloud);
    employee.profilePhotoUpdatedAt = undefined;
    response.json({ data: employeeProfile(employee) });
  });
}
