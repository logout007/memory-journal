import { FIELDS, type Entry, type Field } from './template.ts';

export interface Chunk {
  entry_id: string;
  date: string;
  field: Field | 'raw' | 'entry';
  seq: number;
  text: string;
}

/** Words are a cheap stand-in for tokens on device (~0.75 words per token). */
const MAX_WORDS = 150; // ~200 tokens
const OVERLAP_WORDS = 22; // ~30 tokens

export function splitWithOverlap(text: string, max = MAX_WORDS, overlap = OVERLAP_WORDS): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= max) return words.length ? [words.join(' ')] : [];
  const out: string[] = [];
  const step = max - overlap;
  for (let i = 0; i < words.length; i += step) {
    out.push(words.slice(i, i + max).join(' '));
    if (i + max >= words.length) break;
  }
  return out;
}

/**
 * Chunk by template field: each filled field is one chunk tagged with date and field.
 * Only long text (summary, work, raw transcript) is split with overlap.
 * One extra chunk holds the whole entry for broad questions.
 */
export function chunkEntry(e: Entry): Chunk[] {
  const chunks: Chunk[] = [];
  const add = (field: Chunk['field'], text: string) => {
    splitWithOverlap(text).forEach((t, seq) => chunks.push({ entry_id: e.id, date: e.date, field, seq, text: t }));
  };
  for (const f of FIELDS) {
    const v = e[f];
    const text = Array.isArray(v) ? v.join(', ') : v;
    if (text.trim()) add(f, text);
  }
  if (e.raw_transcript.trim()) add('raw', e.raw_transcript);
  const whole = FIELDS.map((f) => {
    const v = e[f];
    const t = Array.isArray(v) ? v.join(', ') : v;
    return t ? `${f}: ${t}` : '';
  })
    .filter(Boolean)
    .join('. ');
  if (whole) add('entry', `${e.date}. ${whole}`);
  return chunks;
}
