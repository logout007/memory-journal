import { argon2id as wasmArgon2id } from 'hash-wasm';
import {
  deriveFileKey,
  keyIdOf,
  parseKeyBundle,
  unlockWithPassphrase,
  unlockWithRecoveryCode,
  type Argon2idFn,
  type KeyBundle,
} from '@memory-journal/crypto';
import {
  RECALL_LIMITS,
  chunkEntry,
  focusHits,
  localDate,
  openRemote,
  parseQuery,
  readEntry,
  pullEntries,
  readKeyBundle,
  readManifest,
  searchChunks,
  type DriveApi,
  type Entry,
  type Hit,
  type RemoteJournal,
  type SearchChunk,
} from '@memory-journal/core';
import type { Embedder } from './embedder';
import type { VectorCache } from './vecCache';

/** Argon2id in WASM: ~10x faster than pure JS, same output (checked against the shared test vectors). */
export const fastArgon2id: Argon2idFn = async (password, salt, { m, t, p, dkLen }) =>
  wasmArgon2id({ password, salt, memorySize: m, iterations: t, parallelism: p, hashLength: dkLen, outputType: 'binary' });

export interface Located {
  remote: RemoteJournal;
  bundle: KeyBundle;
}

/** Find the journal on Drive and its key bundle (Drive first, the server's key vault as a fallback). */
export async function locate(drive: DriveApi, vaultBundle: () => Promise<unknown | null>): Promise<Located> {
  const remote = await openRemote(drive);
  if (!remote) throw new Error('No journal found on this Google Drive yet. Turn on backup in the phone app first, using the same Google account.');
  const bundle = (await readKeyBundle(drive, remote)) ?? (await vaultBundle().then((b) => (b ? parseKeyBundle(b) : null)));
  if (!bundle) throw new Error('The journal key is missing from Drive and from the key vault. Open the phone app once to back it up again.');
  return { remote, bundle };
}

export async function unlock(bundle: KeyBundle, secret: string, mode: 'passphrase' | 'recovery'): Promise<Uint8Array> {
  return mode === 'passphrase' ? unlockWithPassphrase(bundle, secret, { argon2id: fastArgon2id }) : unlockWithRecoveryCode(bundle, secret);
}

const seqKey = (keyId: string) => `mj.seq.${keyId}`;
const readSeq = (keyId: string) => {
  try {
    return Number(localStorage.getItem(seqKey(keyId)) ?? 0) || 0;
  } catch {
    return 0;
  }
};
const saveSeq = (keyId: string, seq: number) => {
  try {
    localStorage.setItem(seqKey(keyId), String(seq));
  } catch {
    /* private mode: rollback check falls back to this session only */
  }
};

/** Decrypted entry JSON from any app version -> full entries (missing keys defaulted), newest first. */
export function parseEntries(raw: unknown[]): Entry[] {
  return raw.map(readEntry).sort((a, b) => b.date.localeCompare(a.date) || b.created_at - a.created_at);
}

export interface Journal {
  entries: Entry[];
  chunks: SearchChunk[];
  failed: number;
}

export type Stage = { step: 'download'; done: number; total: number } | { step: 'model'; loaded: number; total: number } | { step: 'index'; done: number; total: number };

/** Decrypt every entry, then make sure each chunk has a vector (from the sealed cache or the model). */
export async function loadJournal(
  drive: DriveApi,
  where: Located,
  dk: Uint8Array,
  embedder: Embedder,
  cache: VectorCache,
  onStage: (s: Stage) => void,
): Promise<Journal> {
  const fk = deriveFileKey(dk);
  const keyId = keyIdOf(dk);
  const manifest = await readManifest(drive, where.remote, fk, keyId, readSeq(keyId));
  saveSeq(keyId, manifest.seq);
  const pulled = await pullEntries(drive, where.remote, fk, manifest, {}, (done, total) => onStage({ step: 'download', done, total }));
  const parsed = pulled.entries.map((p) => ({ rev: p.rev, entry: readEntry(p.entry) }));
  const entries = parseEntries(parsed.map((p) => p.entry));
  const revs = new Map(parsed.map((p) => [p.entry.id, p.rev]));

  await embedder.ready((loaded, total) => onStage({ step: 'model', loaded, total }));
  const chunks: SearchChunk[] = [];
  let done = 0;
  for (const e of entries) {
    const cs = chunkEntry(e);
    const rev = revs.get(e.id) ?? 1;
    let vecs = cs.length ? await cache.get(e.id, rev, cs.length) : [];
    if (!vecs) {
      vecs = await embedder.embed(cs.map((c) => c.text));
      await cache.put(e.id, rev, vecs).catch(() => {});
    }
    cs.forEach((c, i) => chunks.push({ ...c, vector: vecs![i] ?? null }));
    onStage({ step: 'index', done: ++done, total: entries.length });
  }
  return { entries, chunks, failed: pulled.failed.length };
}

export interface Answer {
  hits: Hit[];
  answer: string | null;
  error: string | null;
}

/** Search locally, then send only the question and the top snippets to the server's LLM proxy. */
export async function ask(
  question: string,
  journal: Journal,
  embedder: Embedder,
  recall: (r: { question: string; today: string; snippets: { date: string; field: string; text: string }[] }) => Promise<string>,
  today = new Date(),
): Promise<Answer> {
  const q = parseQuery(question, today);
  const [qv] = await embedder.embed([q.text || question]);
  const hits = focusHits(searchChunks(journal.chunks, q, qv ?? null, { k: RECALL_LIMITS.snippets }));
  if (!hits.length) return { hits, answer: null, error: null };
  const snippets = hits.map((h) => ({ date: h.date, field: h.field, text: h.text.slice(0, RECALL_LIMITS.snippetChars) }));
  try {
    return { hits, answer: await recall({ question: question.slice(0, RECALL_LIMITS.questionChars), today: localDate(today), snippets }), error: null };
  } catch (e) {
    return { hits, answer: null, error: e instanceof Error ? e.message : String(e) };
  }
}
