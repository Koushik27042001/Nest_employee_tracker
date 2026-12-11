import { useEffect, useState } from "react";

const slides = [
  ["collaborative-office", "Collaborative office dashboard"],
  ["modern-hr-dashboard", "Modern HR technology dashboard"],
  ["hr-analytics-workspace", "HR analytics workspace"],
] as const;

export function LoginIllustrations() {
  const [slide, setSlide] = useState({ active: 0, previous: 0 });
  const [loaded, setLoaded] = useState<number[]>([]);
  const [paused, setPaused] = useState(false);
  const [canAnimate, setCanAnimate] = useState(false);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const desktop = window.matchMedia("(min-width: 48rem)");
    const update = () => setCanAnimate(!motion.matches && desktop.matches && !document.hidden);
    update();
    motion.addEventListener("change", update);
    desktop.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      motion.removeEventListener("change", update);
      desktop.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  useEffect(() => {
    if (!canAnimate || paused || loaded.length < slides.length) return;
    const timer = window.setTimeout(() => setSlide({ active: (slide.active + 1) % slides.length, previous: slide.active }), 5000);
    return () => window.clearTimeout(timer);
  }, [canAnimate, loaded.length, paused, slide.active]);

  return <section className="login-illustrations" aria-label="Workplace illustrations" data-paused={!canAnimate || paused}>
    <div className="login-slide-frame">
      {slides.map(([file], index) => <picture key={file}
        className={index === slide.active ? "login-slide is-active" : index === slide.previous ? "login-slide is-previous" : "login-slide"}>
        <source media="(min-width: 48rem)" srcSet={`${import.meta.env.BASE_URL}login/${file}.webp`} />
        <img alt="" width={1536} height={864} fetchPriority={index === 0 ? "high" : "low"}
          onLoad={() => setLoaded((current) => current.includes(index) ? current : [...current, index])} />
      </picture>)}
    </div>
    <div className="login-slide-controls" role="group" aria-label="Illustration controls">
      {slides.map(([file, label], index) => <button type="button" className="login-slide-dot" key={file}
        disabled={!loaded.includes(index)} aria-label={label} aria-pressed={index === slide.active}
        onClick={() => setSlide((current) => index === current.active ? current : { active: index, previous: current.active })} />)}
      <button type="button" className="login-slide-pause" onClick={() => setPaused((current) => !current)}
        aria-label={paused ? "Resume slideshow" : "Pause slideshow"}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {paused ? <path d="m9 5 11 7-11 7z" /> : <path d="M9 5v14m6-14v14" />}
        </svg>
        {paused ? "Resume" : "Pause"}
      </button>
    </div>
  </section>;
}
