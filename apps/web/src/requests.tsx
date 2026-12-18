import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api, apiUrl, message } from "./api";
import { attachmentTypes, UploadField } from "./upload-field";
import type { Employee } from "./api";

export type RequestPage = "Leave requests" | "Support tickets";
type RecordSummary = {
  _id: string;
  employee?: { employeeId: string; name: string; team?: string };
  title?: string;
  description?: string;
  leaveType?: string;
  startDate?: string;
  endDate?: string;
  reason?: string;
  status: string;
  history?: { action: string; actor: string; note?: string; at: string }[];
  confidential?: boolean;
  attachment?: { name: string; size: number };
};

export function can(employee: Employee, permission: string) {
  return employee.role === "super-admin" || (employee.permissions?.includes(permission) ?? false);
}

export function Requests({ page, employee }: { page: RequestPage; employee: Employee }) {
  const leave = page === "Leave requests";
  const base = leave ? "/leaves" : "/tickets";
  const canCreate = can(employee, leave ? "leave.create" : "ticket.create");
  const canReviewLeave = leave && can(employee, "leave.view") && employee.scope !== "self";
  const [file, setFile] = useState<File | null>(null);
  const fileError = file && (!attachmentTypes.includes(file.type) || !file.size || file.size > 5 * 1024 * 1024)
    ? "Choose a nonempty PDF, JPEG, or PNG up to 5 MB." : "";
  const [mine, setMine] = useState(false);
  const [records, setRecords] = useState<RecordSummary[] | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let current = true;
    setLoadError("");
    api<RecordSummary[]>(leave && (!canReviewLeave || mine) ? "/leaves/me" : base).then((result) => {
      if (current) setRecords(result);
    }).catch((failure: unknown) => {
      if (current) setLoadError(message(failure));
    });
    return () => { current = false; };
  }, [base, canReviewLeave, leave, mine, revision]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (fileError) return;
    const details = leave ? {
      leaveType: fields.get("leaveType"), startDate: fields.get("startDate"),
      endDate: fields.get("endDate"), reason: fields.get("reason"),
    } : {
      title: fields.get("title"), category: fields.get("category") || "General",
      description: fields.get("description"), confidential: fields.has("confidential"),
    };
    const submission = new FormData();
    submission.set("details", JSON.stringify(details));
    if (file) submission.set("attachment", file);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { token } = await api<{ token: string }>("/auth/csrf-token");
      await api(base, submission, token);
      form.reset();
      setFile(null);
      setNotice(leave ? "Leave request submitted." : "Support ticket submitted.");
      setRevision((value) => value + 1);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  async function download(record: RecordSummary) {
    if (!record.attachment) return;
    setError("");
    try {
      const response = await fetch(apiUrl(`${base}/${record._id}/attachment`), { credentials: "include", signal: AbortSignal.timeout(60000) });
      if (!response.ok) throw new Error("Download failed");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = record.attachment.name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError("The attachment could not be downloaded. Refresh the page and try again.");
    }
  }

  async function decide(record: RecordSummary, decision: "approve" | "reject") {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { token } = await api<{ token: string }>("/auth/csrf-token");
      await api(`${base}/${record._id}/${decision}`, {}, token);
      setNotice(decision === "reject" ? "Leave request rejected."
        : employee.roleKey === "team-leader"
          ? "Leave approved by the Team Leader and sent to the RM for review."
          : "Leave request approved.");
      setRevision(value => value + 1);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  return <div className="requests-layout">
    {loadError && <div role="alert"><p className="error">{loadError}</p>
      <button type="button" className="secondary" onClick={() => setRevision(value => value + 1)}>Try again</button>
    </div>}
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {canCreate && <section className="panel profile">
      <h2>{leave ? "Request leave" : "Open a support ticket"}</h2>
      <form onSubmit={submit}>
        {leave ? <>
          <label>Leave type<input name="leaveType" required maxLength={80} /></label>
          <div className="profile-grid">
            <label>Start date<input name="startDate" type="date" required /></label>
            <label>End date<input name="endDate" type="date" required /></label>
          </div>
          <label>Reason<textarea name="reason" required maxLength={2000} rows={3} /></label>
        </> : <>
          <label>Title<input name="title" required maxLength={200} /></label>
          <label>Category<input name="category" maxLength={80} placeholder="General" /></label>
          <label>Description<textarea name="description" required maxLength={5000} rows={4} /></label>
          <label className="request-checkbox"><input name="confidential" type="checkbox" /> Confidential ticket</label>
        </>}
        <div className="attachment-field">
          <div className="attachment-heading">
            <span>Supporting file <span className="muted">(optional)</span></span>
            {file && <button type="button" disabled={busy} onClick={() => setFile(null)}>Remove file</button>}
          </div>
          <UploadField name="attachment" label="Choose a file or drop it here" hint="PDF, JPEG or PNG up to 5 MB"
            file={file} onSelect={setFile} accept={attachmentTypes} disabled={busy} />
          {fileError && <p className="error" role="alert">{fileError}</p>}
        </div>
        <button className="primary" disabled={busy || Boolean(fileError)}>{busy ? "Submitting…" : leave ? "Submit leave request" : "Submit ticket"}</button>
      </form>
    </section>}
    <section className="panel">
      <h2>{leave && (!canReviewLeave || mine) ? "My leave requests" : page}</h2>
      {canReviewLeave && <button className="secondary" onClick={() => { setRecords(null); setMine(!mine); }}>
        {mine ? "View assigned requests" : "View my leave requests"}
      </button>}
      {!records && !loadError && <p className="muted">Loading…</p>}
      {records?.length === 0 && <p className="muted">{leave ? "No leave requests yet." : "No support tickets yet."}</p>}
      <div className="requests-list">
        {records?.map((record) => <article className="role-card" key={record._id}>
          <header className="role-card-header">
            <h3>{leave ? record.leaveType : record.title}</h3>
            <span className="role-status">{record.status.replaceAll("-", " ")}</span>
          </header>
          {leave && record.employee && <p className="muted">Requested by {record.employee.name} · {record.employee.employeeId}
            {record.employee.team ? ` · ${record.employee.team}` : ""}</p>}
          {leave && <p className="muted">{record.startDate} to {record.endDate}</p>}
          {leave && record.status === "pending-tl" && <p className="muted">Waiting for the assigned Team Leader.</p>}
          {leave && record.status === "pending-rm" && <p className="muted">Team Leader approved · waiting for RM review.</p>}
          {record.confidential && <p className="muted">Confidential</p>}
          <p className="request-description">{leave ? record.reason : record.description}</p>
          {record.attachment && <button className="ghost" onClick={() => void download(record)}>
            Download {record.attachment.name}
          </button>}
          {leave && can(employee, "leave.approve") &&
            ((employee.roleKey === "team-leader" && record.status === "pending-tl") ||
              (employee.roleKey === "rm" && record.status === "pending-rm")) &&
            <div className="actions">
              <button className="primary" disabled={busy} onClick={() => void decide(record, "approve")}>Approve leave</button>
              <button className="secondary" disabled={busy} onClick={() => void decide(record, "reject")}>Reject leave</button>
            </div>}
        </article>)}
      </div>
    </section>
  </div>;
}
