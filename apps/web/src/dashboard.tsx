import { useEffect, useId, useRef, useState } from "react";
import { download, useReport } from "./activity";
import "./dashboard.css";

type LiveShift = { status: "working" | "on-break"; since: string; checkedInAt: string; breakCategory?: string };
type Person = { category?: "agent" | "management" | "unknown"; live?: LiveShift; id: string; name: string; department: string; team: string; active: boolean; current: boolean; completedToday: boolean };
type Entry = { id: string; date: string; start: string; end?: string; net: number; breaks: number; status: string };
type Birthday = { employeeId: string; name: string; department: string; date: string; daysUntil: number };
type Report = { birthdays?: Birthday[]; people: Person[]; rows: Entry[]; asOf: string };
const india = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
const stamp = (date?: string) => date ? india.format(new Date(date)) : "";
const hours = (ms: number) => (ms / 3600000).toFixed(1);
const iso = (date: Date) => date.toISOString().slice(0, 10);
const day = 86400000;
const typeLabels = { agent: "Agent", management: "Management", unknown: "Unclassified" };
const statuses = ["Working", "On break", "Checked out", "Not checked in", "Inactive"] as const;
function liveStatus(p: Person) {
  if (p.live?.status === "on-break") return "On break";
  if (p.current) return "Working";
  if (!p.active) return "Inactive";
  return p.completedToday ? "Checked out" : "Not checked in";
}
const empty = () => ({ count: 0, completed: 0, net: 0 });
type Stats = ReturnType<typeof empty>;
function add(stats: Stats, row: Entry) {
  stats.count++;
  if (row.end) stats.completed++;
  stats.net += row.net;
}
function period(date: string, grouping: string) {
  if (grouping === "Month") return date.slice(0, 7);
  if (grouping === "Day") return date;
  const d = new Date(date);
  return iso(new Date(d.getTime() - (d.getUTCDay() + 6) % 7 * day));
}

const shortDate = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });
const monthDate = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "short", year: "2-digit" });
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

