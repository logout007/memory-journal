import { View } from 'react-native';
import { c } from './theme';

/** One square per PIN digit slot: at least 6 shown, up to 12 as the PIN grows. */
export function PinSquares({ length, filled }: { length: number; filled: number }) {
  const n = Math.min(12, Math.max(6, length));
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'center' }} accessibilityLabel={`${filled} digits entered`}>
      {Array.from({ length: n }, (_, i) => (
        <View
          key={i}
          style={{
            width: 18,
            height: 18,
            marginHorizontal: 4,
            borderWidth: 1,
            borderColor: i < filled ? c.glow : c.glowDim,
            backgroundColor: i < filled ? c.glow : 'transparent',
          }}
        />
      ))}
    </View>
  );
}
