import { useEffect, useRef } from 'react';

const GRID = 28;
const POINTS = 30;
const FRAME_MS = 1000 / 30;

interface Dot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
}

/** Fixed, full-page canvas: a slowly drifting grid and a few faint points. Cheap by design. */
export function Backdrop() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let w = 0;
    let h = 0;
    let raf = 0;
    let last = 0;
    const dots: Dot[] = Array.from({ length: POINTS }, () => ({
      x: Math.random(),
      y: Math.random(),
      vx: (Math.random() - 0.5) * 0.004,
      vy: (Math.random() - 0.5) * 0.004,
      phase: Math.random() * Math.PI * 2,
    }));

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = innerWidth;
      h = innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(performance.now());
    };

    const draw = (t: number) => {
      ctx.clearRect(0, 0, w, h);
      const drift = reduced.matches ? 0 : (t / 1000) * 3;
      const ox = drift % GRID;
      const oy = (drift * 0.6) % GRID;
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(0, 255, 156, 0.045)';
      ctx.beginPath();
      for (let x = -GRID + ox; x < w + GRID; x += GRID) {
        ctx.moveTo(Math.round(x) + 0.5, 0);
        ctx.lineTo(Math.round(x) + 0.5, h);
      }
      for (let y = -GRID + oy; y < h + GRID; y += GRID) {
        ctx.moveTo(0, Math.round(y) + 0.5);
        ctx.lineTo(w, Math.round(y) + 0.5);
      }
      ctx.stroke();
      for (const d of dots) {
        if (!reduced.matches) {
          d.x = (d.x + d.vx / 30 + 1) % 1;
          d.y = (d.y + d.vy / 30 + 1) % 1;
        }
        const a = 0.1 + 0.12 * (0.5 + 0.5 * Math.sin(t / 1800 + d.phase));
        ctx.fillStyle = `rgba(0, 255, 156, ${a.toFixed(3)})`;
        ctx.fillRect(Math.round(d.x * w), Math.round(d.y * h), 2, 2);
      }
    };

    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (t - last < FRAME_MS) return;
      last = t;
      draw(t);
    };

    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const start = () => {
      stop();
      if (reduced.matches || document.hidden) return;
      raf = requestAnimationFrame(tick);
    };

    const onVisibility = () => (document.hidden ? stop() : start());
    const onMotion = () => {
      start();
      draw(performance.now());
    };

    resize();
    start();
    addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibility);
    reduced.addEventListener('change', onMotion);
    return () => {
      stop();
      removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
      reduced.removeEventListener('change', onMotion);
    };
  }, []);

  return <canvas ref={ref} className="backdrop" aria-hidden />;
}
