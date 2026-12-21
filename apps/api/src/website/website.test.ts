import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../app.ts";
import { workforceRoutes } from "../workforce/routes.ts";
import { jwtAuth } from "../workforce/jwt.ts";
import { WorkforceRole } from "../workforce/management.ts";
import { Employee } from "../workforce/models.ts";
import { WebsiteRecord } from "./models.ts";
import { accept } from "./services.ts";

vi.mock("../rate-limit.ts", async importOriginal => ({
  ...await importOriginal<typeof import("../rate-limit.ts")>(),
  sharedRateLimit: () => (_req: unknown,_res: unknown,next: () => void) => next(),
}));
const origin = "https://portal.nestindia.net";
const site = "https://nestindia.net";
const secret = "x".repeat(64);
const id = "123456789012345678901234";
const base = "/api/v1/website/";
const app = createApp(origin, {
  mongo: async () => true, workforce: workforceRoutes({ origin, secure: true, secret,
    revocations: { has: async () => false, add: async () => {} } }),
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const candidate = { name: "Visitor", email: "visitor@example.org", consent: true, domain: "Research" };
it.each([
  ["testimonials", { reviewerName: "Alex", role: "Designer", rating: 4, comments: "Very helpful team", publishConsent: true }],
  ["applications", candidate],
  ["interviews", { ...candidate, availability: "Monday" }],
  ["enquiries", { name: candidate.name, email: candidate.email, consent: true, inquiryType: "Other", message: "Please get in touch" }],
] as const)("accepts %s through the public API", async (kind,fields) => {
  vi.stubEnv("TURNSTILE_SECRET","test");
  vi.stubEnv("RESEND_API_KEY","");
  vi.stubGlobal("fetch", async () => Response.json({ success: true, hostname: "nestindia.net" }));
  const save = vi.spyOn(WebsiteRecord,"create").mockResolvedValue([]);
  const response = await request(app).post(base+"public/"+kind).set("Origin",site).send({ fields, captcha: "valid" }).expect(201);
  expect(response.headers["access-control-allow-origin"]).toBe(site);
  expect(response.headers["access-control-allow-credentials"]).toBeUndefined();
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ kind, fields }));
});
it("validates review recipients and excludes publication controls", async () => {
  const fields = { reviewerName: "Customer", employeeId: id, consent: true, comments: "Excellent service", rating: 5 };
  const save = vi.spyOn(WebsiteRecord,"create").mockResolvedValue([]);
  expect(await accept("reviews",fields,async () => undefined)).toBeNull();
  expect(await accept("reviews",{ ...fields,status:"approved" },async () => "Employee")).toBeNull();
  expect(await accept("reviews",fields,async () => "Employee")).toMatchObject({ saved: true });
  expect(save).toHaveBeenCalledTimes(1);
});
it("blocks cookies, incorrect origins, missing CAPTCHA, private feeds and unauthenticated access", async () => {
  vi.stubEnv("TURNSTILE_SECRET","test");
  const url = base+"public/reviews";
  await request(app).post(url).set("Origin",origin).send({}).expect(403);
  await request(app).post(url).set("Origin",site).set("Cookie","x=y").send({}).expect(403);
  await request(app).post(url).set("Origin",site).send({}).expect(400);
  await request(app).get(url).expect(404);
  await request(app).get(base+"admin").expect(401);
  await request(app).post(base+"admin").set("Origin",origin).send({}).expect(403);
});
it("rejects employees without management access", async () => {
  const session = await jwtAuth(secret).issue(id,0);
  vi.spyOn(Employee,"findOne").mockResolvedValue(new Employee({ _id:id, role:"employee", workforceRole:"calling-agent" }));
  await request(app).get(base+"admin").set("Cookie","nest.auth="+session.token).expect(403);
});
it.each(["blogs","content","vacancies"])("returns approved %s only", async kind => {
  const find = vi.spyOn(WebsiteRecord,"find").mockReturnValue({
    select: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), lean: async () => [],
  } as unknown as ReturnType<typeof WebsiteRecord.find>);
  await request(app).get(base+"public/"+kind).expect(200);
  expect(find).toHaveBeenCalledWith({ kind, status:"approved" });
});

