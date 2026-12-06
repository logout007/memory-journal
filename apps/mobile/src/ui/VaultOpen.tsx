import { useEffect, useRef } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useReducedMotion } from './motion';
import { c } from './theme';

const RINGS = [0, 1, 2];
const MAX = 360;

function Ring({ i, t }: { i: number; t: { value: number } }) {
  const style = useAnimatedStyle(() => {
    const k = Math.min(1, Math.max(0, t.value * 1.4 - i * 0.2));
    return { opacity: (1 - k) * 0.9, transform: [{ scale: 0.15 + k * 0.85 }] };
  });
  return <Animated.View style={[{ position: 'absolute', width: MAX, height: MAX, borderRadius: MAX / 2, borderWidth: 2, borderColor: c.glow }, style]} />;
}

/**
 * Expanding, fading rings over the freshly opened app (about 550 ms).
 * Never blocks anything: it ignores touches, and `onDone` is called exactly once from a
 * 700 ms timeout whether or not the animation reports finishing. Under reduced motion,
 * or if the app goes to the background, it finishes at once.
 */
export function VaultOpen({ onDone }: { onDone: () => void }) {
  const reduced = useReducedMotion();
  const t = useSharedValue(0);
  const done = useRef(false);
  const cb = useRef(onDone);
  cb.current = onDone;
  const finish = () => {
    if (done.current) return;
    done.current = true;
    cb.current();
  };

  useEffect(() => {
    const timer = setTimeout(finish, 700);
    const sub = AppState.addEventListener('change', (st) => st !== 'active' && finish());
    if (!reduced) t.value = withTiming(1, { duration: 550, easing: Easing.out(Easing.cubic) });
    return () => {
      clearTimeout(timer);
      sub.remove();
      cancelAnimation(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reduced motion: no animation, finish immediately. (Checked after the hook resolves.)
  useEffect(() => {
    if (reduced) finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced]);

  if (reduced) return null;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
      {RINGS.map((i) => (
        <Ring key={i} i={i} t={t} />
      ))}
    </View>
  );
}
