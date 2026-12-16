import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { api, apiUrl, message } from "./api";
import "./website.css";

const path = "/website/admin";
const publications = ["vacancies", "blogs", "content"];
const sections = [
  { id: "overview", label: "Overview" },
  { id: "testimonials", label: "Review moderation" },
  { id: "reviews", label: "Private feedback" },
  { id: "enquiries", label: "Enquiries" },
  { id: "blogs", label: "Blogs" },
  { id: "vacancies", label: "Vacancies" },
  { id: "content", label: "Site content" },
  { id: "applications", label: "Applications" },
  { id: "interviews", label: "Interviews" },
] as const;

type SectionId = (typeof sections)[number]["id"];
type WebsiteRow = {
  _id: string;
  createdAt: string;
  revision: number;
  fields: Record<string, unknown>;
  status: string;
  note?: string;
  history?: { actor: string; action: string; at: string }[];
};
type Summary = { total: number; byKind: Record<string, Record<string, number>> };

function count(summary: Summary | null, kind: string, status?: string) {
  const counts = summary?.byKind[kind];
  if (!counts) return 0;
  return status ? counts[status] ?? 0 : Object.values(counts).reduce((sum, value) => sum + value, 0);
}

function recordTitle(row: WebsiteRow) {
  for (const key of ["title", "name", "reviewerName"]) {
    const value = row.fields[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return "Website submission";
}

function fieldLabel(value: string) {
  return value.replace(/([a-z])([A-Z])/gu, "$1 $2").replace(/^./u, letter => letter.toUpperCase());
}

function fieldValue(value: unknown) {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string" || typeof value === "number") return String(value);
  return value == null ? "—" : JSON.stringify(value);
}

export function Website() {
  const [section, setSection] = useState<SectionId>("overview");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [summaryError, setSummaryError] = useState("");
  const [revision, refresh] = useState(0);
  const pendingPublicReviews = count(summary, "testimonials", "pending");
  const pendingEmployeeFeedback = count(summary, "reviews", "pending");
  const pendingReviews = pendingPublicReviews + pendingEmployeeFeedback;
  const openEnquiries = count(summary, "enquiries", "pending");
  const publishedContent = ["blogs", "vacancies", "content"].reduce(
    (total, kind) => total + count(summary, kind, "approved"), 0,
  );

  useEffect(() => {
    let active = true;
    api<Summary>(path + "/summary")
      .then(data => { if (active) { setSummary(data); setSummaryError(""); } })
      .catch(cause => { if (active) setSummaryError(message(cause)); });
    return () => { active = false; };
  }, [revision]);

  return <section className="website-studio" aria-label="Website management dashboard">
    <header className="website-hero">
      <div className="website-hero-copy">
        <span className="website-eyebrow">NEST INDIA · WEBSITE STUDIO</span>
        <h2>Manage your website</h2>
        <p>Review incoming feedback, respond to enquiries, and publish approved content from one workspace.</p>
      </div>
      <button className="website-refresh" type="button" onClick={() => refresh(value => value + 1)}>
        <span aria-hidden="true">↻</span> Refresh dashboard
      </button>
      <span className="website-orb website-orb-one" aria-hidden="true" />
      <span className="website-orb website-orb-two" aria-hidden="true" />
    </header>

    {summaryError && <p className="error" role="alert">{summaryError}</p>}

    <div className="website-stats" aria-label="Website activity summary">
      <article className="website-stat">
        <span className="website-stat-icon website-icon-violet" aria-hidden="true">✦</span>
        <span className="website-stat-label">Total submissions</span>
        <strong>{summary?.total ?? "—"}</strong>
        <small>Across all website sections</small>
      </article>
      <article className="website-stat">
        <span className="website-stat-icon website-icon-amber" aria-hidden="true">◷</span>
        <span className="website-stat-label">Reviews to audit</span>
        <strong>{summary ? pendingReviews : "—"}</strong>
        <small>Public and employee feedback</small>
      </article>
      <article className="website-stat">
        <span className="website-stat-icon website-icon-blue" aria-hidden="true">✉</span>
        <span className="website-stat-label">Open enquiries</span>
        <strong>{summary ? openEnquiries : "—"}</strong>
        <small>Waiting for an admin decision</small>
      </article>
      <article className="website-stat">
        <span className="website-stat-icon website-icon-green" aria-hidden="true">↗</span>
        <span className="website-stat-label">Published content</span>
        <strong>{summary ? publishedContent : "—"}</strong>
        <small>Blogs, vacancies, and site content</small>
      </article>
    </div>

    <nav className="website-tabs" aria-label="Website management sections">
      {sections.map(item => (
        <button key={item.id} type="button" className={section === item.id ? "active" : ""}
          aria-current={section === item.id ? "page" : undefined} onClick={() => setSection(item.id)}>
          {item.label}
          {item.id === "testimonials" && pendingPublicReviews > 0 && <span className="website-tab-count">{pendingPublicReviews}</span>}
          {item.id === "reviews" && pendingEmployeeFeedback > 0 && <span className="website-tab-count">{pendingEmployeeFeedback}</span>}
          {item.id === "enquiries" && openEnquiries > 0 && <span className="website-tab-count">{openEnquiries}</span>}
        </button>
      ))}
    </nav>

    {section === "overview"
      ? <Overview summary={summary} onOpen={setSection} />
      : <Records key={section} kind={section} onUpdated={() => refresh(value => value + 1)} />}
  </section>;
}

function Overview({ summary, onOpen }: { summary: Summary | null; onOpen: (section: SectionId) => void }) {
  return <div className="website-overview">
    <section className="website-overview-card">
      <div className="website-section-heading">
        <div>
          <span className="website-eyebrow website-eyebrow-dark">WORKFLOW</span>
          <h3>Keep your site moving</h3>
          <p>Start with items that need attention, then create or publish content.</p>
        </div>
      </div>
      <div className="website-shortcuts">
        <button type="button" className="website-shortcut" onClick={() => onOpen("testimonials")}>
          <span className="website-shortcut-icon">✦</span>
          <span><strong>Audit reviews</strong><small>{count(summary, "testimonials", "pending")} public reviews awaiting moderation</small></span>
          <span className="website-shortcut-arrow" aria-hidden="true">→</span>
        </button>
        <button type="button" className="website-shortcut" onClick={() => onOpen("enquiries")}>
          <span className="website-shortcut-icon">✉</span>
          <span><strong>Handle enquiries</strong><small>{count(summary, "enquiries", "pending")} enquiries waiting for review</small></span>
          <span className="website-shortcut-arrow" aria-hidden="true">→</span>
        </button>
        <button type="button" className="website-shortcut" onClick={() => onOpen("blogs")}>
          <span className="website-shortcut-icon">✎</span>
          <span><strong>Manage blog posts</strong><small>{count(summary, "blogs", "approved")} posts currently published</small></span>
          <span className="website-shortcut-arrow" aria-hidden="true">→</span>
        </button>
      </div>
    </section>

    <aside className="website-privacy-card">
      <span className="website-privacy-icon" aria-hidden="true">◎</span>
      <h3>Review before publishing</h3>
      <p>Only approve public testimonials after an admin audit and with the reviewer’s explicit publishing consent. Employee-linked feedback stays private to that employee.</p>
      <button type="button" className="website-text-button" onClick={() => onOpen("reviews")}>View employee feedback <span aria-hidden="true">→</span></button>
    </aside>
  </div>;
}

function Records({ kind, onUpdated }: { kind: string; onUpdated: () => void }) {
  const [page, go] = useState(1);
  const [revision, refresh] = useState(0);
  const [rows, setRows] = useState<WebsiteRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const publication = publications.includes(kind);
  const privateFeedback = kind === "reviews";
  const title = sections.find(item => item.id === kind)?.label ?? fieldLabel(kind);
  const visibleRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query ? rows.filter(row => JSON.stringify(row.fields).toLowerCase().includes(query)) : rows;
  }, [rows, search]);

  useEffect(() => {
    let active = true;
    setBusy(true);
    setError("");
    api<WebsiteRow[]>(`${path}?kind=${encodeURIComponent(kind)}&page=${page}`)
      .then(data => { if (active) setRows(data); })
      .catch(cause => { if (active) setError(message(cause)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [kind, page, revision]);

  async function createDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setBusy(true);
    setError("");
    try {
      const { token } = await api<{ token: string }>("/auth/csrf-token");
      await api(path, {
        kind,
        fields: { title: String(values.get("title") ?? ""), body: String(values.get("body") ?? "") },
      }, token);
      form.reset();
      setCreating(false);
      go(1);
      refresh(value => value + 1);
      onUpdated();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function updateRecord(event: FormEvent<HTMLFormElement>, row: WebsiteRow) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const fields = publication
      ? { title: String(values.get("title") ?? ""), body: String(values.get("body") ?? "") }
      : undefined;
    setBusy(true);
    setError("");
    try {
      const { token } = await api<{ token: string }>("/auth/csrf-token");
      await api(`${path}/${row._id}`, {
        ...(fields ? { fields } : {}),
        status: String(values.get("status") ?? row.status),
        note: String(values.get("note") ?? ""),
        revision: row.revision,
      }, token, "PATCH");
      refresh(value => value + 1);
      onUpdated();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function moderate(row: WebsiteRow, status: "approved" | "rejected") {
    setBusy(true);
    setError("");
    try {
      const { token } = await api<{ token: string }>("/auth/csrf-token");
      await api(`${path}/${row._id}`, {
        status, note: row.note ?? "", revision: row.revision,
      }, token, "PATCH");
      refresh(value => value + 1);
      onUpdated();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  return <section className="website-records">
    <header className="website-records-header">
      <div>
        <span className="website-eyebrow website-eyebrow-dark">CONTENT WORKSPACE</span>
        <h3>{title}</h3>
        <p>{privateFeedback
          ? "Audited employee-linked feedback is visible only to the employee; it is not published publicly."
          : kind === "testimonials"
            ? "Audit each review. Approval publishes it only when the reviewer gave public consent."
            : kind === "enquiries"
              ? "Review incoming messages and keep internal follow-up notes."
              : publication
                ? "Create drafts, review them, and publish approved website content."
                : "Review and update website submissions."}</p>
      </div>
      <div className="website-record-tools">
        <label className="website-search">
          <span aria-hidden="true">⌕</span>
          <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search this page" />
        </label>
        <button className="secondary" type="button" disabled={busy} onClick={() => refresh(value => value + 1)}>Refresh</button>
        {publication && <button className="primary" type="button" onClick={() => setCreating(value => !value)}>
          {creating ? "Close editor" : "+ Create draft"}
        </button>}
      </div>
    </header>

    {publication && creating && <form className="website-editor website-create" onSubmit={event => void createDraft(event)}>
      <h4>New draft</h4>
      <label>Title<input name="title" maxLength={120} required /></label>
      <label>Article body<textarea name="body" rows={6} maxLength={12000} required /></label>
      <button className="primary" disabled={busy}>Save draft</button>
    </form>}

    {error && <p className="error" role="alert">{error}</p>}
    {busy && !rows.length && <div className="website-loading" role="status">Loading {title.toLowerCase()}…</div>}
    {!busy && !visibleRows.length && !error && <div className="website-empty">
      <span aria-hidden="true">{kind === "enquiries" ? "✉" : kind === "testimonials" || privateFeedback ? "✦" : "▤"}</span>
      <h4>{search ? "No matching records" : `No ${title.toLowerCase()} yet`}</h4>
      <p>{search ? "Try another search term." : publication ? "Create a draft when you’re ready to update the website." : "New submissions will appear here."}</p>
    </div>}

    <div className="website-record-grid">
      {visibleRows.map(row => {
        const consent = row.fields.publishConsent === true;
        const canPublishReview = kind === "testimonials" && consent && row.status !== "approved";
        const canApprovePrivate = privateFeedback && row.status === "pending";
        return <article className="website-record" key={`${row._id}:${row.revision}`}>
          <header className="website-record-heading">
            <div>
              <span className={`website-status website-status-${row.status}`}>{fieldLabel(row.status)}</span>
              <h4>{recordTitle(row)}</h4>
              <time dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleString("en-IN", {
                dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
              })}</time>
            </div>
            {typeof row.fields.rating === "number" && <span className="website-rating" aria-label={`Rated ${row.fields.rating} out of 5`}>
              {row.fields.rating} <span aria-hidden="true">★</span>
            </span>}
          </header>

          {kind === "testimonials" && <div className={`website-consent ${consent ? "consent-yes" : "consent-no"}`}>
            {consent ? "✓ Public publishing consent recorded" : "Publishing consent not recorded"}
          </div>}

          <dl className="website-field-list">
            {Object.entries(row.fields).filter(([key]) => key !== "title" && key !== "body").map(([key, value]) => (
              <div key={key}><dt>{fieldLabel(key)}</dt><dd>{fieldValue(value)}</dd></div>
            ))}
          </dl>
          {typeof row.fields.body === "string" && <p className="website-record-body">{row.fields.body}</p>}
          {row.fields.hasResume === true && <a className="website-resume-link" href={apiUrl(`${path}/${row._id}/resume`)}>Download resume</a>}

          <form className="website-editor" onSubmit={event => void updateRecord(event, row)}>
            {publication && <>
              <label>Title<input name="title" maxLength={120} defaultValue={String(row.fields.title ?? "")} required /></label>
              <label>Article body<textarea name="body" rows={5} maxLength={12000} defaultValue={String(row.fields.body ?? "")} required /></label>
            </>}
            <label>Admin audit note<textarea name="note" rows={2} maxLength={2000} defaultValue={row.note ?? ""} placeholder="Record your review or follow-up" /></label>
            <div className="website-record-actions">
              <label>Status<select name="status" defaultValue={row.status}>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
              </select></label>
              <button className="secondary" disabled={busy}>Save review</button>
            </div>
            {(canPublishReview || canApprovePrivate) && <button className="primary website-approve" type="button" disabled={busy}
              onClick={() => void moderate(row, "approved")}>
              {canPublishReview ? "Approve & publish" : "Approve for employee"}
            </button>}
            {row.status !== "rejected" && <button className="website-reject" type="button" disabled={busy}
              onClick={() => void moderate(row, "rejected")}>Reject</button>}
          </form>

          {row.history?.length ? <details className="website-audit-history">
            <summary>Audit history · {row.history.length}</summary>
            {row.history.map((item, index) => <p key={`${item.at}:${index}`}>
              {new Date(item.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} · {item.actor} · {item.action}
            </p>)}
          </details> : null}
        </article>;
      })}
    </div>

    <footer className="website-pagination">
      <span>Page {page}</span>
      <div>
        <button className="secondary" type="button" disabled={busy || page === 1} onClick={() => go(value => value - 1)}>Previous</button>
        <button className="secondary" type="button" disabled={busy || rows.length < 20} onClick={() => go(value => value + 1)}>Next</button>
      </div>
    </footer>
  </section>;
}
