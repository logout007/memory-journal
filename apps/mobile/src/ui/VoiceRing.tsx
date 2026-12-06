import { useEffect, useMemo } from 'react';
import { Pressable } from 'react-native';
import { BlurMask, Canvas, Circle, Group, Line, Path, Skia, vec } from '@shopify/react-native-skia';
import {
  Easing,
  cancelAnimation,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useReducedMotion } from './motion';
import { c } from './theme';

const BARS = 28;
const TAU = Math.PI * 2;

// Fixed per-bar ripple offsets (0.35..1) so the ring looks organic but is deterministic.
const RIPPLE = Array.from({ length: BARS }, (_, i) => 0.35 + 0.65 * Math.abs(Math.sin(i * 2.399)));

function Bar({
  i,
  cx,
  size,
  mode,
  level,
  phase,
  reduced,
}: {
  i: number;
  cx: number;
  size: number;
  mode: 'idle' | 'live' | 'busy';
  level: SharedValue<number>;
  phase: SharedValue<number>;
  reduced: boolean;
}) {
  const inner = size * 0.3;
  const base = size * 0.06;
  const maxExtra = size * 0.16;
  const ang = (i / BARS) * TAU - Math.PI / 2;
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  const ripple = RIPPLE[i];

  const len = useDerivedValue(() => {
    'worklet';
    if (mode === 'idle') {
      const k = reduced ? 0.5 : 0.5 + 0.5 * Math.sin(phase.value * TAU);
      return base + maxExtra * 0.25 * k;
    }
    if (mode === 'live') {
      const l = level.value;
      return base + maxExtra * l * (reduced ? 1 : ripple);
    }
    // busy: a bright sweep travels around the ring
    const d = Math.abs(((i / BARS - phase.value + 1.5) % 1) - 0.5);
    return base + maxExtra * 0.7 * Math.max(0, 1 - d * 6);
  });
  const p1 = useDerivedValue(() => {
    'worklet';
    return vec(cx + cos * inner, cx + sin * inner);
  });
  const p2 = useDerivedValue(() => {
    'worklet';
    const r = inner + len.value;
    return vec(cx + cos * r, cx + sin * r);
  });

  return (
    <Line p1={p1} p2={p2} color={c.glow} style="stroke" strokeWidth={Math.max(2, size * 0.018)} strokeCap="round">
      <BlurMask blur={size * 0.025} style="solid" />
    </Line>
  );
}

const micPath = (cx: number, s: number) => {
  const f = (n: number) => (cx + n * s).toFixed(2);
  const r = (n: number) => (n * s).toFixed(2);
  const d =
    `M ${f(-0.5)} ${f(-0.5)} A ${r(0.5)} ${r(0.5)} 0 0 1 ${f(0.5)} ${f(-0.5)} L ${f(0.5)} ${f(0.1)} ` +
    `A ${r(0.5)} ${r(0.5)} 0 0 1 ${f(-0.5)} ${f(0.1)} Z ` +
    `M ${f(-0.95)} ${f(0)} C ${f(-0.95)} ${f(1.05)} ${f(0.95)} ${f(1.05)} ${f(0.95)} ${f(0)} ` +
    `M ${f(0)} ${f(0.8)} L ${f(0)} ${f(1.3)}`;
  return Skia.Path.MakeFromSVGString(d) ?? Skia.Path.Make();
};

export function VoiceRing({
  mode,
  level,
  size = 180,
  onPress,
  accessibilityLabel = 'Voice',
}: {
  mode: 'idle' | 'live' | 'busy';
  level?: SharedValue<number>;
  size?: number;
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  const reduced = useReducedMotion();
  const fallback = useSharedValue(0);
  const lvl = level ?? fallback;
  const phase = useSharedValue(0);
  const cx = size / 2;

  useEffect(() => {
    cancelAnimation(phase);
    phase.value = 0;
    if (reduced || mode === 'live') return;
    const period = mode === 'busy' ? 1400 : 3000;
    phase.value = withRepeat(withTiming(1, { duration: period, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(phase);
  }, [mode, reduced, phase]);

  const coreR = size * 0.2;
  const mic = useMemo(() => micPath(cx, size * 0.055), [cx, size]);

  const canvas = (
    <Canvas style={{ width: size, height: size }}>
      {Array.from({ length: BARS }, (_, i) => (
        <Bar key={i} i={i} cx={cx} size={size} mode={mode} level={lvl} phase={phase} reduced={reduced} />
      ))}
      <Group>
        <Circle cx={cx} cy={cx} r={coreR} color={c.glowFill} />
        <Circle cx={cx} cy={cx} r={coreR} color={c.glow} style="stroke" strokeWidth={2}>
          <BlurMask blur={size * 0.02} style="solid" />
        </Circle>
        <Path path={mic} color={c.glow} style="stroke" strokeWidth={Math.max(2, size * 0.014)} strokeCap="round" />
      </Group>
    </Canvas>
  );

  if (!onPress) return canvas;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel} hitSlop={8}>
      {canvas}
    </Pressable>
  );
}
