import { emptyEntry, filledCount, localDate, GUIDED_FIELDS, type Entry } from '@memory-journal/core';
import { sessionQuestions, isSkip, QUESTIONS, remainingQuestions, soFar } from '../questions';
import { ruleFile, splitList, extractJson, mergeLlm, transcriptOf, parseScore, scoreFromReply, scorePrompt, scoreText, llmFilePrompt, mergeDay, ruleNote, noteFilePrompt, answeredFields, type Answer } from '../filer';
import { chunkEntry, splitWithOverlap } from '@memory-journal/core';
import { NUDGES, NUDGE_HOURS, nudgeFor } from '../nudges';

const at = new Date(2026, 11, 4, 22, 30); // 4 Dec 2026, 10:30 pm local
const base = () => emptyEntry('e1', at);

const answers: Answer[] = [
  { field: 'mood', question: 'Mood?', text: 'Tired but fine.' },
  { field: 'food', question: 'Food?', text: 'Luchi, alur dom and some mishti doi' },
  { field: 'people', question: 'Who?', text: 'nothing' },
  { field: 'work', question: 'Work?', text: 'Shipped the auth fix' },
  { field: 'remember', question: 'Remember?', text: 'Renew passport' },
];

describe('template', () => {
  it('uses the local date, not UTC', () => {
    expect(localDate(new Date(2026, 11, 4, 23, 59))).toBe('2026-12-04');
  });
  it('counts filled fields', () => {
    expect(filledCount(base())).toBe(0);
    expect(filledCount(ruleFile(base(), answers))).toBe(5); // mood, summary, food, work, remember
  });
});

describe('questions', () => {
  it('asks one prompt per question, stable for a seed', () => {
    const a = sessionQuestions(42);
    expect(a).toHaveLength(QUESTIONS.length);
    expect(sessionQuestions(42)).toEqual(a);
  });
  it('recognises skips', () => {
    for (const s of ['', 'skip', 'Nothing.', 'nope', 'not really']) expect(isSkip(s)).toBe(true);
    expect(isSkip('nothing special but good')).toBe(false);
  });
});

describe('rule filer', () => {
  const e = ruleFile(base(), answers);
  it('splits spoken lists', () => {
    expect(splitList('Luchi, alur dom and some mishti doi')).toEqual(['Luchi', 'alur dom', 'mishti doi']);
  });
  it('files each answer into its field and skips "nothing"', () => {
    expect(e.mood).toBe('Tired but fine.');
    expect(e.food).toEqual(['Luchi', 'alur dom', 'mishti doi']);
    expect(e.people).toEqual([]);
    expect(e.remember).toEqual(['Renew passport']);
    expect(e.filed_by).toBe('rules');
  });
  it('always keeps the raw transcript', () => {
    expect(e.raw_transcript).toBe(transcriptOf(answers));
    expect(e.raw_transcript).toContain('A: nothing');
  });
  it('writes a summary when none was given', () => {
    expect(e.summary).toBe('Felt tired but fine; work: Shipped the auth fix');
  });
});

describe('LLM merge', () => {
  const ruled = ruleFile(base(), answers);
  it('extracts JSON wrapped in model chatter', () => {
    expect(extractJson('Sure! ```json\n{"mood":"ok"}\n```')).toEqual({ mood: 'ok' });
    expect(extractJson('no json here')).toBeNull();
  });
  it('takes valid model fields and keeps rule values for the rest', () => {
    const out = mergeLlm(ruled, { mood: 'tired', food: ['luchi', 'alur dom', 'mishti doi'], people: 'oops', tags: ['food', 3] });
    expect(out.filed_by).toBe('llm');
    expect(out.mood).toBe('tired');
    expect(out.people).toEqual([]); // malformed, kept from rules
    expect(out.tags).toEqual(['food']);
    expect(out.work).toBe('Shipped the auth fix');
    expect(out.raw_transcript).toBe(ruled.raw_transcript);
  });
  it('falls back to rules when the model returns nothing usable', () => {
    expect(mergeLlm(ruled, null)).toBe(ruled);
    expect(mergeLlm(ruled, { mood: '', food: [] })).toBe(ruled);
  });
});

