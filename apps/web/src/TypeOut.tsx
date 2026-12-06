import { useEffect, useState } from 'react';

const TICK_MS = 25;
const MAX_MS = 1500;

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Types text out at 25 ms per character (whole reveal capped at 1.5 s). Instant under reduced motion. */
export function TypeOut({ text }: { text: string }) {
  const [n, setN] = useState(() => (reduced() ? text.length : 0));
  useEffect(() => {
    if (reduced()) {
      setN(text.length);
      return;
    }
    setN(0);
    const step = Math.max(1, Math.ceil(text.length / (MAX_MS / TICK_MS)));
    const id = setInterval(() => {
      setN((c) => {
        const next = Math.min(text.length, c + step);
        if (next >= text.length) clearInterval(id);
        return next;
      });
    }, TICK_MS);
    return () => clearInterval(id);
  }, [text]);
  return (
    <span className="typeout">
      {text.slice(0, n)}
      {n < text.length && <span className="cursor" aria-hidden />}
    </span>
  );
}
