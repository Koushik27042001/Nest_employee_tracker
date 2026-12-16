import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api, message } from "./api";
import "./hr.css";

const india = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata", dateStyle: "short", timeStyle: "medium" });
const stamp = (value?: string) => value ? india.format(new Date(value)) : "";
const currentMonth = () => india.format(new Date()).slice(0, 7);
const rupees = (n: number) => (n / 100).toFixed(2);
const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const money = (n: number) => currency.format(n / 100);
function duration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(v => String(v).padStart(2, "0")).join(":");
}

function download(filename: string, rows: string[][]) {
  const csv = rows.map(row => row.map(cell => {
    const value = /^[\s]*[=+@-]/u.test(cell) ? "'" + cell : cell;
    return '"' + value.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  link.download = filename + ".csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function useReport<T>(path: string) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ path: string; data?: T; error?: string }>();
  useEffect(() => {
    let current = true;
    if (path) api<T>(path).then(data => {
      if (current) setResult({ path, data });
    }).catch(cause => { if (current) setResult({ path, error: message(cause) }); });
    return () => { current = false; };
  }, [path, revision]);
  return { ...(result?.path === path ? result : {}), refresh: () => {
    setResult(undefined);
    setRevision(n => n + 1);
  } };
}

type Person = { _id: string; employeeId: string; name: string; team: string; department: string };
type Activity = Person & { action: string; at: string; signedInAt?: string; businessDate: string;
  checkedInAt: string; checkedOutAt?: string; totals: { net: number; breaks: number }; status: string; reason?: string };

export function ActivityReport() {
  const [kind, setKind] = useState("sessions");
  const [month, setMonth] = useState(currentMonth);
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);
  const { data, error, refresh } = useReport<Activity[]>(month ? "/hr/activity?kind=" + kind + "&month=" + month : "");
  const sessions = kind === "sessions";
  const headers = ["Employee ID", "Name", "Department", "Team", ...(sessions
    ? ["Event", "Sign in (IST)", "Sign out (IST)"]
    : ["Business date", "Check in (IST)", "Check out (IST)", "Breaks", "Net work", "Status", "Early exit reason"])];
  const rows = (data ?? []).map(row => [row.employeeId ?? "", row.name ?? "Former employee", row.department ?? "", row.team ?? "",
    ...(sessions ? [row.action, stamp(row.signedInAt ?? row.at), row.action === "Sign in" ? "" : stamp(row.at)]
      : [row.businessDate, stamp(row.checkedInAt), stamp(row.checkedOutAt), duration(row.totals.breaks),
        duration(row.totals.net), row.status, row.reason ?? ""])])
    .filter(row => row.slice(0, 4).join(" ").toLowerCase().includes(filter.trim().toLowerCase()));
  const start = page * 50;
  return <section className="panel hr-panel">
    <div className="hr-controls">
      <label>Report<select value={kind} onChange={e => { setKind(e.target.value); setPage(0); }}>
        <option value="sessions">Login and logout</option><option value="attendance">Attendance</option>
      </select></label>
      <label>Month<input type="month" value={month} onChange={e => { setMonth(e.target.value); setPage(0); }} /></label>
      <label>Search employees<input type="search" placeholder="ID, name, department or team" value={filter}
        onChange={e => { setFilter(e.target.value); setPage(0); }} /></label>
      <button className="secondary" onClick={() => { setPage(0); refresh(); }}>Refresh</button>
      <button className="primary" disabled={!rows.length} onClick={() => download(kind + "-" + month, [headers, ...rows])}>Download CSV</button>
    </div>
    <p className="muted">{sessions ? "One row per event in IST. Closing a browser or letting a session expire does not record a sign-out."
      : "Attendance by business date in IST. Breaks and net work are shown as hours, minutes and seconds."}</p>
    {error && <p role="alert">{error}</p>}
    {!month ? <p>Choose a month.</p> : !data ? !error && <p>Loading records...</p> : !rows.length ? <p>No matching records.</p> : <>
      <div className="table-wrap"><table><thead><tr>{headers.map(h => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.slice(start, start + 50).map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell || "\u2014"}</td>)}</tr>)}</tbody>
      </table></div>
      <div className="section-heading"><span>{start + 1}&ndash;{Math.min(start + 50, rows.length)} of {rows.length} records</span>
        <button className="secondary" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
        <button className="secondary" disabled={start + 50 >= rows.length} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </>}
  </section>;
}