describe('mood score', () => {
  it('parseScore accepts integers 1-10 and numeric strings of one', () => {
    expect(parseScore(7)).toBe(7);
    expect(parseScore('7')).toBe(7);
    for (const v of [7.5, 0, 11, 'seven', null, undefined]) expect(parseScore(v)).toBeNull();
  });
  it('scoreFromReply only accepts a bare integer', () => {
    expect(scoreFromReply('7')).toBe(7);
    expect(scoreFromReply(' 8. ')).toBe(8);
    for (const v of ['1/10', '7.5', 'Score: 7', '']) expect(scoreFromReply(v)).toBeNull();
  });
  it('mergeLlm takes the score alongside other fields', () => {
    const ruled = ruleFile(base(), answers);
    expect(mergeLlm(ruled, { mood: 'happy', mood_score: 8 }).mood_score).toBe(8);
  });
  it('a score alone does not count as used', () => {
    const ruled = ruleFile(base(), answers);
    expect(mergeLlm(ruled, { mood_score: 8 })).toBe(ruled);
  });
  it('the filing prompt asks for mood_score', () => {
    expect(llmFilePrompt(answers).system).toContain('mood_score');
  });
  it('scorePrompt asks for one integer and includes the entry', () => {
    const e = { ...base(), mood: 'cheerful', summary: 'Good day', events: ['met Ana'] };
    const p = scorePrompt(e);
    expect(p.system).toMatch(/1 to 10/);
    expect(p.user).toContain('cheerful');
    expect(p.user).toContain('met Ana');
  });
  it('scoreText is empty for an empty entry and falls back to the transcript', () => {
    expect(scoreText(base())).toBe('');
    const e = { ...base(), raw_transcript: 'x'.repeat(900) };
    expect(scoreText(e)).toBe('x'.repeat(600));
    expect(scoreText({ ...e, mood: 'happy' })).toBe('Mood: happy');
  });
});

describe('chunker', () => {
  it('makes one chunk per filled field plus raw and whole-entry chunks', () => {
    const chunks = chunkEntry(ruleFile(base(), answers));
    const fields = chunks.map((c) => c.field);
    expect(fields).toEqual(['mood', 'summary', 'food', 'work', 'remember', 'raw', 'entry']);
    expect(chunks.find((c) => c.field === 'food')!.text).toBe('Luchi, alur dom, mishti doi');
    expect(chunks.every((c) => c.date === '2026-12-04' && c.entry_id === 'e1')).toBe(true);
  });
  it('splits only long text, with overlap', () => {
    const words = Array.from({ length: 400 }, (_, i) => `w${i}`).join(' ');
    const parts = splitWithOverlap(words);
    expect(parts.length).toBe(3);
    expect(parts.every((p) => p.split(' ').length <= 150)).toBe(true);
    const first = parts[0].split(' ');
    const second = parts[1].split(' ');
    expect(second.slice(0, 22)).toEqual(first.slice(-22));
    expect(parts.at(-1)!.endsWith('w399')).toBe(true);
    expect(splitWithOverlap('short text')).toEqual(['short text']);
  });
  it('skips an empty entry', () => {
    const empty: Entry = base();
    expect(chunkEntry(empty)).toEqual([]);
  });
});

describe('nudges', () => {
  it('only fires in waking hours and never contains journal text', () => {
    expect(Math.min(...NUDGE_HOURS)).toBeGreaterThanOrEqual(9);
    expect(Math.max(...NUDGE_HOURS)).toBeLessThanOrEqual(21);
    for (const h of NUDGE_HOURS) expect(NUDGES).toContain(nudgeFor(h, 5));
  });
});

