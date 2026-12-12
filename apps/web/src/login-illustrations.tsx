import { useEffect, useRef, useState } from "react";

const turn = Math.PI * 2;
const points = Array.from({ length: 6200 }, (_, i) => {
  const y = 1 - (2 * i + 1) / 6200;
  const radius = Math.sqrt(1 - y * y);
  const angle = i * 2.399963;
  return [radius * Math.cos(angle), y, radius * Math.sin(angle)];
});

export function LoginIllustrations() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [paused, setPaused] = useState(false);
  const elapsed = useRef(0);

  useEffect(() => {
    const surface = canvas.current!;
    const ctx = surface.getContext("2d");
    if (!ctx) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let last = performance.now();
    function draw(now: number) {
      const c = ctx!;
      const animate = !paused && !motion.matches;
      if (animate) elapsed.current += Math.min(50, now - last);
      last = now;
      const t = elapsed.current / 1000;
      c.clearRect(-320, -320, 640, 640);
      const cos = Math.cos(t * .14), sin = Math.sin(t * .14);
      const glow = c.createRadialGradient(0, 0, 100, 0, 0, 278);
      glow.addColorStop(0, "#07314c");
      glow.addColorStop(.54, "#117096");
      glow.addColorStop(.57, "#38dbff55");
      glow.addColorStop(1, "#0785ba00");
      c.fillStyle = glow;
      c.fillRect(-280, -280, 560, 560);
      c.fillStyle = "#a2faff";
      for (const [x, y, z] of points) {
        const depth = z * cos + x * sin;
        if (depth < 0) continue;
        const px = x * cos - z * sin;
        const wave = Math.sin(x * 8 + Math.sin(y * 9)) + Math.cos(z * 11 + y * 5) + Math.sin(y * 14 + x * 4);
        c.globalAlpha = wave > 0 ? .95 : .23;
        const size = wave > 0 ? 2.6 : 1.6;
        c.fillRect(200 * px - 55 * y, 55 * px + 200 * y, size, size);
      }
      c.globalAlpha = 1;
      for (const [i, tilt] of [-.48, .36, -1.12].entries()) {
        c.save();
        c.rotate(tilt);
        const a = 278 + i * 9, b = 80 + i * 21;
        const orange = i === 0;
        c.strokeStyle = orange ? "#ff994e" : "#72ecff";
        c.beginPath();
        c.ellipse(0, 0, a, b, 0, -.83, Math.PI + .83);
        c.globalAlpha = orange ? .9 : .54;
        c.stroke();
        c.globalAlpha = 1;
        const phase = (t * .52 + i * 2.1 + .45) % turn;
        if (phase < Math.PI + .83 || phase > turn - .83) {
          c.shadowColor = c.strokeStyle;
          c.shadowBlur = 16;
          c.fillStyle = c.strokeStyle;
          c.beginPath();
          c.arc(a * Math.cos(phase), b * Math.sin(phase), 6, 0, turn);
          c.fill();
          c.fillStyle = "white";
          c.fill();
        }
        c.restore();
      }
      if (animate) frame = requestAnimationFrame(draw);
    }
    function restart() {
      cancelAnimationFrame(frame);
      draw(performance.now());
    }
    ctx.setTransform(1.5, 0, 0, 1.5, 480, 480);
    motion.addEventListener("change", restart);
    restart();
    return () => {
      cancelAnimationFrame(frame);
      motion.removeEventListener("change", restart);
    };
  }, [paused]);

  return <div className="login-art">
    <canvas ref={canvas} width="960" height="960" aria-hidden="true" />
    <button type="button" aria-label={paused ? "Play animation" : "Pause animation"} onClick={() => setPaused(!paused)}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d={paused ? "M4 2v12l10-6Z" : "M3 2h3v12H3zm7 0h3v12h-3z"} /></svg>
    </button>
  </div>;
}
