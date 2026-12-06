import { View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { useReducedMotion } from './motion';
import { c } from './theme';

const FACTORS = [0.55, 0.85, 0.65, 1, 0.75, 0.95, 0.6, 0.9, 0.7, 0.5];
const MAX = 28;
const MIN = 0.15;

function Bar({ level, factor, active, reduced }: { level: SharedValue<number>; factor: number; active: boolean; reduced: boolean }) {
  const style = useAnimatedStyle(() => {
    const l = active ? level.value : 0;
    const k = Math.max(MIN, Math.min(1, l * factor));
    return { height: MAX * (reduced ? Math.round(k * 4) / 4 : k) };
  });
  return <Animated.View style={[{ width: 3, backgroundColor: c.glow, borderRadius: 1 }, style]} />;
}

/** Row of thin bars driven by the mic level on the UI thread. Rests low when not listening. */
export function LevelBars({ level, active }: { level: SharedValue<number>; active: boolean }) {
  const reduced = useReducedMotion();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center', gap: 5, height: MAX, marginBottom: 12 }}>
      {FACTORS.map((f, i) => (
        <Bar key={i} level={level} factor={f} active={active} reduced={reduced} />
      ))}
    </View>
  );
}
