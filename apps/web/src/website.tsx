import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { api, apiUrl, message } from "./api";
import "./website.css";

const path = "/website/admin";
const blogViews = [
  { id: "", label: "All posts" },
  { id: "pending", label: "Drafts" },
  { id: "approved", label: "Published" },
  { id: "rejected", label: "Rejected" },
];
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

function auditLabel(history: NonNullable<WebsiteRow["history"]>, index: number) {
  const action = history[index].action;
  // Earlier versions recorded the current status on every save.
  if (action === "updated / approved" && history[index - 1]?.action === action) {
    return "Saved while already approved";
  }
  return action;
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
      : <Records key={section} kind={section} summary={summary} revision={revision} onUpdated={() => refresh(value => value + 1)} />}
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

function Records({ kind, summary, revision, onUpdated }: { kind: string; summary: Summary | null; revision: number; onUpdated: () => void }) {
  const [page, go] = useState(1);
  const isBlog = kind === "blogs";
  const [filter, setFilter] = useState("");
  const [notice, setNotice] = useState("");
  const saving = useRef(false);
  const [rows, setRows] = useState<WebsiteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const publication = publications.includes(kind);
  const privateFeedback = kind === "reviews";
  const title = sections.find(item => item.id === kind)?.label ?? fieldLabel(kind);
  const titleSearch = isBlog ? search.trim() : "";
  const visibleRows = useMemo(() => {
    if (isBlog) return rows.filter(row => !filter || row.status === filter);
    const query = search.trim().toLowerCase();
    return query ? rows.filter(row => JSON.stringify(row.fields).toLowerCase().includes(query)) : rows;
  }, [rows, search, isBlog, filter]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ kind, page: String(page) });
    if (filter) params.set("status", filter);
    if (titleSearch) params.set("search", titleSearch);
    const timer = window.setTimeout(() => {
      api<WebsiteRow[]>(path + "?" + params)
        .then(data => {
          if (!active) return;
          setRows(data);
          if (!data.length && page > 1) go(page - 1);
        })
        .catch(cause => { if (active) { setRows([]); setError(message(cause)); } })
        .finally(() => { if (active) setLoading(false); });
    }, titleSearch ? 250 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [kind, page, revision, filter, titleSearch]);

  async function createDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    saving.current = true;
    setNotice("");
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
      setFilter(isBlog ? "pending" : "");
      setSearch("");
      setNotice("Draft saved.");
      onUpdated();
    } catch (cause) {
      setError(message(cause));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function updateRecord(event: FormEvent<HTMLFormElement>, row: WebsiteRow) {
    event.preventDefault();
    if (saving.current || loading) return;
    const button = (event.nativeEvent as SubmitEvent).submitter;
    const status = button instanceof HTMLButtonElement && button.value ? button.value : row.status;
    const values = new FormData(event.currentTarget);
    const fields = publication
      ? { title: String(values.get("title") ?? "").trim(), body: String(values.get("body") ?? "").trim() }
      : undefined;
    const note = String(values.get("note") ?? "").trim();
    const changed = fields && (fields.title !== row.fields.title || fields.body !== row.fields.body);
    if (status === row.status && !changed && note === (row.note ?? "")) {
      setNotice("No changes to save.");
      return;
    }
    saving.current = true;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const { token } = await api<{ token: string }>("/auth/csrf-token");
      const saved = await api<WebsiteRow>(path + "/" + row._id, {
        ...(fields ? { fields } : {}), status, note, revision: row.revision,
      }, token, "PATCH");
      setRows(previous => previous.map(item => item._id === saved._id ? saved : item));
      setNotice(saved.status === row.status ? "Changes saved." :
        publication && saved.status === "approved" ? "Published." :
        publication && saved.status === "pending" ? "Moved to drafts." : "Status updated.");
      onUpdated();
    } catch (cause) {
      setError(message(cause));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return <section className="website-records">
    <header className="website-records-header">
      <div>
        <span className="website-eyebrow website-eyebrow-dark">CONTENT WORKSPACE</span>
        <h3>{isBlog ? "Blog management" : title}</h3>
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
          <input type="search" value={search} aria-label={isBlog ? "Search blog titles" : "Search this page"}
            maxLength={120} onChange={event => { setSearch(event.target.value); go(1); setNotice(""); }}
            placeholder={isBlog ? "Search all blog titles" : "Search this page"} />
        </label>
        <button className="secondary" type="button" disabled={busy || loading} onClick={onUpdated}>Refresh</button>
        {publication && <button className="primary" type="button" onClick={() => setCreating(value => !value)}>
          {creating ? "Close editor" : "+ Create draft"}
        </button>}
      </div>
    </header>

    {isBlog && <div className="blog-views" role="group" aria-label="Blog status">
      {blogViews.map(view => <button type="button" key={view.id} aria-pressed={filter === view.id}
        disabled={busy} onClick={() => { setFilter(view.id); go(1); setNotice(""); }}>
        {view.label}<strong>{summary ? count(summary, "blogs", view.id) : "—"}</strong>
      </button>)}
    </div>}
    {notice && <p className="website-notice" role="status">{notice}</p>}
    {publication && creating && <form className="website-editor website-create" onSubmit={event => void createDraft(event)}>
      <h4>New draft</h4>
      <label>Title<input name="title" maxLength={120} required /></label>
      <label>Article body<textarea name="body" rows={6} maxLength={12000} required /></label>
      <button className="primary" disabled={busy}>Save draft</button>
    </form>}

    {error && <p className="error" role="alert">{error}</p>}
    {loading && <div className="website-loading" role="status">Loading {title.toLowerCase()}…</div>}
    {!loading && !busy && !visibleRows.length && !error && <div className="website-empty">
      <span aria-hidden="true">{kind === "enquiries" ? "✉" : kind === "testimonials" || privateFeedback ? "✦" : "▤"}</span>
      <h4>{search ? "No matching records" : isBlog && filter
        ? `No ${filter === "pending" ? "drafts" : filter === "approved" ? "published posts" : "rejected posts"}`
        : `No ${title.toLowerCase()} yet`}</h4>
      <p>{search ? "Try another search term." : publication ? "Create a draft when you’re ready to update the website." : "New submissions will appear here."}</p>
    </div>}

    <div className={isBlog ? "website-record-grid blog-records" : "website-record-grid"} hidden={loading}>
      {visibleRows.map(row => {
        const consent = row.fields.publishConsent === true;
        const canApprove = row.status !== "approved" && (kind !== "testimonials" || consent);
        const statusLabel = publication && row.status === "approved" ? "Published"
          : publication && row.status === "pending" ? "Draft" : fieldLabel(row.status);
        return <article className="website-record" key={`${row._id}:${row.revision}`}>
          <header className="website-record-heading">
            <div>
              <span className={`website-status website-status-${row.status}`}>{statusLabel}</span>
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
          {typeof row.fields.body === "string" && (isBlog
            ? <details className="blog-preview"><summary>Preview article · {row.fields.body.trim().split(/\s+/u).length} words</summary>
                <p className="website-record-body">{row.fields.body}</p></details>
            : <p className="website-record-body">{row.fields.body}</p>)}
          {row.fields.hasResume === true && <a className="website-resume-link" href={apiUrl(`${path}/${row._id}/resume`)}>Download resume</a>}

          <form className="website-editor" onSubmit={event => void updateRecord(event, row)}>
            {isBlog && <details className="blog-edit"><summary>Edit post</summary>
              <label>Title<input name="title" maxLength={120} defaultValue={String(row.fields.title ?? "")} required /></label>
              <label>Article body<textarea name="body" rows={12} maxLength={12000} defaultValue={String(row.fields.body ?? "")} required /></label>
            </details>}
            {publication && !isBlog && <>
              <label>Title<input name="title" maxLength={120} defaultValue={String(row.fields.title ?? "")} required /></label>
              <label>Article body<textarea name="body" rows={5} maxLength={12000} defaultValue={String(row.fields.body ?? "")} required /></label>
            </>}
            <label>Admin audit note<textarea name="note" rows={2} maxLength={2000} defaultValue={row.note ?? ""} placeholder="Record your review or follow-up" /></label>
            <div className="website-record-actions">
              <button className="secondary" type="submit" disabled={busy || loading}>
                {publication && row.status === "approved" ? "Save published changes" : publication ? "Save changes" : "Save note"}
              </button>
              {canApprove && <button className="primary" type="submit" value="approved" disabled={busy || loading}>
                {publication || kind === "testimonials" ? "Approve & publish" : privateFeedback ? "Approve for employee" : "Approve"}
              </button>}
              {row.status !== "pending" && <button className="secondary" type="submit" value="pending" disabled={busy || loading}>
                {publication ? "Move to draft" : "Return to pending"}
              </button>}
              {row.status !== "rejected" && <button className="website-reject" type="submit" value="rejected" disabled={busy || loading}>Reject</button>}
            </div>
          </form>

          {row.history?.length ? <details className="website-audit-history">
            <summary>Audit history · {row.history.length}</summary>
            {row.history.map((item, index, history) => <p key={`${item.at}:${index}`}>
              {new Date(item.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} · {item.actor} · {auditLabel(history, index)}
            </p>)}
          </details> : null}
        </article>;
      })}
    </div>

    <footer className="website-pagination">
      <span>Page {page}</span>
      <div>
        <button className="secondary" type="button" disabled={busy || loading || page === 1} onClick={() => go(value => value - 1)}>Previous</button>
        <button className="secondary" type="button" disabled={busy || loading || rows.length < 20} onClick={() => go(value => value + 1)}>Next</button>
      </div>
    </footer>
  </section>;
}
