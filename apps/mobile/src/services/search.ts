import { focusHits, parseQuery, searchChunks, type Hit } from '@memory-journal/core';
import { searchableChunks } from './db';
import { embed, searchModelInstalled } from './embed';

/**
 * Ask the journal, on the phone: the same hybrid search as the website
 * (keywords + MiniLM vectors, merged by rank, with date and field cues from the question).
 * Without the search model it falls back to keywords alone.
 */
export async function searchJournal(question: string, k = 20, today = new Date()): Promise<Hit[]> {
  const q = parseQuery(question, today);
  let qv: Float32Array | null = null;
  if (searchModelInstalled()) {
    try {
      qv = (await embed([q.text || question]))[0] ?? null;
    } catch {
      qv = null;
    }
  }
  return focusHits(searchChunks(await searchableChunks(), q, qv, { k }));
}
