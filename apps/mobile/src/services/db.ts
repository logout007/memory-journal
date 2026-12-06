import { open, type DB } from '@op-engineering/op-sqlite';
import { chunkEntry, readEntry, vectorFromBytes, vectorToBytes, type Entry, type SearchChunk } from '@memory-journal/core';

/**
 * The journal on the phone: SQLCipher, keyed with HKDF(DK, "sqlcipher") (SPEC §2).
 *
 * Vectors are 384 float32s stored as BLOBs next to their chunk and searched in JS with
 * the shared hybrid search (@memory-journal/core searchChunks) — the same code the
 * website runs. The design notes suggested sqlite-vec; for one person's journal
 * (a few thousand chunks, ~1.5 KB each) a full scan takes milliseconds, and it avoids
 * a second native SQLite extension that would have to be built into SQLCipher.
 */
let db: DB | null = null;
let chunkCache: SearchChunk[] | null = null;

export async function openJournal(keyHex: string): Promise<DB> {
  if (db) return db;
  const d = open({ name: 'journal-v2.db', encryptionKey: keyHex });
  // executeBatch runs inside a transaction, and SQLite refuses to change journal mode there.
  await d.execute('PRAGMA journal_mode = WAL');
  await d.executeBatch([
    [
      `CREATE TABLE IF NOT EXISTS entries (
        id TEXT PRIMARY KEY, date TEXT NOT NULL, json TEXT NOT NULL, filed_by TEXT NOT NULL,
        created_at INTEGER NOT NULL, rev INTEGER NOT NULL DEFAULT 1)`,
    ],
    ['CREATE INDEX IF NOT EXISTS entries_date ON entries(date)'],
    [
      `CREATE TABLE IF NOT EXISTS chunks (
        id INTEGER PRIMARY KEY, entry_id TEXT NOT NULL, date TEXT NOT NULL,
        field TEXT NOT NULL, seq INTEGER NOT NULL, text TEXT NOT NULL, vector BLOB)`,
    ],
    ['CREATE INDEX IF NOT EXISTS chunks_entry ON chunks(entry_id)'],
    ['CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)'],
  ]);
  db = d;
  chunkCache = null;
  return d;
}

export function closeJournal() {
  db?.close();
  db = null;
  chunkCache = null;
}

export const isOpen = () => db !== null;

function need(): DB {
  if (!db) throw new Error('Journal is locked');
  return db;
}

async function write(e: Entry, rev: number) {
  const chunks = chunkEntry(e);
  await need().transaction(async (tx) => {
    await tx.execute('INSERT OR REPLACE INTO entries (id, date, json, filed_by, created_at, rev) VALUES (?, ?, ?, ?, ?, ?)', [
      e.id,
      e.date,
      JSON.stringify(e),
      e.filed_by,
      e.created_at,
      rev,
    ]);
    await tx.execute('DELETE FROM chunks WHERE entry_id = ?', [e.id]);
    for (const c of chunks) {
      await tx.execute('INSERT INTO chunks (entry_id, date, field, seq, text) VALUES (?, ?, ?, ?, ?)', [c.entry_id, c.date, c.field, c.seq, c.text]);
    }
  });
  chunkCache = null;
}

/** Save a local edit: bumps the revision. Returns the new rev (for the Drive manifest). */
export async function saveEntry(e: Entry): Promise<number> {
  const r = await need().execute('SELECT rev FROM entries WHERE id = ?', [e.id]);
  const rev = r.rows.length ? Number(r.rows[0]!.rev) + 1 : 1;
  await write(e, rev);
  return rev;
}

/** Store an entry pulled from Drive at its existing revision. */
export async function importEntry(e: Entry, rev: number): Promise<void> {
  await write(e, rev);
}

export async function removeEntry(id: string): Promise<void> {
  await need().transaction(async (tx) => {
    await tx.execute('DELETE FROM chunks WHERE entry_id = ?', [id]);
    await tx.execute('DELETE FROM entries WHERE id = ?', [id]);
  });
  chunkCache = null;
}

export async function entryRevs(): Promise<Record<string, number>> {
  const r = await need().execute('SELECT id, rev FROM entries');
  return Object.fromEntries(r.rows.map((row) => [String(row.id), Number(row.rev)]));
}

export async function listEntries(limit = 100): Promise<Entry[]> {
  const r = await need().execute('SELECT json FROM entries ORDER BY date DESC, created_at DESC LIMIT ?', [limit]);
  return r.rows.map((row) => readEntry(JSON.parse(String(row.json))));
}

export async function allEntriesWithRev(): Promise<{ rev: number; entry: Entry }[]> {
  const r = await need().execute('SELECT json, rev FROM entries');
  return r.rows.map((row) => ({ rev: Number(row.rev), entry: readEntry(JSON.parse(String(row.json))) }));
}

