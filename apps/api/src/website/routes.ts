import { Router, json } from "express";
import { sharedRateLimit } from "../rate-limit.ts";
import { Employee } from "../workforce/models.ts";
import type { workforceAccess } from "../workforce/management.ts";
import { publicGuard } from "./middleware.ts";
import { accept } from "./services.ts";
import { create, download, feed, list, summary, update } from "./controllers.ts";

export function publicRoutes(origin: string) {
  const router = Router();
  const eligible = { active: true, role: "employee" as const, employeeId: { $in: (process.env.WEBSITE_REVIEW_EMPLOYEES ?? "").split(",").map(s => s.trim()).filter(Boolean) } };
  const limit = sharedRateLimit("website-submit", 15, 15 * 60_000, "Please try again later.");
  router.post("/:kind", limit);
  router.use("/applications", json({ limit: "3mb" }));
  router.use("/interviews", json({ limit: "3mb" }));
  router.use(json({ limit: "24kb" }), publicGuard(origin));
  router.get("/employees", async (_req,res) => {
    const employees = await Employee.find(eligible).select("name").sort({ name: 1 }).lean();
    res.json({ data: employees.map(row => ({ id: row._id, display_name: row.name })) });
  });
  router.get("/:kind", feed);
  router.post("/:kind", async (req,res) => {
    const data = await accept(req.params.kind, req.body.fields, async _id =>
      (await Employee.findOne({ ...eligible, _id }).select("name").lean())?.name);
    if (!data) return res.status(400).json({ error: { message: "Check all fields and try again." } });
    res.status(201).json({ data });
  });
  router.use((_req,res) => res.sendStatus(404));
  return router;
}

export function adminRoutes(access: typeof workforceAccess) {
  const router = Router();
  router.use(async (_req,res,next) => {
    const role = await access(res.locals.employee);
    if (role.roleCategory !== "management" || role.scope !== "organization" || !role.permissions.includes("website.manage"))
      return res.sendStatus(403);
    next();
  });
  router.get("/summary", summary);
  router.get("/", list);
  router.post("/", create);
  router.patch("/:id", update);
  router.get("/:id/resume", download);
  return router;
}
