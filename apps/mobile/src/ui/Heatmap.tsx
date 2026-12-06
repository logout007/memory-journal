import { Pressable, View, useWindowDimensions } from 'react-native';
import type { HeatDay } from '@memory-journal/core';
import { heatFill } from './heatColor';
import { c } from './theme';

const GAP = 3;
const PAD = 36; // screen horizontal padding (18 * 2)

/** Weeks as columns, Monday at the top. Tap a lit cell to open its entry. */
export function Heatmap({ days, onOpen }: { days: HeatDay[][]; onOpen: (entryId: string) => void }) {
  const { width } = useWindowDimensions();
  const cols = Math.max(days.length, 1);
  const size = Math.max(8, Math.floor((width - PAD - GAP * (cols - 1)) / cols));
  return (
    <View style={{ flexDirection: 'row', gap: GAP }}>
      {days.map((col, ci) => (
        <View key={ci} style={{ gap: GAP }}>
          {col.map((d) => {
            const cell = (
              <View
                style={{
                  width: size,
                  height: size,
                  borderRadius: 2,
                  backgroundColor: heatFill(d.level),
                  borderWidth: 1,
                  borderColor: d.level === -1 ? c.glowDim : d.level === 4 ? c.bright : 'transparent',
                  ...(d.level === 4 ? { elevation: 6, shadowColor: c.glow } : null),
                }}
              />
            );
            return d.entryId ? (
              <Pressable key={d.date} onPress={() => onOpen(d.entryId!)} accessibilityLabel={`Entry ${d.date}`}>
                {cell}
              </Pressable>
            ) : (
              <View key={d.date}>{cell}</View>
            );
          })}
        </View>
      ))}
    </View>
  );
}
