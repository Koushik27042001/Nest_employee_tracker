import { Christmas } from "./christmas";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { api, ApiError, message } from "./api";
import type { Employee } from "./api";
import { useEarlyExit } from "./early-exit";
import { EmployeeProfile } from "./employee-profile";
import { Requests, can } from "./requests";
import type { RequestPage } from "./requests";

import { HolidayCalendar } from "./holiday-calendar";
import { Dashboard } from "./dashboard";
import { PlatformOverview } from "./company";
import { ActivityReport } from "./activity";
import { Payroll, MyPayslips } from "./payroll-ui";
import { Website } from "./website";

type Page = "Companies" | "Holiday calendar" | "Dashboard" | "Employees" | "Employee activity" | "Payroll" | "My payslips" | "Initial passwords" | "Employee accounts" | "Website Management" | "Workforce" | "Roles" | "My profile" | RequestPage;
function NavigationIcon({ page }: { page: Page | "My attendance" }) {
  switch (page) {
    case "Dashboard": return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="1" /><rect x="13" y="3" width="8" height="5" rx="1" /><rect x="13" y="10" width="8" height="11" rx="1" /><rect x="3" y="13" width="8" height="8" rx="1" /></svg>;
    case "Employees": case "Employee accounts": return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20v-1.5a6.5 6.5 0 0 1 13 0V20M16 5.2a3.5 3.5 0 0 1 0 6.6M18 14a5 5 0 0 1 3.5 4.8V20" /></svg>;
    case "Employee activity": return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h4l3-8 4 16 3-8h4" /></svg>;
    case "Payroll": case "My payslips": return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18m-13 5h4" /></svg>;
    case "Initial passwords": return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2" /></svg>;
    case "Website Management": return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></svg>;
    case "Workforce": case "My attendance": return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
    case "Roles": return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 20 6v5c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6l8-3Z" /><path d="m9 12 2 2 4-4" /></svg>;
    case "My profile": return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></svg>;
    case "Holiday calendar": return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18m-13 4h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01" /></svg>;
    case "Leave requests": return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18m6-14H9a3 3 0 0 0 0 6h6a3 3 0 0 1 0 6H5" /></svg>;
    case "Support tickets": return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v12h-9l-5 4v-4H4z" /><path d="M8 9h8m-8 4h5" /></svg>;
    default: return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4zM8 9h8m-8 4h8" /></svg>;
  }
}
type PermissionGroup = { module: string; actions: string[] };
type Role = {
  key: string; name: string; description: string; category: string; scope: string;
  permissions: string[]; status: string; createdBy?: string; createdAt?: string | null;
};
type Credentials = { employeeId: string; email: string; roleName: string; password: string };
type Directory = {
  hasNext: boolean;
  employees: { employeeId: string; name: string; department: string; team: string; active: boolean }[];
};
type EmployeeRow = {
  employeeId: string; name: string; email: string; department: string; team: string;
  designation?: string; active: boolean; suspended?: boolean;
};
const accessActions = {
  suspend: { label: "Suspend", success: "Account suspended.", description: "This ends all sessions and blocks sign-in until you reactivate the account." },
  reactivate: { label: "Reactivate", success: "Account reactivated.", description: "This employee will be able to sign in again." },
  delete: { label: "Delete", success: "Account deleted from the directory.", description: "This permanently removes access and hides the account from the directory. Historical records are retained. The employee ID and email remain reserved." },
};
type AccessChange = { person: EmployeeRow; action: keyof typeof accessActions };