export async function getEntry(id: string): Promise<Entry | null> {
  const r = await need().execute('SELECT json FROM entries WHERE id = ?', [id]);
  return r.rows.length ? readEntry(JSON.parse(String(r.rows[0]!.json))) : null;
}

export async function pendingEntries(): Promise<Entry[]> {
  const r = await need().execute("SELECT json FROM entries WHERE filed_by = 'pending' ORDER BY created_at");
  return r.rows.map((row) => readEntry(JSON.parse(String(row.json))));
}

/** Filed entries with no mood score yet (rows from before scoring lack the key, which counts as null). */
export async function unscoredEntries(limit = 20): Promise<Entry[]> {
  const r = await need().execute(
    "SELECT json FROM entries WHERE filed_by != 'pending' AND json_extract(json, '$.mood_score') IS NULL ORDER BY date DESC LIMIT ?",
    [limit],
  );
  return r.rows.map((row) => readEntry(JSON.parse(String(row.json))));
}

/** Entries dated on or after `date` (YYYY-MM-DD), newest first. */
export async function entriesSince(date: string): Promise<Entry[]> {
  const r = await need().execute('SELECT json FROM entries WHERE date >= ? ORDER BY date DESC, created_at DESC', [date]);
  return r.rows.map((row) => readEntry(JSON.parse(String(row.json))));
}

/** Entries dated exactly on one of `dates`. */
export async function entriesOnDates(dates: string[]): Promise<Entry[]> {
  if (dates.length === 0) return [];
  const r = await need().execute(
    `SELECT json FROM entries WHERE date IN (${dates.map(() => '?').join(',')}) ORDER BY date DESC, created_at DESC`,
    dates,
  );
  return r.rows.map((row) => readEntry(JSON.parse(String(row.json))));
}

/** The newest entry on a date (by created_at), or null. */
export async function latestOnDate(date: string): Promise<Entry | null> {
  const r = await need().execute('SELECT json FROM entries WHERE date = ? ORDER BY created_at DESC LIMIT 1', [date]);
  return r.rows.length ? readEntry(JSON.parse(String(r.rows[0]!.json))) : null;
}

/** Set an entry's mood score without touching its search chunks. Returns the new rev and the fresh entry. */
export async function setMoodScore(id: string, score: number): Promise<{ rev: number; entry: Entry }> {
  const r = await need().execute('SELECT json, rev FROM entries WHERE id = ?', [id]);
  if (!r.rows.length) throw new Error('Entry not found');
  const json = JSON.parse(String(r.rows[0]!.json));
  json.mood_score = score;
  const rev = Number(r.rows[0]!.rev) + 1;
  await need().execute('UPDATE entries SET json = ?, rev = ? WHERE id = ?', [JSON.stringify(json), rev, id]);
  return { rev, entry: readEntry(json) };
}

// ------------------------------------------------------------------ small settings (inside the encrypted DB)

export async function getKv(k: string): Promise<string | null> {
  const r = await need().execute('SELECT v FROM kv WHERE k = ?', [k]);
  return r.rows.length ? String(r.rows[0]!.v) : null;
}

export async function setKv(k: string, v: string): Promise<void> {
  await need().execute('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)', [k, v]);
}

// ------------------------------------------------------------------ vectors

export async function chunksWithoutVectors(limit = 32): Promise<{ id: number; text: string }[]> {
  const r = await need().execute('SELECT id, text FROM chunks WHERE vector IS NULL LIMIT ?', [limit]);
  return r.rows.map((row) => ({ id: Number(row.id), text: String(row.text) }));
}

export async function countChunksWithoutVectors(): Promise<number> {
  const r = await need().execute('SELECT count(*) AS n FROM chunks WHERE vector IS NULL');
  return Number(r.rows[0]?.n ?? 0);
}

export async function setVectors(items: { id: number; vector: Float32Array }[]): Promise<void> {
  await need().transaction(async (tx) => {
    for (const it of items) {
      const b = vectorToBytes(it.vector);
      await tx.execute('UPDATE chunks SET vector = ? WHERE id = ?', [b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, it.id]);
    }
  });
  chunkCache = null;
}

/** Every chunk with its vector (null until embedded), cached until the next write. */
export async function searchableChunks(): Promise<SearchChunk[]> {
  if (chunkCache) return chunkCache;
  const r = await need().execute('SELECT entry_id, date, field, seq, text, vector FROM chunks');
  chunkCache = r.rows.map((row) => {
    const v = row.vector as ArrayBuffer | null | undefined;
    return {
      entry_id: String(row.entry_id),
      date: String(row.date),
      field: String(row.field) as SearchChunk['field'],
      seq: Number(row.seq),
      text: String(row.text),
      vector: v && v.byteLength ? vectorFromBytes(new Uint8Array(v)) : null,
    };
  });
  return chunkCache;
}
