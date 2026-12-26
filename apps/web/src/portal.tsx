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
  const config = useRef<Promise<{ googleClientId: string | null }> | null>(null);
  useEffect(() => {
    let active = true;
    config.current ??= api<{ googleClientId: string | null }>("/auth/providers");
    config.current.then(data => {
      if (active && data?.googleClientId) setClientId(data.googleClientId);
    }).catch(() => { /* The password form stays available if the API is offline. */ });
    return () => { active = false; };
  }, []);
  const mount = useRef<HTMLDivElement>(null);
  const handler = useRef(onCredential);
  handler.current = onCredential;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!clientId) return;
    let active = true;
    load("https://accounts.google.com/gsi/client").then(() => {
      if (!active) return;
      const provider = window.google.accounts.id;
      provider.initialize({ client_id: clientId, callback: ({ credential }: { credential: string }) => {
        if (active) handler.current(credential);
      } });
      provider.renderButton(mount.current!, { theme: "outline", size: "large", text: "continue_with",
        width: Math.min(400, mount.current!.clientWidth) });
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [clientId]);
  if (!clientId) return null;
  return <><div className="auth-divider">Or continue with</div><div ref={mount} className="google-login" />
    {failed && <p role="alert">Google sign-in is unavailable. Use your password.</p>}</>;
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
