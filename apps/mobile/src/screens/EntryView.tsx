import { Pressable, ScrollView, Text, View } from 'react-native';
import { FIELDS, type Entry } from '@memory-journal/core';
import { c, s } from '../ui/theme';

export function EntryView({ entry, onBack }: { entry: Entry; onBack: () => void }) {
  const d = new Date(`${entry.date}T12:00:00`);
  const title = d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  return (
    <View style={s.screen}>
      <Pressable onPress={onBack} hitSlop={12}>
        <Text style={s.mute}>‹ Back</Text>
      </Pressable>
      <Text style={[s.h1, { marginTop: 8 }]}>{title}</Text>
      <Text style={[s.mute, { marginBottom: 12 }]}>
        {entry.filed_by === 'llm' ? 'Filed by the on-device model' : entry.filed_by === 'rules' ? 'Filed by rules' : 'Waiting to be filed'}
      </Text>
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        {FIELDS.map((f) => {
          const v = entry[f];
          const text = Array.isArray(v) ? v.join(', ') : v;
          if (!text) return null;
          return (
            <View key={f} style={{ flexDirection: 'row', borderBottomColor: c.glowDim, borderBottomWidth: 1, paddingVertical: 10 }}>
              <Text style={[s.mute, { width: 92 }]}>{f}</Text>
              <Text style={[s.body, { flex: 1 }]}>{text}</Text>
            </View>
          );
        })}
        <Text style={[s.h2, { marginTop: 20, marginBottom: 6 }]}>Transcript</Text>
        <Text style={s.mute}>{entry.raw_transcript}</Text>
      </ScrollView>
    </View>
  );
}
