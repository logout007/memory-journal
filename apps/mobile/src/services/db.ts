import { open, type DB } from '@op-engineering/op-sqlite';
import { chunkEntry } from '@memory-journal/core';
import type { Entry } from '@memory-journal/core';

let db: DB | null = null;

/** Opens the SQLCipher database with the Keystore-held key. */
export async function openJournal(key: string): Promise<DB> {
  if (db) return db;
  const d = open({ name: 'journal.db', encryptionKey: key });
  await d.executeBatch([
    ['PRAGMA journal_mode = WAL'],
    [
      `CREATE TABLE IF NOT EXISTS entries (
        id TEXT PRIMARY KEY, date TEXT NOT NULL, json TEXT NOT NULL,
        filed_by TEXT NOT NULL, created_at INTEGER NOT NULL, synced INTEGER NOT NULL DEFAULT 0)`,
    ],
    ['CREATE INDEX IF NOT EXISTS entries_date ON entries(date)'],
    [
      `CREATE TABLE IF NOT EXISTS chunks (
        id INTEGER PRIMARY KEY, entry_id TEXT NOT NULL, date TEXT NOT NULL,
        field TEXT NOT NULL, seq INTEGER NOT NULL, text TEXT NOT NULL, embedded INTEGER NOT NULL DEFAULT 0)`,
    ],
    [`CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(text, content='chunks', content_rowid='id')`],
    [`CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN INSERT INTO chunks_fts(rowid, text) VALUES (new.id, new.text); END`],
    [`CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES ('delete', old.id, old.text); END`],
  ]);
  db = d;
  return d;
}

export function closeJournal() {
  db?.close();
  db = null;
}

function need(): DB {
  if (!db) throw new Error('Journal is locked');
  return db;
}

/** Save an entry and re-chunk it. Chunks feed search now and embeddings in the next slice. */
export async function saveEntry(e: Entry): Promise<void> {
  const d = need();
  const chunks = chunkEntry(e);
  await d.transaction(async (tx) => {
    await tx.execute('INSERT OR REPLACE INTO entries (id, date, json, filed_by, created_at, synced) VALUES (?, ?, ?, ?, ?, 0)', [
      e.id,
      e.date,
      JSON.stringify(e),
      e.filed_by,
      e.created_at,
    ]);
    await tx.execute('DELETE FROM chunks WHERE entry_id = ?', [e.id]);
    for (const c of chunks) {
      await tx.execute('INSERT INTO chunks (entry_id, date, field, seq, text) VALUES (?, ?, ?, ?, ?)', [
        c.entry_id,
        c.date,
        c.field,
        c.seq,
        c.text,
      ]);
    }
  });
}

export async function listEntries(limit = 100): Promise<Entry[]> {
  const r = await need().execute('SELECT json FROM entries ORDER BY created_at DESC LIMIT ?', [limit]);
  return r.rows.map((row) => JSON.parse(String(row.json)) as Entry);
}

export async function pendingEntries(): Promise<Entry[]> {
  const r = await need().execute("SELECT json FROM entries WHERE filed_by = 'pending' ORDER BY created_at");
  return r.rows.map((row) => JSON.parse(String(row.json)) as Entry);
}

export interface Hit {
  entry_id: string;
  date: string;
  field: string;
  text: string;
}

/** Turn free text into a safe FTS5 query: each word as a prefix term, OR-ed. */
export function ftsQuery(q: string): string {
  const words = q
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));
  return words.map((w) => `"${w}"*`).join(' OR ');
}

const STOP = new Set(['the', 'and', 'did', 'what', 'when', 'where', 'who', 'was', 'were', 'last', 'have', 'had', 'for', 'with', 'about', 'that', 'this', 'how', 'many', 'times']);

/** Keyword search over field chunks, best matches first, one hit per entry+field. */
export async function search(q: string, limit = 20): Promise<Hit[]> {
  const match = ftsQuery(q);
  if (!match) return [];
  const r = await need().execute(
    `SELECT c.entry_id, c.date, c.field, c.text FROM chunks_fts f JOIN chunks c ON c.id = f.rowid
     WHERE chunks_fts MATCH ? AND c.field NOT IN ('raw', 'entry')
     GROUP BY c.entry_id, c.field ORDER BY min(bm25(chunks_fts)), c.date DESC LIMIT ?`,
    [match, limit],
  );
  return r.rows.map((row) => ({
    entry_id: String(row.entry_id),
    date: String(row.date),
    field: String(row.field),
    text: String(row.text),
  }));
}
