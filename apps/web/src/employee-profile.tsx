import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api, ApiError, apiUrl, message } from "./api";
import type { Employee } from "./api";

const dateFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });
const photos = ["image/jpeg", "image/png", "image/webp"];

export function EmployeeAvatar({ employee, large = false }: { employee: Employee; large?: boolean }) {
  const initials = employee.name.trim().split(/\s+/u).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  return <span className={`avatar${large ? " avatar-large" : ""}`} aria-hidden="true">
    {initials}
    {employee.photoUpdatedAt && <img key={employee.photoUpdatedAt} crossOrigin="use-credentials" src={apiUrl(`/profile/photo?v=${encodeURIComponent(employee.photoUpdatedAt)}`)}
      alt="" onError={(event) => { event.currentTarget.hidden = true; }} />}
  </span>;
}

interface Props {
  employee: Employee;
  accountBusy: boolean;
  onUpdate: (employee: Employee) => void;
  onUnauthenticated: () => void;
  onSignOutAll: () => void;
  onChangePassword: (currentPassword: FormDataEntryValue | null, newPassword: FormDataEntryValue | null) => void;
}

export function EmployeeProfile({ employee, accountBusy, onUpdate, onUnauthenticated, onSignOutAll, onChangePassword }: Props) {
  const [saving, setSaving] = useState("");
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string; section: "photo" | "contact" } | null>(null);
  const locked = Boolean(saving || accountBusy);

  async function save(section: "photo" | "contact", path: string, method: string, success: string, body?: object) {
    setSaving(section);
    setFeedback(null);
    try {
      const { token } = await api<{ token: string }>("/auth/csrf-token");
      onUpdate(await api<Employee>(path, body, token, method));
      setFeedback({ type: "success", text: success, section });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) onUnauthenticated();
      else setFeedback({ type: "error", text: message(error), section });
    } finally {
      setSaving("");
    }
  }

  function saveContacts(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (name: string) => String(data.get(name) ?? "").trim();
    const name = value("emergencyName");
    const phone = value("emergencyPhone");
    if (Boolean(name) !== Boolean(phone)) {
      setFeedback({ type: "error", section: "contact", text: "Enter both emergency contact fields or leave both blank." });
      return;
    }
    void save("contact", "/profile/contact", "PATCH", "Contact details saved.", {
      personalEmail: value("personalEmail") || null,
      mobile: value("mobile") || null,
      emergencyContact: name && phone ? { name, phone } : null,
    });
  }

  function notice(section: "photo" | "contact") {
    if (feedback?.section !== section) return null;
    return <p className={feedback.type === "error" ? "error" : "success-message"} role={feedback.type === "error" ? "alert" : "status"}>{feedback.text}</p>;
  }

  return <div className="employee-profile">
    <PrivateFeedback />
    <section className="panel profile-identity" aria-labelledby="employee-name">
      <EmployeeAvatar employee={employee} large />
      <div className="profile-identity-info">
        <h2 id="employee-name">{employee.name}</h2>
        <p>{employee.designation || employee.department} <span aria-hidden="true">·</span> {employee.employeeId}</p>
        <span className={`status ${employee.status === "Active" ? "working" : "idle"}`}><span />{employee.status}</span>
        {employee.role === "super-admin" && <span className="status" style={{ marginInlineStart: ".4rem" }}>Super Admin</span>}
      </div>
      <div className="photo-actions">
        <label className={`secondary file-label${locked ? " disabled" : ""}`}>{saving === "photo" ? "Saving photo…" : "Upload photo"}
          <input type="file" accept={photos.join(",")} disabled={locked} onChange={(event) => {
            const selected = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (!selected) return;
            if (!photos.includes(selected.type) || selected.size > 2 * 1024 * 1024) {
              setFeedback({ type: "error", section: "photo", text: "Choose a JPEG, PNG, or WebP image up to 2 MB." });
              return;
            }
            void save("photo", "/profile/photo", "PUT", "Profile photo updated.", selected);
          }} />
        </label>
        {employee.photoUpdatedAt && <button className="ghost" disabled={locked} onClick={() => void save("photo", "/profile/photo", "DELETE", "Profile photo removed.")}>Remove photo</button>}
      </div>
      {notice("photo")}
    </section>
    <div className="profile-grid">
      <section className="panel profile" aria-labelledby="employment-details">
        <h2 id="employment-details">Employment details</h2>
        <dl className="profile-details">
          <div><dt>Official email</dt><dd>{employee.email}</dd></div>
          <div><dt>Department</dt><dd>{employee.department}</dd></div>
          <div><dt>Team</dt><dd>{employee.team}</dd></div>
          <div><dt>Reporting manager</dt><dd>{employee.reportingManager || "—"}</dd></div>
          <div><dt>Joining date</dt><dd>{employee.joiningDate ? dateFormat.format(new Date(employee.joiningDate)) : "—"}</dd></div>
          <div><dt>Employment type</dt><dd>{employee.employmentType || "—"}</dd></div>
          <div><dt>Work mode</dt><dd>{employee.workMode || "—"}</dd></div>
          <div><dt>Assigned shift</dt><dd>{employee.shift.name}<small>{employee.shift.start}–{employee.shift.end} IST</small></dd></div>
        </dl>
      </section>
      <section className="panel profile" aria-labelledby="contact-details">
        <h2 id="contact-details">Contact details</h2>
        <form key={JSON.stringify([employee.personalEmail, employee.mobile, employee.emergencyContact])} onSubmit={saveContacts}>
          <label>Personal email<input type="email" name="personalEmail" autoComplete="email" maxLength={254} defaultValue={employee.personalEmail ?? ""} /></label>
          <label>Mobile number<input type="tel" name="mobile" autoComplete="tel" maxLength={24} defaultValue={employee.mobile ?? ""} /></label>
          <fieldset>
            <legend>Emergency contact</legend>
            <label>Contact name<input name="emergencyName" maxLength={100} defaultValue={employee.emergencyContact?.name ?? ""} /></label>
            <label>Contact phone<input name="emergencyPhone" type="tel" maxLength={24} defaultValue={employee.emergencyContact?.phone ?? ""} /></label>
          </fieldset>
          {notice("contact")}
          <button className="primary" disabled={locked}>{saving === "contact" ? "Saving…" : "Save contact details"}</button>
        </form>
      </section>
    </div>
    <section className="panel profile account-settings" aria-labelledby="account-settings">
      <h2 id="account-settings">Account security</h2>
      <div className="profile-grid">
        {employee.role === "super-admin" ? <div className="device-settings">
          <h3>Administrator credentials</h3>
          <p className="muted">The developer rotates this account’s password through the Super Admin bootstrap.</p>
        </div> : <form onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          onChangePassword(data.get("currentPassword"), data.get("newPassword"));
        }}>
          <h3>Change password</h3>
          <label>Current password<input name="currentPassword" type="password" autoComplete="current-password" required /></label>
          <label>New password<input name="newPassword" type="password" autoComplete="new-password" minLength={14} maxLength={72} required /></label>
          <p className="muted">Use at least 14 characters. Saving signs you out of all devices.</p>
          <button className="primary" disabled={locked}>Save password</button>
        </form>}
        <div className="device-settings"><h3>Devices</h3><p className="muted">End your current session and any sessions on other devices.</p>
          <button className="secondary" disabled={locked} onClick={onSignOutAll}>Sign out of all devices</button>
        </div>
      </div>
    </section>
  </div>;
}

function PrivateFeedback() {
  const [reviews, setReviews] = useState<{ _id: string; fields: { reviewerName: string; rating: number; comments: string } }[]>([]);
  const [error,setError] = useState("");
  useEffect(() => {
    let active = true;
    api<typeof reviews>("/website/my-reviews").then(data => { if (active) setReviews(data); })
      .catch(e => { if (active) setError(message(e)); });
    return () => { active = false; };
  }, []);
  if (error) return <p role="alert">{error}</p>;
  return reviews.length ? <section className="panel"><h2>Private customer feedback</h2>
    {reviews.map(({_id,fields}) => <article key={_id}>
      <strong>{fields.reviewerName} ? {fields.rating}/5</strong>
      <p>{fields.comments}</p></article>)}
  </section> : null;
}
