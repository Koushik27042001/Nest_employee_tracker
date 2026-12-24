import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { api, message } from "./api";
import type { Employee } from "./api";
import "./payroll-ui.css";

type Component = { code: string; label: string; active: boolean };
type DeductionComponent = Component & {
  calculation: "fixed" | "percentage" | "loss_of_pay";
  rateBasisPoints?: number;
  baseCodes: string[];
  thresholdPaise?: number;
  maximumBasePaise?: number;
  capPaise?: number;
  prorate: boolean;
  statutory: boolean;
};
type Settings = {
  company: {
    name: string; legalName: string; tagline: string; website: string; email: string;
    address: string; logoUrl: string; authorizedDepartment: string;
    registrations: { label: string; value: string }[];
  };
  calculationMethod: "calendar_days" | "working_days";
  weekOffDays: number[];
  holidayCalendar: string;
  earningComponents: Component[];
  deductionComponents: DeductionComponent[];
  lossOfPayCode?: string;
  overtimeCode?: string;
};
type Person = {
  _id: string; employeeId: string; name: string; email: string; department: string; team: string;
  designation?: string; employmentType?: string; joiningDate?: string;
};
type Line = { code: string; label: string; amountPaise: number; statutory?: boolean };
type LeaveLine = {
  leaveType: string; annualEntitlement: number; openingBalance: number; accrued: number;
  approvedLeaveConsumed: number; pendingLeave: number; carryForward: number; expired: number;
  currentAvailable: number; paid: boolean;
};
type Overrides = Record<string, string>;
type PayrollRecord = {
  _id: string; employeeId: string; month: string; revisionNumber: number; previousRecord?: string;
  status: "draft" | "pending_approval" | "approved" | "paid" | "published";
  companySnapshot: Settings["company"];
  employeeSnapshot: Person & { bankName?: string; bankIfsc?: string; bankAccountMasked?: string; statutoryIds?: Record<string, string> };
  salarySnapshot: { calculationMethod: string; overtimeRatePaisePerHour: number };
  attendanceSnapshot: {
    periodDays: number; workingDays: number; presentDays: number; weeklyOffDays: number;
    publicHolidays: number; paidLeaveDays: number; unpaidLeaveDays: number; payableDays: number;
    fullDays?: number; halfDays?: number; absentDays?: number; pendingLeaveDays?: number;
    dailyCodes?: Record<string, string>; overrides?: Overrides;
  };
  leaveSnapshot: LeaveLine[];
  earnings: Line[]; deductions: Line[];
  grossPaise: number; deductionsPaise: number; netPaise: number; netAmountWords: string;
  blockers: string[]; warnings: string[];
  publishedAt?: string; payments?: Payment[];
};
type Payment = { amountPaise: number; paymentDate: string; mode: string; reference: string; recordedBy: string };
type PayrollList = {
  records: PayrollRecord[];
  summary: {
    totalEmployees: number; grossPaise: number; deductionsPaise: number; netPaise: number;
    pending: number; approved: number; paid: number; published: number; blockers: number;
  };
  total: number; page: number; pageSize: number; hasNext: boolean;
};
type Overtime = {
  _id: string; employeeId: string; date: string; minutes: number; reason: string;
  status: "pending" | "approved" | "rejected"; requestedBy: string;
};
type AuditEntry = { _id: string; actorId: string; action: string; resourceType: string; resourceId?: string; createdAt: string };
type Correction = { _id: string; record: string; employee: string; month: string; reason: string; status: string; requestedBy: string };
type Tab = "register" | "salary" | "settings" | "overtime" | "audit";

const istDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
});
const today = istDate.format(new Date());
const currentMonth = today.slice(0, 7);
const rupeesToPaise = (value: FormDataEntryValue | null) => Math.round(Number(value) * 100);
const formatMoney = (value: number) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 2,
}).format(value / 100);
const formatDate = (value?: string) => value
  ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(new Date(value))
  : "—";
const tabLabels: Record<Tab, string> = {
  register: "Payroll register", salary: "Salary structures", settings: "Company & policies",
  overtime: "Overtime", audit: "Corrections & audit",
};
const weekDays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function allowed(employee: Employee, permission: string) {
  return employee.role === "super-admin" || (employee.permissions?.includes(permission) ?? false);
}

async function write<T>(path: string, body: object, method = "POST"): Promise<T> {
  const { token } = await api<{ token: string }>("/auth/csrf-token");
  return api<T>(path, body, token, method);
}

