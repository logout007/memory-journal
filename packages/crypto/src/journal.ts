import { toHex } from './encoding.ts';
import { checkId, openJson, sealJson } from './envelope.ts';
import { fail } from './errors.ts';
import { sha256, type CryptoOptions } from './primitives.ts';

// ---------------------------------------------------------------- Drive names (SPEC §5)

export const KEY_BUNDLE_FILE = 'key.json';
export const MANIFEST_FILE = 'manifest.mj';
export const DRIVE_FOLDER = 'Memory Journal';

export function entryFileName(id: string): string {
  checkId(id);
  return `e-${id}.mj`;
}

/** The entry id behind a Drive file name, or null if the name is not an entry file. */
export function entryIdFromFileName(name: string): string | null {
  const m = /^e-([A-Za-z0-9_-]{1,64})\.mj$/.exec(name);
  return m ? m[1]! : null;
}

// ---------------------------------------------------------------- entries

/** An entry as sealed on Drive. `entry` is the journal template; this layer does not check its fields. */
export interface EntryRecord<T extends object = Record<string, unknown>> {
  v: 1;
  id: string;
  rev: number;
  updated_at: number;
  entry: T;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isRev = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 1;

export function sealEntry<T extends object>(fk: Uint8Array, record: Omit<EntryRecord<T>, 'v'>, opts?: CryptoOptions): Uint8Array {
  if (!isRev(record.rev)) fail('bad-format', 'rev must be an integer >= 1');
  if (!isObj(record.entry)) fail('bad-format', 'entry must be an object');
  const inner = (record.entry as Record<string, unknown>).id;
  if (inner !== undefined && inner !== record.id) fail('id-mismatch', 'entry.id differs from the record id');
  const out: EntryRecord<T> = { v: 1, id: record.id, rev: record.rev, updated_at: record.updated_at, entry: record.entry };
  return sealJson(fk, 'entry', record.id, out, opts);
}

export function openEntry<T extends object = Record<string, unknown>>(fk: Uint8Array, id: string, file: Uint8Array): EntryRecord<T> {
  const r = openJson(fk, 'entry', id, file);
  if (!isObj(r)) return fail('bad-format', 'Entry is not an object');
  if (r.v !== 1) fail('unsupported-version', `Entry version ${String(r.v)} is not supported`);
  if (r.id !== id) fail('id-mismatch', 'Entry id differs from its file');
  if (!isRev(r.rev) || typeof r.updated_at !== 'number' || !isObj(r.entry)) fail('bad-format', 'Entry fields are wrong');
  if (r.entry.id !== undefined && r.entry.id !== id) fail('id-mismatch', 'entry.id differs from its file');
  return r as unknown as EntryRecord<T>;
}

// ---------------------------------------------------------------- manifest

export type ManifestItem = { rev: number; sha256: string; deleted?: undefined } | { rev: number; deleted: true; sha256?: undefined };

export interface Manifest {
  v: 1;
  key_id: string;
  /** Rises on every write. Readers refuse a lower seq than they have seen. */
  seq: number;
  updated_at: number;
  entries: Record<string, ManifestItem>;
}

export function newManifest(keyId: string): Manifest {
  return { v: 1, key_id: keyId, seq: 0, updated_at: 0, entries: {} };
}

/** Hex SHA-256 of a sealed file, as stored in the manifest. */
export const fileHash = (file: Uint8Array): string => toHex(sha256(file));

/** Record a freshly sealed entry file. Returns a new manifest with seq + 1. */
export function putEntry(m: Manifest, id: string, rev: number, file: Uint8Array, opts?: CryptoOptions): Manifest {
  checkId(id);
  if (!isRev(rev)) fail('bad-format', 'rev must be an integer >= 1');
  const prev = m.entries[id];
  if (prev && rev <= prev.rev) fail('rollback', `Entry ${id} rev ${rev} is not newer than ${prev.rev}`);
  return bump(m, { ...m.entries, [id]: { rev, sha256: fileHash(file) } }, opts);
}

/** Mark an entry deleted. Keeps a tombstone so other devices delete it too. */
export function deleteEntry(m: Manifest, id: string, opts?: CryptoOptions): Manifest {
  checkId(id);
  const prev = m.entries[id];
  if (prev?.deleted) return m;
  return bump(m, { ...m.entries, [id]: { rev: (prev?.rev ?? 0) + 1, deleted: true } }, opts);
}

function bump(m: Manifest, entries: Manifest['entries'], opts?: CryptoOptions): Manifest {
  return { ...m, seq: m.seq + 1, updated_at: (opts?.now ?? Date.now)(), entries };
}

/** Check a downloaded entry file against the manifest before opening it. */
export function verifyEntryFile(m: Manifest, id: string, file: Uint8Array): void {
  const item = m.entries[id];
  if (!item || item.deleted) return fail('hash-mismatch', `Entry ${id} is not live in the manifest`);
  if (fileHash(file) !== item.sha256) fail('hash-mismatch', `Entry ${id} does not match the manifest`);
}

export function sealManifest(fk: Uint8Array, m: Manifest, opts?: CryptoOptions): Uint8Array {
  return sealJson(fk, 'manifest', 'manifest', m, opts);
}

export interface OpenManifestOptions {
  /** Key id of the data key in use. A manifest for another key is refused. */
  keyId?: string;
  /** Highest seq this device has already seen. A lower one is a rollback. */
  minSeq?: number;
}

export function openManifest(fk: Uint8Array, file: Uint8Array, o: OpenManifestOptions = {}): Manifest {
  const m = openJson(fk, 'manifest', 'manifest', file);
  if (!isObj(m)) return fail('bad-format', 'Manifest is not an object');
  if (m.v !== 1) fail('unsupported-version', `Manifest version ${String(m.v)} is not supported`);
  if (typeof m.key_id !== 'string' || !Number.isInteger(m.seq) || typeof m.updated_at !== 'number' || !isObj(m.entries)) {
    fail('bad-format', 'Manifest fields are wrong');
  }
  for (const [id, it] of Object.entries(m.entries)) {
    checkId(id);
    const ok = isObj(it) && isRev(it.rev) && (it.deleted === true ? it.sha256 === undefined : it.deleted === undefined && typeof it.sha256 === 'string' && /^[0-9a-f]{64}$/.test(it.sha256));
    if (!ok) fail('bad-format', `Manifest item ${id} is wrong`);
  }
  if (o.keyId !== undefined && m.key_id !== o.keyId) fail('key-mismatch', 'Manifest belongs to another key');
  if (o.minSeq !== undefined && (m.seq as number) < o.minSeq) fail('rollback', `Manifest seq ${String(m.seq)} is older than ${o.minSeq}`);
  return m as unknown as Manifest;
}

/**
 * What a device must do to match the manifest: download newer entries,
 * delete tombstoned ones. `local` maps entry id to the rev this device has.
 */
export function diffManifest(m: Manifest, local: Record<string, number>): { download: string[]; remove: string[] } {
  const download: string[] = [];
  const remove: string[] = [];
  for (const [id, it] of Object.entries(m.entries)) {
    const have = local[id];
    if (it.deleted) {
      if (have !== undefined) remove.push(id);
    } else if (have === undefined || have < it.rev) download.push(id);
  }
  return { download, remove };
}
