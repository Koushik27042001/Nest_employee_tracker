import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { api } from "./api";

const scripts = new Map<string, Promise<void>>();
function load(src: string) {
  const existing = scripts.get(src);
  if (existing) return existing;
  const ready = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => { scripts.delete(src); reject(new Error("Provider unavailable")); };
    document.head.append(script);
  });
  scripts.set(src, ready);
  return ready;
}

const sitekey = import.meta.env.VITE_PORTAL_TURNSTILE_SITE_KEY;
export const challengeEnabled = Boolean(sitekey);
declare global {
  interface Window {
  turnstile: { render(el: HTMLElement, config: object): string; remove(id: string): void };
  google: { accounts: { id: { initialize(options: object): void; renderButton(el: HTMLElement, options: object): void } } };
  }
}

export function Challenge({ action, onToken }: { action: string; onToken: (value: string) => void }) {
  const mount = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!sitekey) return;
    let active = true;
    let widget: string | undefined;
    const clear = () => { if (active) onToken(""); };
    const fail = () => { if (active) { clear(); setFailed(true); } };
    load("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit").then(() => {
      if (!active) return;
      widget = window.turnstile.render(mount.current!, {
        sitekey, action, size: mount.current!.clientWidth < 300 ? "compact" : "flexible",
        callback: (token: string) => { if (active) { setFailed(false); onToken(token); } },
        "expired-callback": clear, "error-callback": fail,
      });
    }).catch(fail);
    return () => {
      active = false;
      if (widget !== undefined) window.turnstile.remove(widget);
    };
  }, [action, onToken]);
  return sitekey ? <><div className="portal-challenge" ref={mount} />{failed && <p className="error" role="alert">Security check unavailable. Refresh to retry.</p>}</> : null;
}

export function GoogleLogin({ onCredential }: { onCredential: (credential: string) => void }) {
  const [clientId, setClientId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const config = useRef<Promise<{ googleClientId: string | null }> | null>(null);
  useEffect(() => {
    let active = true;
    config.current ??= api<{ googleClientId: string | null }>("/auth/providers");
    config.current.then(data => {
      if (active && data?.googleClientId) setClientId(data.googleClientId);
      else if (active) setFailed(true);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [retry]);
  const mount = useRef<HTMLDivElement>(null);
  const handler = useRef(onCredential);
  handler.current = onCredential;
  useEffect(() => {
    if (!clientId) return;
    let active = true;
    load("https://accounts.google.com/gsi/client").then(() => {
      if (!active) return;
      const provider = window.google.accounts.id;
      provider.initialize({ client_id: clientId, callback: ({ credential }: { credential: string }) => {
        if (active) handler.current(credential);
      } });
      provider.renderButton(mount.current!, { type: "standard", theme: "outline", size: "large",
        shape: "rectangular", logo_alignment: "left", text: "continue_with",
        width: Math.min(400, mount.current!.clientWidth) });
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [clientId]);
  if (!clientId && !failed) return null;
  return <><div className="auth-divider">Or continue with</div>
    {failed ? <div className="google-unavailable">
      <button type="button" aria-describedby="google-retry-hint" onClick={() => {
        config.current = null;
        setClientId(null);
        setFailed(false);
        setRetry(value => value + 1);
      }}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.57c2.09-1.92 3.27-4.75 3.27-8.09Z"/>
          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.76c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"/>
          <path fill="#FBBC05" d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88Z"/>
          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.2 1.64l3.15-3.15A10.55 10.55 0 0 0 12 1a11 11 0 0 0-9.82 6.06L5.84 9.9C6.71 7.3 9.14 5.38 12 5.38Z"/>
        </svg>
        Retry Google sign-in
      </button>
      <small id="google-retry-hint">Google is unavailable. You can still use email.</small>
    </div> : <div ref={mount} className="google-login" />}
  </>;
}

export function PortalFrame({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  const base = import.meta.env.BASE_URL;
  useEffect(() => {
    const previous = document.title;
    document.title = title + " | NEST India";
    return () => { document.title = previous; };
  }, [title]);
  return <main className="portal">
    <div className="portal-art"><img src={base + "login/portal-1.webp"} alt="" width="2048" height="2048" /></div>
    <section className="login-panel" aria-labelledby="portal-title">
      <div className="login-content">
        <a className="portal-logo" href="https://nestindia.net/"><img src={base + "NEST_India_Logo.svg"} alt="NEST India" width="1454" height="465" /></a>
        <header><h1 id="portal-title">{title}</h1><p>{subtitle}</p></header>
        {children}
        <footer>© NEST India <a href="https://nestindia.net/privacy.html">Privacy</a>
          <a href="#terms">Terms</a><a href="https://nestindia.net/contact.html#enquiry">Help</a></footer>
      </div>
    </section>
    <div className="portal-art"><img src={base + "login/portal-2.webp"} alt="" width="2048" height="2048" /></div>
  </main>;
}
