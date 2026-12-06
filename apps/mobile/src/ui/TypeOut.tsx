import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useReducedMotion } from './motion';
import { s } from './theme';

const MS_PER_CHAR = 25;
const MAX_MS = 1500;

/** Blinking block cursor; static under reduced motion. */
export function Cursor({ active = true }: { active?: boolean }) {
  const reduced = useReducedMotion();
  const o = useSharedValue(1);
  useEffect(() => {
    if (reduced || !active) {
      cancelAnimation(o);
      o.value = active ? 1 : 0;
      return;
    }
    o.value = withRepeat(withSequence(withTiming(0, { duration: 450 }), withTiming(1, { duration: 450 })), -1);
    return () => cancelAnimation(o);
  }, [reduced, active, o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.Text style={[s.body, style]}>▌</Animated.Text>;
}

/** Types text out at 25 ms per character; full text at once under reduced motion. */
export function TypeOut({ text }: { text: string }) {
  const reduced = useReducedMotion();
  const [n, setN] = useState(reduced ? text.length : 0);
  const progress = useSharedValue(0);

  useEffect(() => {
    if (reduced) {
      setN(text.length);
      return;
    }
    setN(0);
    progress.value = 0;
    progress.value = withTiming(text.length, { duration: Math.min(text.length * MS_PER_CHAR, MAX_MS), easing: Easing.linear });
    return () => cancelAnimation(progress);
  }, [text, reduced, progress]);

  useAnimatedReaction(
    () => Math.floor(progress.value),
    (v, prev) => {
      if (v !== prev) scheduleOnRN(setN, v);
    },
  );

  const done = n >= text.length;
  return (
    <Text style={s.body}>
      {text.slice(0, n)}
      {!done ? <Cursor /> : null}
    </Text>
  );
}
