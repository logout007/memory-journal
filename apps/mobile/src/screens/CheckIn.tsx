import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import * as Crypto from 'expo-crypto';
import { sessionQuestions, isSkip } from '../core/questions';
import { transcriptOf, type Answer } from '../core/filer';
import { emptyEntry, type Entry } from '@memory-journal/core';
import { useDictation } from '../services/speech';
import { fileEntry, followUp, releaseModel, setCheckInActive } from '../services/llm';
import { saveEntry } from '../services/db';
import { commitEntry } from '../services/session';
import { c, s } from '../ui/theme';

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
    await releaseModel();
    onDone(filed);
  };

  if (saving) {
    return (
      <View style={[s.screen, { justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator color={c.red} size="large" />
        <Text style={[s.mute, { marginTop: 16 }]}>Filing today into your journal…</Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={s.screen} behavior="padding">
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={s.h2}>Check-in</Text>
        <Pressable onPress={onCancel} hitSlop={12}>
          <Text style={s.mute}>Cancel</Text>
        </Pressable>
      </View>
      <Text style={[s.mute, { marginTop: 4 }]}>
        Question {Math.min(idx + 1, questions.length)} of {questions.length}
      </Text>
      <ScrollView style={{ flex: 1, marginTop: 12 }} contentContainerStyle={{ gap: 10, paddingBottom: 12 }}>
        {turns.map((t, i) => (
          <View
            key={i}
            style={{
              alignSelf: t.who === 'q' ? 'flex-start' : 'flex-end',
              maxWidth: '86%',
              backgroundColor: t.who === 'q' ? c.glowFill : "#2a1411",
              borderRadius: 14,
              padding: 11,
            }}
          >
            <Text style={s.body}>{t.text}</Text>
          </View>
        ))}
      </ScrollView>
      {mic.error ? <Text style={[s.mute, { color: c.red, marginBottom: 8 }]}>{mic.error}</Text> : null}
      <TextInput
        style={[s.input, { minHeight: 64 }]}
        multiline
        placeholder={mic.listening ? 'Listening…' : 'Speak or type your answer'}
        placeholderTextColor={c.mute}
        value={mic.text}
        onChangeText={mic.setText}
      />
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 10, marginBottom: 24 }}>
        <Pressable
          style={[s.btn, { flex: 1, backgroundColor: mic.listening ? c.red : c.text }]}
          onPress={mic.listening ? mic.stop : mic.start}
        >
          <Text style={[s.btnText, mic.listening && { color: '#fff' }]}>{mic.listening ? 'Stop' : 'Talk'}</Text>
        </Pressable>
        <Pressable style={[s.ghost, { flex: 1 }]} onPress={() => submit(mic.text)}>
          <Text style={s.ghostText}>{mic.text.trim() ? 'Next' : 'Skip'}</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}
