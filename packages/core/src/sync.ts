import {
  DRIVE_FOLDER,
  KEY_BUNDLE_FILE,
  MANIFEST_FILE,
  diffManifest,
  entryFileName,
  fromUtf8,
  newManifest,
  openEntry,
  openManifest,
  parseKeyBundle,
  putEntry,
  sealEntry,
  sealManifest,
  utf8,
  verifyEntryFile,
  type KeyBundle,
  type Manifest,
} from '@memory-journal/crypto';
import { filesByName, type DriveApi, type DriveFile } from './drive.ts';
import type { Entry } from './template.ts';

/** The journal folder on Drive, listed once. */
export interface RemoteJournal {
  folderId: string;
  files: Map<string, DriveFile>;
}

export async function openRemote(drive: DriveApi, create = false): Promise<RemoteJournal | null> {
  let folderId = await drive.findFolder(DRIVE_FOLDER);
  if (!folderId) {
    if (!create) return null;
    folderId = await drive.createFolder(DRIVE_FOLDER);
  }
  return { folderId, files: filesByName(await drive.listFiles(folderId)) };
}

export async function readKeyBundle(drive: DriveApi, remote: RemoteJournal): Promise<KeyBundle | null> {
  const f = remote.files.get(KEY_BUNDLE_FILE);
  return f ? parseKeyBundle(fromUtf8(await drive.download(f.id))) : null;
}

export async function readManifest(drive: DriveApi, remote: RemoteJournal, fk: Uint8Array, keyId: string, minSeq = 0): Promise<Manifest> {
  const f = remote.files.get(MANIFEST_FILE);
  return f ? openManifest(fk, await drive.download(f.id), { keyId, minSeq }) : newManifest(keyId);
}

export interface PulledEntry {
  rev: number;
  entry: Entry;
}

/**
 * Download, verify and decrypt the entries this device lacks.
 * `have` maps entry id → rev already held. Entries that fail are reported, not thrown,
 * so one bad file never blocks the rest.
 */
export async function pullEntries(
  drive: DriveApi,
  remote: RemoteJournal,
  fk: Uint8Array,
  manifest: Manifest,
  have: Record<string, number>,
  onProgress?: (done: number, total: number) => void,
): Promise<{ entries: PulledEntry[]; removed: string[]; failed: { id: string; error: string }[] }> {
  const { download, remove } = diffManifest(manifest, have);
  const entries: PulledEntry[] = [];
  const failed: { id: string; error: string }[] = [];
  let done = 0;
  const queue = [...download];
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        const f = remote.files.get(entryFileName(id));
        if (!f) throw new Error('file missing on Drive');
        const bytes = await drive.download(f.id);
        verifyEntryFile(manifest, id, bytes);
        const r = openEntry<Entry>(fk, id, bytes);
        entries.push({ rev: r.rev, entry: r.entry });
      } catch (e) {
        failed.push({ id, error: e instanceof Error ? e.message : String(e) });
      }
      onProgress?.(++done, download.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
  return { entries, removed: remove, failed };
}

/** One sealed file waiting to go to Drive. Ciphertext only, so it can wait in plain storage. */
export interface OutboxItem {
  name: string;
  bytes: Uint8Array;
}

/**
 * Seal changed entries and the new manifest for upload. Runs while the journal is
 * unlocked; the upload itself needs no key, so it can happen later in the background.
 */
export function sealForUpload(fk: Uint8Array, manifest: Manifest, changed: PulledEntry[], now = Date.now()): { manifest: Manifest; items: OutboxItem[] } {
  let m = manifest;
  const items: OutboxItem[] = [];
  for (const { rev, entry } of changed) {
    const bytes = sealEntry(fk, { id: entry.id, rev, updated_at: now, entry });
    m = putEntry(m, entry.id, rev, bytes, { now: () => now });
    items.push({ name: entryFileName(entry.id), bytes });
  }
  items.push({ name: MANIFEST_FILE, bytes: sealManifest(fk, m) });
  return { manifest: m, items };
}

export const keyBundleItem = (bundle: KeyBundle): OutboxItem => ({ name: KEY_BUNDLE_FILE, bytes: utf8(JSON.stringify(bundle)) });

/**
 * Upload sealed files. Entries go first and the manifest last, so a reader never
 * sees a manifest pointing at a file that isn't there yet. Returns the names sent.
 */
export async function uploadItems(drive: DriveApi, remote: RemoteJournal, items: OutboxItem[]): Promise<string[]> {
  const ordered = [...items.filter((i) => i.name !== MANIFEST_FILE), ...items.filter((i) => i.name === MANIFEST_FILE)];
  const sent: string[] = [];
  for (const it of ordered) {
    const existing = remote.files.get(it.name);
    if (existing) await drive.update(existing.id, it.bytes);
    else {
      const id = await drive.create(remote.folderId, it.name, it.bytes);
      remote.files.set(it.name, { id, name: it.name, modifiedTime: new Date().toISOString() });
    }
    sent.push(it.name);
  }
  return sent;
}
