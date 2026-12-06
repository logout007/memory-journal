import type { Chunk } from './chunker.ts';
import { terms, type ParsedQuery } from './query.ts';
import { dot } from './vectors.ts';

/** A chunk ready for search; `vector` is present once it has been embedded. */
export interface SearchChunk extends Chunk {
  vector?: Float32Array | null;
}

export interface Hit {
  entry_id: string;
  date: string;
  field: Chunk['field'];
  text: string;
  score: number;
}

export interface SearchOptions {
  /** Hits to return. */
  k?: number;
  /** Below this cosine a chunk does not count as a semantic match. */
  minSimilarity?: number;
}

/** Light stemming so "ate" ~ "eat" isn't needed but "biryanis" ~ "biryani" is. */
const stem = (w: string) => w.replace(/(ies|es|s|ing|ed)$/, '') || w;

/** Fraction of query terms in the text, weighted by rarity (a cheap BM25 stand-in). */
function keywordScores(chunks: SearchChunk[], qTerms: string[]): number[] {
  if (!qTerms.length) return chunks.map(() => 0);
  const toks = chunks.map((c) => new Set(terms(c.text).map(stem)));
  const qs = qTerms.map(stem);
  const idf = qs.map((t) => Math.log(1 + chunks.length / (1 + toks.filter((s) => s.has(t)).length)));
  const total = idf.reduce((a, b) => a + b, 0) || 1;
  return toks.map((s) => qs.reduce((acc, t, i) => acc + (s.has(t) ? idf[i]! : 0), 0) / total);
}

/** Raw transcript and whole-entry chunks back up the filed fields, so they rank slightly lower. */
const FIELD_WEIGHT: Record<string, number> = { raw: 0.85, entry: 0.9 };

/**
 * Hybrid search over chunks: keyword overlap and (when vectors exist) cosine
 * similarity, merged by reciprocal rank. Field and date filters from the parsed
 * question narrow the pool first; if a field filter leaves nothing, it is dropped.
 * "When did I last…" questions return matches newest first.
 */
export function searchChunks(chunks: SearchChunk[], q: ParsedQuery, queryVector: Float32Array | null, opts: SearchOptions = {}): Hit[] {
  const k = opts.k ?? 6;
  const minSim = opts.minSimilarity ?? 0.25;
  const inDates = chunks.filter((c) => (!q.from || c.date >= q.from) && (!q.to || c.date <= q.to));
  const byField = q.fields.length ? inDates.filter((c) => (q.fields as string[]).includes(c.field) || c.field === 'raw') : inDates;
  const pool = byField.length ? byField : inDates;
  if (!pool.length) return [];

  const kw = keywordScores(pool, q.keywords);
  const sem = pool.map((c) => (queryVector && c.vector ? dot(queryVector, c.vector) : 0));
  // No content words but a field or date filter ("who did I meet last weekend"): the filters are the answer.
  const filterOnly = !q.keywords.length && (q.fields.length > 0 || !!q.from || !!q.to);
  const rank = (scores: number[], min: number) => {
    const order = scores.map((s, i) => [s, i] as const).filter(([s]) => s > min).sort((a, b) => b[0] - a[0]);
    const r = new Map<number, number>();
    order.forEach(([, i], pos) => r.set(i, pos));
    return r;
  };
  const kwRank = rank(kw, 0);
  const semRank = rank(sem, minSim);
  const scored: Hit[] = [];
  pool.forEach((c, i) => {
    const a = kwRank.get(i);
    const b = semRank.get(i);
    if (a === undefined && b === undefined && !filterOnly) return;
    // Filter-only hits rank below any real match; whole-entry chunks are skipped there (the fields say it better).
    if (filterOnly && a === undefined && b === undefined && (c.field === 'entry' || c.field === 'raw')) return;
    const rrf = (a === undefined ? 0 : 1 / (60 + a)) + (b === undefined ? 0 : 1 / (60 + b)) + (filterOnly ? 1 / 1000 : 0);
    scored.push({ entry_id: c.entry_id, date: c.date, field: c.field, text: c.text, score: rrf * (FIELD_WEIGHT[c.field] ?? 1) });
  });

  scored.sort((x, y) => (q.latest ? y.date.localeCompare(x.date) || y.score - x.score : y.score - x.score || y.date.localeCompare(x.date)));
  // One hit per entry and field; skip the whole-entry chunk when a field of that entry already matched.
  const seen = new Set<string>();
  const out: Hit[] = [];
  for (const h of scored) {
    const key = `${h.entry_id}|${h.field}`;
    if (seen.has(key) || (h.field === 'entry' && out.some((o) => o.entry_id === h.entry_id))) continue;
    seen.add(key);
    out.push(h);
    if (out.length >= k) break;
  }
  return out;
}

/**
 * Keep the hits worth showing and sending: when any filled field matched, drop the
 * whole-transcript ('raw') and whole-entry chunks, which repeat the same text at length.
 * They stay only when nothing more specific matched.
 */
export function focusHits(hits: Hit[]): Hit[] {
  const specific = hits.filter((h) => h.field !== 'raw' && h.field !== 'entry');
  return specific.length ? specific : hits;
}
