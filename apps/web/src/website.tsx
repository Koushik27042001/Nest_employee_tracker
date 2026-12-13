import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api, apiUrl, message } from "./api";

const path = "/website/admin";
const publications = ["vacancies", "blogs", "content"];
const kinds = ["enquiries", "testimonials", "reviews", "applications", "interviews", ...publications];
type Row = {
  _id: string; createdAt: string; revision: number; fields: Record<string,string>;
  status: string; note?: string; history: { actor: string; action: string; at: string }[];
};

export function Website() {
  const [kind, select] = useState(kinds[0]);
  return <section className="panel">
    <label>Website records<select value={kind} onChange={event => select(event.target.value)}>
      {kinds.map(value => <option key={value} value={value}>{value === "testimonials" ? "Public reviews" : value === "reviews" ? "Private employee feedback" : value[0].toUpperCase()+value.slice(1)}</option>)}
    </select></label>
    <Records key={kind} kind={kind} />
  </section>;
}

function Records({ kind }: { kind: string }) {
  const [page, go] = useState(1);
  const [revision, refresh] = useState(0);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const publishing = publications.includes(kind);
  useEffect(() => {
    let active = true;
    setBusy(true);
    setError("");
    api<Row[]>(path + "?kind=" + kind + "&page=" + page)
      .then(data => { if (active) setRows(data); })
      .catch(e => { if (active) setError(message(e)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [kind,page,revision]);

  async function save(event: FormEvent<HTMLFormElement>, row?: Row) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const fields = publishing ? { title: values.get("title"), body: values.get("body") } : undefined;
    setBusy(true);
    setError("");
    try {
      const { token } = await api<{token:string}>("/auth/csrf-token");
      if (row) {
        await api(path + "/" + row._id, { fields, status: values.get("status"), note: values.get("note"), revision: row.revision }, token, "PATCH");
      } else {
        await api(path, { kind, fields }, token);
        form.reset();
        go(1);
      }
      refresh(n => n+1);
    } catch (e) { setError(message(e)); setBusy(false); }
  }
  const editor = (row?: Row) => <>
    <label>Title<input name="title" maxLength={120} defaultValue={row?.fields.title} required /></label>
    <label>Body<textarea name="body" rows={6} maxLength={12000} defaultValue={row?.fields.body} required /></label>
  </>;
  return <>
    {publishing && <details><summary>Create draft</summary>
      <form onSubmit={e => void save(e)}>{editor()}<button disabled={busy}>Save draft</button></form></details>}
    <p>{publishing || kind === "testimonials" ? "Approved entries appear on the public website." : "Submissions remain private in every status."}</p>
    {error && <p role="alert">{error}</p>}
    <button disabled={busy} onClick={() => refresh(n => n+1)}>Refresh</button>
    {!busy && !rows.length && !error && <p>No records on this page.</p>}
    {rows.map(row => <details style={{paddingBlock:16,overflowWrap:"anywhere"}} key={row._id+":"+row.revision}>
      <summary>{row.fields.title || row.fields.name || row.fields.reviewerName} ? {row.status} ? {new Date(row.createdAt).toLocaleString()}</summary>
      <form onSubmit={e => void save(e,row)}>
        {publishing ? editor(row) : Object.entries(row.fields).map(([key,value]) =>
          <p key={key}><strong>{key}</strong> {String(value)}</p>)}
        {row.fields.hasResume && <a href={apiUrl(path+"/"+row._id+"/resume")}>Download PDF resume</a>}
        <label>Internal response or notes<textarea name="note" maxLength={2000} defaultValue={row.note} /></label>
        <label>Status<select name="status" defaultValue={row.status}>
          <option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
        </select></label>
        <button disabled={busy}>Save changes</button>
      </form>
      {row.history.map((item,i) => <p key={i}>{new Date(item.at).toLocaleString()} ? {item.actor} ? {item.action}</p>)}
    </details>)}
    <button disabled={busy || page===1} onClick={() => go(page-1)}>Previous</button> Page {page} {" "}
    <button disabled={busy || rows.length<20} onClick={() => go(page+1)}>Next</button>
  </>;
}
