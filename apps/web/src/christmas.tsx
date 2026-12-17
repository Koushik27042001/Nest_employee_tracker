import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import "./christmas.css";

const month = new Intl.DateTimeFormat("en-GB", { month: "numeric", timeZone: "Asia/Kolkata" });
const isDecember = () => month.format(new Date()) === "12";
const preference = "nest.snow.paused";
const flakes = Array.from({ length: 48 }, (_, i) => ({
  left: ((i * 37 + 5) % 101) + "%",
  width: (2 + i % 4) + "px",
  opacity: .28 + (i % 7) * .1,
  animationDuration: (7 + i * 7 % 11) + "s",
  animationDelay: -(i * 3.71) + "s",
}));

export function Christmas({ children }: { children?: ReactNode }) {
  const [visible, setVisible] = useState(isDecember);
  const [paused, setPaused] = useState(() => {
    try { return localStorage.getItem(preference) === "true"; }
    catch { return false; }
  });
  useEffect(() => {
    const check = () => setVisible(isDecember());
    const timer = window.setInterval(check, 60000);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  if (!visible) return children ?? null;

  function toggleSnow() {
    setPaused(!paused);
    try { localStorage.setItem(preference, String(!paused)); }
    catch { /* The control still works if browser storage is disabled. */ }
  }
  return <section className={children ? "christmas christmas-hero" : "christmas"} aria-label="Christmas greeting">
    <div className="christmas-scene" aria-hidden="true" />
    <div className="christmas-snow" data-paused={paused} aria-hidden="true">
      {flakes.map((style, i) => <i key={i} style={style} />)}
    </div>
    <div className="christmas-message">
      <span>From NEST India</span>
      <strong>Merry Christmas!</strong>
      <p>Wishing you and your loved ones joy and peace.</p>
    </div>
    <button className="christmas-toggle" type="button" onClick={toggleSnow}
      aria-label={paused ? "Resume snowfall" : "Pause snowfall"} title={paused ? "Resume snowfall" : "Pause snowfall"}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d={paused ? "M4 2v12l10-6Z" : "M3 2h3v12H3zm7 0h3v12h-3z"} /></svg>
    </button>
  </section>;
}