describe('one entry per day', () => {
  const when = new Date(2026, 11, 4, 9, 5);
  const part = (o: Partial<Entry>): Entry => ({ ...emptyEntry('p', when), raw_transcript: 'Q: a\nA: b', ...o });

  it('first part of a day becomes the day', () => {
    const m = mergeDay(null, part({ mood_score: 7 }), { kind: 'note', at: when, answered: ['mood'] });
    expect(m.checkins).toBe(1);
    expect(m.date).toBe('2026-12-04');
    expect(m.guided).toEqual(['mood']);
    expect(m.mood_score).toBe(7);
    expect(m.raw_transcript).toBe('— 09:05 · quick note\nQ: a\nA: b');
  });
  it('merges into an existing day', () => {
    const day = { ...emptyEntry('d1', at), checkins: 1, guided: ['food' as const], food: ['biryani', 'dal'], mood: 'tired', summary: 'S1', mood_score: 6, raw_transcript: 'old', tags: ['a', 'b', 'c', 'd'] };
    const m = mergeDay(day, part({ food: ['Biryani', 'rice'], mood: 'better now', summary: 'S2', tags: ['e', 'f'], filed_by: 'llm' }), { kind: 'check-in', at: when, answered: ['mood'] });
    expect(m.food).toEqual(['biryani', 'dal', 'rice']);
    expect(m.mood).toBe('tired; better now');
    expect(m.summary).toBe('S1 S2');
    expect(m.tags).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(m.id).toBe('d1');
    expect(m.created_at).toBe(day.created_at);
    expect(m.checkins).toBe(2);
    expect(m.mood_score).toBeNull();
    expect(m.filed_by).toBe('llm');
    expect(m.guided).toEqual(['mood', 'food']);
    expect(m.raw_transcript).toBe('old\n\n— 09:05 · check-in\nQ: a\nA: b');
  });
  it('keeps the day filed_by when the part is still pending', () => {
    const day = { ...base(), checkins: 1, filed_by: 'llm' as const };
    expect(mergeDay(day, part({ filed_by: 'pending' }), { kind: 'note', at: when, answered: [] }).filed_by).toBe('llm');
  });
  it('caps the merged summary at 300 chars', () => {
    const day = { ...base(), summary: 'x'.repeat(200) };
    expect(mergeDay(day, part({ summary: 'y'.repeat(200) }), { kind: 'note', at: when, answered: [] }).summary).toHaveLength(300);
  });
  it('ruleNote files a note as an event', () => {
    const e = ruleNote(base(), 'had biryani with Riya and then slept');
    expect(e.events).toEqual(['had biryani with Riya and then slept']);
    expect(e.raw_transcript).toContain('had biryani with Riya and then slept');
    expect(e.filed_by).toBe('rules');
    const same = base();
    expect(ruleNote(same, 'skip')).toBe(same);
  });
  it('noteFilePrompt carries the note', () => {
    expect(noteFilePrompt('hello there').user).toBe('hello there');
    expect(noteFilePrompt('x').system).toBe(llmFilePrompt([]).system);
  });
  it('answeredFields drops skips and duplicates', () => {
    const a: Answer[] = [
      { field: 'mood', question: 'q', text: 'fine' },
      { field: 'mood', question: 'q2', text: 'more' },
      { field: 'food', question: 'q', text: 'skip' },
    ];
    expect(answeredFields(a)).toEqual(['mood']);
  });
  it('remainingQuestions leaves the unanswered ones', () => {
    const r = remainingQuestions(1, ['mood', 'food']);
    expect(r).toHaveLength(5);
    expect(r.some((q) => q.field === 'mood' || q.field === 'food')).toBe(false);
    expect(remainingQuestions(1, GUIDED_FIELDS)).toEqual([]);
  });
  it('soFar summarises a field', () => {
    expect(soFar({ ...base(), food: ['biryani', 'dal'] }, 'food')).toBe('biryani, dal');
    expect(soFar(base(), 'food')).toBe('');
    expect(soFar(null, 'food')).toBe('');
    expect(soFar({ ...base(), work: 'x'.repeat(100) }, 'work')).toBe('x'.repeat(79) + '…');
  });
});
