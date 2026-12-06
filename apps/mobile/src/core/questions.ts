import { isListField, type Entry, type Field } from '@memory-journal/core';

/** One question in the daily check-in. Each targets a template field. */
export interface Question {
  field: Field;
  /** Sarcastic variants; one is picked per session. */
  prompts: string[];
}

export const QUESTIONS: Question[] = [
  {
    field: 'mood',
    prompts: [
      'So. You survived another day. How are you feeling?',
      'Mood check. One word is fine, I lowered my expectations.',
      'How was today, on a scale of "fine" to "don\'t ask"?',
    ],
  },
  {
    field: 'food',
    prompts: [
      'What did you eat? Be honest, I can\'t judge. Much.',
      'Food report. What went in today?',
      'Did you eat actual meals or just vibes?',
    ],
  },
  {
    field: 'people',
    prompts: [
      'Who did you talk to today? Humans count, plants don\'t.',
      'Anyone notable cross your path today?',
    ],
  },
  {
    field: 'places',
    prompts: ['Where did you go? Or was it bed, desk, bed again?', 'Any places worth remembering today?'],
  },
  {
    field: 'work',
    prompts: ['What happened at work? Keep it short, I know you\'re tired.', 'Work update. Anything shipped, broken or blamed on you?'],
  },
  {
    field: 'events',
    prompts: ['Anything else happen today worth writing down?', 'Any plot twists today?'],
  },
  {
    field: 'remember',
    prompts: ['Anything future-you needs to remember?', 'Last one. Something to remind you about later?'],
  },
];

/** Small deterministic PRNG so a session's prompt choice is stable and testable. */
export function seeded(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export interface Prompted {
  field: Field;
  text: string;
}

/** Pick one prompt per question for a session. */
export function sessionQuestions(seed: number): Prompted[] {
  const rnd = seeded(seed);
  return QUESTIONS.map((q) => ({ field: q.field, text: q.prompts[Math.floor(rnd() * q.prompts.length)] }));
}

/** Answers that mean "skip this one". */
const SKIP = /^(skip|pass|nothing|none|no|nope|nah|nothing much|not really|n\/a)[.!]?$/i;

export function isSkip(answer: string): boolean {
  return answer.trim().length === 0 || SKIP.test(answer.trim());
}

/** The session's questions minus the fields already answered today. */
export function remainingQuestions(seed: number, done: readonly Field[]): Prompted[] {
  return sessionQuestions(seed).filter((q) => !done.includes(q.field));
}

/** What the day's entry already holds for a field, short enough to show under a question. */
export function soFar(e: Entry | null, f: Field): string {
  if (!e) return '';
  const v = e[f];
  const text = isListField(f) ? (v as string[]).join(', ') : (v as string);
  return text.length > 80 ? text.slice(0, 79) + '…' : text;
}
