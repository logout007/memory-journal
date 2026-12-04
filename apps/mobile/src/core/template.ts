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
}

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
  };
}

/** Number of template fields that hold something. */
export function filledCount(e: Entry): number {
  return FIELDS.filter((f) => {
    const v = e[f];
    return Array.isArray(v) ? v.length > 0 : v.trim().length > 0;
  }).length;
}