function Trend({ title, series, work = false }: { title: string; series: Map<string, Stats>; work?: boolean }) {
  const plot = useRef<SVGSVGElement>(null);
  const gradient = useId();
  const [width, setWidth] = useState(480);
  const [cursor, setCursor] = useState<number | null>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(plot.current!);
    return () => observer.disconnect();
  }, []);
  const items = [...series];
  const lines = work ? ["Working hours"] : ["Check-ins", "Completed"];
  const value = (s: Stats, i: number) => work ? s.net / 3600000 : i ? s.completed : s.count;
  const peak = Math.max(...items.map(([, s]) => value(s, 0)));
  const step = work && peak < 4 ? Math.max(.1, Math.ceil(peak * 2.5) / 10) : Math.max(1, Math.ceil(peak / 4));
  const last = items.length - 1;
  const span = Math.max(1, width - 84);
  const stride = span / Math.max(1, work ? items.length : last);
  const x = (i: number) => 50 + (last ? stride * (work ? i + .5 : i) : span / 2);
  const y = (v: number) => 178 - v * 40 / step;
  const ticks = Math.min(last, Math.max(1, Math.floor((work && last ? span - stride : span) / 72)));
  const active = Math.min(cursor ?? last, last);
  const [date, stats] = items[active];
  const readout = [date, ...lines.map((label, j) => label + " " + value(stats, j).toFixed(work ? 1 : 0))].join(" · ");
  const barWidth = Math.min(36, stride * .72);
  function inspect(event: React.PointerEvent<SVGSVGElement>) {
    const offset = event.clientX - event.currentTarget.getBoundingClientRect().left;
    setCursor(Math.max(0, Math.min(last, Math.round((offset - x(0)) / stride))));
  }
  return <section className="panel dash-trend">
    <div className="dash-tools"><h2>{title}</h2>
      <div className="dash-key">{lines.map(label => <span key={label}>{label}</span>)}</div>
    </div>
    <svg ref={plot} viewBox={`0 0 ${width} 212`} role="slider" tabIndex={0} aria-label={title}
      aria-valuemin={1} aria-valuemax={items.length} aria-valuenow={active + 1} aria-valuetext={readout}
      onKeyDown={event => {
        if (event.key === "ArrowLeft") setCursor(Math.max(0, active - 1));
        else if (event.key === "ArrowRight") setCursor(Math.min(last, active + 1));
        else if (event.key === "Home") setCursor(0);
        else if (event.key === "End") setCursor(last);
        else return;
        event.preventDefault();
      }}
      onPointerMove={inspect} onPointerDown={inspect}>
      <defs><linearGradient id={gradient} x2="0" y2="1">
        <stop stopColor="#2d61e9" stopOpacity=".59" /><stop offset="1" stopColor="#285cde" stopOpacity=".16" />
      </linearGradient></defs>
      {[0, 1, 2, 3, 4].map(i => <g key={i}>
        <line x1="50" x2={50 + span} y1={y(step * i)} y2={y(step * i)} stroke="#e2e8f0" strokeDasharray={i ? "4 4" : undefined} />
        <text x="42" y={y(step * i) + 4} textAnchor="end">{compact.format(step * i)}</text>
      </g>)}
      {work ? items.map(([key, s], i) =>
        <rect key={key} x={x(i) - barWidth / 2} y={y(value(s, 0))} width={barWidth} height={178 - y(value(s, 0))}
          rx="3" fill="currentColor" opacity={active === i ? 1 : .65} />)
        : lines.map((label, index) => {
          const path = items.map(([, s], i) => {
            const end = y(value(s, index));
            if (!i) return `M${x(i)} ${end}`;
            const mid = x(i) - stride / 2;
            return `C${mid} ${y(value(items[i - 1][1], index))} ${mid} ${end} ${x(i)} ${end}`;
          }).join(" ");
          return <g key={label} className={index ? "completed-series" : undefined}>
            <path d={`${path} L${x(last)} 178 L${x(0)} 178 Z`} fill={index ? "#193f9d" : `url(#${gradient})`} opacity={index ? .64 : 1} />
            <path d={path} fill="none" stroke="currentColor" strokeWidth="2" />
            <circle cx={x(active)} cy={y(value(stats, index))} r="4" fill="currentColor" stroke="white" strokeWidth="1.5" />
          </g>;
        })}
      <line x1={x(active)} x2={x(active)} y1="16" y2="178" stroke="#61708d" strokeDasharray="3 4" />
      {Array.from({ length: ticks + 1 }, (_, n) => {
        const i = Math.round(n * last / (ticks || 1));
        const key = items[i][0];
        return <text key={key} x={x(i)} y="202" textAnchor="middle">
          {(key.length === 7 ? monthDate : shortDate).format(new Date(key))}
        </text>;
      })}
    </svg>
    <div className="dash-readout">{readout}</div>
  </section>;
}

function Breakdown({ title, groups }: { title: string; groups: Map<string, Stats> }) {
  const sorted = [...groups].sort((a, b) => b[1].count - a[1].count);
  const max = Math.max(1, sorted[0]?.[1].count ?? 0);
  return <section className="panel"><h2>{title}</h2>
    <div className="dash-key dept"><span>Completed</span><span>Incomplete</span></div>
    <div className="dash-bars">{sorted.map(([name, d]) => <div key={name}>
      <div className="dash-tools"><strong>{name || "Unassigned"}</strong>
        <small>{d.completed} completed · {d.count - d.completed} incomplete</small></div>
      <div className="dash-bar"><i style={{ width: d.completed / max * 100 + "%" }} />
        <i style={{ width: (d.count - d.completed) / max * 100 + "%" }} /></div>
    </div>)}</div>
  </section>;
}

