/** The fixed entry template. Every entry has the same shape so the index stays clean. */

export const LIST_FIELDS = ['food', 'people', 'places', 'events', 'remember', 'tags'] as const;
export const TEXT_FIELDS = ['mood', 'summary', 'work'] as const;

export type ListField = (typeof LIST_FIELDS)[number];
export type TextField = (typeof TEXT_FIELDS)[number];
export type Field = ListField | TextField;

export const FIELDS: readonly Field[] = ['mood', 'summary', 'food', 'people', 'places', 'work', 'events', 'remember', 'tags'];

export interface Entry {
  id: string;
  /** Local calendar date, YYYY-MM-DD. */
  date: string;
  mood: string;
  /** 1-10 mood score, or null when unscored. */
  mood_score: number | null;
  summary: string;
  food: string[];
  people: string[];
  places: string[];
  work: string;
  events: string[];
  remember: string[];
  tags: string[];
  /** Everything said, always kept so nothing is lost if a field is filed wrong. */
  raw_transcript: string;
  /** 'llm' when the on-device model filed it, 'rules' for the fallback filer. */
  filed_by: 'llm' | 'rules' | 'pending';
  created_at: number;
  /** How many check-ins have been merged into this day's entry. */
  checkins: number;
  /** Guided questions already answered today, so a later check-in skips them. */
  guided: Field[];
}

/** The fields a guided check-in asks about, in order. */
export const GUIDED_FIELDS: readonly Field[] = ['mood', 'food', 'people', 'places', 'work', 'events', 'remember'];

export function isListField(f: string): f is ListField {
  return (LIST_FIELDS as readonly string[]).includes(f);
}

/** Local date as YYYY-MM-DD. Never toISOString, which is UTC. */
export function localDate(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function emptyEntry(id: string, now: Date = new Date()): Entry {
  return {
    id,
    date: localDate(now),
    mood: '',
    mood_score: null,
    summary: '',
    food: [],
    people: [],
    places: [],
    work: '',
    events: [],
    remember: [],
    tags: [],
    raw_transcript: '',
    filed_by: 'pending',
    created_at: now.getTime(),
    checkins: 0,
    guided: [],
  };
}

/** Number of template fields that hold something. */
export function filledCount(e: Entry): number {
  return FIELDS.filter((f) => {
    const v = e[f];
    return Array.isArray(v) ? v.length > 0 : v.trim().length > 0;
  }).length;
}

/** Parse stored entry JSON, filling keys missing from older entries with defaults. */
export function readEntry(raw: unknown): Entry {
  const r = (raw ?? {}) as Partial<Entry>;
  const base = emptyEntry(String(r.id ?? ''), new Date(r.created_at ?? Date.now()));
  const e: Entry = { ...base, ...r, id: r.id ?? base.id, date: r.date ?? base.date, created_at: r.created_at ?? base.created_at };
  const s = e.mood_score;
  e.mood_score = typeof s === 'number' && Number.isInteger(s) && s >= 1 && s <= 10 ? s : null;
  const c = r.checkins;
  e.checkins = typeof c === 'number' && Number.isInteger(c) && c >= 0 ? c : 1;
  e.guided = Array.isArray(r.guided) ? r.guided.filter((f): f is Field => (FIELDS as readonly unknown[]).includes(f)) : [...GUIDED_FIELDS];
  return e;
}
