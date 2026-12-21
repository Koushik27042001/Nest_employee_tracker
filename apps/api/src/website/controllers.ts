import type { RequestHandler } from "express";
import { z } from "zod";
import { article, kinds, publications, WebsiteRecord } from "./models.ts";

const recordStatus = z.enum(["pending", "approved", "rejected"]);
const published = (kind: string) => publications.some(value => value === kind);
const id = z.string().regex(/^[a-f0-9]{24}$/);
const invalid = { error: { message: "Check the submitted fields and try again." } };

export const feed: RequestHandler = async (req,res) => {
  const kind = String(req.params.kind);
  if (kind === "testimonials") {
    const data = await WebsiteRecord.find({ kind, status: "approved", "fields.publishConsent": true })
      .select("-_id fields.reviewerName fields.role fields.rating fields.comments")
      .sort({ _id: -1 }).limit(50).lean();
    return res.json({ data });
  }
  if (!published(kind)) return res.sendStatus(404);
  const data = await WebsiteRecord.find({ kind, status: "approved" })
    .select("fields.title fields.body").sort({ _id: -1 }).limit(50).lean();
  res.json({ data });
};

export const list: RequestHandler = async (req,res) => {
  const query = z.object({
    kind: z.enum(kinds), page: z.coerce.number().int().min(1).max(100000),
    status: recordStatus.optional(), search: z.string().trim().max(120).optional(),
  }).safeParse(req.query);
  if (!query.success) return res.status(400).json(invalid);
  const { kind, page, status, search } = query.data;
  const filter = {
    kind, ...(status ? { status } : {}),
    ...(kind === "blogs" && search ? { "fields.title": { $regex: search.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), $options: "i" } } : {}),
  };
  const data = await WebsiteRecord.find(filter).sort({ _id: -1 }).skip((page-1)*20).limit(20).lean();
  res.json({ data });
};

export const summary: RequestHandler = async (_req,res) => {
  const groups = await WebsiteRecord.aggregate<{ _id: { kind: string; status: string }; count: number }>([
    { $group: { _id: { kind: "$kind", status: "$status" }, count: { $sum: 1 } } },
  ]);
  const byKind: Record<string, Record<string, number>> = {};
  for (const { _id, count } of groups) {
    const statuses = byKind[_id.kind] ?? (byKind[_id.kind] = {});
    statuses[_id.status] = count;
  }
  res.json({ data: {
    byKind,
    total: groups.reduce((sum, group) => sum + group.count, 0),
  } });
};

export const create: RequestHandler = async (req,res) => {
  const input = z.strictObject({ kind: z.enum(publications), fields: article }).safeParse(req.body);
  if (!input.success) return res.status(400).json(invalid);
  const data = await WebsiteRecord.create({ ...input.data, history: [{ actor: res.locals.employee.employeeId, action: "created" }] });
  res.status(201).json({ data });
};

export const update: RequestHandler = async (req,res) => {
  const input = z.strictObject({ revision: z.number().int().nonnegative(), status: recordStatus,
    note: z.string().trim().max(2000), fields: article.optional() }).safeParse(req.body);
  if (!input.success || !id.safeParse(req.params.id).success) return res.status(400).json(invalid);
  const { revision, ...changes } = input.data;
  const filter = { _id: req.params.id, revision, ...(changes.fields ? { kind: { $in: publications } } : {}) };
  const current = await WebsiteRecord.findOne(filter);
  const conflict = { error: { message: "Record changed or unavailable. Refresh and retry." } };
  if (!current) return res.status(409).json(conflict);
  const statusChanged = current.status !== changes.status;
  if (statusChanged && changes.status === "approved" && current.kind === "testimonials" && current.fields.publishConsent !== true) {
    return res.status(400).json({ error: { message: "Public consent is required to publish this testimonial." } });
  }
  const contentChanged = changes.fields && (current.fields.title !== changes.fields.title || current.fields.body !== changes.fields.body);
  if (!statusChanged && !contentChanged && (current.note ?? "") === changes.note) {
    return res.json({ data: current });
  }
  const action = statusChanged ? "updated / " + changes.status : contentChanged ? "edited content" : "edited note";
  const data = await WebsiteRecord.findOneAndUpdate(filter, {
    $set: changes, $inc: { revision: 1 },
    $push: { history: { actor: res.locals.employee.employeeId, action } },
  }, { returnDocument: "after" });
  if (!data) return res.status(409).json(conflict);
  res.json({ data });
};

export const download: RequestHandler = async (req,res) => {
  if (!id.safeParse(req.params.id).success) return res.sendStatus(400);
  const record = await WebsiteRecord.findOneAndUpdate({ _id: req.params.id, resume: { $exists: true } },
    { $push: { history: { actor: res.locals.employee.employeeId, action: "downloaded resume" } } }).select("+resume");
  if (!record?.resume) return res.sendStatus(404);
  res.attachment("resume.pdf").send(record.resume);
};

export const myReviews: RequestHandler = async (_req,res) => {
  const data = await WebsiteRecord.find({
    kind: "reviews", status: "approved", "fields.employeeId": String(res.locals.employee._id),
  }).select("fields.reviewerName fields.rating fields.comments createdAt").sort({ _id: -1 }).limit(50).lean();
  res.json({ data });
};
