import { Router, json } from "express";
import { Types } from "mongoose";
import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../app.ts";
import { Employee, LeaveRequest, SupportTicket } from "./models.ts";
import { mountExtendedRoutes } from "./modules.ts";

const actor = {
  _id: new Types.ObjectId(), employeeId: "AGT1", role: "employee",
  workforceRole: "calling-agent", reportingManager: "TL1", department: "Operations", team: "Support",
};
const pdf = Buffer.from("%PDF-1.4\n%%EOF\n");
const cloud = {
  upload: vi.fn(async () => ({ assetId: "asset-id", publicId: "private-id" })),
  download: vi.fn(async () => pdf),
  remove: vi.fn(async () => undefined),
};

function app() {
  const router = Router();
  router.use(json(), (_request, response, next) => { response.locals.employee = actor; next(); });
  mountExtendedRoutes(router, cloud);
  return createApp("http://localhost:5173", { mongo: async () => true, workforce: router });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("submits a ticket with a private attachment and returns only its file metadata", async () => {
  const insert = vi.spyOn(SupportTicket.collection, "insertOne").mockImplementation(async (record) => ({
    acknowledged: true, insertedId: record._id ?? new Types.ObjectId(),
  }));
  const response = await request(app()).post("/api/v1/tickets")
    .field("details", JSON.stringify({ title: "Printer issue", description: "Paper jam" }))
    .attach("attachment", pdf, { filename: "report.pdf", contentType: "application/pdf" }).expect(201);
  expect(cloud.upload).toHaveBeenCalledWith(pdf, "application/pdf", "raw", ".pdf");
  expect(insert.mock.calls[0][0].attachmentCloud).toEqual({ assetId: "asset-id", publicId: "private-id" });
  expect(response.body.data.attachment).toEqual({ name: "report.pdf", size: pdf.length });
  expect(response.body.data).not.toHaveProperty("attachmentCloud");
});

it("rejects an invalid leave attachment before uploading or creating the request", async () => {
  const teamLeader = new Employee({
    employeeId: "TL1", workforceRole: "team-leader", reportingManager: "RM1",
    department: "Operations", team: "Support",
  });
  const regionalManager = new Employee({
    employeeId: "RM1", workforceRole: "rm", department: "Operations", team: "Support",
  });
  vi.spyOn(Employee, "findOne")
    .mockReturnValueOnce({ select: vi.fn().mockResolvedValue(teamLeader) } as never)
    .mockReturnValueOnce({ select: vi.fn().mockResolvedValue(regionalManager) } as never);
  vi.spyOn(LeaveRequest.collection, "findOne").mockResolvedValue(null);
  const insert = vi.spyOn(LeaveRequest.collection, "insertOne");
  await request(app()).post("/api/v1/leaves")
    .field("details", JSON.stringify({ leaveType: "Annual", startDate: "2026-12-14", endDate: "2026-12-14", reason: "Personal" }))
    .attach("attachment", Buffer.from("plain text"), { filename: "report.pdf", contentType: "application/pdf" }).expect(415);
  expect(cloud.upload).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});

it("restricts employee leave downloads to their own records", async () => {
  const find = vi.spyOn(LeaveRequest.collection, "findOne").mockResolvedValue(null);
  const id = new Types.ObjectId();
  await request(app()).get(`/api/v1/leaves/${id}/attachment`).expect(404);
  expect(find.mock.calls[0][0]).toEqual({ _id: id, employee: { $in: [actor._id] } });
  expect(cloud.download).not.toHaveBeenCalled();
});

it("downloads a leave attachment as a private file for its owner", async () => {
  const id = new Types.ObjectId();
  vi.spyOn(LeaveRequest.collection, "findOne").mockResolvedValue({
    _id: id, attachment: { name: "proof.pdf", size: pdf.length },
    attachmentCloud: { assetId: "asset-id", publicId: "private-id" },
  });
  const result = await request(app()).get(`/api/v1/leaves/${id}/attachment`)
    .expect(200).expect("Cache-Control", "private, no-store")
    .expect("Content-Disposition", /^attachment; filename="?proof\.pdf"?$/u);
  expect(cloud.download).toHaveBeenCalledWith("asset-id");
  expect(result.body).toEqual(pdf);
});
