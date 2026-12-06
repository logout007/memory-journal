import * as Haptics from 'expo-haptics';
import * as Crypto from 'expo-crypto';
import { emptyEntry, localDate, type Entry, type Field } from '@memory-journal/core';
import { mergeDay } from '../core/filer';
import { latestOnDate } from './db';
import { releaseModel, scoreMood } from './llm';
import { commitEntry, saveAndQueue } from './session';

/**
 * Fold one session (check-in or note) into today's entry. Saves a rules-only merge first so a
 * crash or model failure never loses it, then the model-filed merge, re-scoring the day if needed.
 */
export async function saveSession(
  o: { kind: 'check-in' | 'note'; answered: Field[] },
  rules: (base: Entry) => Entry,
  file: (base: Entry) => Promise<Entry>,
): Promise<Entry> {
  const day = await latestOnDate(localDate());
  const base = emptyEntry(Crypto.randomUUID());
  const opts = { ...o, at: new Date() };
  const first = mergeDay(day, rules(base), opts);
  await saveAndQueue(first); // crash-safety copy also reaches Drive
  // Invariant: once the rules-only merge is saved, this function must not throw. mergeDay is not
  // idempotent, so a caller retry after a later failure would merge the same session twice.
  let result = first;
  try {
    const merged = mergeDay(day, await file(base), opts);
    if (merged.mood_score == null) merged.mood_score = await scoreMood(merged);
    await commitEntry(merged);
    result = merged;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  } catch {
    // Keep the rules-merged entry, which is already saved and queued.
  }
  await releaseModel().catch(() => {});
  return result;
}
