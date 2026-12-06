import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { heatmapDays, heatmapStart, localDate, lookbackDates, onThisDay, type Entry, type Hit } from '@memory-journal/core';
import { entriesOnDates, entriesSince, listEntries } from '../services/db';
import { searchJournal } from '../services/search';
import { downloadModel, modelInstalled } from '../services/llm';
import { scheduleNudges } from '../services/notifications';
import { BackupBanner } from '../ui/BackupBanner';
import { Heatmap } from '../ui/Heatmap';
import { Heading, HudButton, HudInput, Label, Panel, Screen } from '../ui/hud';
import { OnThisDay } from '../ui/OnThisDay';
import { c, s } from '../ui/theme';
import { TypeOut } from '../ui/TypeOut';
import { VoiceRing } from '../ui/VoiceRing';

export function Home({ onCheckIn, onNote, onOpen, onSettings }: { onCheckIn: () => void; onNote: () => void; onOpen: (e: Entry) => void; onSettings: () => void }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [model, setModel] = useState<'missing' | 'downloading' | 'ready' | 'failed'>(modelInstalled() ? 'ready' : 'missing');
  const [nudges, setNudges] = useState<string | null>(null);

  const [recent, setRecent] = useState<Entry[]>([]); // the heatmap's 12 weeks
  const [past, setPast] = useState<Entry[]>([]); // the on-this-day lookback dates
  const load = useCallback(async () => {
    const t = localDate();
    setEntries(await listEntries());
    setRecent(await entriesSince(heatmapStart(t, 12)));
    setPast(await entriesOnDates(lookbackDates(t)));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const t = setTimeout(async () => setHits(q.trim() ? await searchJournal(q).catch(() => []) : null), 200);
    return () => clearTimeout(t);
  }, [q]);

  const getModel = async () => {
    setModel('downloading');
    try {
      await downloadModel();
      setModel('ready');
    } catch {
      setModel('failed');
    }
  };

  const today = localDate();
  const doneToday = entries.some((e) => e.date === today);
  const byId = useMemo(() => new Map([...past, ...recent, ...entries].map((e) => [e.id, e])), [past, recent, entries]);
  const days = useMemo(() => heatmapDays(recent, today, 12), [recent, today]);
  const counts = useMemo(() => new Map(recent.map((e) => [e.date, e.checkins])), [recent]);
  const memory = useMemo(() => onThisDay(past, today), [past, today]);
  const open = (id: string) => {
    const e = byId.get(id);
    if (e) onOpen(e);
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Heading style={{ fontSize: 22 }}>Journal</Heading>
          <Pressable onPress={onSettings} hitSlop={12}>
            <Label style={{ color: c.glow }}>Settings</Label>
          </Pressable>
        </View>
        <Label style={{ marginTop: 6, marginBottom: 12 }}>
          {today} · {doneToday ? 'today is in' : 'nothing for today yet'}
        </Label>
        <BackupBanner />

        <View style={{ alignItems: 'center', marginVertical: 14 }}>
          <VoiceRing mode="idle" size={170} onPress={onCheckIn} accessibilityLabel="Start a check-in" />
          <Label style={{ marginTop: 6 }}>Tap to check in</Label>
          <View style={{ marginTop: 10 }}>
            <HudButton kind="line" title="Just talk · quick note" onPress={onNote} />
          </View>
        </View>

        {model !== 'ready' && (
          <Panel label="On-device model" style={{ marginBottom: 14 }}>
            <Text style={s.mute}>About 400 MB, once, on Wi-Fi. Until then, answers are filed by simple rules.</Text>
            <View style={{ marginTop: 10 }}>
              <HudButton
                kind="line"
                onPress={getModel}
                disabled={model === 'downloading'}
                title={model === 'downloading' ? 'Downloading…' : model === 'failed' ? 'Retry download' : 'Download model'}
              />
            </View>
          </Panel>
        )}

        <HudInput placeholder="Ask your past: when did I last eat biryani?" value={q} onChangeText={setQ} />

        {hits ? (
          <View style={{ marginTop: 12, gap: 8 }}>
            {hits.length > 0 ? (
              <Panel label="Answer">
                <TypeOut key={q + hits[0].text} text={hits[0].text} />
              </Panel>
            ) : (
              <Text style={s.mute}>No matches.</Text>
            )}
            {hits.map((h, i) => (
              <Pressable key={`${h.entry_id}-${h.field}-${i}`} onPress={() => open(h.entry_id)}>
                <Panel>
                  <Label>
                    {h.date} · {h.field}
                  </Label>
                  <Text style={[s.body, { marginTop: 4 }]}>{h.text}</Text>
                </Panel>
              </Pressable>
            ))}
          </View>
        ) : (
          <>
            <Label style={{ marginTop: 22, marginBottom: 8 }}>Last 12 weeks</Label>
            <Heatmap days={days} counts={counts} onOpen={open} />

            {memory ? (
              <View style={{ marginTop: 18 }}>
                <OnThisDay hit={memory} onOpen={open} />
              </View>
            ) : null}

            <Label style={{ marginTop: 22, marginBottom: 10 }}>Entries</Label>
            {entries.length === 0 ? (
              <View>
                <Text style={s.mute}>Your entries will show here.</Text>
                <View style={{ marginTop: 12 }}>
                  <HudButton
                    kind="line"
                    title="Turn on sarcastic nudges"
                    onPress={async () => setNudges((await scheduleNudges()) ? 'Nudges on: 9, 12, 3, 6 and 9 pm.' : 'Notifications are off.')}
                  />
                </View>
                {nudges ? <Text style={[s.mute, { marginTop: 8 }]}>{nudges}</Text> : null}
              </View>
            ) : (
              <View style={{ paddingLeft: 14 }}>
                <View style={{ position: 'absolute', left: 3, top: 0, bottom: 0, width: 1, backgroundColor: c.glowDim }} />
                {entries.map((e) => (
                  <Pressable key={e.id} onPress={() => onOpen(e)} style={{ paddingBottom: 14 }}>
                    <View style={{ position: 'absolute', left: -14, top: 5, width: 7, height: 7, backgroundColor: c.glow }} />
                    <View style={{ flexDirection: 'row', gap: 10 }}>
                      <Label>{e.date}</Label>
                      {e.mood_score != null ? <Label style={{ color: c.amber }}>{e.mood_score}/10</Label> : null}
                    </View>
                    <Text style={[s.body, { marginTop: 2 }]} numberOfLines={1}>
                      {e.summary || e.raw_transcript.slice(0, 120)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}