const fields = { basic: "Basic pay", allowances: "Allowances", bonus: "Bonus", deductions: "Deductions" };
type Key = keyof typeof fields;
const keys = Object.keys(fields) as Key[];
type Slip = Person & Record<Key, number> & { employee: string; month: string; revision: number;
  gross: number; net: number; note?: string; issuedAt?: string; issuedBy?: string };

function Statement({ slip }: { slip: Slip }) {
  return <article className="panel hr-panel payslip">
    <div className="section-heading"><img src={import.meta.env.BASE_URL + "NEST_India_Logo.svg"} alt="NEST India" width="110" />
      <h2>{slip.issuedAt ? "Payslip" : "Draft payslip"} &middot; {slip.month}</h2></div>
    <div><strong>{slip.name} &middot; {slip.employeeId}</strong><p className="muted">{slip.department} / {slip.team}</p></div>
    <dl>{keys.map(k => <div key={k}><dt>{fields[k]}</dt><dd>{money(slip[k])}</dd></div>)}
      <div><dt>Gross earnings</dt><dd>{money(slip.gross)}</dd></div>
      <div className="net-pay"><dt>Net pay</dt><dd>{money(slip.net)}</dd></div>
    </dl>
    {slip.note && <p>{slip.note}</p>}
    {slip.issuedAt && <><p className="muted">Issued by HR on {stamp(slip.issuedAt)} IST</p>
      <button className="secondary" onClick={() => window.print()}>Print / Save as PDF</button></>}
  </article>;
}

