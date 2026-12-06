import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Pressable, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import * as Crypto from 'expo-crypto';
import { isSkip, remainingQuestions, soFar, type Prompted } from '../core/questions';
import { answeredFields, mergeDay, ruleFile, type Answer } from '../core/filer';
import { emptyEntry, localDate, type Entry } from '@memory-journal/core';
import { useDictation } from '../services/speech';
import { fileEntry, followUp, releaseModel, scoreMood, setCheckInActive } from '../services/llm';
import { latestOnDate, saveEntry } from '../services/db';
import { commitEntry } from '../services/session';
import { Heading, HudButton, HudInput, Label, Panel, Screen } from '../ui/hud';
import { c, s } from '../ui/theme';
import { LevelBars } from '../ui/LevelBars';
import { Cursor } from '../ui/TypeOut';
import { VoiceRing } from '../ui/VoiceRing';

export function CheckIn({ onDone, onCancel, onNote }: { onDone: (e: Entry) => void; onCancel: () => void; onNote: () => void }) {
  useEffect(() => {
    setCheckInActive(true);
    return () => setCheckInActive(false);
  }, []);
  const [today, setToday] = useState<Entry | null>(null);
  const [questions, setQuestions] = useState<Prompted[] | null>(null);
  useEffect(() => {
    let live = true;
    latestOnDate(localDate())
      .catch(() => null)
      .then((e) => {
        if (!live) return;
        setToday(e);
        setQuestions(remainingQuestions(Date.now(), e?.guided ?? []));
      });
    return () => {
      live = false;
    };
  }, []);
  const [idx, setIdx] = useState(0);
  const [extra, setExtra] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [last, setLast] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const mic = useDictation();

  const qs = questions ?? [];
  const current = extra ?? qs[idx]?.text;
  const field = qs[idx]?.field;

  const submit = async (raw: string) => {
    if (mic.listening) mic.stop();
    const text = raw.trim() || 'skip';
    const nextAnswers = [...answers, { field, question: current, text }];
    setAnswers(nextAnswers);
    setLast(text);
    mic.reset('');

    // One model follow-up per question at most, only for rich answers.
    if (!extra && !isSkip(text)) {
      const fu = await followUp(current, text);
      if (fu) {
        setExtra(fu);
        return;
      }
    }
    setExtra(null);
    const n = idx + 1;
    if (n < qs.length) {
      setIdx(n);
    } else {
      await finish(nextAnswers);
    }
  };

  const finish = async (all: Answer[]) => {
    setSaving(true);
    const day = await latestOnDate(localDate());
    const id = Crypto.randomUUID();
    const o = { kind: 'check-in' as const, at: new Date(), answered: answeredFields(all) };
    // Save the rules-only merge first, so a crash or model failure never loses the day.
    await saveEntry(mergeDay(day, ruleFile(emptyEntry(id), all), o));
    const part = await fileEntry(emptyEntry(id), all);
    const merged = mergeDay(day, part, o);
    if (merged.mood_score == null) merged.mood_score = await scoreMood(merged);
    await commitEntry(merged);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    await releaseModel();
    onDone(merged);
  };

  if (saving || questions === null) {
    return (
      <Screen style={{ justifyContent: 'center', alignItems: 'center' }}>
        <VoiceRing mode="busy" size={140} />
        {saving ? <Label style={{ marginTop: 16 }}>Filing today into your journal…</Label> : null}
      </Screen>
    );
  }

  if (qs.length === 0) {
    return (
      <Screen>
        <Heading>Check-in</Heading>
        <Panel label="Done" style={{ marginTop: 16 }}>
          <Text style={s.body}>Today's check-in is complete</Text>
        </Panel>
        <View style={{ marginTop: 16, gap: 10 }}>
          <HudButton title="Just talk" onPress={onNote} />
          <HudButton kind="line" title="Back" onPress={onCancel} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Heading>Check-in</Heading>
          <Pressable onPress={onCancel} hitSlop={12}>
            <Label style={{ color: c.glow }}>Cancel</Label>
          </Pressable>
        </View>
        <Label style={{ marginTop: 6, marginBottom: 14 }}>
          Question {Math.min(idx + 1, qs.length)} of {qs.length}
        </Label>
        {last ? (
          <View style={{ marginBottom: 10 }}>
            <Label>Last answer</Label>
            <Text style={[s.mute, { marginTop: 2 }]} numberOfLines={1}>
              {last}
            </Text>
          </View>
        ) : null}
        <Panel label={extra ? 'Follow-up' : 'Question'}>
          <Text style={s.body}>{current}</Text>
        </Panel>
        {field && soFar(today, field) ? <Label style={{ marginTop: 6 }}>So far: {soFar(today, field)}</Label> : null}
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
            placeholder="Speak or type your answer"
            value={mic.text}
            onChangeText={mic.setText}
          />
          {mic.listening ? <Cursor /> : null}
        </Panel>
        <LevelBars level={mic.level} active={mic.listening} />
        <View style={{ marginBottom: 24 }}>
          <HudButton title="■ Done · Next" onPress={() => submit(mic.text)} />
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}
