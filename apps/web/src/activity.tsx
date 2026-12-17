import { useEffect, useState } from "react";
import { api, message } from "./api";
import "./hr.css";

const india = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata", dateStyle: "short", timeStyle: "medium" });
const stamp = (value?: string) => value ? india.format(new Date(value)) : "";
const currentMonth = () => india.format(new Date()).slice(0, 7);
function duration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(v => String(v).padStart(2, "0")).join(":");
}

export function download(filename: string, rows: string[][]) {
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

export function useReport<T>(path: string, pollMs = 0) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ path: string; data?: T; error?: string }>();
  useEffect(() => {
    if (!path) return;
    let current = true;
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      try {
        const data = await api<T>(path);
        if (current) setResult({ path, data });
      } catch (cause) {
        if (current) setResult({ path, error: message(cause) });
      } finally {
        loading = false;
      }
    }
    void load();
    function check() {
      if (!document.hidden) void load();
    }
    const timer = pollMs ? window.setInterval(check, pollMs) : undefined;
    if (pollMs) document.addEventListener("visibilitychange", check);
    return () => {
      current = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [path, revision, pollMs]);
  return { ...(result?.path === path ? result : {}), refresh: () => {
    setResult(undefined);
    setRevision(n => n + 1);
  } };
}

type Person = { employeeId: string; name: string; team: string; department: string };
type Activity = Person & {
  action: string; at: string; signedInAt?: string; businessDate: string; checkedInAt: string;
  checkedOutAt?: string; totals: { net: number; breaks: number }; status: string; reason?: string;
};

export function ActivityReport() {
  const [kind, setKind] = useState("sessions");
  const [month, setMonth] = useState(currentMonth);
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);
  const { data, error, refresh } = useReport<Activity[]>(month ? `/hr/activity?kind=${kind}&month=${month}` : "");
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
      <label>Report<select value={kind} onChange={event => { setKind(event.target.value); setPage(0); }}>
        <option value="sessions">Login and logout</option><option value="attendance">Attendance</option>
      </select></label>
      <label>Month<input type="month" value={month} onChange={event => { setMonth(event.target.value); setPage(0); }} /></label>
      <label>Search employees<input type="search" placeholder="ID, name, department or team" value={filter}
        onChange={event => { setFilter(event.target.value); setPage(0); }} /></label>
      <button className="secondary" onClick={() => { setPage(0); refresh(); }}>Refresh</button>
      <button className="primary" disabled={!rows.length} onClick={() => download(kind + "-" + month, [headers, ...rows])}>Download CSV</button>
    </div>
    <p className="muted">{sessions ? "One row per event in IST. Closing a browser or letting a session expire does not record a sign-out."
      : "Attendance by business date in IST. Breaks and net work are shown as hours, minutes and seconds."}</p>
    {error && <p role="alert">{error}</p>}
    {!month ? <p>Choose a month.</p> : !data ? !error && <p>Loading records...</p> : !rows.length ? <p>No matching records.</p> : <>
      <div className="table-wrap"><table><thead><tr>{headers.map(header => <th key={header}>{header}</th>)}</tr></thead>
        <tbody>{rows.slice(start, start + 50).map((row, index) => <tr key={index}>{row.map((cell, cellIndex) =>
          <td key={cellIndex}>{cell || "—"}</td>)}</tr>)}</tbody>
      </table></div>
      <div className="section-heading"><span>{start + 1}&ndash;{Math.min(start + 50, rows.length)} of {rows.length} records</span>
        <button className="secondary" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
        <button className="secondary" disabled={start + 50 >= rows.length} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </>}
  </section>;
}
