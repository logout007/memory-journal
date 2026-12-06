import { keyIdOf, type KeyBundle } from '@memory-journal/crypto';
import type { Entry } from '@memory-journal/core';
import { closeJournal, openJournal, saveEntry } from './db';
import { dbKeyHex, localBundle } from './vault';
import { indexPending, releaseEmbedder } from './embed';
import { queueEntry } from './sync';

/**
 * The unlocked journal: DK in memory only while the app is open and unlocked.
 * Locking drops it, closes the database and unloads the models.
 */
let dk: Uint8Array | null = null;

export async function startSession(key: Uint8Array): Promise<void> {
  await openJournal(dbKeyHex(key));
  dk = key;
}

export async function endSession(): Promise<void> {
  dk?.fill(0);
  dk = null;
  closeJournal();
  await releaseEmbedder();
}

export function sessionKey(): Uint8Array {
  if (!dk) throw new Error('Journal is locked');
  return dk;
}

export function sessionBundle(): KeyBundle {
  const b = localBundle();
  if (!b || b.key_id !== keyIdOf(sessionKey())) throw new Error('The key bundle on this phone is missing or does not match');
  return b;
}

/** Save locally and queue the sealed copy for Drive (no search indexing). */
export async function saveAndQueue(e: Entry): Promise<void> {
  const rev = await saveEntry(e);
  if (dk) await queueEntry(dk, e, rev).catch(() => {});
}

/** Save locally, queue the sealed copy for Drive, and embed it for search, in that order. */
export async function commitEntry(e: Entry): Promise<void> {
  await saveAndQueue(e);
  void indexPending().catch(() => {});
}
