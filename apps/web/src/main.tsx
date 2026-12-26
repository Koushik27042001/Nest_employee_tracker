import { Christmas } from "./christmas";
import { StrictMode, useEffect, useState, useRef, useCallback } from "react";
import type { FormEvent, ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { api, apiUrl, ApiError, message } from "./api";
import "./aegis.js";
import type { Employee } from "./api";
import { EmployeeAvatar, EmployeeProfile } from "./employee-profile";
import { useEarlyExit } from "./early-exit";
import { MyPayslips } from "./payroll-ui";
import { Management } from "./management";
import { LoginIllustrations } from "./login-illustrations";
import { Requests, can } from "./requests";
import "./styles.css";
import { PortalFrame, GoogleLogin, Challenge, challengeEnabled } from "./portal";
import { CompanyAccess, CompanyWorkspace } from "./company";
import "./login.css";
import "./portal.css";
import "./employee-dashboard.css";

type Break = { category: string; startedAt: string; endedAt: string | null };
type Attendance = { _id: string; businessDate: string; status: "working" | "on-break" | "checked-out"; checkedInAt: string; checkedOutAt: string | null; breaks: Break[]; totals: { elapsed: number; breaks: number; net: number } };
type Snapshot = { record: Attendance | null; businessDate: string; serverTime: string; history: Attendance[] };
const categories = ["Lunch Break", "Tea Break", "Short Break", "Personal Break", "Washroom Break", "Emergency Break", "Technical Break", "Other"];
const timeZone = "Asia/Kolkata";
const formatTime = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone });
const formatDate = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone });
const statuses = { working: "Working", "on-break": "On break", "checked-out": "Checked out" };