function ReportTable({ headers, rows, page, change }: {
  headers: string[]; rows: string[][]; page: number; change: (n: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(rows.length / 20));
  const index = Math.min(page, pages - 1);
  return <>
    <div className="dash-scroll"><table><thead><tr>{headers.map(h => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.slice(index * 20, index * 20 + 20).map((row, i) =>
        <tr key={i}>{row.map((cell, j) => <td key={j}>{headers[j] === "Live status"
          ? <span className="dash-badge" data-status={cell}>{cell}</span> : cell}</td>)}</tr>)}</tbody>
    </table></div>
    {!rows.length && <p>No matching records.</p>}
    <div className="dash-tools"><span>Page {index + 1} of {pages}</span>
      <button className="secondary" disabled={!index} onClick={() => change(index - 1)}>Previous</button>
      <button className="secondary" disabled={index + 1 >= pages} onClick={() => change(index + 1)}>Next</button>
    </div>
  </>;
}

const lanes = ["No check-in", "Working", "On break", "Completed"] as const;

function AttendanceBoard({ people, rows, asOf }: { people: Person[]; rows: Entry[]; asOf: string }) {
  const entries = new Map(rows.map(row => [row.id, row]));
  const columns = lanes.map(() => [] as Person[]);
  for (const person of people) {
    const entry = entries.get(person.id);
    const lane = !entry ? 0 : entry.end ? 3 : entry.status === "on-break" ? 2 : 1;
    columns[lane].push(person);
  }
  return <section aria-label="Attendance Kanban">
    <div className="dash-tools">
      <h2>Attendance Kanban</h2>
      <span>{people.length} employees · Updated {stamp(asOf)} IST</span>
    </div>
    <p className="muted">Cards reflect attendance for the selected business date. No check-in means there is no record for that date.</p>
    <div className="attendance-board">
      {lanes.map((lane, i) => <section key={lane} aria-label={lane} className="attendance-lane">
        <h3>{lane}<span>{columns[i].length}</span></h3>
        <div className="attendance-stack">
          {!columns[i].length && <p className="muted">No employees</p>}
          {columns[i].map(person => {
            const row = entries.get(person.id);
            return <article key={person.id}>
              <strong>{person.name}</strong>
              <small>{person.id} · {person.department || "Unassigned"}</small>
              {!person.active && <small>Inactive account</small>}
              {row && <>
                <div className="attendance-time">{hours(row.net)} h worked</div>
                <details>
                  <summary>Shift details</summary>
                  <p>In · {stamp(row.start)} IST</p>
                  {row.end && <p>Out · {stamp(row.end)} IST</p>}
                  <p>Breaks · {Math.round(row.breaks / 60000)} min</p>
                </details>
              </>}
            </article>;
          })}
        </div>
      </section>)}
    </div>
  </section>;
}

function BirthdayList({ birthdays }: { birthdays: Birthday[] }) {
  return <section className="panel dash-birthdays" aria-labelledby="birthday-title">
    <div className="dash-tools">
      <h2 id="birthday-title">Upcoming birthdays</h2>
      <span>Today and the next 10 days &middot; IST</span>
    </div>
    {!birthdays.length ? <p className="muted">No upcoming birthdays recorded for this period.</p> :
      <ul>{birthdays.map(person => <li key={person.employeeId}>
        <time dateTime={person.date}>{new Date(person.date).toLocaleDateString("en-GB", {
          day: "numeric", month: "short", timeZone: "UTC",
        })}</time>
        <div><strong>{person.name}</strong><small>{person.employeeId} &middot; {person.department}</small></div>
        <b>{person.daysUntil === 0 ? "Today" : person.daysUntil === 1 ? "Tomorrow" : "In " + person.daysUntil + " days"}</b>
      </li>)}</ul>}
  </section>;
}

function Overview({ people, rows, series, teams, departments, total, from, to, asOf }: {
  people: Person[]; rows: Entry[]; series: Map<string, Stats>; teams: Map<string, Stats>;
  departments: Map<string, Stats>; total: Stats; from: string; to: string; asOf: string;
}) {
  const active = people.filter(p => p.active).length;
  const working = people.filter(p => liveStatus(p) === "Working").length;
  const paused = people.filter(p => liveStatus(p) === "On break").length;
  const checkedIn = people.filter(p => p.current).length;
  const complete = people.filter(p => p.completedToday).length;
  const headcount = new Map<string, { size: number; online: number }>();
  for (const person of people) {
    const team = headcount.get(person.team) ?? { size: 0, online: 0 };
    team.size++;
    if (person.current) team.online++;
    headcount.set(person.team, team);
  }
  const latest = new Map<string, Entry>();
  for (const row of rows) {
    const previous = latest.get(row.id);
    if (!previous || row.start > previous.start) latest.set(row.id, row);
  }
  const recent = [...people].sort((a, b) => {
    const time = (p: Person) => p.live?.since || latest.get(p.id)?.end || latest.get(p.id)?.start || "";
    return Number(b.current) - Number(a.current) || time(b).localeCompare(time(a));
  }).slice(0, 5);
  const percent = (n: number, count: number) => Math.round(100 * n / (count || 1));
  const cards = [
    { name: "Active employees", value: active, suffix: "/ " + people.length, note: checkedIn + " currently checked in",
      icon: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M17 3a4 4 0 0 1 0 8 M18 15q4 0 4 6",
      detail: <div className="pulse-tags"><span>{working} working</span><span>{paused} on break</span></div> },
    { name: "Hours logged", value: hours(total.net), suffix: "hrs",
      note: total.count ? hours(total.net / total.count) + " h per check-in" : "No check-ins",
      icon: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 6v6l4 2",
      detail: <small>{shortDate.format(new Date(from))} – {shortDate.format(new Date(to))} · Net hours</small> },
    { name: "Shift completion", value: total.count ? percent(total.completed, total.count) + "%" : "—",
      note: total.completed + " of " + total.count + " check-ins completed",
      icon: "M3 21V11h4v10z M10 21V7h4v14z M17 21V3h4v18z",
      detail: <div className="pulse-meter"><i style={{ width: percent(total.completed, total.count) + "%" }} /></div> },
    { name: "Completed today", value: complete, note: people.filter(p => liveStatus(p) === "Not checked in").length + " yet to check in",
      icon: "M3 5h18v16H3z M3 10h18 M7 3v4 M17 3v4 M9 15l2 2 4-4",
      detail: <small>Updated {stamp(asOf)} IST</small> },
  ];
  return <>
    <div className="dash-cards">{cards.map(card => <section className="panel" key={card.name}>
      <h2><svg viewBox="0 0 24 24" aria-hidden="true"><path d={card.icon} /></svg>{card.name}</h2>
      <strong>{card.value} <span>{card.suffix}</span></strong>
      <small>{card.note}</small><footer>{card.detail}</footer>
    </section>)}</div>
    <div className="pulse-pair">
      <section className="panel pulse-stream"><h2>Live employee activity <span className="pulse-live">Live · 30s</span></h2>
        {!recent.length && <p className="muted">No employees match these filters.</p>}
        {recent.map(person => {
          const status = liveStatus(person);
          const entry = latest.get(person.id);
          return <div key={person.id} className="pulse-person">
            <b aria-hidden="true">{person.name.trim().split(/\s+/).slice(0, 2).map(n => n[0]).join("")}</b>
            <div><strong>{person.name}</strong><small>{person.department || "Unassigned"}</small></div>
            <span className="dash-badge" data-status={status}>{status}</span>
            <small>{person.team || "Unassigned"}</small>
            <strong title="Latest shift in selected period">{entry ? hours(entry.net) + " h" : "—"}</strong>
          </div>;
        })}
      </section>
      <Trend title="Attendance trend" series={series} />
    </div>
    <div className="pulse-pair pulse-teams">
      <section className="panel"><h2>Attendance by team</h2>
        <div className="table-wrap"><table><thead><tr>
          <th>Team</th><th>Members</th><th>Checked in now</th><th>Hours logged</th><th>Completion</th>
        </tr></thead><tbody>{[...teams].sort((a, b) => b[1].net - a[1].net).map(([name, stats]) => {
          const team = headcount.get(name)!;
          const rate = percent(stats.completed, stats.count);
          return <tr key={name}><td>{name || "Unassigned"}</td><td>{team.size}</td><td>{team.online} / {team.size}</td>
            <td>{hours(stats.net)} h</td><td><div className="pulse-rate"><div className="pulse-meter"><i style={{ width: rate + "%" }} /></div>
              {stats.count ? rate + "%" : "—"}</div></td></tr>;
        })}</tbody></table></div>
        {!teams.size && <p className="muted">No teams match these filters.</p>}
      </section>
      <section className="panel"><h2>Hours by department</h2>
        <div className="pulse-rank">{[...departments].sort((a, b) => b[1].net - a[1].net).map(([name, stats], i) =>
          <div key={name}><b>{i + 1}</b><span>{name || "Unassigned"}</span><strong>{hours(stats.net)} h</strong></div>)}
          {!departments.size && <p className="muted">No departments to show.</p>}</div>
      </section>
    </div>
  </>;
}

export function Dashboard() {
  const today = iso(new Date(Date.now() + 330 * 60000));
  const [rangeStart, setFrom] = useState(today.slice(0, 8) + "01");
  const [rangeEnd, setTo] = useState(today);
  const [group, setGroup] = useState("Day");
  const [department, setDepartment] = useState("");
  const [team, setTeam] = useState("");
  const [segment, setSegment] = useState<"all" | "agent" | "management">("all");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [view, setView] = useState<"summary" | "records" | "board">("summary");
  const [boardDate, setBoardDate] = useState(today);
  const board = view === "board";
  const records = view === "records";
  const from = board ? boardDate : rangeStart;
  const to = board ? boardDate : rangeEnd;
  const valid = from && to && from <= to && Date.parse(to) - Date.parse(from) <= 365 * day;
  const { data, error, refresh } = useReport<Report>(valid ? `/management/dashboard?from=${from}&to=${to}` : "", 30000);
  const people = (data?.people ?? []).filter(p => (!department || p.department === department) && (!team || p.team === team) &&
    (p.name + " " + p.id).toLowerCase().includes(search.trim().toLowerCase()));
  const staff = new Map(people.map(p => [p.id, { ...p, ...empty() }]));
  const rows = (data?.rows ?? []).filter(r => staff.has(r.id) && r.date >= from && r.date <= to);
  const departments = new Map<string, Stats>();
  for (const p of people) departments.set(p.department, empty());
  const teams = new Map<string, Stats>();
  for (const p of people) teams.set(p.team, empty());
  const series = new Map<string, Stats>();
  if (valid) for (let t = Date.parse(from); t <= Date.parse(to); t += day) {
    series.set(period(iso(new Date(t)), group), empty());
  }
  const total = empty();
  for (const row of rows) {
    const person = staff.get(row.id)!;
    add(person, row);
    add(departments.get(person.department)!, row);
    add(teams.get(person.team)!, row);
    add(series.get(period(row.date, group))!, row);
    add(total, row);
  }
  const summary = ["Employee ID", "Name", "Department", "Employee type", "Live status", "Check-ins",
    "Completed", "Incomplete", "Working hours", "Checked in (IST)", "Current break", "Break started (IST)"];
  const selected = [...staff.values()].filter(p => segment === "all" || p.category === segment);
  const activity = selected
    .filter(p => !status || (status === "Checked in" ? p.current : liveStatus(p) === status))
    .map(p => [
      p.id, p.name, p.department, typeLabels[p.category ?? "unknown"], liveStatus(p),
      String(p.count), String(p.completed), String(p.count - p.completed), hours(p.net), stamp(p.live?.checkedInAt),
      p.live?.breakCategory ?? "", p.live?.status === "on-break" ? stamp(p.live.since) : "",
    ]);
  const detail = ["Employee ID", "Name", "Department", "Business date", "Check-in (IST)", "Check-out (IST)", "Break minutes", "Working hours", "Status"];
  const entries = rows.map(r => {
    const p = staff.get(r.id)!;
    return [r.id, p.name, p.department, r.date, stamp(r.start), stamp(r.end), (r.breaks / 60000).toFixed(1),
      hours(r.net), r.end ? "Completed" : r.status === "on-break" ? "On break" : "Checked in"];
  });
  const longShifts = data ? rows.filter(row => Date.parse(row.end || data.asOf) - Date.parse(row.start) > day) : [];
  const percentage = 100 * total.completed / (total.count || 1);
  function toggle() { setView(view === "summary" ? "records" : "summary"); setPage(0); }
  return <div className="dash">
    {valid && !error && data && view === "summary" &&
      <Overview {...{ people, rows, series, teams, departments, total, from, to }} asOf={data.asOf} />}
    <div id="report-tools" className="dash-tools dash-actions" tabIndex={-1}>
      <button className="primary" onClick={toggle}>{view === "summary" ? "Attendance records" : "Back to dashboard"}</button>
      {!board && <button className="secondary" onClick={() => {
        setBoardDate(rangeEnd || today);
        setView("board");
        setPage(0);
      }}>Kanban board</button>}
      <button className="secondary" disabled={!data} onClick={() => download("summary-" + from + "-" + to, [summary, ...activity])}>Summary CSV</button>
      <button className="secondary" disabled={!data} onClick={() => download("attendance-" + from + "-" + to, [detail, ...entries])}>Employee attendance CSV</button>
      <button className="secondary" disabled={!valid} onClick={refresh}>Refresh</button>
    </div>
    <section className="panel dash-filter" onChange={() => setPage(0)}>
      {board ? <label>Business date<input type="date" value={boardDate} onChange={e => setBoardDate(e.target.value)} /></label> : <>
      <label>From<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
      <label>To<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
      </>}
      <label>Department<select value={department} onChange={e => setDepartment(e.target.value)}>
        <option value="">All departments</option>
        {[...new Set(data?.people.map(p => p.department))].sort().map(d => <option key={d}>{d}</option>)}
      </select></label>
      <label>Team<select value={team} onChange={e => setTeam(e.target.value)}>
        <option value="">All teams</option>
        {[...new Set(data?.people.map(p => p.team))].sort().map(value =>
          <option key={value} value={value}>{value || "Unassigned"}</option>)}
      </select></label>
      <label>Find employee<input placeholder="Name or employee ID" value={search} onChange={e => setSearch(e.target.value)} /></label>
      {view === "summary" && <label>Group by<select value={group} onChange={e => setGroup(e.target.value)}>
        <option>Day</option><option>Week</option><option>Month</option>
      </select></label>}
    </section>
    {!valid ? <p role="alert">Choose a valid date range of up to 366 days.</p> : error ? <p role="alert" className="error">{error}</p>
      : !data ? <p role="status">Loading attendance…</p> : board ?
        <AttendanceBoard key={boardDate} people={people} rows={rows} asOf={data.asOf} /> : records ? <section className="panel">
        <h2>Attendance records</h2><ReportTable headers={detail} rows={entries} page={page} change={setPage} />
      </section> : <>
      <div className="dash-tools dash-summary"><strong>Recorded working time {hours(total.net)} hours</strong>
        <span>Updated {stamp(data.asOf)} IST</span></div>
      {longShifts.length > 0 && <details className="dash-review">
        <summary>{longShifts.length} {longShifts.length === 1 ? "shift exceeds" : "shifts exceed"} 24 hours. Check the recorded times.</summary>
        {longShifts.map(r => <p key={r.id + r.date}>{r.id} &middot; {staff.get(r.id)?.name} &middot; {stamp(r.start)} to {r.end ? stamp(r.end) : "still open"} IST</p>)}
      </details>}
      {!rows.length ? <p>No attendance records match these filters.</p> : <div className="dash-charts">
        <Trend title="Recorded working hours" series={series} work />
        <section className="panel"><h2>Attendance status</h2>
          <div className="dash-pie-wrap">
            <div className="dash-pie" style={{ background: `conic-gradient(#098578 ${percentage}%, #ef953f 0)` }}>
              <strong>{percentage.toFixed(0)}%</strong></div>
            <div><p>{total.count} check-ins</p><p className="dash-complete">{total.completed} completed</p>
              <p className="dash-open">{total.count - total.completed} incomplete</p></div>
          </div>
          <small>Incomplete includes open shifts and breaks.</small>
        </section>

        <Breakdown title="Attendance by department" groups={departments} />
        {data.birthdays && <BirthdayList birthdays={data.birthdays} />}
      </div>}
      {!rows.length && data.birthdays && <BirthdayList birthdays={data.birthdays} />}
      <section className="panel" aria-labelledby="employee-activity-title">
        <h2 id="employee-activity-title">Employee activity</h2>
        <div className="dash-tools dash-activity-tools">
          <div className="dash-segments" role="group" aria-label="Employee type">
            {(["all", "agent", "management"] as const).map(key =>
              <button type="button" key={key} aria-pressed={segment === key}
                onClick={() => { setSegment(key); setPage(0); }}>
                {key === "all" ? "All employees" : typeLabels[key]}
                <span>{key === "all" ? people.length : people.filter(p => p.category === key).length}</span>
              </button>)}
          </div>
          <label>Live status<select value={status} onChange={e => { setStatus(e.target.value); setPage(0); }}>
            <option value="">All statuses</option>
            <option value="Checked in">Checked in (including breaks)</option>
            {statuses.map(value => <option key={value}>{value}</option>)}
          </select></label>
        </div>
        <p className="muted">Showing {activity.length} of {people.length} employees. These filters also apply to Summary CSV.
          Live status updates every 30 seconds. Totals use the selected dates.</p>
        <ReportTable headers={summary} rows={activity} page={page} change={setPage} />
      </section>
      <section className="panel" aria-labelledby="employee-timeline-title">
        <h2 id="employee-timeline-title">Employee activity timeline</h2>
        <p className="muted">Latest attendance activity in the selected date range.</p>
        {!rows.length ? <p className="muted">No activity for the selected filters.</p> :
          <ol className="dash-timeline">{[...rows].sort((a, b) => Date.parse(b.end || b.start) - Date.parse(a.end || a.start))
            .slice(0, 8).map(row => {
              const person = staff.get(row.id)!;
              return <li key={row.id + row.date + row.start}>
                <span className="dash-timeline-dot" aria-hidden="true" />
                <div><strong>{person.name} · {row.id}</strong>
                  <p>{person.department} / {person.team || "Unassigned"} · {row.date} · Check-in {stamp(row.start)} IST
                    {row.end ? ` · Check-out ${stamp(row.end)} IST` : ` · ${liveStatus(person)}`}</p></div>
                <span className="dash-badge" data-status={row.end ? "Checked out" : row.status === "on-break" ? "On break" : "Working"}>
                  {row.end ? "Checked out" : row.status === "on-break" ? "On break" : "Working"}
                </span>
              </li>;
            })}</ol>}
        <button className="secondary" onClick={toggle}>View all attendance records</button>
      </section>
    </>}
  </div>;
}