function Card({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return <article className="payroll-card"><span>{label}</span><strong>{value}</strong>{detail && <small>{detail}</small>}</article>;
}

function MoneyTable({ title, lines, total }: { title: string; lines: Line[]; total: number }) {
  return <section className="payslip-lines">
    <h3>{title}</h3>
    <table><thead><tr><th>Component</th><th>Amount</th></tr></thead>
      <tbody>{lines.length ? lines.map((item, index) => <tr key={`${item.code}:${index}`}>
        <td>{item.label}{item.statutory && <small className="payslip-statutory">Statutory</small>}</td>
        <td>{formatMoney(item.amountPaise)}</td>
      </tr>) : <tr><td colSpan={2}>No items</td></tr>}</tbody>
      <tfoot><tr><th>Total</th><th>{formatMoney(total)}</th></tr></tfoot>
    </table>
  </section>;
}

function Statement({ record, onPrint }: { record: PayrollRecord; onPrint?: () => void }) {
  const company = record.companySnapshot;
  const person = record.employeeSnapshot;
  const attendance = record.attendanceSnapshot;
  const attendanceItems: [string, number][] = [
    ["Calendar days", attendance.periodDays ?? 0], ["Working days", attendance.workingDays ?? 0],
    ["Full days (FD)", attendance.fullDays ?? attendance.presentDays ?? 0], ["Half days (HD)", attendance.halfDays ?? 0],
    ["Weekly offs (WO)", attendance.weeklyOffDays ?? 0], ["Absent (A)", attendance.absentDays ?? 0],
    ["Public holidays", attendance.publicHolidays ?? 0], ["Paid leave", attendance.paidLeaveDays ?? 0],
    ["Unpaid leave", attendance.unpaidLeaveDays ?? 0], ["Payable days", attendance.payableDays ?? 0],
  ];
  return <article className="payslip-sheet">
    <header className="payslip-brand">
      <img src={company.logoUrl || `${import.meta.env.BASE_URL}NEST_India_Logo.svg`} alt={`${company.name} logo`} />
      <div><h2>{company.name}</h2><strong>{company.legalName}</strong><p>{company.tagline}</p></div>
      <div className="payslip-company-info">
        {company.address && <span>{company.address}</span>}
        <span>{company.website}</span><span>{company.email}</span>
      </div>
    </header>
    <div className="payslip-heading">
      <div><span className="payroll-eyebrow">SALARY STATEMENT</span><h1>Payslip · {record.month}</h1></div>
      <dl><div><dt>Payslip number</dt><dd>NEST-{record.month}-{person.employeeId}-R{record.revisionNumber || 1}</dd></div>
        <div><dt>Status</dt><dd>{record.status.replaceAll("_", " ")}</dd></div></dl>
    </div>
    <section className="payslip-employee">
      <div><span>Employee</span><strong>{person.name}</strong><small>{person.employeeId}</small></div>
      <div><span>Designation</span><strong>{person.designation || "—"}</strong></div>
      <div><span>Department / team</span><strong>{person.department} / {person.team}</strong></div>
      <div><span>Joining date</span><strong>{person.joiningDate || "—"}</strong></div>
      <div><span>Employment type</span><strong>{person.employmentType || "—"}</strong></div>
      <div><span>Authorized department</span><strong>{company.authorizedDepartment || "—"}</strong></div>
      <div><span>Bank</span><strong>{person.bankName || "—"}</strong></div>
      <div><span>Account / IFSC</span><strong>{person.bankAccountMasked || "—"}{person.bankIfsc ? ` / ${person.bankIfsc}` : ""}</strong></div>
      {Object.entries(person.statutoryIds ?? {}).filter(([, value]) => value).map(([label, value]) =>
        <div key={label}><span>{label}</span><strong>{value}</strong></div>)}
    </section>
    <section className="payslip-attendance">
      <h3>Attendance and payable days</h3>
      <div>{attendanceItems.map(([label, value]) =>
        <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
      <small>Calculation method: {record.salarySnapshot.calculationMethod.replaceAll("_", " ")}</small>
    </section>
    <div className="payslip-financial-grid">
      <MoneyTable title="Earnings" lines={record.earnings} total={record.grossPaise} />
      <MoneyTable title="Deductions" lines={record.deductions} total={record.deductionsPaise} />
    </div>
    <section className="payslip-net">
      <div><span>Net payable</span><strong>{formatMoney(record.netPaise)}</strong></div>
      <p>{record.netAmountWords}</p>
    </section>
    {record.leaveSnapshot.length > 0 && <section className="payslip-leave">
      <h3>Leave entitlement and balance</h3>
      <table><thead><tr><th>Leave type</th><th>Entitlement</th><th>Opening</th><th>Accrued</th><th>Used</th><th>Pending</th><th>Carry forward</th><th>Expired</th><th>Available</th></tr></thead>
        <tbody>{record.leaveSnapshot.map((leave) => <tr key={leave.leaveType}>
          <td>{leave.leaveType}{leave.paid ? "" : " (unpaid)"}</td><td>{leave.annualEntitlement}</td><td>{leave.openingBalance}</td>
          <td>{leave.accrued}</td><td>{leave.approvedLeaveConsumed}</td><td>{leave.pendingLeave}</td>
          <td>{leave.carryForward}</td><td>{leave.expired}</td><td>{leave.currentAvailable}</td>
        </tr>)}</tbody>
      </table>
    </section>}
    {record.payments?.length ? <section className="payslip-payment">
      <h3>Payment details</h3>
      {record.payments.map((payment, index) => <p key={`${payment.reference}:${index}`}>
        {formatDate(payment.paymentDate)} · {payment.mode.replaceAll("_", " ")} · {payment.reference} · {formatMoney(payment.amountPaise)}
      </p>)}
    </section> : <section className="payslip-payment"><h3>Payment details</h3><p>Payment details are not recorded.</p></section>}
    {company.registrations.filter((item) => item.value).length > 0 && <footer className="payslip-registrations">
      {company.registrations.filter((item) => item.value).map((item) => <span key={item.label}>{item.label}: {item.value}</span>)}
    </footer>}
    <footer className="payslip-disclaimer">
      System-generated payslip. This statement is valid without a physical signature. Contact {company.authorizedDepartment || "Finance"} for corrections.
    </footer>
    {onPrint && <button className="secondary payroll-no-print" type="button" onClick={onPrint}>Print / Save as PDF</button>}
  </article>;
}

function SettingsEditor({ initial, canEdit, onSave }: {
  initial: Settings; canEdit: boolean; onSave: (settings: Settings) => Promise<void>;
}) {
  const [settings, setSettings] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => setSettings(initial), [initial]);
  function company<K extends keyof Settings["company"]>(key: K, value: Settings["company"][K]) {
    setSettings((current) => ({ ...current, company: { ...current.company, [key]: value } }));
  }
  function changeEarning(index: number, patch: Partial<Component>) {
    setSettings((current) => ({ ...current, earningComponents: current.earningComponents.map((item, i) => i === index ? { ...item, ...patch } : item) }));
  }
  function changeDeduction(index: number, patch: Partial<DeductionComponent>) {
    setSettings((current) => ({ ...current, deductionComponents: current.deductionComponents.map((item, i) => i === index ? { ...item, ...patch } : item) }));
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try { await onSave(settings); setNotice("Payroll settings saved."); }
    catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  function addRegistration() { company("registrations", [...settings.company.registrations, { label: "", value: "" }]); }
  function editRegistration(index: number, key: "label" | "value", value: string) {
    company("registrations", settings.company.registrations.map((item, i) => i === index ? { ...item, [key]: value } : item));
  }
  return <form className="panel payroll-settings-form" onSubmit={(event) => void submit(event)}>
    <div className="payroll-section-heading"><div><h2>Company and payroll policies</h2>
      <p>Set approved company details, component definitions, and the calculation calendar. Statutory rates are not prefilled.</p></div></div>
    <div className="payroll-form-grid">
      {([
        ["name", "Company name"], ["legalName", "Registered company name"], ["tagline", "Tagline"],
        ["website", "Website"], ["email", "Business email"], ["logoUrl", "Logo URL (optional)"],
        ["authorizedDepartment", "Authorized department"],
      ] as const).map(([key, label]) => <label key={key}>{label}<input disabled={!canEdit} value={settings.company[key]}
        onChange={(event) => company(key, event.target.value)} /></label>)}
      <label className="payroll-wide">Registered address<textarea disabled={!canEdit} rows={2} value={settings.company.address}
        onChange={(event) => company("address", event.target.value)} /></label>
      <label>Calculation method<select disabled={!canEdit} value={settings.calculationMethod}
        onChange={(event) => setSettings({ ...settings, calculationMethod: event.target.value as Settings["calculationMethod"] })}>
        <option value="calendar_days">Calendar days</option><option value="working_days">Working days</option>
      </select></label>
      <label>Holiday calendar<input disabled={!canEdit} value={settings.holidayCalendar}
        onChange={(event) => setSettings({ ...settings, holidayCalendar: event.target.value })} /></label>
    </div>
    <fieldset className="payroll-weekdays"><legend>Weekly off days</legend>
      {weekDays.map((day, index) => <label key={day}><input type="checkbox" disabled={!canEdit}
        checked={settings.weekOffDays.includes(index)}
        onChange={(event) => setSettings({ ...settings, weekOffDays: event.target.checked
          ? [...settings.weekOffDays, index].sort() : settings.weekOffDays.filter((item) => item !== index) })} />{day}</label>)}
    </fieldset>
    <section className="payroll-settings-components">
      <div className="payroll-section-heading"><div><h3>Earning components</h3><p>Define codes and labels; employee amounts are entered in each salary structure.</p></div>
        {canEdit && <button type="button" className="secondary" onClick={() => setSettings({ ...settings,
          earningComponents: [...settings.earningComponents, { code: "", label: "", active: true }] })}>Add earning</button>}</div>
      {settings.earningComponents.map((item, index) => <div className="payroll-component-row" key={`earning:${index}`}>
        <label>Code<input disabled={!canEdit} value={item.code} onChange={(event) => changeEarning(index, { code: event.target.value })} /></label>
        <label>Label<input disabled={!canEdit} value={item.label} onChange={(event) => changeEarning(index, { label: event.target.value })} /></label>
        <label className="payroll-check"><input type="checkbox" disabled={!canEdit} checked={item.active}
          onChange={(event) => changeEarning(index, { active: event.target.checked })} />Active</label>
        {canEdit && <button type="button" className="payroll-remove" onClick={() => setSettings({ ...settings,
          earningComponents: settings.earningComponents.filter((_, i) => i !== index) })}>Remove</button>}
      </div>)}
    </section>
    <section className="payroll-settings-components">
      <div className="payroll-section-heading"><div><h3>Deduction rules</h3>
        <p>Set fixed employee amounts or reviewed percentage rules and bases; configure loss-of-pay as a separate rule.</p></div>
        {canEdit && <button type="button" className="secondary" onClick={() => setSettings({ ...settings, deductionComponents: [
          ...settings.deductionComponents, { code: "", label: "", active: true, calculation: "fixed", baseCodes: [], prorate: false, statutory: false },
        ] })}>Add deduction</button>}</div>
      {settings.deductionComponents.map((item, index) => <div className="payroll-rule-card" key={`deduction:${index}`}>
        <div className="payroll-component-row">
          <label>Code<input disabled={!canEdit} value={item.code} onChange={(event) => changeDeduction(index, { code: event.target.value })} /></label>
          <label>Label<input disabled={!canEdit} value={item.label} onChange={(event) => changeDeduction(index, { label: event.target.value })} /></label>
          <label>Calculation<select disabled={!canEdit} value={item.calculation} onChange={(event) =>
            changeDeduction(index, { calculation: event.target.value as DeductionComponent["calculation"] })}>
            <option value="fixed">Fixed amount</option><option value="percentage">Percentage of configured base</option>
            <option value="loss_of_pay">Loss of pay</option>
          </select></label>
          <label className="payroll-check"><input type="checkbox" disabled={!canEdit} checked={item.active}
            onChange={(event) => changeDeduction(index, { active: event.target.checked })} />Active</label>
          {canEdit && <button type="button" className="payroll-remove" onClick={() => setSettings({ ...settings,
            deductionComponents: settings.deductionComponents.filter((_, i) => i !== index) })}>Remove</button>}
        </div>
        {item.calculation !== "fixed" && <div className="payroll-component-row">
          {item.calculation === "percentage" && <>
            <label>Rate (%)<input type="number" min="0" max="1000" step="0.01" disabled={!canEdit}
              value={((item.rateBasisPoints ?? 0) / 100).toString()} onChange={(event) => changeDeduction(index,
                { rateBasisPoints: Math.round(Number(event.target.value) * 100) })} /></label>
            <label>Minimum base (INR)<input type="number" min="0" step="0.01" disabled={!canEdit}
              value={item.thresholdPaise === undefined ? "" : (item.thresholdPaise / 100).toString()}
              onChange={(event) => changeDeduction(index, { thresholdPaise: event.target.value ? rupeesToPaise(event.target.value) : undefined })} /></label>
            <label>Maximum eligible base (INR)<input type="number" min="0" step="0.01" disabled={!canEdit}
              value={item.maximumBasePaise === undefined ? "" : (item.maximumBasePaise / 100).toString()}
              onChange={(event) => changeDeduction(index, { maximumBasePaise: event.target.value ? rupeesToPaise(event.target.value) : undefined })} /></label>
          </>}
          <label>Base earning codes<input disabled={!canEdit} placeholder="basic,hra"
            value={item.baseCodes.join(",")} onChange={(event) => changeDeduction(index,
              { baseCodes: event.target.value.split(",").map((part) => part.trim()).filter(Boolean) })} /></label>
          {item.calculation === "percentage" && <label>Maximum deduction (INR)<input type="number" min="0" step="0.01" disabled={!canEdit}
            value={item.capPaise === undefined ? "" : (item.capPaise / 100).toString()}
            onChange={(event) => changeDeduction(index, { capPaise: event.target.value ? rupeesToPaise(event.target.value) : undefined })} /></label>}
          <label className="payroll-check"><input type="checkbox" disabled={!canEdit} checked={item.statutory}
            onChange={(event) => changeDeduction(index, { statutory: event.target.checked })} />Statutory</label>
        </div>}
        {item.calculation === "fixed" && <label className="payroll-check"><input type="checkbox" disabled={!canEdit}
          checked={item.prorate} onChange={(event) => changeDeduction(index, { prorate: event.target.checked })} />Prorate fixed deduction</label>}
      </div>)}
    </section>
    <div className="payroll-form-grid">
      <label>Loss-of-pay component<select disabled={!canEdit} value={settings.lossOfPayCode ?? ""}
        onChange={(event) => setSettings({ ...settings, lossOfPayCode: event.target.value || undefined })}>
        <option value="">Not configured</option>
        {settings.deductionComponents.filter((item) => item.calculation === "loss_of_pay").map((item) =>
          <option value={item.code} key={item.code}>{item.label}</option>)}
      </select></label>
      <label>Overtime earning component<select disabled={!canEdit} value={settings.overtimeCode ?? ""}
        onChange={(event) => setSettings({ ...settings, overtimeCode: event.target.value || undefined })}>
        <option value="">Not configured</option>
        {settings.earningComponents.map((item) => <option value={item.code} key={item.code}>{item.label}</option>)}
      </select></label>
    </div>
    <section className="payroll-settings-components">
      <div className="payroll-section-heading"><div><h3>Company registrations</h3><p>These configured values appear on payslips.</p></div>
        {canEdit && <button type="button" className="secondary" onClick={addRegistration}>Add registration</button>}</div>
      {settings.company.registrations.map((item, index) => <div className="payroll-component-row" key={`registration:${index}`}>
        <label>Label<input disabled={!canEdit} value={item.label} onChange={(event) => editRegistration(index, "label", event.target.value)} /></label>
        <label>Registration number<input disabled={!canEdit} value={item.value} onChange={(event) => editRegistration(index, "value", event.target.value)} /></label>
        {canEdit && <button type="button" className="payroll-remove" onClick={() => company("registrations",
          settings.company.registrations.filter((_, i) => i !== index))}>Remove</button>}
      </div>)}
    </section>
    {error && <p className="error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {canEdit && <button className="primary" disabled={busy}>{busy ? "Saving…" : "Save payroll settings"}</button>}
  </form>;
}

function SalaryStructureEditor({ employees, settings, canEdit, onSave }: {
  employees: Person[]; settings: Settings; canEdit: boolean;
  onSave: (employeeId: string, body: object, method: string) => Promise<void>;
}) {
  const [employeeId, setEmployeeId] = useState("");
  const [structures, setStructures] = useState<Record<string, unknown>[]>([]);
  const [structureId, setStructureId] = useState("");
  const [structure, setStructure] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let active = true;
    if (employeeId) api<Record<string, unknown>[]>(`/payroll/structures?employeeId=${encodeURIComponent(employeeId)}`)
      .then((rows) => { if (active) { setStructures(rows); setStructureId(""); setStructure(null); } })
      .catch((cause) => { if (active) setError(message(cause)); });
    else { setStructures([]); setStructure(null); }
    return () => { active = false; };
  }, [employeeId]);
  useEffect(() => {
    setStructure(structures.find((row) => row._id === structureId) ?? null);
  }, [structureId, structures]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!employeeId) return;
    const form = new FormData(event.currentTarget);
    const earnings = settings.earningComponents.filter((item) => item.active).map((item) => ({
      code: item.code,
      amountPaise: rupeesToPaise(form.get(`earning:${item.code}`)),
      prorate: form.get(`prorate:${item.code}`) === "on",
    }));
    const fixedDeductions = settings.deductionComponents.filter((item) => item.active && item.calculation === "fixed")
      .map((item) => ({ code: item.code, amountPaise: rupeesToPaise(form.get(`deduction:${item.code}`)) }));
    const statutoryIds = Object.fromEntries(["PAN", "UAN", "ESIC"].map((key) => [key, String(form.get(`statutory:${key}`) ?? "").trim()])
      .filter(([, value]) => value));
    const body = {
      effectiveFrom: form.get("effectiveFrom"),
      effectiveTo: String(form.get("effectiveTo") ?? "") || null,
      ...(structure ? { revision: Number(structure.revision) } : {}),
      earnings,
      fixedDeductions,
      overtimeRatePaisePerHour: rupeesToPaise(form.get("overtimeRate")),
      bankName: String(form.get("bankName") ?? ""),
      bankIfsc: String(form.get("bankIfsc") ?? ""),
      bankAccount: String(form.get("bankAccount") ?? ""),
      statutoryIds,
      reason: form.get("reason"),
    };
    setBusy(true); setError(""); setNotice("");
    try {
      await onSave(employeeId, body, "PUT");
      setNotice("Salary structure saved as a new revision.");
      const rows = await api<Record<string, unknown>[]>(`/payroll/structures?employeeId=${encodeURIComponent(employeeId)}`);
      setStructures(rows);
      setStructureId(String(rows.find((row) => row.effectiveFrom === body.effectiveFrom)?._id ?? ""));
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  const earningMap = new Map(((structure?.earnings as { code: string; amountPaise: number; prorate: boolean }[] | undefined) ?? [])
    .map((item) => [item.code, item]));
  const deductionMap = new Map(((structure?.fixedDeductions as { code: string; amountPaise: number }[] | undefined) ?? [])
    .map((item) => [item.code, item.amountPaise]));
  const masked = structure?.privateDataMasked as { bankName?: string; bankIfsc?: string; bankAccount?: string; statutoryIds?: Record<string, string> } | null;
  return <section className="panel payroll-structure-panel">
    <div className="payroll-section-heading"><div><h2>Employee salary structures</h2>
      <p>Structures use effective dates. Generated payroll is an immutable snapshot; corrections require a reviewed revision.</p></div></div>
    <label>Employee<select value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
      <option value="">Choose employee</option>{employees.map((person) =>
        <option value={person.employeeId} key={person.employeeId}>{person.employeeId} · {person.name}</option>)}
    </select></label>
    {structures.length > 0 && <label>Existing effective structure<select value={structureId} onChange={(event) => setStructureId(event.target.value)}>
      <option value="">Create new effective period</option>
      {structures.map((row) => <option value={String(row._id)} key={String(row._id)}>
        {String(row.effectiveFrom)}{row.effectiveTo ? ` to ${String(row.effectiveTo)}` : " onward"} · revision {String(row.revision)}
      </option>)}
    </select></label>}
    {employeeId && <form className="payroll-form-grid" onSubmit={(event) => void submit(event)}>
      <label>Effective from<input name="effectiveFrom" type="date" required defaultValue={String(structure?.effectiveFrom ?? `${currentMonth}-01`)} /></label>
      <label>Effective to (optional)<input name="effectiveTo" type="date" defaultValue={String(structure?.effectiveTo ?? "")} /></label>
      <label>Approved overtime rate (INR/hour)<input name="overtimeRate" type="number" min="0" step="0.01"
        defaultValue={Number(structure?.overtimeRatePaisePerHour ?? 0) / 100} /></label>
      {settings.earningComponents.filter((item) => item.active).map((item) => {
        const saved = earningMap.get(item.code);
        return <div className="payroll-amount-field" key={item.code}>
          <label>{item.label} (INR)<input name={`earning:${item.code}`} type="number" min="0" step="0.01" required
            defaultValue={saved ? (saved.amountPaise / 100).toFixed(2) : "0.00"} /></label>
          <label className="payroll-check"><input name={`prorate:${item.code}`} type="checkbox" defaultChecked={saved?.prorate ?? true} />Prorate</label>
        </div>;
      })}
      {settings.deductionComponents.filter((item) => item.active && item.calculation === "fixed").map((item) =>
        <label key={item.code}>{item.label} (INR/month)<input name={`deduction:${item.code}`} type="number" min="0" step="0.01"
          defaultValue={((deductionMap.get(item.code) ?? 0) / 100).toFixed(2)} /></label>)}
      <div className="payroll-private-data payroll-wide">
        <h3>Private payment and statutory details</h3>
        <p>{masked ? `Saved: ${masked.bankName || "Bank"} · ${masked.bankAccount || "Account not set"} · ${masked.bankIfsc || "IFSC not set"}. Leave fields blank to keep saved values.` :
          "Values are encrypted at rest. Configure the payroll encryption key before saving these fields."}</p>
        <div className="payroll-form-grid">
          <label>Bank name<input name="bankName" autoComplete="off" /></label>
          <label>IFSC<input name="bankIfsc" autoComplete="off" /></label>
          <label>Account number<input name="bankAccount" type="password" autoComplete="new-password" /></label>
          {["PAN", "UAN", "ESIC"].map((key) => <label key={key}>{key} identifier<input name={`statutory:${key}`} type="password" autoComplete="new-password" /></label>)}
        </div>
        {masked?.statutoryIds && <p>Stored identifiers: {Object.entries(masked.statutoryIds).map(([key, value]) => `${key} ${value}`).join(" · ")}</p>}
      </div>
      <label className="payroll-wide">Revision reason<input name="reason" maxLength={500} placeholder="Why is this salary structure changing?" /></label>
      {error && <p className="error payroll-wide" role="alert">{error}</p>}{notice && <p className="payroll-wide" role="status">{notice}</p>}
      {canEdit && <button className="primary payroll-wide" disabled={busy}>{busy ? "Saving…" : "Save salary structure"}</button>}
    </form>}
  </section>;
}

function statusLabel(status: string) { return status.replaceAll("_", " "); }

type PayrollPreview = Pick<PayrollRecord, "attendanceSnapshot" | "leaveSnapshot" | "grossPaise" |
  "deductionsPaise" | "netPaise" | "deductions" | "blockers" | "warnings"> & { employeeSnapshot: { name: string } };

function PayrollFields({ employeeId, month, draft, busy, onSave }: {
  employeeId: string; month: string; draft?: PayrollRecord; busy: boolean;
  onSave: (overrides: Overrides) => void;
}) {
  const [overrides, setOverrides] = useState<Overrides>(draft?.attendanceSnapshot.overrides ?? {});
  const [preview, setPreview] = useState<PayrollPreview | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(true);
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      write<PayrollPreview>("/payroll/preview", { month, employeeId, overrides })
        .then(row => { if (active) setPreview(row); })
        .catch(cause => { if (active) setError(message(cause)); })
        .finally(() => { if (active) setPending(false); });
    }, 200);
    return () => { active = false; window.clearTimeout(timer); };
  }, [employeeId, month, overrides]);

  function change(next: Overrides) {
    setError("");
    setPending(true);
    setOverrides(next);
  }

  const days = preview?.attendanceSnapshot;
  return <section className="payroll-fields">
    <h3>Payroll details · {preview?.employeeSnapshot.name ?? employeeId} · {month}</h3>
    <p>Select a code for each date that needs a correction. Auto uses attendance, holidays (PH) and approved paid (PL) or unpaid (UL) leave. Changes apply only to payroll.</p>
    <div className="payroll-days">
      {Object.entries(days?.dailyCodes ?? {}).map(([date, code]) =>
        <label key={date}>{date.slice(-2)} {new Date(date + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" })}
          <select aria-label={"Attendance " + date} disabled={busy} value={overrides[date] ?? ""}
            onChange={event => {
              const next = { ...overrides };
              if (event.target.value) next[date] = event.target.value;
              else delete next[date];
              change(next);
            }}>
            <option value="">{overrides[date] ? "Auto" : "Auto · " + code}</option>
            <option value="FD">FD · Full day</option>
            <option value="HD">HD · Half day</option>
            <option value="WO">WO · Weekly off</option>
            <option value="A">A · Absent</option>
          </select>
        </label>)}
    </div>
    {pending && <span role="status">Calculating payroll...</span>}
    {error && <span role="alert">{error}</span>}
    {preview && days && !pending && !error && <>
      <div className="payroll-form-grid">
        {Object.entries({
          "Full days (FD)": days.fullDays, "Half days (HD)": days.halfDays, "Weekly offs (WO)": days.weeklyOffDays,
          "Absent (A)": days.absentDays, "Paid leave": days.paidLeaveDays, "Unpaid leave": days.unpaidLeaveDays,
          "Pending leave": days.pendingLeaveDays, "Payable days": days.payableDays,
        }).map(([label, value]) => <label key={label}>{label}<input readOnly value={value ?? 0} /></label>)}
        {preview.leaveSnapshot.filter(item => item.paid).map(item =>
          <label key={item.leaveType}>{item.leaveType} balance<input readOnly value={item.currentAvailable} />
            <small>{item.approvedLeaveConsumed} days used this year</small></label>)}
      </div>
      <div className="payroll-cards">
        <Card label="Total salary (gross)" value={formatMoney(preview.grossPaise)} />
        <Card label="Total deductions" value={formatMoney(preview.deductionsPaise)}
          detail={preview.deductions.map(line => line.label + " " + formatMoney(line.amountPaise)).join(" · ")} />
        <Card label="Net payable" value={formatMoney(preview.netPaise)} />
      </div>
      {preview.blockers.length > 0 && <div className="payroll-validation">{preview.blockers.join(" ")}</div>}
      {preview.warnings.length > 0 && <div className="payroll-warnings">{preview.warnings.join(" ")}</div>}
    </>}
    <div className="payroll-actions">
      <button type="button" className="primary" disabled={busy || pending || !!error || !preview}
        onClick={() => onSave(overrides)}>{draft ? "Save draft changes" : "Generate selected (1)"}</button>
      <button type="button" className="secondary" disabled={busy} onClick={() => change({})}>Reset to automatic attendance</button>
    </div>
  </section>;
}

export function Payroll({ employee }: { employee: Employee }) {
  const permissions = {
    view: allowed(employee, "payroll.view"),
    prepare: allowed(employee, "payroll.prepare"),
    structure: allowed(employee, "payroll.structure.manage"),
    settings: allowed(employee, "payroll.settings"),
    approve: allowed(employee, "payroll.approve"),
    pay: allowed(employee, "payroll.pay"),
    publish: allowed(employee, "payroll.publish"),
    audit: allowed(employee, "payroll.audit"),
    correct: allowed(employee, "payroll.correct"),
    overtime: allowed(employee, "payroll.overtime.manage"),
    export: allowed(employee, "payroll.export"),
  };
  const [tab, setTab] = useState<Tab>(() => permissions.view ? "register" : permissions.structure ? "salary" :
    permissions.settings ? "settings" : permissions.overtime ? "overtime" : "audit");
  const [month, setMonth] = useState(currentMonth);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [employees, setEmployees] = useState<Person[]>([]);
  const [listing, setListing] = useState<PayrollList | null>(null);
  const [records, setRecords] = useState<PayrollRecord[]>([]);
  const [employeesToGenerate, setEmployeesToGenerate] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  const [team, setTeam] = useState("");
  const [designation, setDesignation] = useState("");
  const [employmentType, setEmploymentType] = useState("");
  const [status, setStatus] = useState("");
  const [applied, setApplied] = useState<Record<string, string>>({});
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedRecord, setSelectedRecord] = useState<PayrollRecord | null>(null);
  const [printRecords, setPrintRecords] = useState<PayrollRecord[]>([]);
  const [printRequested, setPrintRequested] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [paymentRecord, setPaymentRecord] = useState<PayrollRecord | null>(null);
  const [overtime, setOvertime] = useState<Overtime[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [corrections, setCorrections] = useState<Correction[]>([]);
  const [correctionReason, setCorrectionReason] = useState("");
  const [panelRevision, setPanelRevision] = useState(0);

  const filterQuery = useMemo(() => {
    const query = new URLSearchParams({ month, page: String(page) });
    for (const [key, value] of Object.entries(applied)) if (value) query.set(key, value);
    return query.toString();
  }, [month, page, applied]);

  const refresh = useCallback(async () => {
    if (!Object.values(permissions).some(Boolean)) return;
    setLoading(true); setError("");
    try {
      const [settingsResult, employeeResult, payrollResult] = await Promise.all([
        permissions.view || permissions.structure || permissions.prepare || permissions.settings
          ? api<Settings>("/payroll/settings") : Promise.resolve(null),
        permissions.view || permissions.structure || permissions.prepare || permissions.overtime
          ? api<Person[]>("/payroll/employees") : Promise.resolve([]),
        permissions.view ? api<PayrollList>(`/payroll?${filterQuery}`) : Promise.resolve(null),
      ]);
      if (settingsResult) setSettings(settingsResult);
      setEmployees(employeeResult);
      setListing(payrollResult);
      setRecords(payrollResult?.records ?? []);
      setSelectedRecord(previous => payrollResult?.records.find(row => row._id === previous?._id) ?? null);
      setSelectedIds((current) => current.filter((id) => payrollResult?.records.some((row) => row._id === id)));
    } catch (cause) { setError(message(cause)); }
    finally { setLoading(false); }
  }, [filterQuery, permissions.view, permissions.structure, permissions.prepare, permissions.settings, permissions.overtime]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!printRequested) return;
    const timer = window.setTimeout(() => { window.print(); setPrintRequested(false); }, 100);
    return () => window.clearTimeout(timer);
  }, [printRequested, printRecords]);
  useEffect(() => {
    if (tab !== "overtime" && tab !== "audit") return;
    let active = true;
    const fetchData = async () => {
      try {
        if (tab === "overtime") {
          const rows = await api<Overtime[]>(`/payroll/overtime?month=${month}`);
          if (active) setOvertime(rows);
        } else {
          const [entries, requests] = await Promise.all([
            permissions.audit ? api<{ rows: AuditEntry[] }>(`/payroll/audit?month=${month}`).then((result) => result.rows) : Promise.resolve([]),
            permissions.audit || permissions.correct
              ? api<Correction[]>("/payroll/corrections?status=pending") : Promise.resolve([]),
          ]);
          if (active) { setAudit(entries); setCorrections(requests); }
        }
      } catch (cause) { if (active) setError(message(cause)); }
    };
    void fetchData();
    return () => { active = false; };
  }, [month, panelRevision, permissions.audit, tab, permissions.overtime, permissions.correct]);

  async function perform(path: string, body: object, method = "POST", success = "Payroll updated.") {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await write<PayrollRecord>(path, body, method);
      setNotice(success);
      await refresh();
      return result;
    } catch (cause) { setError(message(cause)); return null; }
    finally { setBusy(false); }
  }

  async function saveSettings(value: Settings) {
    const result = await write<Settings>("/payroll/settings", value, "PUT");
    setSettings(result);
    await refresh();
  }

  async function saveStructure(employeeId: string, body: object, method: string) {
    await write(`/payroll/structures/${encodeURIComponent(employeeId)}`, body, method);
    await refresh();
  }

  async function generatePayroll(overrides?: Overrides) {
    setBusy(true); setError(""); setNotice("");
    try {
      const body = { month, overrides, ...(employeesToGenerate.length ? { employeeIds: employeesToGenerate } : {}) };
      const result = await write<{ createdCount: number; skipped: { employeeId: string; reason: string }[] }>("/payroll/generate", body);
      setNotice(`${result.createdCount} draft(s) generated; ${result.skipped.length} skipped.`);
      setEmployeesToGenerate([]);
      await refresh();
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }

  async function savePayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!paymentRecord) return;
    const data = new FormData(event.currentTarget);
    const result = await perform(`/payroll/${paymentRecord._id}/pay`, {
      paymentDate: data.get("paymentDate"), mode: data.get("mode"), reference: data.get("reference"),
    }, "POST", "Payment recorded.");
    if (result) setPaymentRecord(null);
  }

  async function submitCorrection(record: PayrollRecord) {
    const reason = correctionReason.trim();
    if (!reason) { setError("Enter a reason for the correction request."); return; }
    const result = await perform(`/payroll/${record._id}/corrections`, { reason }, "POST", "Correction request sent for authorization.");
    if (result) setCorrectionReason("");
  }

  async function resolveCorrection(item: Correction, decision: "approve" | "reject") {
    const result = await perform(`/payroll/corrections/${item._id}/resolve`, { decision, note: "" }, "POST",
      decision === "approve" ? "Correction approved. A new draft revision was created." : "Correction rejected.");
    if (result) setPanelRevision((revision) => revision + 1);
  }

  function printSelected(rows: PayrollRecord[]) {
    if (!rows.length) return;
    setPrintRecords(rows);
    setPrintRequested(true);
  }

  function downloadCsv() {
    const header = ["Month", "Employee ID", "Name", "Department", "Team", "Gross INR", "Deductions INR", "Net INR", "Status"];
    const values = records.map((row) => [
      row.month, row.employeeSnapshot.employeeId, row.employeeSnapshot.name, row.employeeSnapshot.department,
      row.employeeSnapshot.team, (row.grossPaise / 100).toFixed(2), (row.deductionsPaise / 100).toFixed(2),
      (row.netPaise / 100).toFixed(2), row.status,
    ]);
    const csv = [header, ...values].map((row) => row.map((cell) => {
      const value = /^[\s]*[=+@-]/u.test(cell) ? "'" + cell : cell;
      return `"${String(value).replaceAll('"', '""')}"`;
    }).join(",")).join("\r\n");
    const anchor = document.createElement("a");
    anchor.href = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    anchor.download = `payroll-${month}.csv`; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
  }

  const summary = listing?.summary;
  if (!Object.values(permissions).some(Boolean)) return <p className="error" role="alert">Your account is not authorized to access payroll information.</p>;
  return <section className="payroll-dashboard">
    <header className="payroll-hero">
      <div><span className="payroll-eyebrow">NEST INDIA · PAYROLL</span><h2>Payroll workspace</h2>
        <p>Prepare, review, approve, record payment, and publish employee payslips.</p></div>
      <label>Salary period<input type="month" value={month} onChange={(event) => { setMonth(event.target.value); setSelectedRecord(null); setPage(1); setSelectedIds([]); }} /></label>
    </header>
    {error && <p className="error" role="alert">{error}</p>}{notice && <p className="payroll-notice" role="status">{notice}</p>}
    <div className="payroll-cards">
      <Card label="Employees in scope" value={String(summary?.totalEmployees ?? "—")} />
      <Card label="Gross payroll" value={summary ? formatMoney(summary.grossPaise) : "—"} />
      <Card label="Total deductions" value={summary ? formatMoney(summary.deductionsPaise) : "—"} />
      <Card label="Net payable" value={summary ? formatMoney(summary.netPaise) : "—"} />
      <Card label="Pending payroll" value={String(summary?.pending ?? "—")} detail={summary ? `${summary.blockers} blocked by validation` : undefined} />
      <Card label="Approved" value={String(summary?.approved ?? "—")} />
      <Card label="Paid" value={String(summary?.paid ?? "—")} />
      <Card label="Published" value={String(summary?.published ?? "—")} />
    </div>
    <nav className="payroll-tabs" aria-label="Payroll sections">
      {(Object.keys(tabLabels) as Tab[]).filter((key) =>
        key === "register" && permissions.view || key === "salary" && permissions.structure || key === "settings" && permissions.settings ||
        key === "overtime" && permissions.overtime || key === "audit" && (permissions.audit || permissions.correct))
        .map((key) => <button key={key} type="button" className={tab === key ? "active" : ""}
          aria-current={tab === key ? "page" : undefined} onClick={() => setTab(key)}>{tabLabels[key]}</button>)}
    </nav>
    {tab === "register" && <section className="panel payroll-register">
      <div className="payroll-section-heading"><div><h2>Payroll register</h2><p>Amounts are calculated by the API in integer paise. Drafts with blockers cannot be submitted for approval.</p></div>
        <div className="payroll-actions">
          {permissions.prepare && employeesToGenerate.length !== 1 && <button className="primary" disabled={busy || loading || employees.length === 0} onClick={() => void generatePayroll()}>
            {employeesToGenerate.length ? `Generate selected (${employeesToGenerate.length})` : "Generate payroll"}
          </button>}
          <button className="secondary" disabled={!selectedIds.length} onClick={() =>
            printSelected(records.filter((row) => selectedIds.includes(row._id)))}>Print selected / Save PDF</button>
          {permissions.export && <button className="secondary" disabled={!records.length} onClick={downloadCsv}>Download CSV</button>}
          <button className="secondary" disabled={loading} onClick={() => void refresh()}>Refresh</button>
        </div>
      </div>
      <form className="payroll-filters" onSubmit={(event) => {
        event.preventDefault(); setPage(1); setSelectedIds([]);
        setApplied({ employee: search.trim(), department: department.trim(), team: team.trim(),
          designation: designation.trim(), employmentType: employmentType.trim(), status });
      }}>
        <label>Employee search<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ID or name" /></label>
        <label>Department<input value={department} onChange={(event) => setDepartment(event.target.value)} /></label>
        <label>Team<input value={team} onChange={(event) => setTeam(event.target.value)} /></label>
        <label>Designation<input value={designation} onChange={(event) => setDesignation(event.target.value)} /></label>
        <label>Employment type<input value={employmentType} onChange={(event) => setEmploymentType(event.target.value)} /></label>
        <label>Status<select value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All statuses</option>{["draft", "pending_approval", "approved", "paid", "published"].map((value) =>
            <option key={value} value={value}>{statusLabel(value)}</option>)}
        </select></label>
        <button className="secondary">Apply filters</button>
      </form>
      {permissions.prepare && <label className="payroll-generation-select">Generate for selected employees
        <select multiple value={employeesToGenerate} onChange={(event) => setEmployeesToGenerate(
          [...event.currentTarget.selectedOptions].map((option) => option.value),
        )}>
          {employees.map((person) => <option value={person.employeeId} key={person.employeeId}>
            {person.employeeId} · {person.name} · {person.department} / {person.team}
          </option>)}
        </select>
        <small>Select one employee to edit daily codes and preview salary. Leave the selection empty to generate for all active employees in your authorized scope.</small>
      </label>}
      {permissions.prepare && employeesToGenerate.length === 1 &&
        <PayrollFields key={month + employeesToGenerate[0]} month={month} employeeId={employeesToGenerate[0]}
          busy={busy || loading} onSave={generatePayroll} />}
      {loading && <p className="muted" role="status">Loading payroll…</p>}
      {!loading && listing?.records.length === 0 && <div className="payroll-empty"><h3>No payroll records for this period</h3>
        <p>Choose a period with active employees and configured salary structures, then generate drafts.</p></div>}
      {!!records.length && <div className="table-wrap payroll-table-wrap"><table className="payroll-table">
        <thead><tr><th><input type="checkbox" aria-label="Select all payroll records on this page"
          checked={records.length > 0 && records.every((row) => selectedIds.includes(row._id))}
          onChange={(event) => setSelectedIds(event.target.checked ? records.map((row) => row._id) : [])} /></th>
          <th>Employee</th><th>Department / team</th><th>Gross</th><th>Deductions</th><th>Net payable</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>{records.map((row) => <tr key={row._id}>
          <td><input type="checkbox" aria-label={`Select ${row.employeeSnapshot.name}`}
            checked={selectedIds.includes(row._id)} onChange={(event) => setSelectedIds(event.target.checked
              ? [...selectedIds, row._id] : selectedIds.filter((id) => id !== row._id))} /></td>
          <td><strong>{row.employeeSnapshot.name}</strong><small>{row.employeeId}</small></td>
          <td>{row.employeeSnapshot.department}<small>{row.employeeSnapshot.team}</small></td>
          <td>{formatMoney(row.grossPaise)}</td><td>{formatMoney(row.deductionsPaise)}</td><td><strong>{formatMoney(row.netPaise)}</strong></td>
          <td><span className={`payroll-status payroll-status-${row.status}`}>{statusLabel(row.status)}</span>
            {row.blockers.length > 0 && <small className="payroll-blocker-count">{row.blockers.length} blocker(s)</small>}</td>
          <td><div className="payroll-row-actions">
            <button type="button" className="ghost" onClick={() => setSelectedRecord(selectedRecord?._id === row._id ? null : row)}>{permissions.prepare && row.status === "draft" ? "Edit details" : "Details"}</button>
            {row.status === "draft" && permissions.prepare && <>
              <button type="button" className="ghost" disabled={busy} onClick={() => void perform(`/payroll/${row._id}/refresh`, {})}>Recalculate</button>
              <button type="button" className="secondary" disabled={busy || row.blockers.length > 0}
                onClick={() => void perform(`/payroll/${row._id}/submit`, {})}>Submit</button>
            </>}
            {row.status === "pending_approval" && permissions.approve &&
              <button type="button" className="secondary" disabled={busy || row.blockers.length > 0}
                onClick={() => void perform(`/payroll/${row._id}/approve`, {})}>Approve</button>}
            {row.status === "approved" && permissions.pay &&
              <button type="button" className="secondary" disabled={busy} onClick={() => setPaymentRecord(row)}>Record payment</button>}
            {row.status === "paid" && permissions.publish &&
              <button type="button" className="secondary" disabled={busy} onClick={() => void perform(`/payroll/${row._id}/publish`, {})}>Publish</button>}
            {["paid", "published", "approved"].includes(row.status) && permissions.prepare &&
              <button type="button" className="ghost" onClick={() => setSelectedRecord(row)}>Request correction</button>}
          </div></td>
        </tr>)}</tbody>
      </table></div>}
      {listing && <div className="payroll-pagination"><span>Page {listing.page} · {listing.total} record(s)</span>
        <button className="secondary" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}>Previous</button>
        <button className="secondary" disabled={!listing.hasNext || loading} onClick={() => setPage((value) => value + 1)}>Next</button>
      </div>}
      {paymentRecord && <form className="payroll-payment-form" onSubmit={(event) => void savePayment(event)}>
        <h3>Record payment · {paymentRecord.employeeSnapshot.name}</h3>
        <p>Amount to record: <strong>{formatMoney(paymentRecord.netPaise)}</strong></p>
        <label>Payment date<input name="paymentDate" type="date" required defaultValue={today} /></label>
        <label>Payment mode<select name="mode"><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option><option value="cheque">Cheque</option><option value="other">Other</option></select></label>
        <label>Reference number<input name="reference" maxLength={120} required /></label>
        <button className="primary" disabled={busy}>Confirm payment</button>
        <button className="secondary" type="button" onClick={() => setPaymentRecord(null)}>Cancel</button>
      </form>}
      {selectedRecord && <section className="payroll-record-details">
        {permissions.prepare && selectedRecord.status === "draft" &&
          <PayrollFields key={selectedRecord._id} month={selectedRecord.month} employeeId={selectedRecord.employeeId}
            draft={selectedRecord} busy={busy || loading} onSave={async overrides => {
              const updated = await perform(`/payroll/${selectedRecord._id}/refresh`, { overrides });
              if (updated) setSelectedRecord(updated);
            }} />}
        {selectedRecord.blockers.length > 0 && <div className="payroll-validation"><h3>Resolve before approval</h3>
          <ul>{selectedRecord.blockers.map((item) => <li key={item}>{item}</li>)}</ul></div>}
        {selectedRecord.warnings.length > 0 && <div className="payroll-warnings"><h3>Review warnings</h3>
          <ul>{selectedRecord.warnings.map((item) => <li key={item}>{item}</li>)}</ul></div>}
        {permissions.prepare && ["approved", "paid", "published"].includes(selectedRecord.status) &&
          <form className="payroll-correction-request" onSubmit={(event) => { event.preventDefault(); void submitCorrection(selectedRecord); }}>
            <label>Correction reason<input value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} maxLength={1000} /></label>
            <button className="secondary" disabled={busy}>Request revised calculation</button>
          </form>}
        <Statement record={selectedRecord} onPrint={() => printSelected([selectedRecord])} />
      </section>}
    </section>}
    {tab === "salary" && settings && <SalaryStructureEditor employees={employees} settings={settings} canEdit={permissions.structure}
      onSave={saveStructure} />}
    {tab === "settings" && settings && <SettingsEditor initial={settings} canEdit={permissions.settings} onSave={saveSettings} />}
    {tab === "overtime" && <OvertimePanel employees={employees} records={overtime} month={month}
      canManage={permissions.overtime} onRefresh={() => setPanelRevision((revision) => revision + 1)} />}
    {tab === "audit" && <AuditPanel audit={audit} corrections={corrections} canResolve={permissions.correct}
      onResolve={resolveCorrection} />}
    <div className="payroll-print-set" aria-hidden="true">
      {printRecords.map((record) => <Statement key={record._id} record={record} />)}
    </div>
  </section>;
}

