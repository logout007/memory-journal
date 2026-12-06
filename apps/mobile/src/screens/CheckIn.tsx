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
import { Cursor } from '../ui/TypeOut';
import { VoiceRing } from '../ui/VoiceRing';

type Turn = { who: 'q' | 'a'; text: string };

export function CheckIn({ onDone, onCancel }: { onDone: (e: Entry) => void; onCancel: () => void }) {
  useEffect(() => {
    setCheckInActive(true);
    return () => setCheckInActive(false);
  }, []);
  const questions = useMemo(() => sessionQuestions(Date.now()), []);
  const [idx, setIdx] = useState(0);
  const [extra, setExtra] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [turns, setTurns] = useState<Turn[]>([{ who: 'q', text: questions[0].text }]);
  const [saving, setSaving] = useState(false);
  const mic = useDictation();

  const current = extra ?? questions[idx]?.text;
  const field = questions[idx]?.field;

  const submit = async (raw: string) => {
    if (mic.listening) mic.stop();
    const text = raw.trim() || 'skip';
    const nextAnswers = [...answers, { field, question: current, text }];
    setAnswers(nextAnswers);
    const nextTurns: Turn[] = [...turns, { who: 'a', text }];
    mic.reset('');

    // One model follow-up per question at most, only for rich answers.
    if (!extra && !isSkip(text)) {
      const fu = await followUp(current, text);
      if (fu) {
        setExtra(fu);
        setTurns([...nextTurns, { who: 'q', text: fu }]);
        return;
      }
    }
    setExtra(null);
    const n = idx + 1;
    if (n < questions.length) {
      setIdx(n);
      setTurns([...nextTurns, { who: 'q', text: questions[n].text }]);
    } else {
      setTurns(nextTurns);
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
        <Panel label="Question">
          <Text style={s.body}>{current}</Text>
        </Panel>
        <View style={{ alignItems: 'center', marginVertical: 14 }}>
          <VoiceRing mode="live" level={mic.level} size={150} onPress={mic.listening ? mic.stop : mic.start} />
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
        <View style={{ marginBottom: 24 }}>
          <HudButton title="■ Done · Next" onPress={() => submit(mic.text)} />
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}
