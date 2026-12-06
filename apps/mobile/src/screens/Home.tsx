import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, Text, TextInput, View } from 'react-native';
import { filledCount, localDate, type Entry, type Hit } from '@memory-journal/core';
import { listEntries } from '../services/db';
import { searchJournal } from '../services/search';
import { downloadModel, modelInstalled } from '../services/llm';
import { scheduleNudges } from '../services/notifications';
import { BackupBanner } from '../ui/BackupBanner';
import { c, s } from '../ui/theme';
import { VoiceRing } from '../ui/VoiceRing';

export function Home({ onCheckIn, onOpen, onSettings }: { onCheckIn: () => void; onOpen: (e: Entry) => void; onSettings: () => void }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [model, setModel] = useState<'missing' | 'downloading' | 'ready' | 'failed'>(modelInstalled() ? 'ready' : 'missing');
  const [nudges, setNudges] = useState<string | null>(null);

  const load = useCallback(async () => setEntries(await listEntries()), []);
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
  const byId = new Map(entries.map((e) => [e.id, e]));

  return (
    <View style={s.screen}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={s.h1}>Journal</Text>
        <Pressable onPress={onSettings} hitSlop={12}>
          <Text style={s.mute}>Settings</Text>
        </Pressable>
      </View>
      <BackupBanner />
      <Text style={[s.mute, { marginBottom: 14 }]}>
        {doneToday ? 'Today is in. Go again if more happened.' : 'Nothing for today yet.'}
      </Text>
      <View style={{ alignItems: 'center', marginBottom: 10 }}>
        <VoiceRing mode="idle" size={140} />
      </View>
      <Pressable style={s.btn} onPress={onCheckIn}>
        <Text style={s.btnText}>Start check-in</Text>
      </Pressable>

      {model !== 'ready' && (
        <View style={[s.card, { marginTop: 12 }]}>
          <Text style={s.body}>On-device model not installed</Text>
          <Text style={s.mute}>About 400 MB, once, on Wi-Fi. Until then, answers are filed by simple rules.</Text>
          <Pressable style={[s.ghost, { marginTop: 10 }]} onPress={getModel} disabled={model === 'downloading'}>
            <Text style={s.ghostText}>
              {model === 'downloading' ? 'Downloading…' : model === 'failed' ? 'Retry download' : 'Download model'}
            </Text>
          </Pressable>
        </View>
      )}

      <TextInput
        style={[s.input, { marginTop: 16 }]}
        placeholder="Ask your past: when did I last eat biryani?"
        placeholderTextColor={c.mute}
        value={q}
        onChangeText={setQ}
      />

      {hits ? (
        <FlatList
          style={{ marginTop: 10 }}
          data={hits}
          keyExtractor={(h, i) => `${h.entry_id}-${h.field}-${i}`}
          ListEmptyComponent={<Text style={[s.mute, { marginTop: 8 }]}>No matches.</Text>}
          renderItem={({ item }) => (
            <Pressable style={[s.card, { marginBottom: 8 }]} onPress={() => byId.get(item.entry_id) && onOpen(byId.get(item.entry_id)!)}>
              <Text style={s.mute}>
                {item.date} · {item.field}
              </Text>
              <Text style={s.body}>{item.text}</Text>
            </Pressable>
          )}
        />
      ) : (
        <FlatList
          style={{ marginTop: 10 }}
          data={entries}
          keyExtractor={(e) => e.id}
          ListEmptyComponent={
            <View style={{ marginTop: 8 }}>
              <Text style={s.mute}>Your entries will show here.</Text>
              <Pressable
                style={[s.ghost, { marginTop: 12 }]}
                onPress={async () => setNudges((await scheduleNudges()) ? 'Nudges on: 9, 12, 3, 6 and 9 pm.' : 'Notifications are off.')}
              >
                <Text style={s.ghostText}>Turn on sarcastic nudges</Text>
              </Pressable>
              {nudges ? <Text style={[s.mute, { marginTop: 8 }]}>{nudges}</Text> : null}
            </View>
          }
          renderItem={({ item }) => (
            <Pressable style={[s.card, { marginBottom: 8 }]} onPress={() => onOpen(item)}>
              <Text style={s.mute}>
                {item.date} · {filledCount(item)} fields
              </Text>
              <Text style={s.body} numberOfLines={2}>
                {item.summary || item.raw_transcript.slice(0, 120)}
              </Text>
            </Pressable>
          )}
        />
      )}
    </View>
  );
}
