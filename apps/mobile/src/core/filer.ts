import { FIELDS, isListField, type Entry, type Field } from '@memory-journal/core';
import { isSkip } from './questions';

export interface Answer {
  field: Field;
  question: string;
  text: string;
}

/** Split a spoken list ("rice, dal and some fish") into items. */
export function splitList(text: string): string[] {
  return text
    .split(/,|;|\band then\b|\band also\b|\band\b|\bplus\b|\bwith\b/i)
    .map((s) => s.trim().replace(/^(some|a|an|the|just)\s+/i, '').replace(/[.!?]+$/, '').trim())
    .filter((s) => s.length > 0 && !isSkip(s));
}

export function transcriptOf(answers: Answer[]): string {
  return answers.map((a) => `Q: ${a.question}\nA: ${a.text.trim()}`).join('\n\n');
}

/**
 * Rule-based filer. Used when the on-device model is missing or fails.
 * Each answer goes to the field its question targeted.
 */
export function ruleFile(entry: Entry, answers: Answer[]): Entry {
  const out: Entry = { ...entry, raw_transcript: transcriptOf(answers), filed_by: 'rules' };
  for (const a of answers) {
    if (isSkip(a.text)) continue;
    const text = a.text.trim();
    if (isListField(a.field)) {
      out[a.field] = [...out[a.field], ...splitList(text)];
    } else {
      const cur = out[a.field];
      out[a.field] = cur ? `${cur} ${text}` : text;
    }
  }
  if (!out.summary) out.summary = autoSummary(out);
  return out;
}

/** One-line summary from filled fields when nobody gave one. */
export function autoSummary(e: Entry): string {
  const parts: string[] = [];
  if (e.mood) parts.push(`Felt ${e.mood.toLowerCase().replace(/[.!]+$/, '')}`);
  if (e.work) parts.push(`work: ${e.work.replace(/[.!]+$/, '')}`);
  if (e.events.length) parts.push(e.events[0]);
  return parts.join('; ').slice(0, 160);
}

/** Prompt for the on-device model. Asks for strict JSON in the template's shape. */
export function llmFilePrompt(answers: Answer[]): { system: string; user: string } {
  return {
    system:
      'You file a spoken journal into JSON. Use only what the user said. ' +
      'Return ONLY a JSON object with keys: mood (string), summary (one sentence), food (array), ' +
      'people (array), places (array), work (string), events (array), remember (array), tags (array of 1-3 lowercase words). ' +
      'Use "" or [] when nothing was said.',
    user: transcriptOf(answers),
  };
}

/** Pull the first JSON object out of model text. */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const arr = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean) : [];

/**
 * Merge model output into an entry. Anything malformed is ignored and the
 * rule-based result for that field is kept, so a weak model can't lose data.
 */
export function mergeLlm(ruled: Entry, parsed: unknown): Entry {
  if (!parsed || typeof parsed !== 'object') return ruled;
  const p = parsed as Record<string, unknown>;
  const out: Entry = { ...ruled, filed_by: 'llm' };
  let used = 0;
  for (const f of FIELDS) {
    if (isListField(f)) {
      const v = arr(p[f]);
      if (v.length) {
        out[f] = v;
        used++;
      }
    } else {
      const v = str(p[f]);
      if (v) {
        out[f] = v;
        used++;
      }
    }
  }
  return used > 0 ? out : ruled;
}