function clock(ms: number) {
  const seconds = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0;
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((value) => String(value).padStart(2, "0")).join(":");
}
function duration(start: string, end: string | null, now: number) {
  const from = Date.parse(start);
  const to = end ? Date.parse(end) : now;
  return Number.isFinite(from) && Number.isFinite(to) ? Math.max(0, to - from) : 0;
}
function totals(record: Attendance | null, now: number) {
  if (record?.checkedOutAt) return record.totals;
  const elapsed = record ? duration(record.checkedInAt, record.checkedOutAt, now) : 0;
  const breaks = record?.breaks.reduce((sum, item) => sum + duration(item.startedAt, item.endedAt, now), 0) ?? 0;
  return { elapsed, breaks, net: Math.max(0, elapsed - breaks) };
}
function Brand() {
  return <div className="brand"><img src={`${import.meta.env.BASE_URL}NEST_India_Logo.svg`} width={1454} height={465} alt="NEST India" /></div>;
}
function Status({ record }: { record: Attendance | null }) {
  return <span className={`status ${record?.status ?? "idle"}`}><span />{record ? statuses[record.status] : "Not checked in"}</span>;
}
function SignIn({ onLogin, sessionError, retry }: { sessionError: string; retry: () => void; onLogin: (employee: Employee) => void }) {
  const [error, setError] = useState("");
  const [captcha, setCaptcha] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState<"sign-in" | "password-reset" | null>(null);
  const [notice, setNotice] = useState("");
  const lock = useRef(false);
  async function forgotPassword(form: HTMLFormElement) {
    const identifier = String(new FormData(form).get("identifier") ?? "").trim();
    if (!identifier) {
      setNotice("");
      setError("Enter your Employee ID or email first.");
      return;
    }
    if (lock.current) return;
    lock.current = true;
    setPending("password-reset");
    setError("");
    setNotice("");
    try {
      const result = await api<{ message: string }>("/auth/forgot-password", { identifier });
      setNotice(result.message);
    } catch (cause) {
      setError(message(cause));
    } finally {
      lock.current = false;
      setPending(null);
    }
  }
  function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    const data = new FormData(event.currentTarget);
    const identifier = String(data.get("identifier") ?? "").trim();
    if (!identifier) {
      setNotice("");
      setError("Enter your Employee ID or email.");
      return;
    }
    void authenticate({ identifier, password: data.get("password") });
  }
  async function authenticate(credentials: object) {
    if (lock.current) return;
    if (challengeEnabled && !captcha) { setError("Complete the security check first."); return; }
    lock.current = true;
    setNotice("");
    setPending("sign-in");
    setError("");
    try {
      const { token } = await api<{ token: string }>("/auth/csrf-token");
      const result = await api<{ employee: Employee }>("/auth/login", {
        ...credentials, captcha: captcha || undefined,
      }, token);
      onLogin(result.employee);
    } catch (cause) {
      setError(message(cause));
      setCaptcha("");
      setAttempt(value => value + 1);
    } finally {
      lock.current = false;
      setPending(null);
    }
  }
  return <PortalFrame title="Sign In" subtitle="Use your NEST India employee ID or the same email and password you use for NEST Employee Tracker.">
        {sessionError && !error && !notice && !pending && <div role="alert">
          <p className="error">{sessionError}</p>
          <button type="button" className="secondary" onClick={retry}>Retry session</button>
        </div>}
        <form onSubmit={signIn} aria-busy={pending !== null}>
          <label htmlFor="login-identifier">Employee ID or official email</label>
          <div className="login-input">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M5 21v-2a7 7 0 0 1 14 0v2" /></svg>
            <input id="login-identifier" name="identifier" autoComplete="username" placeholder="Enter your ID or email" required maxLength={254} />
          </div>
          <label htmlFor="login-password">Password</label>
          <div className="login-input">
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2" /></svg>
            <input id="login-password" type={showPassword ? "text" : "password"} name="password" autoComplete="current-password" placeholder="Enter your password" required />
            <button type="button" className="login-password-toggle" aria-label={showPassword ? "Hide password" : "Show password"}
              aria-controls="login-password" onClick={() => setShowPassword((visible) => !visible)}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z" /><circle cx="12" cy="12" r="2.5" />
                {showPassword && <path d="m4 4 16 16" />}
              </svg>
            </button>
          </div>
          <button type="button" className="login-forgot" disabled={pending !== null} onClick={(event) => {
            const form = event.currentTarget.form;
            if (form) void forgotPassword(form);
          }}>{pending === "password-reset" ? "Requesting reset…" : "Forgot password?"}</button>
          {error && <p className="error" role="alert">{error}</p>}
          {notice && <p className="login-notice" role="status">{notice}</p>}
          <Challenge key={attempt} action="login" onToken={setCaptcha} />
          <button className="login-submit" disabled={pending !== null || (challengeEnabled && !captcha)}>
            {pending === "sign-in" && <span className="login-spinner" aria-hidden="true" />}
            {pending === "sign-in" ? "Signing in…" : <>Sign in<span aria-hidden="true">→</span></>}
          </button>
        </form>
        <GoogleLogin onCredential={credential => void authenticate({ credential })} />
        <div className="auth-links"><p>Don’t have an account? <a href="#signup">Sign Up</a></p>
          <a href="#company-login">Company owner sign in</a></div>
  </PortalFrame>;
}

