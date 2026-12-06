import { useEffect, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Pressable, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import * as Crypto from 'expo-crypto';
import { sessionQuestions, isSkip } from '../core/questions';
import { transcriptOf, type Answer } from '../core/filer';
import { emptyEntry, type Entry } from '@memory-journal/core';
import { useDictation } from '../services/speech';
import { fileEntry, followUp, releaseModel, setCheckInActive } from '../services/llm';
import { saveEntry } from '../services/db';
import { commitEntry } from '../services/session';
import { Heading, HudButton, HudInput, Label, Panel, Screen } from '../ui/hud';
import { c, s } from '../ui/theme';
import { LevelBars } from '../ui/LevelBars';
import { Cursor } from '../ui/TypeOut';
import { VoiceRing } from '../ui/VoiceRing';

export function CheckIn({ onDone, onCancel }: { onDone: (e: Entry) => void; onCancel: () => void }) {
  useEffect(() => {
    setCheckInActive(true);
    return () => setCheckInActive(false);
  }, []);
  const questions = useMemo(() => sessionQuestions(Date.now()), []);
  const [idx, setIdx] = useState(0);
  const [extra, setExtra] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [last, setLast] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const mic = useDictation();

  const current = extra ?? questions[idx]?.text;
  const field = questions[idx]?.field;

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
    if (n < questions.length) {
      setIdx(n);
    } else {
      await finish(nextAnswers);
    }
  };

  const finish = async (all: Answer[]) => {
    setSaving(true);
    // Save the raw transcript first, so a crash or model failure never loses the day.
    const base = { ...emptyEntry(Crypto.randomUUID()), raw_transcript: transcriptOf(all) };
    await saveEntry(base);
    const filed = await fileEntry(base, all);
    await commitEntry(filed);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    await releaseModel();
    onDone(filed);
  };

  if (saving) {
    return (
      <Screen style={{ justifyContent: 'center', alignItems: 'center' }}>
        <VoiceRing mode="busy" size={140} />
        <Label style={{ marginTop: 16 }}>Filing today into your journal…</Label>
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
          Question {Math.min(idx + 1, questions.length)} of {questions.length}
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