function OvertimePanel({ employees, records, month, canManage, onRefresh }: {
  employees: Person[]; records: Overtime[]; month: string; canManage: boolean; onRefresh: () => void;
}) {
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true); setError(""); setNotice("");
    try {
      await write("/payroll/overtime", {
        employeeId: data.get("employeeId"), date: data.get("date"), minutes: Number(data.get("minutes")), reason: data.get("reason"),
      });
      event.currentTarget.reset();
      setNotice("Overtime entry submitted for approval.");
      onRefresh();
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  async function decide(item: Overtime, decision: "approve" | "reject") {
    setBusy(true); setError("");
    try {
      await write(`/payroll/overtime/${item._id}/decision`, { decision, note: "" });
      onRefresh();
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  return <section className="panel payroll-overtime">
    <div className="payroll-section-heading"><div><h2>Approved overtime</h2><p>Only approved overtime enters payroll calculations for {month}.</p></div></div>
    {canManage && <form className="payroll-form-grid" onSubmit={(event) => void submit(event)}>
      <label>Employee<select name="employeeId" required><option value="">Choose employee</option>{employees.map((person) =>
        <option value={person.employeeId} key={person.employeeId}>{person.employeeId} · {person.name}</option>)}</select></label>
      <label>Date<input name="date" type="date" required defaultValue={`${month}-01`} /></label>
      <label>Minutes<input name="minutes" type="number" min="1" max="1440" required /></label>
      <label>Reason<input name="reason" maxLength={500} required /></label>
      <button className="primary" disabled={busy}>Add overtime for approval</button>
    </form>}
    {error && <p className="error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <div className="table-wrap"><table><thead><tr><th>Employee</th><th>Date</th><th>Minutes</th><th>Reason</th><th>Status</th><th>Decision</th></tr></thead>
      <tbody>{records.map((item) => <tr key={item._id}><td>{item.employeeId}</td><td>{item.date}</td><td>{item.minutes}</td>
        <td>{item.reason}</td><td>{item.status}</td><td>{canManage && item.status === "pending" ? <>
          <button className="secondary" disabled={busy} onClick={() => void decide(item, "approve")}>Approve</button>
          <button className="ghost" disabled={busy} onClick={() => void decide(item, "reject")}>Reject</button>
        </> : "—"}</td></tr>)}</tbody></table></div>
    {!records.length && <p className="payroll-empty">No overtime records for this month.</p>}
  </section>;
}

function AuditPanel({ audit, corrections, canResolve, onResolve }: {
  audit: AuditEntry[]; corrections: Correction[]; canResolve: boolean;
  onResolve: (item: Correction, decision: "approve" | "reject") => void;
}) {
  return <div className="payroll-audit-grid">
    <section className="panel"><h2>Correction requests</h2>
      {!corrections.length && <p className="payroll-empty">No pending correction requests.</p>}
      {corrections.map((item) => <article className="payroll-correction-card" key={item._id}>
        <strong>{item.month} · {item.reason}</strong><small>Requested by {item.requestedBy}</small>
        {canResolve && <div className="payroll-actions">
          <button className="primary" onClick={() => onResolve(item, "approve")}>Approve revised draft</button>
          <button className="secondary" onClick={() => onResolve(item, "reject")}>Reject</button>
        </div>}
      </article>)}
    </section>
    <section className="panel"><h2>Payroll audit trail</h2>
      {!audit.length && <p className="payroll-empty">No payroll audit events for this month.</p>}
      <div className="payroll-audit-list">{audit.map((item) => <article key={item._id}>
        <strong>{item.action}</strong><span>{item.actorId} · {formatDate(item.createdAt)}</span>
        <small>{item.resourceType}{item.resourceId ? ` · ${item.resourceId}` : ""}</small>
      </article>)}</div>
    </section>
  </div>;
}

export function MyPayslips() {
  const [records, setRecords] = useState<PayrollRecord[] | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<PayrollRecord[]>("/payslips/me").then((rows) => {
      if (active) { setRecords(rows); setSelectedId(rows[0]?._id ?? ""); }
    }).catch((cause) => { if (active) setError(message(cause)); });
    return () => { active = false; };
  }, []);
  const selected = records?.find((item) => item._id === selectedId);
  return <section className="employee-payslips">
    {error && <p className="error" role="alert">{error}</p>}
    <div className="panel payroll-payslip-picker">
      {records?.length ? <label>Pay period<select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
        {records.map((row) => <option value={row._id} key={row._id}>{row.month} · {statusLabel(row.status)}</option>)}
      </select></label> : <p>{records ? "No published payslips are available yet." : "Loading payslips…"}</p>}
    </div>
    {selected && <Statement record={selected} onPrint={() => window.print()} />}
  </section>;
}
