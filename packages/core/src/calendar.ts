/** Mood levels, heatmap grid and "on this day" lookups. Date math is on YYYY-MM-DD strings. */
import { localDate, type Entry } from './template.ts';

export type MoodLevel = 0 | 1 | 2 | 3 | 4;
export type HeatDay = { date: string; level: -1 | 0 | 1 | 2 | 3 | 4; entryId: string | null };

export function moodLevel(score: number | null): MoodLevel {
  if (score == null) return 0;
  if (score <= 3) return 1;
  if (score <= 6) return 2;
  if (score <= 8) return 3;
  return 4;
}

function parse(date: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12);
}

function addDays(date: string, n: number): string {
  const d = parse(date);
  d.setDate(d.getDate() + n);
  return localDate(d);
}

/** Columns of 7 days (Monday first), oldest week first, ending in the week of `end`. */
export function heatmapDays(entries: Entry[], end: string, weeks: number): HeatDay[][] {
  const latest = new Map<string, Entry>();
  for (const e of entries) {
    const cur = latest.get(e.date);
    if (!cur || e.created_at > cur.created_at) latest.set(e.date, e);
  }
  const mondayOffset = (parse(end).getDay() + 6) % 7;
  const start = addDays(end, -mondayOffset - (weeks - 1) * 7);
  const cols: HeatDay[][] = [];
  for (let w = 0; w < weeks; w++) {
    const col: HeatDay[] = [];
    for (let r = 0; r < 7; r++) {
      const date = addDays(start, w * 7 + r);
      if (date > end) continue;
      const e = latest.get(date);
      col.push({ date, level: e ? moodLevel(e.mood_score) : -1, entryId: e ? e.id : null });
    }
    cols.push(col);
  }
  return cols;
}

/** The calendar date `years`/`months` before `date`, or null if it does not exist. */
function backCalendar(date: string, years: number, months: number): string | null {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) - years * 12 - months;
  const ty = Math.floor(total / 12);
  const tm = (total % 12) + 1;
  const out = new Date(ty, tm - 1, d, 12);
  if (out.getFullYear() !== ty || out.getMonth() !== tm - 1 || out.getDate() !== d) return null;
  return localDate(out);
}

/** The dates onThisDay looks at, in priority order (a missing calendar date is skipped). */
export function lookbackDates(date: string): string[] {
  return [backCalendar(date, 1, 0), backCalendar(date, 0, 1), addDays(date, -7)].filter((d): d is string => d !== null);
}

/** First day (a Monday) of the grid heatmapDays builds. */
export function heatmapStart(end: string, weeks: number): string {
  const mondayOffset = (parse(end).getDay() + 6) % 7;
  return addDays(end, -mondayOffset - (weeks - 1) * 7);
}

export function onThisDay(
  entries: Entry[],
  date: string,
): { label: '1 year ago' | '1 month ago' | '1 week ago'; entry: Entry } | null {
  const candidates: ['1 year ago' | '1 month ago' | '1 week ago', string | null][] = [
    ['1 year ago', backCalendar(date, 1, 0)],
    ['1 month ago', backCalendar(date, 0, 1)],
    ['1 week ago', addDays(date, -7)],
  ];
  for (const [label, target] of candidates) {
    if (!target) continue;
    let best: Entry | null = null;
    for (const e of entries) if (e.date === target && (!best || e.created_at > best.created_at)) best = e;
    if (best) return { label, entry: best };
  }
  return null;
}