export function Payroll() {
  const [month, setMonth] = useState(currentMonth);
  const [selected, select] = useState("");
  const [employeeSearch, setEmployeeSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [notice, notify] = useState("");
  const [failure, fail] = useState("");
  const { data, error, refresh } = useReport<{ people: Person[]; slips: Slip[] }>(month ? "/hr/payroll?month=" + month : "");
  const person = data?.people.find(row => row._id === selected);
  const slip = data?.slips.find(row => row.employee === selected);
  const issued = data?.slips.filter(item => item.issuedAt) ?? [];
  function choose(id: string) {
    if (id !== selected) setDirty(false);
    select(id);
    fail("");
    notify("");
  }
  async function write(path: string, body: object, issue: boolean) {
    if (busy) return;
    setBusy(true);
    fail("");
    notify("");
    try {
      const { token } = await api<{ token: string }>("/auth/csrf-token");
      const result = await api<Slip>(path, body, token, issue ? "POST" : "PUT");
      setDirty(false);
      notify(issue ? "Payslip issued to " + result.name + "." : "Draft saved. Review the figures before issuing.");
      refresh();
    } catch (cause) {
      fail(message(cause));
    } finally {
      setBusy(false);
    }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const amounts = Object.fromEntries(keys.map(k => [k, Math.round(Number(form.get(k)) * 100)]));
    void write("/hr/payroll", { ...amounts, employee: selected, month, revision: slip?.revision ?? 0, note: form.get("note") }, false);
  }
  function issue(row: Slip) {
    if (window.confirm("Issue " + row.month + " payslip to " + row.name + " (" + row.employeeId + ") for " + money(row.net) + "? Issued payslips cannot be edited.")) {
      void write("/hr/payroll/" + row._id + "/issue", { revision: row.revision }, true);
    }
  }
  return <div className="hr-panel">
    <section className="panel hr-panel">
      <div className="hr-controls">
        <label>Pay month<input type="month" disabled={busy} value={month} onChange={e => { setMonth(e.target.value); choose(""); }} /></label>
        <label>Search employees<input type="search" value={employeeSearch} maxLength={120}
          placeholder="Employee ID or name" onChange={e => setEmployeeSearch(e.target.value)} /></label>
        <label>Employee<select disabled={busy || !data} value={selected} onChange={e => choose(e.target.value)}>
          <option value="">Choose an employee</option>
          {data?.people.filter(row => `${row.employeeId} ${row.name}`.toLowerCase().includes(employeeSearch.trim().toLowerCase()))
            .map(row => <option key={row._id} value={row._id}>{row.employeeId} - {row.name}</option>)}
        </select></label>
        <button className="secondary" disabled={busy} onClick={() => { setDirty(false); choose(""); refresh(); }}>Refresh</button>
        <button className="secondary" disabled={!data?.slips.length} onClick={() => download("payroll-" + month, [
          ["Month","Employee ID","Name","Basic INR","Allowances INR","Bonus INR","Deductions INR","Gross INR","Net INR","Status"],
          ...(data?.slips ?? []).map(row => [month, row.employeeId, row.name, ...keys.map(k => rupees(row[k])),
            rupees(row.gross), rupees(row.net), row.issuedAt ? "Issued" : "Draft"]),
        ])}>Payroll CSV</button>
      </div>
      {data && <p>{issued.length} issued &middot; {data.slips.length - issued.length} drafts &middot; Issued net pay <strong>{money(issued.reduce((sum, row) => sum + row.net, 0))}</strong></p>}
      {notice && <p role="status">{notice}</p>}
      {(error || failure) && <p role="alert" className="error">{error || failure}</p>}
      {!month ? <p>Choose a pay month.</p> : !data && !error && <p>Loading payroll...</p>}
    </section>
    <div className="profile-grid payroll-review">
      {person && !slip?.issuedAt && <section className="panel profile">
        <h2>{person.name} &middot; {person.employeeId}</h2>
        <p className="muted">Enter monthly amounts in INR, including any deductions calculated by HR.</p>
        <form key={selected + month + slip?.revision} onSubmit={save} onChange={() => {
          setDirty(true); notify(""); fail("");
        }}>
          {keys.map(key => <label key={key}>{fields[key]}<input type="number" name={key} required min="0" step="0.01"
            max="1000000000" disabled={busy} defaultValue={slip ? rupees(slip[key]) : key === "basic" ? "" : "0"} /></label>)}
          <label>Note on payslip<textarea name="note" maxLength={500} disabled={busy} defaultValue={slip?.note} /></label>
          <button className="primary" disabled={busy}>Save draft</button>
        </form>
      </section>}
      {slip && <div className="hr-panel">
        <Statement slip={slip} />
        {!slip.issuedAt && person && <button className="primary" disabled={busy || dirty} onClick={() => issue(slip)}>{dirty ? "Save changes before issuing" : "Issue saved payslip"}</button>}
      </div>}
    </div>
    {!!data?.slips.length && <section className="panel hr-panel"><h2>Payroll register</h2>
      <div className="table-wrap"><table><thead><tr><th>Employee</th><th>Gross</th><th>Deductions</th><th>Net pay</th><th>Status</th><th>Details</th></tr></thead>
        <tbody>{data.slips.map(row => <tr key={row._id}>
          <td>{row.employeeId} &middot; {row.name}</td><td>{money(row.gross)}</td><td>{money(row.deductions)}</td><td>{money(row.net)}</td>
          <td>{row.issuedAt ? "Issued" : "Draft"}</td><td><button className="secondary" disabled={busy} onClick={() => choose(row.employee)}>Review</button></td>
        </tr>)}</tbody>
      </table></div>
    </section>}
  </div>;
}

export function MyPayslips() {
  const { data, error, refresh } = useReport<Slip[]>("/payslips/me");
  const [selected, select] = useState("");
  const slip = data?.find(item => item._id === selected) ?? data?.[0];
  return <div className="hr-panel">
    <div className="hr-controls">
      {slip && <label>Pay month<select value={slip._id} onChange={e => select(e.target.value)}>
        {data?.map(row => <option key={row._id} value={row._id}>{row.month}</option>)}
      </select></label>}
      <button className="secondary" onClick={refresh}>Refresh</button>
    </div>
    {error ? <p role="alert">{error}</p> : slip ? <Statement slip={slip} /> : <p>{data ? "No payslips issued yet." : "Loading payslips..."}</p>}
  </div>;
}