it("returns aggregated website counts to organization managers", async () => {
  const session = await jwtAuth(secret).issue(id, 0);
  vi.spyOn(Employee, "findOne").mockResolvedValue(new Employee({
    _id: id, employeeId: "EDITOR", role: "employee", workforceRole: "editor",
  }));
  vi.spyOn(WorkforceRole, "findOne").mockReturnValue({
    lean: async () => ({ key: "editor", category: "management", scope: "organization", status: "active", permissions: ["website.manage"] }),
  } as never);
  vi.spyOn(WebsiteRecord, "aggregate").mockResolvedValue([
    { _id: { kind: "testimonials", status: "pending" }, count: 2 },
    { _id: { kind: "enquiries", status: "approved" }, count: 3 },
    { _id: { kind: "blogs", status: "approved" }, count: 1 },
  ] as never);

  const response = await request(app)
    .get(base + "admin/summary")
    .set("Cookie", "nest.auth=" + session.token)
    .expect(200);

  expect(response.body.data).toEqual({
    byKind: { testimonials: { pending: 2 }, enquiries: { approved: 3 }, blogs: { approved: 1 } },
    total: 6,
  });
});

it("allows organization managers to draft and moderate with session CSRF and revision checks", async () => {
  const session = await jwtAuth(secret).issue(id,0);
  vi.spyOn(Employee,"findOne").mockResolvedValue(new Employee({ _id:id, employeeId:"EDITOR", role:"employee", workforceRole:"editor" }));
  vi.spyOn(WorkforceRole,"findOne").mockReturnValue({
    lean: async () => ({ key:"editor", category:"management", scope:"organization", status:"active", permissions:["website.manage"] }),
  } as unknown as ReturnType<typeof WorkforceRole.findOne>);
  const headers = { Cookie:"nest.auth="+session.token, Origin:origin, "X-CSRF-Token":session.csrf };
  const save = vi.spyOn(WebsiteRecord,"create").mockResolvedValue([]);
  const draft = { kind:"blogs",fields:{title:"News",body:"A new article"} };
  await request(app).post(base+"admin").set(headers).send(draft).expect(201);
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ history:[{ actor:"EDITOR",action:"created" }] }));
  const current = vi.spyOn(WebsiteRecord, "findOne").mockResolvedValue(new WebsiteRecord(draft));
  const patch = vi.spyOn(WebsiteRecord,"findOneAndUpdate").mockResolvedValueOnce(new WebsiteRecord(draft)).mockResolvedValueOnce(null);
  const change = { revision:0,status:"approved",note:"Checked" };
  const url = base+"admin/"+id;
  await request(app).patch(url).set(headers).send(change).expect(200);
  expect(patch).toHaveBeenCalledWith({ _id:id,revision:0 },expect.objectContaining({ $inc:{revision:1} }),expect.anything());
  await request(app).patch(url).set(headers).send({ ...change,status:"rejected" }).expect(409);

  current.mockResolvedValue(new WebsiteRecord({ ...draft, ...change, revision: 1 }));
  await request(app).patch(url).set(headers).send({ ...change, revision: 1, fields: draft.fields }).expect(200);
  expect(patch).toHaveBeenCalledTimes(2);
  patch.mockResolvedValueOnce(new WebsiteRecord({ ...draft, ...change, revision: 2 }));
  await request(app).patch(url).set(headers).send({ ...change, revision: 1, note: "Updated note" }).expect(200);
  expect(patch).toHaveBeenLastCalledWith({ _id: id, revision: 1 }, expect.objectContaining({
    $push: { history: { actor: "EDITOR", action: "edited note" } },
  }), expect.anything());

  current.mockResolvedValueOnce(new WebsiteRecord({ kind: "testimonials", fields: { publishConsent: false } }));
  await request(app).patch(url).set(headers).send(change).expect(400);
  const find = vi.spyOn(WebsiteRecord, "find").mockReturnValue({
    sort: vi.fn().mockReturnThis(), skip: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), lean: async () => [],
  } as never);
  await request(app).get(base+"admin").query({ kind: "blogs", page: 1, status: "approved", search: "a.b" }).set(headers).expect(200);
  expect(find).toHaveBeenCalledWith({ kind: "blogs", status: "approved", "fields.title": { $regex: "a\\.b", $options: "i" } });
  await request(app).get(base+"admin?kind=blogs&page=1&status=draft").set(headers).expect(400);
});

it("only lists approved public reviews with consent and excludes internal fields", async () => {
  const select = vi.fn().mockReturnThis();
  const query = { select, sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), lean: async () => [] };
  const find = vi.spyOn(WebsiteRecord, "find").mockReturnValue(query as never);
  await request(app).get(base+"public/testimonials").expect(200, { data: [] });
  expect(find).toHaveBeenCalledWith({kind:"testimonials", status:"approved", "fields.publishConsent":true});
  expect(select).toHaveBeenCalledWith("-_id fields.reviewerName fields.role fields.rating fields.comments");
});

it("rejects self-approval and missing public consent", async () => {
  const review = { reviewerName:"Alex", rating:5, comments:"Helpful staff" };
  for (const extra of [{}, {publishConsent:true, status:"approved"}]) {
    expect(await accept("testimonials", {...review,...extra}, async () => undefined)).toBeNull();
  }
});
