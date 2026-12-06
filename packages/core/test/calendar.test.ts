import { describe, expect, it } from 'vitest';
import { emptyEntry, heatmapDays, heatmapStart, lookbackDates, moodLevel, onThisDay, readEntry, type Entry } from '../src/index.ts';

const at = (date: string, score: number | null = null, time = '12:00:00', id = date): Entry => ({
  ...emptyEntry(id, new Date(`${date}T${time}`)),
  mood_score: score,
});

describe('readEntry', () => {
  it('fills mood_score null on an old entry and keeps other fields', () => {
    const { mood_score: _m, ...old } = { ...at('2026-01-02'), summary: 'hi', food: ['dal'] };
    const e = readEntry(old);
    expect(e.mood_score).toBeNull();
    expect(e.summary).toBe('hi');
    expect(e.food).toEqual(['dal']);
    expect(e.id).toBe('2026-01-02');
    expect(e.date).toBe('2026-01-02');
    expect(e.created_at).toBe(old.created_at);
  });
  it('rejects bad mood_score values', () => {
    expect(readEntry({ ...at('2026-01-02'), mood_score: 7 }).mood_score).toBe(7);
    expect(readEntry({ ...at('2026-01-02'), mood_score: 7.5 }).mood_score).toBeNull();
    expect(readEntry({ ...at('2026-01-02'), mood_score: 11 }).mood_score).toBeNull();
    expect(readEntry({ ...at('2026-01-02'), mood_score: 0 }).mood_score).toBeNull();
  });
});

describe('moodLevel', () => {
  it('maps scores to levels', () => {
    const cases: [number | null, number][] = [[null, 0], [1, 1], [3, 1], [4, 2], [6, 2], [7, 3], [8, 3], [9, 4], [10, 4]];
    for (const [s, l] of cases) expect(moodLevel(s)).toBe(l);
  });
});

describe('heatmapDays', () => {
  it('builds 12 columns of 7 cells ending in the week of end', () => {
    const cols = heatmapDays([at('2026-12-06', 9)], '2026-12-06', 12);
    expect(cols).toHaveLength(12);
    for (const c of cols) expect(c).toHaveLength(7);
    const last = cols[11]!;
    expect(last[0]!.date).toBe('2026-11-30'); // Monday
    expect(last[6]!.date).toBe('2026-12-06');
    expect(last[6]!.level).toBe(4);
    expect(last[0]!.level).toBe(-1);
  });
  it('uses the entry date, not created_at time zone', () => {
    const e = { ...at('2026-12-06', 5), created_at: Date.parse('2026-12-06T23:30:00+05:30') };
    const last = heatmapDays([e], '2026-12-06', 12)[11]!;
    expect(last[6]!.date).toBe('2026-12-06');
    expect(last[6]!.level).toBe(2);
  });
  it('excludes days after end and latest entry wins', () => {
    const cols = heatmapDays(
      [at('2026-12-02', 2, '08:00:00', 'a'), at('2026-12-02', 8, '20:00:00', 'b')],
      '2026-12-03',
      2,
    );
    const flat = cols.flat();
    expect(flat.some((d) => d.date > '2026-12-03')).toBe(false);
    const d = flat.find((x) => x.date === '2026-12-02')!;
    expect(d.entryId).toBe('b');
    expect(d.level).toBe(3);
  });
});

describe('onThisDay', () => {
  it('prefers 1 year ago', () => {
    const r = onThisDay([at('2025-12-06'), at('2026-11-29')], '2026-12-06');
    expect(r?.label).toBe('1 year ago');
  });
  it('skips nonexistent dates', () => {
    expect(onThisDay([at('2026-02-28')], '2026-03-31')).toBeNull();
    expect(onThisDay([at('2027-02-28')], '2028-02-29')).toBeNull();
  });
  it('falls back to 1 week ago', () => {
    expect(onThisDay([at('2026-11-29')], '2026-12-06')?.label).toBe('1 week ago');
  });
});

describe('lookback helpers', () => {
  it('lists the on-this-day dates, skipping ones that do not exist', () => {
    expect(lookbackDates('2026-12-06')).toEqual(['2025-12-06', '2026-11-06', '2026-11-29']);
    expect(lookbackDates('2028-02-29')).toEqual(['2028-01-29', '2028-02-22']);
  });
  it('heatmapStart is the Monday the grid begins on', () => {
    expect(heatmapStart('2026-12-06', 12)).toBe('2026-09-14');
  });
});
