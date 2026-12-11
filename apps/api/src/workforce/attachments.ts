import { raw } from "express";
import type { Request, Response } from "express";
import type { Cloudinary } from "../cloudinary.ts";

const formats = {
  "application/pdf": { extension: ".pdf", signature: Buffer.from("%PDF-") },
  "image/jpeg": { extension: ".jpg", signature: Buffer.from([255, 216, 255]) },
  "image/png": { extension: ".png", signature: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]) },
};

export const attachmentBody = raw({ type: "multipart/form-data", limit: "5200kb" });

export async function readSubmission(request: Request, response: Response) {
  if (!request.is("multipart/form-data")) return { details: request.body as unknown };
  try {
    const form = await new globalThis.Response(new Uint8Array(request.body), {
      headers: { "Content-Type": request.get("Content-Type") ?? "" },
    }).formData();
    const details = form.get("details");
    const file = form.get("attachment");
    if (typeof details !== "string" || details.length > 20_000 || form.getAll("details").length !== 1 ||
      form.getAll("attachment").length > 1 || [...form.keys()].some((key) => key !== "details" && key !== "attachment") ||
      (file !== null && typeof file === "string")) throw new Error("Invalid form");
    return { details: JSON.parse(details) as unknown, file: file ?? undefined };
  } catch {
    response.status(400).json({ error: { code: "INVALID_SUBMISSION", message: "Check the form and attachment." } });
    return null;
  }
}

export async function uploadAttachment(file: File | undefined, cloudinary: Cloudinary | undefined, response: Response) {
  if (!file) return {};
  if (file.size > 5 * 1024 * 1024) {
    response.status(413).json({ error: { code: "ATTACHMENT_TOO_LARGE", message: "Choose a file up to 5 MB." } });
    return null;
  }
  const format = formats[file.type as keyof typeof formats];
  const buffer = Buffer.from(await file.arrayBuffer());
  if (!format || !Buffer.isBuffer(format.signature) || !buffer.subarray(0, format.signature.length).equals(format.signature)) {
    response.status(415).json({ error: { code: "INVALID_ATTACHMENT", message: "Choose a PDF, JPEG, or PNG file." } });
    return null;
  }
  try {
    if (!cloudinary) throw new Error("Cloudinary is unavailable");
    const attachmentCloud = await cloudinary.upload(buffer, file.type, "raw", format.extension);
    const name = file.name.replace(/[\u0000-\u001f\u007f/\\]/gu, "_").trim().slice(0, 140) || `attachment${format.extension}`;
    return { attachment: { name, size: file.size }, attachmentCloud };
  } catch {
    response.status(503).json({ error: { code: "ATTACHMENT_STORAGE_UNAVAILABLE", message: "File storage is unavailable. Try again later." } });
    return null;
  }
}

export async function saveSubmission(record: {
  attachmentCloud?: { publicId?: string } | null;
  save(): Promise<unknown>;
}, exists: () => PromiseLike<unknown>, cloudinary?: Cloudinary) {
  try {
    await record.save();
  } catch (error) {
    const publicId = record.attachmentCloud?.publicId;
    if (!publicId || !cloudinary) throw error;
    try {
      // Confirm the database outcome before deleting a file that the record may reference.
      if (!await exists()) await cloudinary.remove(publicId, "raw");
      else { record.attachmentCloud = undefined; return; }
    } catch {
      console.warn("Could not reconcile Cloudinary attachment after database error", publicId);
    }
    throw error;
  }
  record.attachmentCloud = undefined;
}

export async function sendAttachment(response: Response, cloudinary: Cloudinary | undefined, record: {
  attachment?: { name?: string } | null;
  attachmentCloud?: { assetId?: string } | null;
} | null) {
  const assetId = record?.attachmentCloud?.assetId;
  if (!assetId) return response.status(404).json({ error: { code: "ATTACHMENT_NOT_FOUND", message: "Attachment not found." } });
  let file: Buffer;
  try {
    if (!cloudinary) throw new Error("Cloudinary is unavailable");
    file = await cloudinary.download(assetId);
  } catch {
    return response.status(503).json({ error: { code: "ATTACHMENT_STORAGE_UNAVAILABLE", message: "File storage is unavailable. Try again later." } });
  }
  response.setHeader("Cache-Control", "private, no-store");
  return response.attachment(record?.attachment?.name ?? "attachment").type("application/octet-stream").send(file);
}
