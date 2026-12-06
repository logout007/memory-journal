import { useEffect, useMemo } from 'react';
import { Canvas, Line, Path, Skia, vec } from '@shopify/react-native-skia';
import { Easing, cancelAnimation, useDerivedValue, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useReducedMotion } from './motion';
import { c } from './theme';

const SIZE = 96;
const PAD = 8;

/** Fingerprint whorl: concentric open arcs, each a different sweep so it reads as ridges. */
function glyph() {
  const p = Skia.PathBuilder.Make();
  const cx = SIZE / 2;
  const cy = SIZE / 2 + 2;
  const rings: [number, number, number][] = [
    [6, 200, 520],
    [13, 160, 560],
    [20, 190, 530],
    [27, 150, 570],
    [34, 175, 545],
    [41, 205, 515],
  ];
  for (const [r, a0, a1] of rings) {
    for (let a = a0; a <= a1; a += 6) {
      const t = (a * Math.PI) / 180;
      const x = cx + r * Math.cos(t);
      const y = cy + r * Math.sin(t);
      if (a === a0) p.moveTo(x, y);
      else p.lineTo(x, y);
    }
  }
  return p.build();
}

/** Skia fingerprint glyph; while `scanning` a scan line sweeps top to bottom and back (1.8 s). */
export function Fingerprint({ scanning }: { scanning: boolean }) {
  const reduced = useReducedMotion();
  const path = useMemo(glyph, []);
  const t = useSharedValue(0);
  useEffect(() => {
    cancelAnimation(t);
    if (scanning && !reduced) {
      t.value = 0;
      t.value = withRepeat(withTiming(1, { duration: 1800, easing: Easing.inOut(Easing.quad) }), -1, true);
    } else t.value = 0.5;
    return () => cancelAnimation(t);
  }, [scanning, reduced, t]);
  const p1 = useDerivedValue(() => vec(PAD, PAD + t.value * (SIZE - 2 * PAD)));
  const p2 = useDerivedValue(() => vec(SIZE - PAD, PAD + t.value * (SIZE - 2 * PAD)));
  return (
    <Canvas style={{ width: SIZE, height: SIZE }}>
      <Path path={path} color={scanning ? c.glow : c.glowDim} style="stroke" strokeWidth={2} strokeCap="round" />
      {scanning ? <Line p1={p1} p2={p2} color={c.glow} strokeWidth={2} /> : null}
    </Canvas>
  );
}