function ResetPassword({ token }: { token: string }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [complete, setComplete] = useState(false);
  const lock = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    const data = new FormData(event.currentTarget);
    const newPassword = String(data.get("newPassword") ?? "");
    const confirmPassword = String(data.get("confirmPassword") ?? "");
    if (newPassword !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    if (new TextEncoder().encode(newPassword).length > 72) {
      setError("The password must be at most 72 UTF-8 bytes.");
      return;
    }
    lock.current = true;
    setPending(true);
    setError("");
    try {
      await api<void>("/auth/reset-password", { token, newPassword });
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      setComplete(true);
    } catch (cause) {
      setError(message(cause));
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return <main className="login">
    <LoginIllustrations />
    <section className="login-panel" aria-labelledby="reset-title">
      <div className="login-content">
        <Brand />
        <header>
          <h1 id="reset-title">{complete ? "Password updated" : "Set a new password"}</h1>
          <p>{complete ? "Your password has been changed. Sign in with your new password." : "Choose a new password for your workforce account."}</p>
        </header>
        {complete ? <a className="login-forgot" href={window.location.pathname}>Return to sign in</a> : <form onSubmit={submit} aria-busy={pending}>
          <label htmlFor="reset-new-password">New password</label>
          <div className="login-input">
            <input id="reset-new-password" type="password" name="newPassword" autoComplete="new-password" minLength={14} maxLength={72} required />
          </div>
          <label htmlFor="reset-confirm-password">Confirm new password</label>
          <div className="login-input">
            <input id="reset-confirm-password" type="password" name="confirmPassword" autoComplete="new-password" minLength={14} maxLength={72} required />
          </div>
          <p className="muted">Use at least 14 characters.</p>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="login-submit" disabled={pending}>
            {pending ? "Updating password…" : "Update password"}
          </button>
        </form>}
      </div>
    </section>
  </main>;
}

const pages = ["Overview", "My attendance", "My breaks", "My payslips", "Leave requests", "Support tickets", "My profile"] as const;
const icons: Record<(typeof pages)[number], ReactNode> = {
  Overview: <path d="M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z" />,
  "My attendance": <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 10h18m-13 6 2 2 5-5" /></>,
  "My payslips": <path d="M5 3h14v18l-4-2-3 2-3-2-4 2V3zm4 5h6m-6 5h6" />,
  "My breaks": <path d="M4 7h13v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM17 8h2a2 2 0 0 1 0 4h-2M3 21h17" />,
  "My profile": <><circle cx="12" cy="8" r="4" /><path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2" /></>,
  "Leave requests": <><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M8 3v4m8-4v4" /></>,
  "Support tickets": <path d="M4 5h16v11H9l-5 4V5zm4 4h8m-8 3h5" />,
};
type WorkspaceProps = {
  attendanceOnly?: boolean;
  onManagement?: () => void;
  employee: Employee;
  onLogout: () => void;
  onProfileUpdate: (employee: Employee) => void;
};

function formatTimestamp(value: string | null) {
  const timestamp = value ? Date.parse(value) : NaN;
  return Number.isFinite(timestamp) ? formatTime.format(timestamp) : "—";
}

function AttendanceHistory({ records, now }: { records: Attendance[] | null; now: number }) {
  return <section className="panel history">
    <h2>Attendance history</h2>
    {records === null ? <p className="muted">Loading attendance history…</p> : records.length ? (
      <div className="table-wrap"><table>
        <thead><tr><th>Date</th><th>Status</th><th>Check in</th><th>Check out</th><th>Net duration</th></tr></thead>
        <tbody>{records.map((record) => <tr key={record._id}>
          <td>{record.businessDate}</td><td><Status record={record} /></td>
          <td>{formatTimestamp(record.checkedInAt)}</td><td>{formatTimestamp(record.checkedOutAt)}</td>
          <td>{clock(totals(record, now).net)}</td>
        </tr>)}</tbody>
      </table></div>
    ) : <p className="muted">Your attendance records will appear here after your first check-in.</p>}
  </section>;
}

function BreakHistory({ records, now }: { records: Attendance[] | null; now: number }) {
  return <section className="panel history">
    <h2>Break history</h2>
    {records === null ? <p className="muted">Loading break history…</p> : records.every((record) => !record.breaks.length) ? (
      <p className="muted">Your recorded breaks will appear here.</p>
    ) : <div className="table-wrap"><table>
      <thead><tr><th>Date</th><th>Category</th><th>Started</th><th>Duration</th></tr></thead>
      <tbody>{records.flatMap((record) => [...record.breaks].reverse().map((item) => (
        <tr key={`${record._id}-${item.startedAt}`}>
          <td>{record.businessDate}</td><td>{item.category}</td><td>{formatTimestamp(item.startedAt)}</td>
          <td>{clock(duration(item.startedAt, item.endedAt, now))}</td>
        </tr>
      )))}</tbody>
    </table></div>}
  </section>;
}

function Confirmation({ title, children, onCancel }: { title: string; children: ReactNode; onCancel: () => void }) {
  return <dialog ref={(dialog) => { if (dialog && !dialog.open) dialog.showModal(); }}
    onCancel={onCancel} aria-labelledby="confirmation-title">
    <h2 id="confirmation-title">{title}</h2>
    {children}
  </dialog>;
}

function Workspace({ attendanceOnly, onManagement, employee, onLogout, onProfileUpdate }: WorkspaceProps) {
  const [page, setPage] = useState<(typeof pages)[number]>("Overview");
  const [attendanceError, setAttendanceError] = useState("");
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [localTime, setLocalTime] = useState(Date.now);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [category, setCategory] = useState(categories[0]);
  const [confirmation, setConfirmation] = useState<"checkout" | "logout" | "logout-all" | null>(null);
  const lock = useRef(false);
  const requestVersion = useRef(0);
  const now = localTime + offset;
  const record = snapshot?.record ?? null;
  const history = snapshot?.history ?? null;
  const active = record?.status === "working" || record?.status === "on-break";
  const currentBreak = record?.breaks.find((item) => !item.endedAt);
  const summary = totals(record, now);
  const early = active && summary.net < 8 * 60 * 60 * 1000;
  const exit = useEarlyExit();

  function exitRequest(path: string) {
    return { path, send: (reason: string) => {
      if (path === "/attendance/check-out") void submit(path, { closeBreak: true, reason });
      else void submit(path, { reason }, { signOut: true });
    } };
  }

  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    try {
      const result = await api<Snapshot>("/attendance/overview");
      if (version !== requestVersion.current) return;
      const receivedAt = Date.now();
      const serverTime = Date.parse(result.serverTime);
      setSnapshot(result);
      setLocalTime(receivedAt);
      setOffset(Number.isFinite(serverTime) ? serverTime - receivedAt : 0);
      setAttendanceError("");
    } catch (cause) {
      if (version !== requestVersion.current) return;
      if (cause instanceof ApiError && cause.status === 401) onLogout();
      else setAttendanceError(message(cause));
    }
  }, [onLogout]);

  useEffect(() => {
    const timer = window.setInterval(() => setLocalTime(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    void refresh();
    function onFocus() {
      if (!lock.current) void refresh();
    }
    window.addEventListener("focus", onFocus);
    return () => {
      requestVersion.current++;
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  async function submit(path: string, body: object = {}, options: { signOut?: boolean; checkOutFirst?: boolean } = {}) {
    if (lock.current) return;
    lock.current = true;
    requestVersion.current++;
    setBusy(true);
    setError("");
    try {
      const { token } = await api<{ token: string }>("/auth/csrf-token");
      if (options.checkOutFirst) {
        await api("/attendance/check-out", { closeBreak: true }, token);
        await refresh();
      }
      await api(path, body, token);
      if (options.signOut) onLogout();
      else await refresh();
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onLogout();
      else if (!exit.handleExitError(cause, exitRequest(path))) setError(message(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function requestSignOut(all = false) {
    if (early) return exit.ask(exitRequest(all ? "/auth/logout-all" : "/auth/logout"));
    if (!snapshot || active || all) setConfirmation(all ? "logout-all" : "logout");
    else void submit("/auth/logout", {}, { signOut: true });
  }

  function confirm(checkOut: boolean) {
    setConfirmation(null);
    if (confirmation === "checkout") void submit("/attendance/check-out", { closeBreak: true });
    else void submit(confirmation === "logout-all" ? "/auth/logout-all" : "/auth/logout", {}, {
      signOut: true, checkOutFirst: checkOut,
    });
  }

  const attendanceCard = (
    <section className="panel attendance employee-attendance-card">
      <div className="section-heading"><h2>{attendanceOnly ? "My attendance today" : "Today's attendance"}</h2>{snapshot && <Status record={record} />}</div>
      <p className="card-label">Net working time</p>
      <strong className="timer">{snapshot ? clock(summary.net) : "—"}</strong>
      <p className="muted">{!snapshot ? (attendanceError ? "Attendance could not be loaded." : "Loading attendance…") : record
        ? `Checked in at ${formatTimestamp(record.checkedInAt)}${record.checkedOutAt ? ` · Checked out at ${formatTimestamp(record.checkedOutAt)}` : ""}`
        : "Start attendance when your shift begins."}</p>
      {early && <p className="muted">{clock(8 * 60 * 60 * 1000 - summary.net)} of work remaining. Breaks pause this timer. Leaving early requires a reason.</p>}
      <div className="actions">
        {attendanceError && <button className="secondary" disabled={busy} onClick={() => {
          setAttendanceError("");
          void refresh();
        }}>Retry attendance</button>}
        {snapshot && !record && <button className="primary" disabled={busy}
          onClick={() => void submit("/attendance/check-in")}>Check in</button>}
        {record?.status === "working" && <>
          <label className="break-picker">Break category
            <select value={category} onChange={(event) => setCategory(event.target.value)}>
              {categories.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <button className="primary" disabled={busy}
            onClick={() => void submit("/breaks/start", { category })}>Start break</button>
        </>}
        {currentBreak && <button className="primary" disabled={busy}
          onClick={() => void submit("/breaks/end")}>End break</button>}
        {active && <button className="secondary" disabled={busy} onClick={() => {
          if (early) exit.ask(exitRequest("/attendance/check-out"));
          else if (currentBreak) setConfirmation("checkout");
          else void submit("/attendance/check-out");
        }}>Check out</button>}
      </div>
    </section>
  );
  const dialog = exit.dialog || confirmation && <Confirmation title={confirmation === "checkout" ? "Check out and end break?" : "Confirm sign-out"}
      onCancel={() => setConfirmation(null)}>
      <p>{confirmation === "checkout" ? "Your current break will end when you check out."
        : active ? "Your attendance will stay active unless you choose to check out." : "Your session will end."}</p>
      <div className="actions">
        <button className="secondary" onClick={() => setConfirmation(null)}>Cancel</button>
        {confirmation !== "checkout" && <button className="secondary" onClick={() => confirm(false)}>Sign out</button>}
        {(active || confirmation === "checkout") && <button className="primary" onClick={() => confirm(true)}>
          {confirmation === "checkout" ? "Check out" : "Check out and sign out"}
        </button>}
      </div>
    </Confirmation>;
  if (attendanceOnly) return <>
    {error && <p className="error" role="alert">{error}</p>}
    {attendanceError && <p className="error" role="alert">{attendanceError}</p>}
    {attendanceCard}
    {dialog}
  </>;

  return <div className="workspace employee-workspace">
    <aside className="sidebar employee-sidebar">
      <Brand />
      <p className="employee-sidebar-label">EMPLOYEE PORTAL</p>
      <nav aria-label="Workspace navigation">
        {onManagement && <button onClick={onManagement}>Management dashboard</button>}
        {pages.filter((item) => {
        if (item === "Leave requests") return can(employee, "leave.create") || can(employee, "leave.view");
        if (item === "Support tickets") return can(employee, "ticket.create") || can(employee, "ticket.view");
        return true;
      }).map((item) => (
        <button key={item} data-aegis-page={item} className={page === item ? "selected" : ""} aria-current={page === item ? "page" : undefined}
          onClick={() => setPage(item)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{icons[item]}</svg>{item}
        </button>
      ))}</nav>
      <div className="sidebar-foot"><EmployeeAvatar employee={employee} />
        <div><strong>{employee.name}</strong><small>{employee.employeeId}</small></div>
      </div>
    </aside>
    <div className="content employee-content">
      <header className="topbar">
        <span>Workspace <span className="separator">/</span> {page}</span>
        <button className="ghost" disabled={busy} onClick={() => requestSignOut()}>Sign out</button>
      </header>
      <main className="main">
        {page === "Overview" && <Christmas />}
        {page === "Overview" ? <section className="employee-welcome">
          <div className="employee-welcome-copy">
            <p className="employee-welcome-date">{formatDate.format(now)} <span>·</span> TODAY</p>
            <h2>Welcome back, {employee.name.trim().split(/\s+/u)[0]}</h2>
            <p>Your workspace is ready. Here’s your shift at a glance.</p>
            {snapshot && <Status record={record} />}
          </div>
          <div className="employee-clock">
            <span>LOCAL TIME</span>
            <strong>{formatTime.format(now)}</strong>
            <small>Asia/Kolkata · IST</small>
          </div>
        </section> : <div className="page-title">
          <div><p className="date">{formatDate.format(now)}</p>
            <h1>{page}</h1>
          </div>
          <span className="timezone">{formatTime.format(now)} IST</span>
        </div>}
        {error && <p className="error" role="alert">{error}</p>}
        {attendanceError && (page === "Overview" || page === "My attendance" || page === "My breaks") &&
          <div role="alert"><p className="error">{attendanceError}</p>
            {page !== "Overview" && <button className="secondary" disabled={busy} onClick={() => void refresh()}>Retry attendance</button>}
          </div>}
        {page === "Overview" && <>
          <div className="overview-grid employee-overview-grid">
            {attendanceCard}
            <section className="panel shift employee-shift-card">
              <span className="employee-shift-icon" aria-hidden="true">◷</span>
              <h2>Assigned shift</h2><strong>{employee.shift.name}</strong>
              <p className="shift-hours">{employee.shift.start}–{employee.shift.end} IST</p>
              <dl><dt>Department</dt><dd>{employee.department}</dd><dt>Team</dt><dd>{employee.team}</dd></dl>
            </section>
          </div>
          <div className="metrics employee-metrics">
            <section className="panel metric employee-metric"><span className="employee-metric-icon" aria-hidden="true">◴</span><h2>Elapsed attendance</h2><strong>{snapshot ? clock(summary.elapsed) : "—"}</strong><small>Total time since check-in</small></section>
            <section className="panel metric employee-metric"><span className="employee-metric-icon" aria-hidden="true">☕</span><h2>Total break time</h2><strong>{snapshot ? clock(summary.breaks) : "—"}</strong><small>Breaks recorded today</small></section>
            <section className="panel metric employee-metric"><span className="employee-metric-icon" aria-hidden="true">⏱</span><h2>Current break</h2>
              <strong>{currentBreak ? clock(duration(currentBreak.startedAt, null, now)) : "—"}</strong>
              {currentBreak && <small>{currentBreak.category}</small>}
              {!currentBreak && <small>No active break</small>}
            </section>
          </div>
          <section className="employee-quick-access">
            <div className="section-heading"><div><h2>Quick access</h2><p className="muted">Jump to the tools you use most.</p></div></div>
            <div className="employee-quick-grid">
              <button type="button" className="employee-quick-link" onClick={() => setPage("My attendance")}>
                <span aria-hidden="true">▦</span><strong>Attendance history</strong><small>Review your recent shifts</small><b aria-hidden="true">→</b>
              </button>
              <button type="button" className="employee-quick-link" onClick={() => setPage("My breaks")}>
                <span aria-hidden="true">☕</span><strong>Break history</strong><small>See your recorded breaks</small><b aria-hidden="true">→</b>
              </button>
              <button type="button" className="employee-quick-link" onClick={() => setPage("My profile")}>
                <span aria-hidden="true">◎</span><strong>My profile</strong><small>Update your details and photo</small><b aria-hidden="true">→</b>
              </button>
            </div>
          </section>
          {(!attendanceError || history) && <AttendanceHistory records={history?.slice(0, 5) ?? null} now={now} />}
        </>}
        {page === "My attendance" && (!attendanceError || history) && <AttendanceHistory records={history} now={now} />}
        {page === "My payslips" && <MyPayslips />}
        {page === "My breaks" && (!attendanceError || history) && <BreakHistory records={history} now={now} />}
        {(page === "Leave requests" || page === "Support tickets") && <Requests key={page} page={page} employee={employee} />}
        {page === "My profile" && <EmployeeProfile employee={employee} accountBusy={busy} onUpdate={onProfileUpdate}
          onUnauthenticated={onLogout} onSignOutAll={() => requestSignOut(true)}
          onChangePassword={(currentPassword, newPassword) => {
            void submit("/auth/change-password", { currentPassword, newPassword }, { signOut: true });
          }} />}
      </main>
    </div>
    {dialog}
  </div>;
}

function AuthenticatedApp() {
  const [employee, setEmployee] = useState<Employee | null>();
  const [error, setError] = useState("");
  const session = useRef<Promise<Employee | null> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [personal, setPersonal] = useState(false);
  const logout = useCallback(() => { setPersonal(false); setEmployee(null); }, []);

  useEffect(() => {
    let current = true;
    // Share the in-flight check across Strict Mode effect replays.
    session.current ??= api<Employee | null>("/auth/session");
    session.current.then((result) => {
      if (current) setEmployee(result);
    }).catch((cause: unknown) => {
      if (!current) return;
      if (cause instanceof ApiError && cause.status === 401) {
        setEmployee(null);
      } else {
        setError(message(cause));
      }
    });
    return () => { current = false; };
  }, [attempt]);

  const identity = employee?.employeeId;
  useEffect(() => {
    const assistant = document.createElement("nest-aegis");
    assistant.setAttribute("endpoint", apiUrl("/aegis"));
    assistant.setAttribute("surface", identity ? "portal" : "login");
    const toolbar = identity && document.querySelector(".workspace .topbar");
    if (toolbar) toolbar.insertBefore(assistant, toolbar.lastElementChild);
    else document.body.append(assistant);
    return () => assistant.remove();
  }, [identity, personal]);

  // An empty root keeps the startup indicator in index.html visible.
  if (employee === undefined && !error) return null;
  if (!employee) return <SignIn onLogin={user => { setError(""); setEmployee(user); }} sessionError={error} retry={() => {
    session.current = null;
    setError("");
    setAttempt((value) => value + 1);
  }} />;

  const management = employee.role === "super-admin" || employee.roleCategory === "management";
  function updateProfile(updated: Employee) {
    setEmployee((current) => current?.employeeId === updated.employeeId
      ? { ...updated, roleKey: current.roleKey, roleName: current.roleName, roleCategory: current.roleCategory, scope: current.scope, permissions: current.permissions }
      : current);
  }
  const props = { employee, onLogout: logout, onProfileUpdate: updateProfile };
  return management && (employee.role === "super-admin" || !personal)
    ? <Management {...props} attendance={<Workspace {...props} attendanceOnly />} onPersonal={() => setPersonal(true)} />
    : <Workspace {...props} onManagement={management ? () => setPersonal(false) : undefined} />;
}

function App() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const readHash = () => setHash(window.location.hash);
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, []);
  const token = new URLSearchParams(hash.slice(1)).get("reset");
  if (hash === "#signup" || hash === "#company-login") return <CompanyAccess key={hash} signup={hash === "#signup"} />;
  if (hash === "#company") return <CompanyWorkspace />;
  if (hash === "#terms") return <PortalFrame title="Terms of access" subtitle="For the terms that apply to your organization, request a copy of your agreement from NEST India.">
    <a href="mailto:business@nestindia.net?subject=Portal%20terms%20request">Request terms by email</a>
    <a href="#login">Return to sign in</a>
  </PortalFrame>;
  return token ? <ResetPassword key={token} token={token} /> : <AuthenticatedApp />;
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");
createRoot(root).render(<StrictMode><App /></StrictMode>);