function AccessDialog({ change, cancel, confirm }: { change: AccessChange; cancel: () => void; confirm: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { person, action } = change;
  const { label, description } = accessActions[action];
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby="access-title" onCancel={cancel} className="access-dialog">
    <h2 id="access-title">{label} account?</h2>
    <p><strong>{person.name} · {person.employeeId}</strong><br />{person.email}</p>
    <p>{description}</p>
    <div className="actions">
      <button className="secondary" onClick={cancel}>Cancel</button>
      <button className={action === "delete" ? "secondary delete-confirm" : "primary"} onClick={confirm}>{label} account</button>
    </div>
  </dialog>;
}
type ReportingManagerOption = {
  employeeId: string; name: string; department: string; team: string;
};
type EmployeeDirectory = { rows: EmployeeRow[]; total: number; page: number; pageSize: number; hasNext: boolean };
type EmployeeDetails = {
  employee: Employee & {
    dateOfBirth?: string | null;
    roleKey: string; roleName: string; reportingManager?: string; joiningDate?: string;
    employmentType?: string; workMode?: string; personalEmail: string | null; mobile: string | null;
    emergencyContact: { name: string; phone: string } | null;
  };
  sections: { attendance: boolean; payroll: boolean; tickets: boolean; activity: boolean };
  attendance: {
    _id: string; businessDate: string; checkedInAt: string; checkedOutAt?: string;
    status: string; earlyExitReason?: string; totals: { elapsed: number; breaks: number; net: number };
  }[];
  payroll: { _id: string; month: string; gross: number; net: number; issuedAt?: string }[];
  tickets: {
    _id: string; title: string; description: string; category: string; status: string; createdAt: string;
    messages?: { body: string; createdAt: string }[];
  }[];
  activity: { _id: string; action: string; at: string; signedInAt?: string }[];
};
type AttendanceRoster = {
  date: string;
  asOf?: string;
  hasNext: boolean;
  employees: {
    employeeId: string; name: string; department: string; team: string; active: boolean;
    workforceRole?: string; attendanceStatus: "working" | "on-break" | "checked-out" | "not-checked-in";
    teamLeaderName?: string;
    checkedInAt?: string; checkedOutAt?: string;
    email?: string; designation?: string; shift?: Employee["shift"];
    breaks?: { category: string; startedAt: string; endedAt?: string | null }[];
    totals?: { elapsed: number; breaks: number; net: number };
  }[];
};
type TeamLeaderSummary = {
  date: string;
  teamLeaders: { employeeId: string; name: string; team: string; active: boolean; archived: boolean }[];
  assignments: {
    teamLeaderId: string | null; name: string; assigned: number;
    working: number; onBreak: number; checkedOut: number; notCheckedIn: number;
  }[];
};
const scopes: Record<string, string> = {
  self: "Self", team: "Assigned team", department: "Assigned department",
  project: "Assigned project", organization: "Entire organization",
};
const today = () => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
};
const attendanceLabels: Record<AttendanceRoster["employees"][number]["attendanceStatus"], string> = {
  working: "Working", "on-break": "On break", "checked-out": "Checked out", "not-checked-in": "Not checked in",
};
const formatTime = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata",
});
const formatDate = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });
const formatDuration = (milliseconds: number) => {
  const minutes = Math.floor(milliseconds / 60000);
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

function RoleCard({ role }: { role: Role }) {
  const groups = new Map<string, string[]>();
  for (const permission of role.permissions) {
    const separator = permission.indexOf(".");
    const module = separator < 0 ? "Other" : permission.slice(0, separator);
    const action = permission.slice(separator + 1);
    const actions = groups.get(module) ?? [];
    actions.push(action);
    groups.set(module, actions);
  }

  return <article className="role-card">
    <header className="role-card-header">
      <h3>{role.name}</h3>
      <span className="role-status" data-status={role.status}>{role.status}</span>
    </header>
    <dl className="role-card-meta">
      <div><dt>Category</dt><dd className="role-category">{role.category}</dd></div>
      <div><dt>Access scope</dt><dd>{scopes[role.scope] ?? role.scope}</dd></div>
      {role.createdBy && <div><dt>Created by</dt><dd>{role.createdBy}</dd></div>}
      {role.createdAt && <div><dt>Created</dt><dd>{new Date(role.createdAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</dd></div>}
    </dl>
    {groups.size > 0 ? <details className="role-permissions">
      <summary>{role.permissions.length} {role.permissions.length === 1 ? "permission" : "permissions"}</summary>
      <div className="role-permission-groups">
        {[...groups].map(([module, actions]) => <section className="role-permission-group" key={module}>
          <h4>{module}</h4>
          <ul className="permission-actions">
            {actions.map((action) => <li key={action}>{action}</li>)}
          </ul>
        </section>)}
      </div>
    </details> : <p className="muted">No permissions</p>}
  </article>;
}

const todayInIndia = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

function EmployeeDetailsPanel({ details, managers, canUpdate, busy, onSaveReportingManager, onSaveBirthDate }: {
  details: EmployeeDetails;
  managers: ReportingManagerOption[];
  canUpdate: boolean;
  busy: boolean;
  onSaveBirthDate?: (employeeId: string, dateOfBirth: string | null) => void;
  onSaveReportingManager: (employeeId: string, managerId: string) => void;
}) {
  const person = details.employee;
  const currentManager = managers.find((manager) => manager.employeeId === person.reportingManager);
  const [managerId, setManagerId] = useState(person.reportingManager ?? "");
  useEffect(() => setManagerId(person.reportingManager ?? ""), [person.employeeId, person.reportingManager]);
  return <section className="panel employee-details" aria-labelledby="employee-details-title">
    <div className="section-heading">
      <div><h2 id="employee-details-title">{person.name} · {person.employeeId}</h2>
        <p className="muted">{person.roleName} · {person.department} / {person.team}</p></div>
      <span className="role-status">{person.status}</span>
    </div>
    <div className="profile-grid">
      <section><h3>Personal and employment details</h3>
        <dl className="profile-details">
          <div><dt>Official email</dt><dd>{person.email}</dd></div>
          <div><dt>Personal email</dt><dd>{person.personalEmail || "—"}</dd></div>
          <div><dt>Mobile</dt><dd>{person.mobile || "—"}</dd></div>
          <div><dt>Emergency contact</dt><dd>{person.emergencyContact ? `${person.emergencyContact.name} · ${person.emergencyContact.phone}` : "—"}</dd></div>
          <div><dt>Designation</dt><dd>{person.designation || "—"}</dd></div>
          <div><dt>Reporting manager</dt><dd>{currentManager
            ? `${currentManager.name} · ${currentManager.employeeId}` : person.reportingManager || "Not assigned"}</dd></div>
          <div><dt>Joining date</dt><dd>{person.joiningDate || "—"}</dd></div>
          <div><dt>Employment type / work mode</dt><dd>{[person.employmentType, person.workMode].filter(Boolean).join(" · ") || "—"}</dd></div>
          <div><dt>Shift</dt><dd>{person.shift.name} · {person.shift.start}–{person.shift.end} IST</dd></div>
        </dl>
        {onSaveBirthDate && <form className="manager-assignment" onSubmit={event => {
          event.preventDefault();
          onSaveBirthDate(person.employeeId, String(new FormData(event.currentTarget).get("dateOfBirth") || "") || null);
        }}>
          <label>Date of birth<input type="date" name="dateOfBirth" max={todayInIndia()}
            defaultValue={person.dateOfBirth ?? ""} disabled={busy} /></label>
          <button className="secondary" disabled={busy}>Save date of birth</button>
        </form>}
        {canUpdate && <form className="manager-assignment" onSubmit={(event) => {
          event.preventDefault();
          onSaveReportingManager(person.employeeId, managerId);
        }}>
          <label>Change reporting manager<select value={managerId} disabled={busy}
            onChange={(event) => setManagerId(event.target.value)}>
            <option value="">No reporting manager</option>
            {managerId && !managers.some((manager) => manager.employeeId === managerId) &&
              <option value={managerId}>{managerId} (current)</option>}
            {managers.filter((manager) => manager.employeeId !== person.employeeId).map((manager) =>
              <option key={manager.employeeId} value={manager.employeeId}>
                {manager.employeeId} · {manager.name} · {manager.department} / {manager.team}
              </option>)}
          </select></label>
          <button className="secondary" disabled={busy || managerId === (person.reportingManager ?? "")}>Save manager</button>
        </form>}
      </section>
      {details.sections.attendance && <section>
        <h3>Attendance · latest 31 days</h3>
        {!details.attendance.length ? <p className="muted">No attendance records found.</p> :
          <div className="table-wrap"><table><thead><tr><th>Date</th><th>Status</th><th>Check in</th><th>Check out</th><th>Net time</th></tr></thead>
            <tbody>{details.attendance.map(row => <tr key={row._id}>
              <td>{formatDate.format(new Date(`${row.businessDate}T00:00:00Z`))}</td>
              <td>{row.status.replaceAll("-", " ")}</td>
              <td>{formatTime.format(new Date(row.checkedInAt))}</td>
              <td>{row.checkedOutAt ? formatTime.format(new Date(row.checkedOutAt)) : "—"}</td>
              <td>{formatDuration(row.totals.net)}</td>
            </tr>)}</tbody></table></div>}
      </section>}
    </div>
    {details.sections.payroll && <section>
      <h3>Payroll</h3>
      {!details.payroll.length ? <p className="muted">No payslips found.</p> :
        <div className="table-wrap"><table><thead><tr><th>Month</th><th>Gross</th><th>Net</th><th>Status</th></tr></thead>
          <tbody>{details.payroll.map(row => <tr key={row._id}>
            <td>{row.month}</td><td>₹{(row.gross / 100).toFixed(2)}</td><td>₹{(row.net / 100).toFixed(2)}</td>
            <td>{row.issuedAt ? "Issued" : "Draft"}</td>
          </tr>)}</tbody></table></div>}
    </section>}
    {details.sections.tickets && <section>
      <h3>Support tickets</h3>
      {!details.tickets.length ? <p className="muted">No support tickets found.</p> :
        <div className="requests-list">{details.tickets.map(ticket => <article className="role-card" key={ticket._id}>
          <header className="role-card-header"><h4>{ticket.title}</h4><span className="role-status">{ticket.status.replaceAll("-", " ")}</span></header>
          <p className="muted">{ticket.category} · {formatDate.format(new Date(ticket.createdAt))}</p>
          <p>{ticket.description}</p>
          {!!ticket.messages?.length && <div className="ticket-messages">{ticket.messages.map((entry, index) =>
            <p key={`${entry.createdAt}-${index}`}><span className="muted">{formatDate.format(new Date(entry.createdAt))} · </span>{entry.body}</p>)}</div>}
        </article>)}</div>}
    </section>}
    {details.sections.activity && <section>
      <h3>Account activity · latest 50 events</h3>
      {!details.activity.length ? <p className="muted">No activity records found.</p> :
        <div className="table-wrap"><table><thead><tr><th>Event</th><th>Date and time (IST)</th></tr></thead>
          <tbody>{details.activity.map(row => <tr key={row._id}><td>{row.action}</td>
            <td>{formatDate.format(new Date(row.at))} · {formatTime.format(new Date(row.at))}</td></tr>)}</tbody></table></div>}
    </section>}
  </section>;
}

function CommandPalette({ pages, canSearchEmployees, onClose, onSelectPage, onSelectEmployee }: {
  pages: Page[];
  canSearchEmployees: boolean;
  onClose: () => void;
  onSelectPage: (page: Page) => void;
  onSelectEmployee: (employee: EmployeeRow) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<EmployeeRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const search = query.trim();

  useEffect(() => {
    input.current?.focus();
  }, []);

  useEffect(() => {
    if (!canSearchEmployees || search.length < 2) {
      setResults([]);
      setLoading(false);
      setError("");
      return;
    }
    setResults([]);
    setError("");
    setLoading(true);
    let active = true;
    const timer = window.setTimeout(() => {
      setError("");
      void api<EmployeeDirectory>(`/employees?page=1&search=${encodeURIComponent(search)}`).then(data => {
        if (active) setResults(data.rows);
      }).catch(cause => {
        if (active) setError(message(cause));
      }).finally(() => {
        if (active) setLoading(false);
      });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [search, canSearchEmployees]);

  const commands = pages.filter(item => item.toLowerCase().includes(search.toLowerCase()));
  return <div className="command-backdrop" onMouseDown={event => {
    if (event.target === event.currentTarget) onClose();
  }}>
    <section className="command-palette" role="dialog" aria-modal="true" aria-labelledby="command-title"
      onKeyDown={event => {
        if (event.key === "Escape") onClose();
        if (event.key === "Tab") {
          const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
            "input:not([disabled]), button:not([disabled])",
          ));
          if (event.shiftKey && document.activeElement === focusable[0]) {
            event.preventDefault();
            focusable[focusable.length - 1]?.focus();
          } else if (!event.shiftKey && document.activeElement === focusable[focusable.length - 1]) {
            event.preventDefault();
            focusable[0]?.focus();
          }
        }
      }}>
      <h2 id="command-title">Search and navigate</h2>
      <label className="command-search">Search pages and employees
        <input ref={input} type="search" value={query} onChange={event => setQuery(event.target.value)}
          placeholder="Name, employee ID or page" />
      </label>
      <div className="command-results">
        {!!commands.length && <section aria-label="Pages">
          <h3>Pages</h3>
          {commands.map(item => <button key={item} onClick={() => onSelectPage(item)}>{item}</button>)}
        </section>}
        {canSearchEmployees && search.length >= 2 && <section aria-label="Employees">
          <h3>Employees</h3>
          {loading && <p role="status">Searching employees…</p>}
          {error && <p className="error" role="alert">{error}</p>}
          {!loading && !error && results.map(person => <button key={person.employeeId}
            onClick={() => onSelectEmployee(person)}>
            <strong>{person.name}</strong><span>{person.employeeId} · {person.department} / {person.team}</span>
          </button>)}
          {!loading && !error && !results.length && <p className="muted">No matching employees.</p>}
        </section>}
        {!commands.length && (!canSearchEmployees || search.length < 2) &&
          <p className="muted">Type at least two characters to search employees.</p>}
        {!commands.length && !canSearchEmployees && search.length >= 2 &&
          <p className="muted">No matching pages. Employee search is unavailable for your role.</p>}
      </div>
      <div className="command-hint"><span>Esc to close</span><span>Employee search waits until typing pauses</span></div>
      <button className="command-close" aria-label="Close search" onClick={onClose}>Close</button>
    </section>
  </div>;
}

function PermissionMatrix({ groups, selected, onChange }: {
  groups: PermissionGroup[];
  selected: Set<string>;
  onChange: (selected: Set<string>) => void;
}) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const visibleGroups = groups.filter(({ module, actions }) =>
    module.includes(query) || actions.some((action) => action.includes(query)));
  const total = groups.reduce((sum, group) => sum + group.actions.length, 0);

  function update(keys: string[], checked: boolean) {
    const next = new Set(selected);
    for (const key of keys) {
      if (checked) next.add(key);
      else next.delete(key);
    }
    onChange(next);
  }

  return <fieldset className="permission-matrix">
    <legend>Permission matrix</legend>
    <div className="permission-toolbar">
      <label>Filter permissions
        <input type="search" value={search} onChange={(event) => setSearch(event.target.value)}
          placeholder="Search modules or actions" />
      </label>
      <div className="permission-summary">
        <span className="muted" role="status">{selected.size} of {total} selected</span>
        <button type="button" className="ghost" disabled={!selected.size} onClick={() => onChange(new Set())}>Clear all</button>
      </div>
    </div>
    {groups.length > 0 && visibleGroups.length === 0 && <p className="muted">No modules match your search.</p>}
    <div className="permission-modules">
      {visibleGroups.map(({ module, actions }) => {
        const keys = actions.map((action) => `${module}.${action}`);
        const count = keys.filter((key) => selected.has(key)).length;
        const allSelected = count === keys.length;
        return <fieldset className="permission-module" key={module}>
          <legend>{module}</legend>
          <div className="permission-module-controls">
            <button type="button" className="permission-module-toggle" aria-label={`${allSelected ? "Clear" : "Select all"} ${module} permissions`}
              onClick={() => update(keys, !allSelected)}>{allSelected ? "Clear module" : "Select module"}</button>
            <div className="permission-actions">
              {actions.map((action, index) => <label className="permission-option" key={action}>
                <input type="checkbox" checked={selected.has(keys[index])}
                  onChange={(event) => update([keys[index]], event.target.checked)} />
                {action}
              </label>)}
            </div>
          </div>
        </fieldset>;
      })}
    </div>
  </fieldset>;
}

export function Management({ employee, onLogout, onProfileUpdate, onPersonal, attendance }: {
  attendance: ReactNode;
  onPersonal: () => void;
  employee: Employee;
  onLogout: () => void;
  onProfileUpdate: (employee: Employee) => void;
}) {
  const exit = useEarlyExit();
  const isSuperAdmin = employee.role === "super-admin";
  const isHRTools = isSuperAdmin || employee.roleKey === "hr";
  const canUsePayroll = isSuperAdmin || ["payroll.view", "payroll.prepare", "payroll.structure.manage",
    "payroll.settings", "payroll.approve", "payroll.pay", "payroll.publish", "payroll.correct",
    "payroll.audit", "payroll.overtime.manage", "payroll.export"].some(permission => can(employee, permission));
  const canViewEmployees = isSuperAdmin || can(employee, "employee.view");
  const canViewWorkforce = isSuperAdmin || employee.permissions?.includes("attendance.view");
  const canManageRoles = employee.permissions?.includes("role.manage") ?? isSuperAdmin;
  const isTL = employee.roleKey === "team-leader";
  const isRM = employee.roleKey === "rm";
  const isAgentManager = isTL || isRM;
  const canProvision = isSuperAdmin || (isTL && can(employee, "employee.create")) || (employee.scope === "organization" &&
    can(employee, "employee.create") && can(employee, "employee.assign"));
  const pages: Page[] = [
    ...(canViewEmployees ? ["Employees" as const] : []),
    ...(canViewWorkforce ? ["Dashboard" as const] : []),
    ...(isSuperAdmin && import.meta.env.VITE_COMPANY_WORKSPACES === "true" ? ["Companies" as const] : []),
    ...(canViewWorkforce ? ["Workforce" as const] : []),
    ...(canProvision && !isSuperAdmin ? ["Employee accounts" as const] : []),
    ...(isHRTools ? ["Employee activity" as const, "Holiday calendar" as const] : []),
    ...(canUsePayroll ? ["Payroll" as const] : []),
    ...(!isSuperAdmin ? ["My payslips" as const] : []),
    ...(isSuperAdmin ? ["Initial passwords" as const] : []),
    ...(canManageRoles ? ["Roles" as const] : []),
    ...((can(employee, "leave.create") || can(employee, "leave.view")) ? ["Leave requests" as const] : []),
    ...(!isTL && (can(employee, "ticket.create") || can(employee, "ticket.view")) ? ["Support tickets" as const] : []),
    ...(isSuperAdmin || (employee.scope === "organization" && employee.permissions?.includes("website.manage")) ? ["Website Management" as const] : []),
    "My profile",
  ];
  const [page, setPage] = useState<Page>(pages[0]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [rosterPage, setRosterPage] = useState(1);
  const [employeeDirectory, setEmployeeDirectory] = useState<EmployeeDirectory | null>(null);
  const [accessChange, setAccessChange] = useState<AccessChange | null>(null);
  const [employeePage, setEmployeePage] = useState(1);
  const [reportingManagers, setReportingManagers] = useState<ReportingManagerOption[]>([]);
  const [directorySearch, setDirectorySearch] = useState("");
  const [directoryDepartment, setDirectoryDepartment] = useState("");
  const [directoryTeam, setDirectoryTeam] = useState("");
  const [directoryStatus, setDirectoryStatus] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [appliedDirectoryDepartment, setAppliedDirectoryDepartment] = useState("");
  const [appliedDirectoryTeam, setAppliedDirectoryTeam] = useState("");
  const [appliedDirectoryStatus, setAppliedDirectoryStatus] = useState("");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState("");
  const [employeeDetails, setEmployeeDetails] = useState<EmployeeDetails | null>(null);
  const [revision, setRevision] = useState(0);
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [permissionGroups, setPermissionGroups] = useState<PermissionGroup[]>([]);
  const [selectedPermissions, setSelectedPermissions] = useState<Set<string>>(() => new Set());
  const [roleFormVersion, setRoleFormVersion] = useState(0);
  const [roleCategory, setRoleCategory] = useState("management");
  const [roster, setRoster] = useState<AttendanceRoster | null>(null);
  const [teamLeaderSummary, setTeamLeaderSummary] = useState<TeamLeaderSummary | null>(null);
  const [filterDate, setFilterDate] = useState(today);
  const [filterStatus, setFilterStatus] = useState("");
  const [filterDepartment, setFilterDepartment] = useState("");
  const [filterTeam, setFilterTeam] = useState("");
  const [filterTeamLeader, setFilterTeamLeader] = useState("");
  const [filterEmployeeId, setFilterEmployeeId] = useState("");
  const [filterAttendanceSearch, setFilterAttendanceSearch] = useState("");
  const [appliedDate, setAppliedDate] = useState(today);
  const [appliedStatus, setAppliedStatus] = useState("");
  const [appliedDepartment, setAppliedDepartment] = useState("");
  const [appliedTeam, setAppliedTeam] = useState("");
  const [appliedTeamLeader, setAppliedTeamLeader] = useState("");
  const [appliedEmployeeId, setAppliedEmployeeId] = useState("");
  const [appliedAttendanceSearch, setAppliedAttendanceSearch] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [accountRole, setAccountRole] = useState("");
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const clearCredentials = useCallback(() => setCredentials(null), []);

  useEffect(() => {
    function openPalette(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(true);
      }
    }
    window.addEventListener("keydown", openPalette);
    return () => window.removeEventListener("keydown", openPalette);
  }, []);

  useEffect(() => {
    let active = true;
    function fail(cause: unknown) {
      if (!active) return;
      if (cause instanceof ApiError && cause.status === 401) onLogout();
      else setError(message(cause));
    }
    if (page === "Employees") {
      const query = new URLSearchParams({ page: String(employeePage) });
      if (appliedSearch) query.set("search", appliedSearch);
      if (appliedDirectoryDepartment) query.set("department", appliedDirectoryDepartment);
      if (appliedDirectoryTeam) query.set("team", appliedDirectoryTeam);
      if (appliedDirectoryStatus) query.set("status", appliedDirectoryStatus);
      setEmployeeDirectory(null);
      void api<EmployeeDirectory>(`/employees?${query.toString()}`).then(data => {
        if (active) setEmployeeDirectory(data);
      }).catch(fail);
      if (selectedEmployeeId) {
        setEmployeeDetails(null);
        void api<EmployeeDetails>(`/employees/${encodeURIComponent(selectedEmployeeId)}/details`).then(data => {
          if (active) setEmployeeDetails(data);
        }).catch(fail);
      } else {
        setEmployeeDetails(null);
      }
    } else if (page === "Workforce" && isSuperAdmin) {
      setDirectory(null);
      void api<Directory>(`/management/workforce?page=${rosterPage}`).then(data => {
        if (active) setDirectory(data);
      }).catch(fail);
    } else if (page === "Workforce") {
      const query = new URLSearchParams({ page: String(rosterPage), date: appliedDate });
      if (appliedStatus) query.set("status", appliedStatus);
      if (appliedDepartment) query.set("department", appliedDepartment);
      if (appliedTeam) query.set("team", appliedTeam);
      if (appliedTeamLeader) query.set("teamLeader", appliedTeamLeader);
      if (appliedEmployeeId) query.set("employeeId", appliedEmployeeId);
      if (appliedAttendanceSearch) query.set("search", appliedAttendanceSearch);
      void api<AttendanceRoster>(`/management/attendance?${query.toString()}`).then((data) => {
        if (active) setRoster(data);
      }).catch(fail);
      if (isRM) {
        setTeamLeaderSummary(null);
        void api<TeamLeaderSummary>(`/management/attendance/team-leaders?date=${encodeURIComponent(appliedDate)}`)
          .then(data => { if (active) setTeamLeaderSummary(data); })
          .catch(fail);
      }
    }
    if (page === "Employee accounts" && canProvision && !isTL) {
      void api<Role[]>("/admin/account-roles").then(data => {
        if (active) setRoles(data);
      }).catch(fail);
    }
    if (canManageRoles && page === "Roles") {
      void Promise.all([
        api<Role[]>("/admin/roles"),
        api<PermissionGroup[]>("/admin/permissions"),
      ]).then(([roleData, permissions]) => {
        if (!active) return;
        setRoles(roleData);
        setPermissionGroups(permissions);
      }).catch(fail);
    }
    return () => { active = false; };
  }, [page, isSuperAdmin, isTL, isRM, canProvision, canManageRoles, appliedDate, appliedStatus, appliedDepartment, appliedTeam,
    appliedTeamLeader, appliedEmployeeId, rosterPage,
    employeePage, appliedSearch, appliedDirectoryDepartment, appliedDirectoryTeam, appliedDirectoryStatus, selectedEmployeeId,
    appliedAttendanceSearch, revision, onLogout]);

  useEffect(() => {
    if (page !== "Workforce" || !isAgentManager || appliedDate !== today()) return;
    const timer = window.setInterval(() => setRevision(value => value + 1), 30000);
    return () => window.clearInterval(timer);
  }, [page, isAgentManager, appliedDate]);

  useEffect(() => {
    if (page !== "Employees" && (page !== "Employee accounts" || isTL)) {
      setReportingManagers([]);
      return;
    }
    let active = true;
    void api<ReportingManagerOption[]>("/employees/reporting-managers").then((managers) => {
      if (active) setReportingManagers(managers);
    }).catch((cause: unknown) => {
      if (!active) return;
      if (cause instanceof ApiError && cause.status === 401) onLogout();
      else setError(message(cause));
    });
    return () => { active = false; };
  }, [page, isTL, revision, onLogout]);

  async function submit<T>(
    path: string, body: object, method: string, success: string, form?: HTMLFormElement, afterSuccess?: (result: T) => void,
  ) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { token } = await api<{ token: string }>("/auth/csrf-token");
      const result = await api<T>(path, body, token, method);
      form?.reset();
      setNotice(success);
      setRevision((value) => value + 1);
      afterSuccess?.(result);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onLogout();
      else if (!exit.handleExitError(cause, { path, send: reason => void submit(path, { reason }, method, success, form, afterSuccess) })) {
        setError(message(cause));
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function createRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const body = {
      name: data.get("name"),
      description: data.get("description"),
      category: data.get("category"),
      scope: data.get("category") === "agent" ? "self" : data.get("scope"),
      permissions: [...selectedPermissions],
    };
    void submit<Role>("/admin/roles", body, "POST", "Role created.", form, (role) => {
      setSelectedPermissions(new Set());
      setRoleFormVersion((version) => version + 1);
      setRoleCategory("management");
      setRoles((current) => [...(current ?? []), role]);
      setAccountRole(role.key);
    });
  }

  function assignRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const employeeId = encodeURIComponent(String(data.get("employeeId")).trim());
    void submit(`/admin/employees/${employeeId}/role`, { roleKey: data.get("roleKey") }, "PUT", "Role assigned.", form);
  }

  function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const body = {
      employeeId: data.get("employeeId"),
      name: data.get("name"),
      email: data.get("email"),
      department: data.get("department"),
      team: data.get("team"),
      dateOfBirth: data.get("dateOfBirth") || undefined,
      reportingManager: isTL ? employee.employeeId : data.get("reportingManager") || null,
      roleKey: isTL ? "calling-agent" : accountRole,
      shift: { name: data.get("shiftName"), start: data.get("shiftStart"), end: data.get("shiftEnd") },
    };
    void submit<Credentials>("/admin/employees", body, "POST", "Employee account created.", form, setCredentials);
  }

  function selectPage(item: Page) {
    setPage(item);
    setAccountRole("");
    if (page !== item) setRoles(null);
    setError("");
    setNotice("");
    if (page !== item) {
      setCredentials(null);
      setSelectedEmployeeId("");
      setEmployeeDetails(null);
    }
    setPaletteOpen(false);
  }

  function selectEmployee(person: EmployeeRow) {
    setPage("Employees");
    setEmployeePage(1);
    setDirectorySearch(person.employeeId);
    setAppliedSearch(person.employeeId);
    setAppliedDirectoryDepartment("");
    setAppliedDirectoryTeam("");
    setAppliedDirectoryStatus("");
    setSelectedEmployeeId(person.employeeId);
    setEmployeeDetails(null);
    setError("");
    setNotice("");
    setPaletteOpen(false);
  }

  return <div className={`workspace${sidebarCollapsed ? " sidebar-collapsed" : ""}`}>
    {exit.dialog}
    {isSuperAdmin && accessChange && <AccessDialog change={accessChange} cancel={() => setAccessChange(null)}
      confirm={() => {
        const { person, action } = accessChange;
        setAccessChange(null);
        void submit("/admin/employees/" + encodeURIComponent(person.employeeId) + "/access",
          { action }, "POST", accessActions[action].success, undefined, () => {
            if (action === "delete" && selectedEmployeeId === person.employeeId) {
              setSelectedEmployeeId("");
              setEmployeeDetails(null);
            }
            if (employeeDirectory?.rows.length === 1 && (action === "delete" || appliedDirectoryStatus)) {
              setEmployeePage(value => Math.max(1, value - 1));
            }
          });
      }} />}
    <aside className="sidebar">
      <div className="brand"><img src={`${import.meta.env.BASE_URL}NEST_India_Logo.svg`} width={1454} height={465} alt="NEST India" /></div>
      <button className="sidebar-toggle" aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
        aria-expanded={!sidebarCollapsed} aria-controls="management-navigation"
        onClick={() => setSidebarCollapsed(value => !value)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={sidebarCollapsed ? "m9 18 6-6-6-6" : "m15 18-6-6 6-6"} /></svg>
      </button>
      <nav id="management-navigation" aria-label="Management navigation">
        {!isSuperAdmin && <button disabled={busy} title={sidebarCollapsed ? "My attendance" : undefined}
          aria-label="My attendance" onClick={onPersonal}>
          <NavigationIcon page="My attendance" /><span className="nav-label">My attendance</span>
        </button>}
        {pages.map((item) =>
          <button key={item} data-aegis-page={item} className={page === item ? "selected" : ""} aria-current={page === item ? "page" : undefined}
            disabled={busy} title={sidebarCollapsed ? item : undefined}
            aria-label={item} onClick={() => selectPage(item)}>
            <NavigationIcon page={item} /><span className="nav-label">{item}</span>
          </button>)}</nav>
      <div className="sidebar-foot"><span className="avatar" aria-hidden="true">{employee.name.trim().slice(0, 1)}</span>
        <div><strong>{employee.name}</strong><small>{employee.roleName ?? (isSuperAdmin ? "Super Admin" : employee.roleKey)}</small></div></div>
    </aside>
    <div className="content">
      <header className="topbar">
        <div className="workspace-path">{page === "Dashboard" ? <><h1>Dashboard</h1><span>›</span> Real-time overview</> : page}</div>
        <button className="ghost command-open" disabled={busy} onClick={() => setPaletteOpen(true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5" /></svg>
          <span>Search pages or employees</span><kbd>Ctrl K</kbd>
        </button>
        {page === "Dashboard" && <button className="ghost report-link" onClick={() => {
          document.getElementById("report-tools")?.focus({ preventScroll: true });
          document.getElementById("report-tools")?.scrollIntoView({ block: "start" });
        }}>Filters &amp; export</button>}
        {canProvision && (page === "Dashboard" || page === "Employees") && <button className="primary add-person" onClick={() => {
          selectPage(isSuperAdmin ? "Roles" : "Employee accounts");
          requestAnimationFrame(() => document.getElementById("create-account")?.scrollIntoView({ block: "start" }));
        }}>＋ Add employee</button>}
        <button className="ghost" disabled={busy} onClick={() => void submit("/auth/logout", {}, "POST", "", undefined, onLogout)}>Sign out</button>
      </header>
      <main className="main">
        {page === pages[0] && page !== "Dashboard" && <Christmas />}
        {page !== "Dashboard" && <div className="page-title"><h1>{page}</h1></div>}
        {error && <p className="error" role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {!isSuperAdmin && page === "Workforce" && <div style={{ marginBottom: "1rem" }}>{attendance}</div>}
        {page === "Dashboard" && canViewWorkforce && <><Dashboard /><Christmas /></>}
        {page === "Companies" && isSuperAdmin && <PlatformOverview />}
        {page === "Holiday calendar" && isHRTools && <HolidayCalendar editable={!isSuperAdmin && employee.roleKey === "hr"} />}
        {page === "Employee activity" && isHRTools && <ActivityReport />}
        {page === "Payroll" && canUsePayroll && <Payroll employee={employee} />}
        {page === "My payslips" && <MyPayslips />}
        {page === "Initial passwords" && isSuperAdmin && <InitialPasswords />}
        {page === "Website Management" && <Website />}
        {page === "Employees" && canViewEmployees && <section className="panel employee-directory">
          <div className="section-heading"><div><h2>Employee directory</h2>
            <p className="muted">Search and filter people in your assigned access scope.</p></div>
            <button className="secondary" onClick={() => setRevision(value => value + 1)}>Refresh</button></div>
          <form className="profile-grid" onSubmit={(event) => {
            event.preventDefault();
            setEmployeePage(1);
            setAppliedSearch(directorySearch.trim());
            setAppliedDirectoryDepartment(directoryDepartment.trim());
            setAppliedDirectoryTeam(directoryTeam.trim());
            setAppliedDirectoryStatus(directoryStatus);
            setSelectedEmployeeId("");
          }}>
            <label>Search employees<div className="directory-search-field">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5" /></svg>
              <input type="search" maxLength={120} value={directorySearch}
                placeholder="ID, name, email or designation" onChange={event => setDirectorySearch(event.target.value)} />
            </div></label>
            <label>Department<input maxLength={120} value={directoryDepartment}
              onChange={event => setDirectoryDepartment(event.target.value)} /></label>
            <label>Team<input maxLength={120} value={directoryTeam}
              onChange={event => setDirectoryTeam(event.target.value)} /></label>
            <label>Account status<select value={directoryStatus} onChange={event => setDirectoryStatus(event.target.value)}>
              <option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option>
            </select></label>
            <div className="actions">
              <button className="primary">Apply filters</button>
              <button type="button" className="ghost" onClick={() => {
                setDirectorySearch(""); setDirectoryDepartment(""); setDirectoryTeam(""); setDirectoryStatus("");
                setAppliedSearch(""); setAppliedDirectoryDepartment(""); setAppliedDirectoryTeam(""); setAppliedDirectoryStatus("");
                setEmployeePage(1); setSelectedEmployeeId("");
              }}>Clear filters</button>
            </div>
          </form>
          {!employeeDirectory && !error && <p className="muted">Loading employees…</p>}
          {employeeDirectory && <>
            <p className="muted">{employeeDirectory.total} employee{employeeDirectory.total === 1 ? "" : "s"} found.</p>
            {employeeDirectory.rows.length ? <div className="table-wrap"><table>
              <thead><tr><th>Employee</th><th>Department</th><th>Team</th><th>Designation</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>{employeeDirectory.rows.map(row => <tr key={row.employeeId}>
                <td>{row.name} · {row.employeeId}<div className="muted">{row.email}</div></td>
                <td>{row.department}</td><td>{row.team}</td><td>{row.designation || "—"}</td>
                <td><span className={"status " + (row.suspended ? "on-break" : row.active ? "working" : "")}>
                  {row.suspended ? "Suspended" : row.active ? "Active" : "Inactive"}</span></td>
                <td><div className="account-actions"><button className="ghost" onClick={() => { setError(""); setSelectedEmployeeId(row.employeeId); }}>
                  {selectedEmployeeId === row.employeeId ? "Refresh details" : "View details"}
                </button>
                {isSuperAdmin && row.employeeId !== employee.employeeId && <>
                  {(row.active || row.suspended) && <button disabled={busy} className="ghost"
                    onClick={() => setAccessChange({ person: row, action: row.suspended ? "reactivate" : "suspend" })}>
                    {row.suspended ? "Reactivate" : "Suspend"}</button>}
                  <button disabled={busy} className="ghost delete-account"
                    onClick={() => setAccessChange({ person: row, action: "delete" })}>Delete</button>
                </>}
                </div></td>
              </tr>)}</tbody>
            </table></div> : <p className="muted">No employees match these filters.</p>}
            <div className="actions">
              <button className="secondary" disabled={employeePage === 1} onClick={() => setEmployeePage(employeePage - 1)}>Previous</button>
              <span className="muted">Page {employeeDirectory.page}</span>
              <button className="secondary" disabled={!employeeDirectory.hasNext}
                onClick={() => setEmployeePage(employeePage + 1)}>Next</button>
            </div>
          </>}
          {selectedEmployeeId && !employeeDetails && !error && <p className="muted">Loading employee details…</p>}
          {employeeDetails && <EmployeeDetailsPanel details={employeeDetails} managers={reportingManagers}
            canUpdate={isSuperAdmin || can(employee, "employee.update")} busy={busy}
            onSaveBirthDate={canProvision ? (employeeId, dateOfBirth) => void submit(
              "/employees/" + encodeURIComponent(employeeId) + "/date-of-birth",
              { dateOfBirth }, "PUT", "Date of birth updated.",
            ) : undefined}
            onSaveReportingManager={(employeeId, managerId) => void submit(
              `/employees/${encodeURIComponent(employeeId)}`,
              { reportingManager: managerId || null }, "PUT", "Reporting manager updated.",
            )} />}
        </section>}
        {page === "Workforce" && isSuperAdmin && <section className="panel">
          <div className="section-heading"><h2>Employee directory</h2>
            <button className="secondary" onClick={() => setRevision(value => value + 1)}>Refresh</button></div>
          {directory && <>
            <div className="table-wrap"><table>
              <thead><tr><th>Employee</th><th>Department</th><th>Team</th><th>Account status</th></tr></thead>
              <tbody>{directory.employees.map(row => <tr key={row.employeeId}>
                <td>{row.name} · {row.employeeId}</td><td>{row.department}</td><td>{row.team}</td>
                <td>{row.active ? "Active" : "Inactive"}</td>
              </tr>)}</tbody>
            </table></div>
            {!directory.employees.length && <p className="muted">No employees found.</p>}
            <div className="actions">
              <button className="secondary" disabled={rosterPage === 1} onClick={() => setRosterPage(rosterPage - 1)}>Previous</button>
              <button className="secondary" disabled={!directory.hasNext} onClick={() => setRosterPage(rosterPage + 1)}>Next</button>
            </div>
          </>}
        </section>}
        {page === "Workforce" && !isSuperAdmin && <section className="panel">
          <div className="section-heading"><h2>{isAgentManager ? "Agent attendance for my team" : "Organization attendance"}</h2>
            <button className="secondary" onClick={() => setRevision((value) => value + 1)}>Refresh</button></div>
          {isRM && <section className="panel" aria-label="Team Leader assignment summary" style={{ marginBlock: "1rem" }}>
            <div className="section-heading"><h3>Agent assignments by Team Leader</h3>
              <span className="muted">Attendance status for {teamLeaderSummary?.date ?? appliedDate}</span></div>
            {!teamLeaderSummary ? <p role="status" className="muted">Loading Team Leader assignments...</p>
              : !teamLeaderSummary.assignments.length ? <p className="muted">No agent assignments found in your reporting scope.</p>
                : <div className="table-wrap"><table>
                  <thead><tr><th>Team Leader</th><th>Assigned agents</th><th>Working</th><th>On break</th>
                    <th>Checked out</th><th>Not checked in</th></tr></thead>
                  <tbody>{teamLeaderSummary.assignments.map((row, index) => <tr key={row.teamLeaderId ?? row.name + index}>
                    <td>{row.name}</td><td>{row.assigned}</td><td>{row.working}</td><td>{row.onBreak}</td>
                    <td>{row.checkedOut}</td><td>{row.notCheckedIn}</td>
                  </tr>)}</tbody>
                </table></div>}
          </section>}
          <div className="profile-grid" style={{ marginBlock: "1rem" }}>
            <label>Business date<input type="date" value={filterDate} onChange={(event) => setFilterDate(event.target.value)} /></label>
            <label>Attendance status<select value={filterStatus} onChange={(event) => setFilterStatus(event.target.value)}>
              <option value="">All statuses</option>
              {Object.entries(attendanceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            <label>Department<input value={filterDepartment} onChange={(event) => setFilterDepartment(event.target.value)} maxLength={120} /></label>
            <label>Team<input value={filterTeam} onChange={(event) => setFilterTeam(event.target.value)} maxLength={120} /></label>
            {isRM && <label>Team Leader<select value={filterTeamLeader} onChange={event => setFilterTeamLeader(event.target.value)}>
              <option value="">All Team Leaders</option>
              {teamLeaderSummary?.teamLeaders.map(leader => <option key={leader.employeeId} value={leader.employeeId}>
                {leader.name} · {leader.employeeId}{leader.archived ? " (Archived)" : !leader.active ? " (Inactive)" : ""}
              </option>)}
            </select></label>}
            <label>Employee ID<input value={filterEmployeeId} onChange={(event) => setFilterEmployeeId(event.target.value)} maxLength={80} /></label>
            <label>Search employee<input type="search" value={filterAttendanceSearch} maxLength={120}
              placeholder="Name, ID or email" onChange={(event) => setFilterAttendanceSearch(event.target.value)} /></label>
            <button className="secondary" onClick={() => {
              setRosterPage(1);
              setAppliedDate(filterDate);
              setAppliedStatus(filterStatus);
              setAppliedDepartment(filterDepartment);
              setAppliedTeam(filterTeam);
              setAppliedTeamLeader(filterTeamLeader);
              setAppliedEmployeeId(filterEmployeeId);
              setAppliedAttendanceSearch(filterAttendanceSearch.trim());
            }}>Apply filters</button>
          </div>
          {roster && <><p className="muted">Attendance for {roster.date} · times shown in Asia/Kolkata
            {roster.asOf && ` · Live status updated ${formatTime.format(new Date(roster.asOf))}`}</p>
            <div className="table-wrap"><table>
              <thead><tr><th>Employee</th><th>Department</th><th>Team</th>{isRM && <th>Team Leader</th>}{isAgentManager && <th>Shift (IST)</th>}
                <th>Status</th><th>Check in</th><th>Check out</th><th>Net time</th><th>Break time</th><th>Break activity</th>
                {canViewEmployees && <th>Details</th>}</tr></thead>
              <tbody>{roster.employees.map((row) => <tr key={row.employeeId}>
                <td>{row.name} &middot; {row.employeeId}
                  {isAgentManager && <div className="muted">{row.designation || "Agent"} &middot; {row.email}</div>}
                </td><td>{row.department}</td><td>{row.team}</td>{isRM && <td>{row.teamLeaderName ?? "Unassigned / other manager"}</td>}
                {isAgentManager && <td>{row.shift && <>{row.shift.name}<br />{row.shift.start} &ndash; {row.shift.end}</>}</td>}
                <td>{!row.active ? "Inactive" : attendanceLabels[row.attendanceStatus]}</td>
                <td>{row.checkedInAt ? formatTime.format(new Date(row.checkedInAt)) : "—"}</td>
                <td>{row.checkedOutAt ? formatTime.format(new Date(row.checkedOutAt)) : "—"}</td>
                <td>{row.totals ? formatDuration(row.totals.net) : "—"}</td>
                <td>{row.totals ? formatDuration(row.totals.breaks) : "—"}</td>
                <td>{row.breaks?.length ? row.breaks.map((entry, index) =>
                  <div key={`${entry.startedAt}-${index}`}>{entry.category} · {formatTime.format(new Date(entry.startedAt))}
                    {entry.endedAt ? `–${formatTime.format(new Date(entry.endedAt))}` : " · In progress"}</div>) : "—"}</td>
                {canViewEmployees && <td><button className="secondary" onClick={() => {
                  setError("");
                  setSelectedEmployeeId(row.employeeId);
                  setPage("Employees");
                }}>View details</button></td>}
              </tr>)}</tbody>
            </table></div>
            {roster.employees.length === 0 && <p className="muted">No employees found for these filters.</p>}
            {isRM && roster.employees.length === 0 && <p className="muted">
              Check that agents are assigned to this RM or to a Team Leader assigned to this RM, and that the filters match.
            </p>}
            <div className="actions">
              <button className="secondary" disabled={rosterPage === 1} onClick={() => setRosterPage(rosterPage - 1)}>Previous</button>
              <button className="secondary" disabled={!roster.hasNext} onClick={() => setRosterPage(rosterPage + 1)}>Next</button>
            </div></>}
        </section>}
        {((page === "Roles" && canManageRoles) || (page === "Employee accounts" && canProvision)) && <>
          {page === "Roles" &&
          <section className="panel">
            <h2>Role directory</h2>
            {roles === null
              ? <p className="muted">{error ? "Roles could not be loaded." : "Loading roles…"}</p>
              : roles.length > 0
                ? <div className="role-directory">{roles.map((role) => <RoleCard key={role.key} role={role} />)}</div>
                : <p className="muted">No roles found.</p>}
          </section>
          }
          {(isSuperAdmin || page === "Employee accounts") && <div className="overview-grid role-management">
            {isSuperAdmin && <>
            <section className="panel profile role-editor"><form onSubmit={createRole}>
              <h2>Create role</h2>
              <div className="role-fields">
                <label>Role name<input name="name" required maxLength={80} /></label>
                <label>Description<input name="description" maxLength={400} /></label>
                <label>Employee category<select name="category" value={roleCategory} onChange={(event) => setRoleCategory(event.target.value)}>
                  <option value="management">Management</option><option value="agent">Agent</option>
                </select></label>
                <label>Access scope<select key={roleCategory} name="scope" disabled={roleCategory === "agent"}>
                  {Object.entries(scopes).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                </select></label>
              </div>
              {permissionGroups.length > 0
                ? <PermissionMatrix key={roleFormVersion} groups={permissionGroups} selected={selectedPermissions} onChange={setSelectedPermissions} />
                : <p className="muted">{error ? "Permissions could not be loaded." : "Loading permissions…"}</p>}
              <button className="primary" disabled={busy || !permissionGroups.length}>Create role</button>
            </form></section>
            <section className="panel profile"><form onSubmit={assignRole}>
              <h2>Assign role</h2>
              <p className="muted">Use the ID of an existing employee. They keep their current password.</p>
              <label>Employee ID<input name="employeeId" required maxLength={80} /></label>
              <label>Role<select name="roleKey" required><option value="">Choose a role</option>{roles?.filter((role) => role.key !== "super-admin")
                .map((role) => <option key={role.key} value={role.key}>{role.name}</option>)}</select></label>
              <button className="primary" disabled={busy}>Assign role</button>
            </form></section>
            </>}
            <section className="panel profile" id="create-account"><form onSubmit={createAccount}>
              <h2>{isTL ? "Create agent account" : "Create employee account"}</h2>
              {isTL ? <label>Employee role<input readOnly value="Calling Agent" /></label> :
              <label><span id="employee-role-label">Employee role</span>
                <select aria-labelledby="employee-role-label" required value={accountRole} onChange={(event) => setAccountRole(event.target.value)}>
                <option value="">Choose a role</option>
                {(["agent", "management"] as const).map((category) =>
                  <optgroup key={category} label={category === "agent" ? "Agent roles" : "Management roles"}>
                    {roles?.filter((role) => role.category === category && role.status === "active" && role.key !== "super-admin")
                      .map((role) => <option key={role.key} value={role.key}>{role.name}</option>)}
                  </optgroup>)}
              </select></label>
              }
              <label>New employee ID<input name="employeeId" placeholder={isTL ? "NEST-AGT-0002" : "NEST-MGT-0002"} required maxLength={80} /></label>
              <label>Full name<input name="name" required maxLength={120} /></label>
              <label>Official email<input name="email" type="email" required maxLength={254} /></label>
              <label>Date of birth<input name="dateOfBirth" type="date" max={todayInIndia()} /></label>
              <label>Department<input name="department" required maxLength={120} placeholder="Enter department" /></label>
              <label>Team<input name="team" required maxLength={120} readOnly={isTL} defaultValue={isTL ? employee.team : undefined} /></label>
              <label>Reporting manager{isTL ? <input readOnly value={employee.name + " (" + employee.employeeId + ")"} /> :
              <select name="reportingManager" defaultValue="">
                <option value="">No manager assigned</option>
                {reportingManagers.map((manager) => <option key={manager.employeeId} value={manager.employeeId}>
                  {manager.employeeId} · {manager.name} · {manager.department} / {manager.team}
                </option>)}
              </select>}</label>
              <label>Shift name<input name="shiftName" required maxLength={120} defaultValue="General shift" /></label>
              <label>Shift start (IST)<input name="shiftStart" type="time" required defaultValue="09:00" /></label>
              <label>Shift end (IST)<input name="shiftEnd" type="time" required defaultValue="18:00" /></label>
              <button className="primary" disabled={busy || !!credentials}>Create account and issue credentials</button>
            </form></section>
            {credentials && <section className="panel profile" aria-live="polite">
              <h2>New sign-in credentials</h2>
              <p>Share these details privately with the employee. Ask them to change their initial password after signing in.</p>
              <dl>
                <dt>Role</dt><dd>{credentials.roleName}</dd>
                <dt>Employee ID</dt><dd>{credentials.employeeId}</dd>
                <dt>Email</dt><dd>{credentials.email}</dd>
              </dl>
              {isSuperAdmin && <p>Use Initial passwords to view this again until the employee changes it.</p>}
              <PasswordDisplay credentials={credentials} monitor={isSuperAdmin} hide={clearCredentials} />
            </section>}
          </div>}
        </>}
        {(page === "Leave requests" || page === "Support tickets") && <Requests key={page} page={page} employee={employee} />}
        {page === "My profile" && <EmployeeProfile employee={employee} accountBusy={busy} onUpdate={onProfileUpdate}
          onUnauthenticated={onLogout}
          onSignOutAll={() => void submit("/auth/logout-all", {}, "POST", "", undefined, onLogout)}
          onChangePassword={(currentPassword, newPassword) => void submit("/auth/change-password", {
            currentPassword, newPassword,
          }, "POST", "Password changed. Signing out.", undefined, onLogout)} />}
      </main>
    </div>
    {paletteOpen && <CommandPalette pages={pages} canSearchEmployees={canViewEmployees} onClose={() => setPaletteOpen(false)}
      onSelectPage={selectPage} onSelectEmployee={selectEmployee} />}
  </div>;
}

type InitialCredentials = Omit<Credentials, "roleName">;

function PasswordDisplay({ credentials, monitor, hide }: {
  credentials: InitialCredentials; monitor: boolean; hide: () => void;
}) {
  useEffect(() => {
    if (!monitor) return;
    let active = true;
    async function check() {
      try {
        const status = await api<{ available: boolean }>("/admin/initial-password/" + encodeURIComponent(credentials.employeeId));
        if (active && !status.available) hide();
      } catch {
        if (active) hide();
      }
    }
    void check();
    const timer = window.setInterval(check, 5000);
    window.addEventListener("focus", check);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [credentials, monitor, hide]);
  return <>
    <label>Initial password<input value={credentials.password} readOnly autoComplete="off" /></label>
    <button className="secondary" onClick={hide}>Hide credentials</button>
  </>;
}

function InitialPasswords() {
  const [credentials, setCredentials] = useState<InitialCredentials | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const hide = useCallback(() => setCredentials(null), []);
  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = String(new FormData(event.currentTarget).get("employeeId")).trim();
    setBusy(true);
    hide();
    setError("");
    try {
      const { token } = await api<{ token: string }>("/auth/csrf-token");
      const result = await api<InitialCredentials & { available: true } | { available: false }>(
        "/admin/initial-password/" + encodeURIComponent(id), {}, token,
      );
      if (result.available) setCredentials(result);
      else setError("No initial password is available for this ID. Check the ID or use Forgot password on the sign-in page.");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  return <section className="panel profile">
    <h2>View a generated password</h2>
    <p>Available for new accounts created by Super Admin until the employee changes or resets their password. Each successful lookup is logged.</p>
    <form onSubmit={lookup}>
      <label>Employee ID<input required name="employeeId" pattern={"[A-Za-z0-9][A-Za-z0-9\\-]{0,79}"} maxLength={80} disabled={busy} onChange={() => { hide(); setError(""); }} /></label>
      <button className="primary" disabled={busy}>Show initial password</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {credentials && <div aria-live="polite">
      <p>{credentials.employeeId} - {credentials.email}</p>
      <PasswordDisplay credentials={credentials} monitor hide={hide} />
    </div>}
  </section>;
}
