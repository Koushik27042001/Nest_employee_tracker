import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { api, message } from "./api";
import { useReport } from "./activity";
import "./holiday-calendar.css";

type Holiday = { _id: string; date: string; name: string; holidayCalendar: string };
const dateLabel = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", dateStyle: "full" });
const monthLabel = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" });
const shortMonth = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "short" });
const iso = (date: Date) => date.toISOString().slice(0, 10);
const calendarLabel = (value: string) => value === "default" ? "Company-wide" : value;
const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function HolidayCalendar({ editable }: { editable: boolean }) {
  const today = iso(new Date(Date.now() + 330 * 60000));
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState(today);
  const [draft, setDraft] = useState<Holiday | null>(null);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const { data, error: loadError, refresh } = useReport<Holiday[]>("/holidays");
  const first = new Date(month + "-01T00:00:00Z");
  const year = first.getUTCFullYear();
  const monthIndex = first.getUTCMonth();
  const count = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const offset = (first.getUTCDay() + 6) % 7;
  const events = new Map(data?.map(item => [item.date, item]));
  const annual = data?.filter(item => item.date.startsWith(year + "-")) ?? [];
  const upcoming = data?.find(item => item.date >= today);

  function goTo(date: string) {
    setMonth(date.slice(0, 7));
    setSelected(date);
  }
  function move(delta: number) {
    const target = new Date(Date.UTC(year, monthIndex + delta, 1));
    if (target.getUTCFullYear() >= 1000 && target.getUTCFullYear() <= 9999) goTo(iso(target));
  }
  function open(date: string, create = false) {
    goTo(date);
    if (!editable || !data) return;
    setError("");
    setNotice("");
    setRemoving(false);
    setDraft((create ? undefined : events.get(date)) ?? { _id: "", date: create && events.has(date) ? "" : date, name: "", holidayCalendar: "default" });
    dialog.current?.showModal();
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || busy) return;
    const { _id, date, name, holidayCalendar } = draft;
    setBusy(true);
    setError("");
    try {
      const { token } = await api<{ token: string }>("/auth/csrf-token");
      const path = _id ? "/holidays/" + encodeURIComponent(_id) : "/holidays";
      await api(path, removing ? undefined : { name, date, holidayCalendar }, token,
        removing ? "DELETE" : _id ? "PUT" : "POST");
      if (!removing) goTo(date);
      setNotice(removing ? "Holiday removed." : _id ? "Holiday updated." : "Holiday added.");
      dialog.current?.close();
      refresh();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  return <div className="holidays">
    <div className="holiday-intro">
      <div><small>Next holiday</small>
        {upcoming ? <p><strong>{upcoming.name}</strong> · {dateLabel.format(new Date(upcoming.date))}</p>
          : <p>{data ? "No upcoming holidays scheduled." : loadError || "Loading holidays…"}</p>}
      </div>
      <div className="holiday-actions">
        <button className="secondary" onClick={() => { setNotice(""); refresh(); }}>Refresh</button>
        {editable && <button className="primary" disabled={!data} onClick={() => open(selected, true)}>Add holiday</button>}
      </div>
    </div>
    {notice && <p role="status">{notice}</p>}
    {loadError && <p className="error" role="alert">{loadError}</p>}
    {data && <div className="holiday-layout">
      <section className="panel holiday-month" aria-label="Monthly calendar">
        <div className="holiday-toolbar">
          <h2 aria-live="polite">{monthLabel.format(first)}</h2>
          <div className="holiday-actions">
            <button className="ghost" onClick={() => goTo(today)}>Today</button>
            <button className="ghost" aria-label="Previous month" onClick={() => move(-1)}>‹</button>
            <button className="ghost" aria-label="Next month" onClick={() => move(1)}>›</button>
          </div>
        </div>
        <div className="holiday-grid">
          {days.map(day => <span key={day}>{day}</span>)}
          {Array.from({ length: count }, (_, i) => {
            const date = month + "-" + String(i + 1).padStart(2, "0");
            const item = events.get(date);
            const label = dateLabel.format(new Date(date)) + (item ? ", " + item.name : "");
            return <button key={date} className={item ? "holiday-marked" : ""}
              style={i === 0 ? { gridColumnStart: offset + 1 } : undefined}
              aria-label={label} title={label} aria-current={date === today ? "date" : undefined}
              aria-pressed={selected === date} onClick={() => open(date)}>
              <span>{i + 1}</span>{item && <small>{item.name}</small>}
            </button>;
          })}
        </div>
        <p className="holiday-selected">{dateLabel.format(new Date(selected))} · <strong>
          {events.get(selected)?.name ?? "No holiday"}</strong></p>
        <p className="muted">{editable ? "Select a date to add or edit a holiday." : "Read-only calendar managed by HR."}</p>
      </section>
      <section className="panel holiday-year">
        <div className="holiday-toolbar">
          <h2>Holidays in {year} ({annual.length})</h2>
          <div className="holiday-actions">
            <button className="ghost" aria-label="Previous year" onClick={() => move(-12)}>‹</button>
            <button className="ghost" aria-label="Next year" onClick={() => move(12)}>›</button>
          </div>
        </div>
        {!annual.length && <p className="muted">No holidays scheduled for this year.</p>}
        <ul>{annual.map(item => <li key={item._id}>
          <button onClick={() => open(item.date)} aria-label={(editable ? "Edit " : "View ") + item.name}>
            <time dateTime={item.date}>{shortMonth.format(new Date(item.date))}<strong>{item.date.slice(-2)}</strong></time>
            <span><strong>{item.name}</strong><small>{calendarLabel(item.holidayCalendar)}</small></span>
          </button>
        </li>)}</ul>
      </section>
    </div>}
    {editable && <dialog ref={dialog} className="holiday-dialog" aria-labelledby="holiday-title"
      onCancel={event => { if (busy) event.preventDefault(); }} onClose={() => setDraft(null)}>
      {draft && <form onSubmit={save}>
        <h2 id="holiday-title">{removing ? "Remove holiday?" : draft._id ? "Edit holiday" : "Add holiday"}</h2>
        {removing ? <p>Remove <strong>{events.get(selected)?.name}</strong> on {dateLabel.format(new Date(selected))} from the calendar?</p>
          : <>
            <label>Holiday name<input required maxLength={120} value={draft.name} disabled={busy}
              onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Christmas Day" /></label>
            <label>Holiday date<input type="date" required min="1000-01-01" max="9999-12-31" value={draft.date} disabled={busy}
              onChange={e => setDraft({ ...draft, date: e.target.value })} /></label>
            <label>Calendar name<input required maxLength={120} list="calendar-names" value={draft.holidayCalendar} disabled={busy}
              onChange={e => setDraft({ ...draft, holidayCalendar: e.target.value })} /></label>
            <datalist id="calendar-names">{[...new Set(["default", ...(data ?? []).map(item => item.holidayCalendar)])].map(name =>
              <option key={name} value={name} />)}</datalist>
            <p className="muted">Use “default” for everyone, or enter the calendar name used in payroll settings.</p>
          </>}
        <p className="muted">Changes apply to future payroll calculations.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="holiday-actions">
          {!!draft._id && !removing && <button type="button" className="ghost holiday-remove" disabled={busy}
            onClick={() => { setRemoving(true); setError(""); }}>Remove</button>}
          <button type="button" className="secondary" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button>
          <button className="primary" disabled={busy}>{busy ? "Saving…" : removing ? "Confirm removal" : "Save holiday"}</button>
        </div>
      </form>}
    </dialog>}
  </div>;
}
