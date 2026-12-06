import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Pressable, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import * as Crypto from 'expo-crypto';
import { emptyEntry, localDate, type Entry } from '@memory-journal/core';
import { mergeDay, ruleNote } from '../core/filer';
import { useDictation } from '../services/speech';
import { fileNote, releaseModel, scoreMood, setCheckInActive } from '../services/llm';
import { latestOnDate, saveEntry } from '../services/db';
import { commitEntry } from '../services/session';
import { Heading, HudButton, HudInput, Label, Panel, Screen } from '../ui/hud';
import { c, s } from '../ui/theme';
import { LevelBars } from '../ui/LevelBars';
import { Cursor } from '../ui/TypeOut';
import { VoiceRing } from '../ui/VoiceRing';

export function QuickNote({ onDone, onCancel }: { onDone: (e: Entry) => void; onCancel: () => void }) {
  useEffect(() => {
    setCheckInActive(true);
    return () => setCheckInActive(false);
  }, []);
  const [saving, setSaving] = useState(false);
  const mic = useDictation();

  const save = async () => {
    if (mic.listening) mic.stop();
    const text = mic.text.trim();
    if (!text || saving) return;
    setSaving(true);
    const day = await latestOnDate(localDate());
    const id = Crypto.randomUUID();
    const o = { kind: 'note' as const, at: new Date(), answered: [] };
    // Save the rules-only merge first, so a crash or model failure never loses the note.
    await saveEntry(mergeDay(day, ruleNote(emptyEntry(id), text), o));
    const part = await fileNote(emptyEntry(id), text);
    const merged = mergeDay(day, part, o);
    if (merged.mood_score == null) merged.mood_score = await scoreMood(merged);
    await commitEntry(merged);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    await releaseModel();
    onDone(merged);
  };

  if (saving) {
    return (
      <Screen style={{ justifyContent: 'center', alignItems: 'center' }}>
        <VoiceRing mode="busy" size={140} />
        <Label style={{ marginTop: 16 }}>Filing your note into today…</Label>
      </Screen>
    );
  }

  return (
    <Screen>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Heading>Just talk</Heading>
          <Pressable onPress={onCancel} hitSlop={12}>
            <Label style={{ color: c.glow }}>Cancel</Label>
          </Pressable>
        </View>
        <Panel label="Note" style={{ marginTop: 14 }}>
          <Text style={s.body}>Say anything about today. It goes into today's entry.</Text>
        </Panel>
        <View style={{ alignItems: 'center', marginVertical: 14 }}>
          <VoiceRing
            mode="live"
            level={mic.level}
            size={150}
            onPress={mic.listening ? mic.stop : mic.start}
            accessibilityLabel={mic.listening ? 'Stop recording' : 'Start recording'}
          />
          <Label style={{ marginTop: 6 }}>{mic.listening ? 'Listening · tap to stop' : 'Tap ring to talk'}</Label>
        </View>
        {mic.error ? <Text style={[s.mute, { color: c.red, marginBottom: 8 }]}>{mic.error}</Text> : null}
        <Panel label="Transcript" style={{ flex: 1, marginBottom: 10 }}>
          <HudInput
            multiline
            style={{ flex: 1, borderWidth: 0, backgroundColor: 'transparent', padding: 0, textAlignVertical: 'top' }}
            placeholder="Speak or type your note"
            value={mic.text}
            onChangeText={mic.setText}
          />
          {mic.listening ? <Cursor /> : null}
        </Panel>
        <LevelBars level={mic.level} active={mic.listening} />
        <View style={{ marginBottom: 24 }}>
          <HudButton title="■ Save note" onPress={save} />
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}
