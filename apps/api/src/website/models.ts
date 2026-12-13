import { model, Schema } from "mongoose";
import { z } from "zod";

const name = z.string().trim().min(1).max(120);
const optional = z.string().trim().max(200).optional();
const contact = { name, email: z.email().max(254), phone: optional, consent: z.literal(true) };
const candidate = {
  ...contact, domain: name, qualification: optional, experience: optional, location: optional,
  vacancy: optional, message: z.string().trim().max(2000).optional(),
  resume: z.base64().max(2800000).refine(value => {
    const bytes = Buffer.from(value, "base64");
    return bytes.length <= 2097152 && bytes.subarray(0,5).toString() === "%PDF-" &&
      bytes.subarray(-1024).includes("%%EOF");
  }).optional(),
};
export const submissions = {
  testimonials: z.strictObject({
    reviewerName: name, role: z.string().trim().max(80).optional(),
    comments: z.string().trim().min(10).max(2000), rating: z.number().int().min(1).max(5),
    publishConsent: z.literal(true),
  }),
  reviews: z.strictObject({ employeeId: z.string().regex(/^[a-f0-9]{24}$/), reviewerName: name,
    comments: z.string().trim().min(10).max(2000), rating: z.number().int().min(1).max(5), consent: z.literal(true) }),
  enquiries: z.strictObject({ ...contact, organization: optional, inquiryType: name, service: optional,
    message: z.string().trim().min(1).max(1000) }),
  applications: z.strictObject(candidate),
  interviews: z.strictObject({ ...candidate, availability: name }),
};
export const publications = ["vacancies", "blogs", "content"] as const;
export const article = z.strictObject({ title: name, body: z.string().trim().min(1).max(12000) });
export const kinds = [...Object.keys(submissions), ...publications];
const schema = new Schema({
  kind: { type: String, required: true, enum: kinds },
  fields: { type: Schema.Types.Mixed, required: true },
  resume: { type: Buffer, select: false },
  status: { type: String, enum: ["pending","approved","rejected"], default: "pending" },
  note: String,
  revision: { type: Number, default: 0 },
  history: [{ actor: String, action: String, at: { type: Date, default: Date.now } }],
}, { timestamps: true });
schema.index({ kind: 1, status: 1, _id: -1 });
schema.index({ kind: 1, _id: -1 });
export const WebsiteRecord = model("WebsiteRecord", schema);
