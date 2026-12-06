import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import * as SecureStore from 'expo-secure-store';
import { Directory, File, Paths } from 'expo-file-system';
import { deriveFileKey, keyIdOf, newManifest, type KeyBundle, type Manifest } from '@memory-journal/crypto';
import {
  DriveClient,
  DriveError,
  keyBundleItem,
  openRemote,
  pullEntries,
  readKeyBundle,
  readEntry,
  readManifest,
  sealForUpload,
  type DriveApi,
  type Entry,
  type PulledEntry,
} from '@memory-journal/core';
import { Outbox, type OutboxStore } from '../core/outbox';
import { SignInNeededError, accessToken, dropAccessToken, signIn } from './google';
import { allEntriesWithRev, entryRevs, getKv, importEntry, removeEntry, setKv } from './db';

/**
 * Drive backup. While unlocked, every save seals the entry and a new manifest into
 * the outbox (ciphertext on disk). Uploading needs only a Google token, not the key,
 * so it runs right away when possible and otherwise from a background task.
 */
const BACKUP_ON = 'mj_backup_on';
const LAST_SYNC = 'mj_last_sync';
const NEEDS_SIGNIN = 'mj_needs_signin';
export const SYNC_TASK = 'memory-journal-drive-upload';

const outboxDir = () => new Directory(Paths.document, 'outbox');

const fileStore: OutboxStore = {
  list() {
    const d = outboxDir();
    if (!d.exists) return [];
    return d.list().filter((x): x is File => x instanceof File).map((f) => f.name);
  },
  async read(name) {
    return new File(outboxDir(), name).bytes();
  },
  async write(name, bytes) {
    const d = outboxDir();
    if (!d.exists) d.create({ intermediates: true });
    const f = new File(d, name);
    f.create({ overwrite: true });
    f.writeSync(bytes);
  },
  remove(name) {
    const f = new File(outboxDir(), name);
    if (f.exists) f.delete();
  },
};

export const outbox = new Outbox(fileStore);
const drive = (): DriveApi => new DriveClient(accessToken);

export const backupOn = async () => (await SecureStore.getItemAsync(BACKUP_ON)) === '1';
export const lastSync = async () => Number((await SecureStore.getItemAsync(LAST_SYNC)) ?? 0) || 0;
export const pendingUploads = () => outbox.size();

async function manifestOf(keyId: string): Promise<Manifest> {
  const raw = await getKv('manifest');
  return raw ? (JSON.parse(raw) as Manifest) : newManifest(keyId);
}

/** Upload whatever is queued. Needs no key. Returns files sent, or throws. */
export async function flush(): Promise<number> {
  if (!(await backupOn())) return 0;
  let lastToken = '';
  const d = new DriveClient(async () => (lastToken = await accessToken()));
  try {
    const n = await outbox.flush(d);
    await SecureStore.setItemAsync(LAST_SYNC, String(Date.now()));
    await SecureStore.deleteItemAsync(NEEDS_SIGNIN);
    return n;
  } catch (e) {
    if (e instanceof DriveError && e.status === 401 && lastToken) await dropAccessToken(lastToken);
    if (e instanceof SignInNeededError || (e instanceof DriveError && e.status === 401)) {
      await SecureStore.setItemAsync(NEEDS_SIGNIN, '1');
      throw new SignInNeededError();
    }
    throw e;
  }
}

/** True when uploads are paused until the user signs in to Google again. */
export const needsSignIn = async () => (await backupOn()) && (await SecureStore.getItemAsync(NEEDS_SIGNIN)) === '1';

/** Interactive re-sign-in, then upload everything that waited. Returns files sent, or null if cancelled. */
export async function reconnectBackup(): Promise<number | null> {
  if (!(await signIn())) return null;
  await SecureStore.deleteItemAsync(NEEDS_SIGNIN);
  return flush();
}

/** flush() without throwing, for fire-and-forget after a save. */
export const flushQuietly = () => flush().catch(() => 0);

/** Seal changed entries + a new manifest into the outbox. Call while unlocked, after saving to the DB. */
export async function queueChanges(dk: Uint8Array, changed: PulledEntry[]): Promise<void> {
  if (!changed.length || !(await backupOn())) return;
  const { manifest, items } = sealForUpload(deriveFileKey(dk), await manifestOf(keyIdOf(dk)), changed);
  await outbox.add(items);
  await setKv('manifest', JSON.stringify(manifest));
}

export async function queueEntry(dk: Uint8Array, entry: Entry, rev: number) {
  await queueChanges(dk, [{ rev, entry }]);
  void flushQuietly();
}

export class DriveConflictError extends Error {}

export interface SyncReport {
  pulled: number;
  removed: number;
  pushed: number;
  failed: number;
}

/**
 * Bring this phone and Drive together: pull entries Drive has newer, push the ones
 * this phone has newer, then upload. Used when backup is turned on, after a restore,
 * and from Settings ("Sync now").
 */
export async function syncNow(dk: Uint8Array, bundle: KeyBundle, onProgress?: (done: number, total: number) => void): Promise<SyncReport> {
  const fk = deriveFileKey(dk);
  const keyId = keyIdOf(dk);
  const d = drive();
  const remote = (await openRemote(d, true))!;

  const remoteBundle = await readKeyBundle(d, remote);
  if (remoteBundle && remoteBundle.key_id !== keyId) {
    throw new DriveConflictError(
      'This Google Drive already holds a journal made with a different key. Restore that journal on a fresh install, or delete the "Memory Journal" folder in Drive to start over.',
    );
  }

  const local = await manifestOf(keyId);
  // No minSeq here: Drive lagging behind this phone (uploads still queued) is normal, and the higher seq wins.
  const remoteManifest = await readManifest(d, remote, fk, keyId);
  const base = remoteManifest.seq >= local.seq ? remoteManifest : local;

  const pulled = await pullEntries(d, remote, fk, base, await entryRevs(), onProgress);
  for (const p of pulled.entries) await importEntry(readEntry(p.entry), p.rev);
  for (const id of pulled.removed) await removeEntry(id);

  const changed = (await allEntriesWithRev()).filter(({ entry, rev }) => {
    const it = base.entries[entry.id];
    return !it || (!it.deleted && it.rev < rev);
  });
  const { manifest, items } = sealForUpload(fk, base, changed);
  if (!remoteBundle) items.push(keyBundleItem(bundle));
  await outbox.add(items);
  await setKv('manifest', JSON.stringify(manifest));
  await SecureStore.setItemAsync(BACKUP_ON, '1');
  await flush();
  return { pulled: pulled.entries.length, removed: pulled.removed.length, pushed: changed.length, failed: pulled.failed.length };
}

/** Queue a new key bundle (after a passphrase change). */
export async function queueKeyBundle(bundle: KeyBundle) {
  if (!(await backupOn())) return;
  await outbox.add([keyBundleItem(bundle)]);
  void flushQuietly();
}

export async function turnOffBackup() {
  await SecureStore.deleteItemAsync(BACKUP_ON);
  await BackgroundTask.unregisterTaskAsync(SYNC_TASK).catch(() => {});
}

// ------------------------------------------------------------------ background upload

TaskManager.defineTask(SYNC_TASK, async () => {
  try {
    await flush();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/** Ask Android to run the uploader roughly every 30 minutes when it has network. */
export async function registerBackgroundSync(): Promise<void> {
  if (!(await backupOn())) return;
  if (await TaskManager.isTaskRegisteredAsync(SYNC_TASK)) return;
  await BackgroundTask.registerTaskAsync(SYNC_TASK, { minimumInterval: 30 });
}
