import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api, message } from "./api";
import { Challenge, challengeEnabled, GoogleLogin, PortalFrame } from "./portal";

async function post<T = void>(path: string, body: object = {}) {
  const { token } = await api<{ token: string }>("/auth/csrf-token");
  return api<T>("/company/" + path, body, token);
}

const fields = [
  ["legalName", "Legal company name"], ["name", "Company display name"], ["owner", "Your full name"],
  ["phone", "Business phone"], ["businessType", "Business type"], ["country", "Country"], ["address", "Registered address"],
];

export function CompanyAccess({ signup }: { signup: boolean }) {
  const [sent, setSent] = useState(false);
  const [googleProof, setGoogleProof] = useState("");
  const [created, setCreated] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [captcha, setCaptcha] = useState("");
  const [attempt, setAttempt] = useState(0);
  const challenge = !sent;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await authenticate(Object.fromEntries(new FormData(e.currentTarget)));
  }
  async function authenticate(values: Record<string, FormDataEntryValue>) {
    if (busy) return;
    if (challenge && challengeEnabled && !captcha) {
      setError("Complete the security check first.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (!signup) {
        await post("login", { ...values, captcha: captcha || undefined });
        location.hash = "company";
      } else if (!sent && values.credential) {
        const verified = await post<{ email: string; code: string }>("google", { ...values, captcha: captcha || undefined });
        setEmail(verified.email);
        setGoogleProof(verified.code);
        setSent(true);
      } else if (!sent) {
        await post("code", { email, captcha: captcha || undefined });
        setSent(true);
      } else {
        await post("signup", googleProof ? { ...values, code: googleProof } : values);
        setGoogleProof("");
        setCreated(true);
      }
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
      setCaptcha("");
      setAttempt(n => n + 1);
    }
  }
  if (created) return <PortalFrame title="Email verified" subtitle="Sign in as a company owner to open your workspace.">
    <a className="login-submit" href="#company-login">Company owner sign in</a>
  </PortalFrame>;
  return <PortalFrame title={signup ? "Sign Up" : "Company sign in"}
    subtitle={!signup ? "Sign in with your company owner account." : googleProof
      ? "Google verified your email. Complete your company details and set a backup password within 10 minutes."
      : sent
      ? "Enter the code sent to your company email within 10 minutes and complete your profile."
      : "Register your company for a seven-day trial. We’ll verify your work email first."}>
    {signup && <div className="signup-progress" aria-label={sent ? "Step 2 of 2" : "Step 1 of 2"}>
      <span aria-current={!sent ? "step" : undefined}>1. Verify email</span>
      <span aria-current={sent ? "step" : undefined}>2. Company details</span>
    </div>}
    <form onSubmit={submit} aria-busy={busy}>
      <label>Company email<span className="login-input">
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m4 7 8 6 8-6" /></svg>
        <input placeholder="you@company.com" name="email" type="email" required autoComplete="email" maxLength={180}
        readOnly={sent} value={email} onChange={e => setEmail(e.target.value.trim())} /></span></label>
      {sent && <>
        {!googleProof && <label>Verification code<input name="code" placeholder="8-digit code" required inputMode="numeric" pattern="[0-9]{8}" maxLength={8} autoComplete="one-time-code" /></label>}
        <button className="login-forgot" type="button" disabled={busy} onClick={() => { setSent(false); setGoogleProof(""); setError(""); }}>{googleProof ? "Use another account" : "Change email or request another code"}</button>
        <div className="company-fields">{fields.map(([name, label]) =>
          <label key={name}>{label}<input name={name} type={name === "phone" ? "tel" : "text"} required maxLength={name === "phone" ? 25 : 180} /></label>)}</div>
      </>}
      {(!signup || sent) && <label>Password<input name="password" placeholder={signup ? "Create a password" : "Enter your password"} type="password" required minLength={14} maxLength={72}
        autoComplete={signup ? "new-password" : "current-password"} />{signup && <small>Use at least 14 characters, up to 72 bytes.</small>}</label>}
      {challenge && <Challenge key={attempt} action={signup ? "signup" : "company"} onToken={setCaptcha} />}
      {error && <p role="alert" className="error">{error}</p>}
      <button className="login-submit" disabled={busy || (challenge && challengeEnabled && !captcha)}>
        {busy ? "Please wait…" : signup ? sent ? "Create company workspace" : "Send verification code" : "Sign in"}
      </button>
    </form>
    {!sent && <GoogleLogin onCredential={credential => void authenticate({ credential })} />}
    <div className="auth-links">
      {signup ? <p>Already registered? <a href="#company-login">Company owner sign in</a></p> : <a href="#signup">Sign Up</a>}
      <a href="#login">Employee sign in</a>
    </div>
  </PortalFrame>;
}

type Workspace = { name: string; status: string; endsAt: string; departments: { name: string }[] };
export function CompanyWorkspace() {
  const [data, setData] = useState<Workspace>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    try { setData(await api<Workspace>("/company/workspace")); }
    catch (cause) { setData(undefined); setError(message(cause)); }
  }
  useEffect(() => { void load(); }, []);
  async function change(form?: HTMLFormElement) {
    setBusy(true);
    setError("");
    try {
      if (form) {
        await post("departments", { name: new FormData(form).get("name") });
        form.reset();
        await load();
      } else {
        await post("logout");
        location.hash = "company-login";
      }
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  return <main className="company-home">
    <header className="section-heading"><strong>NEST India · Company Admin</strong>
      <button disabled={busy} className="secondary" onClick={() => void change()}>Sign out</button></header>
    {error && <p role="alert" className="error">{error} <a href="#company-login">Sign in again</a></p>}
    {data ? <>
      <h1>{data.name}</h1>
      <p>Subscription · {data.status} until {new Date(data.endsAt).toLocaleString("en-IN")}</p>
      <section className="panel">
        <h2>Departments ({data.departments.length})</h2>
        <ul>{data.departments.map(d => <li key={d.name}>{d.name}</li>)}</ul>
        <form className="actions" onSubmit={e => { e.preventDefault(); void change(e.currentTarget); }}>
          <label>Department name<input name="name" required maxLength={180} /></label>
          <button className="primary" disabled={busy}>Add department</button>
        </form>
      </section>
    </> : !error && <p role="status">Loading company workspace…</p>}
  </main>;
}

type Summary = { total: number; trial: number; paid: number; suspended: number; recent: { _id: string; name: string; status: string }[] };
export function PlatformOverview() {
  const [data, setData] = useState<Summary>();
  const [error, setError] = useState("");
  useEffect(() => { void api<Summary>("/admin/companies").then(setData).catch(cause => setError(message(cause))); }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Loading companies…</p>;
  return <>
    <div className="platform-stats">{Object.entries({ Companies: data.total, Trials: data.trial, Paid: data.paid, Suspended: data.suspended })
      .map(([label, count]) => <section className="panel metric" key={label}><h2>{label}</h2><strong>{count}</strong></section>)}</div>
    <section className="panel"><h2>Recently registered companies</h2>
      {!data.recent.length && <p>No companies registered yet.</p>}
      {data.recent.map(row => <p key={row._id}>{row.name} · {row.status}</p>)}
    </section>
  </>;
}
