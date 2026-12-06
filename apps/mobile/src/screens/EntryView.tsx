import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { FIELDS, filledCount, lookbackDates, onThisDay, type Entry } from '@memory-journal/core';
import { entriesOnDates } from '../services/db';
import { Heading, Label, Panel, Screen } from '../ui/hud';
import { OnThisDay } from '../ui/OnThisDay';
import { c, font, s } from '../ui/theme';

export function EntryView({ entry, onBack, onOpen }: { entry: Entry; onBack: () => void; onOpen?: (e: Entry) => void }) {
  const d = new Date(`${entry.date}T12:00:00`);
  const title = d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  const [all, setAll] = useState<Entry[]>([]);
  useEffect(() => {
    entriesOnDates(lookbackDates(entry.date)).then(setAll).catch(() => {});
  }, [entry.date]);
  const memory = useMemo(() => onThisDay(all, entry.date), [all, entry.date]);
  const n = filledCount(entry);
  const rows = FIELDS.filter((f) => f !== 'summary' && f !== 'tags')
    .map((f) => {
      const v = entry[f];
      return { f, text: Array.isArray(v) ? v.join(', ') : v };
    })
    .filter((r) => r.text);

  return (
    <Screen>
      <Pressable onPress={onBack} hitSlop={12}>
        <Label style={{ color: c.glow }}>‹ Back</Label>
      </Pressable>
      <Heading style={{ marginTop: 10 }}>{title}</Heading>
      <Label style={{ marginTop: 6, marginBottom: 14 }}>
        ENTRY · {n} {n === 1 ? 'FIELD' : 'FIELDS'}
        {entry.mood_score != null ? <Label style={{ color: c.amber }}> · MOOD {entry.mood_score}/10</Label> : null}
        {entry.checkins > 1 ? <Label> · {entry.checkins} CHECK-INS</Label> : null}
      </Label>
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        {entry.summary ? (
          <Panel label="Summary" style={{ marginBottom: 16 }}>
            <Text style={s.body}>{entry.summary}</Text>
          </Panel>
        ) : null}

        <View style={{ marginLeft: 4 }}>
          {rows.map((r, i) => (
            <View key={r.f} style={{ flexDirection: 'row' }}>
              <View style={{ width: 14, alignItems: 'center' }}>
                <View style={{ width: 7, height: 7, marginTop: 6, backgroundColor: c.glow }} />
                {i < rows.length - 1 ? <View style={{ flex: 1, width: 1, backgroundColor: c.glowDim }} /> : null}
              </View>
              <View style={{ flex: 1, paddingLeft: 10, paddingBottom: 14 }}>
                <Label style={{ color: c.glow }}>{r.f}</Label>
                <Text style={[s.body, { marginTop: 2 }]}>{r.text}</Text>
              </View>
            </View>
          ))}
        </View>

        {entry.tags.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 }}>
            {entry.tags.map((t) => (
              <View key={t} style={{ borderWidth: 1, borderColor: c.glowDim, paddingHorizontal: 8, paddingVertical: 3, marginRight: 6, marginBottom: 6 }}>
                <Text style={{ fontFamily: font.regular, fontWeight: 'normal', color: c.glow, fontSize: 11, letterSpacing: 1 }}>#{t}</Text>
              </View>
            ))}
          </View>
        ) : null}

        <View style={{ marginTop: 12 }}>
          <OnThisDay
            hit={memory}
            onOpen={(id) => {
              const e = all.find((x) => x.id === id);
              if (e) onOpen?.(e);
            }}
          />
        </View>

        <Label style={{ marginTop: 20, marginBottom: 6 }}>
          Transcript · {entry.filed_by === 'llm' ? 'filed by the on-device model' : entry.filed_by === 'rules' ? 'filed by rules' : 'waiting to be filed'}
        </Label>
        <Text style={s.mute}>{entry.raw_transcript}</Text>
      </ScrollView>
    </Screen>
  );
}
