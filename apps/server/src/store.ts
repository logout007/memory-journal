import { MongoClient, type Collection, type Db } from 'mongodb';

/** A signed-in device. The refresh token itself is never stored, only its SHA-256. */
export interface Session {
  id: string;
  email: string;
  device_id: string;
  device_name: string;
  kind: 'android' | 'web';
  refresh_hash: string;
  /** Hash of the refresh token this one replaced. Seeing it again means a token was stolen. */
  prev_hash: string | null;
  created_at: number;
  last_used_at: number;
  expires_at: number;
  revoked_at: number | null;
}

export interface AuditEvent {
  at: number;
  type: string;
  email?: string;
  session_id?: string;
  /** Metadata only: counts, sizes, timings, reasons. Never journal text. */
  meta?: Record<string, string | number | boolean | null>;
}

export interface Store {
  createSession(s: Session): Promise<void>;
  getSession(id: string): Promise<Session | null>;
  findByRefreshHash(hash: string): Promise<Session | null>;
  findByPrevHash(hash: string): Promise<Session | null>;
  /** Swap the refresh token. Fails (returns false) if `oldHash` is no longer current, so two refreshes can't both win. */
  rotate(id: string, oldHash: string, newHash: string, now: number, expiresAt: number): Promise<boolean>;
  touch(id: string, now: number): Promise<void>;
  revoke(id: string, now: number): Promise<void>;
  listSessions(email: string): Promise<Session[]>;
  getKeyBundle(email: string): Promise<unknown | null>;
  putKeyBundle(email: string, bundle: unknown, now: number): Promise<void>;
  audit(e: AuditEvent): Promise<void>;
  recentAudit(email: string, limit: number): Promise<AuditEvent[]>;
  close(): Promise<void>;
}

/** In-memory store for tests and local runs without MongoDB. */
export class MemoryStore implements Store {
  sessions = new Map<string, Session>();
  bundles = new Map<string, unknown>();
  events: AuditEvent[] = [];

  async createSession(s: Session) {
    this.sessions.set(s.id, { ...s });
  }
  async getSession(id: string) {
    const s = this.sessions.get(id);
    return s ? { ...s } : null;
  }
  async findByRefreshHash(hash: string) {
    return [...this.sessions.values()].find((s) => s.refresh_hash === hash) ?? null;
  }
  async findByPrevHash(hash: string) {
    return [...this.sessions.values()].find((s) => s.prev_hash === hash) ?? null;
  }
  async rotate(id: string, oldHash: string, newHash: string, now: number, expiresAt: number) {
    const s = this.sessions.get(id);
    if (!s || s.refresh_hash !== oldHash || s.revoked_at) return false;
    Object.assign(s, { prev_hash: oldHash, refresh_hash: newHash, last_used_at: now, expires_at: expiresAt });
    return true;
  }
  async touch(id: string, now: number) {
    const s = this.sessions.get(id);
    if (s) s.last_used_at = now;
  }
  async revoke(id: string, now: number) {
    const s = this.sessions.get(id);
    if (s && !s.revoked_at) s.revoked_at = now;
  }
  async listSessions(email: string) {
    return [...this.sessions.values()].filter((s) => s.email === email).map((s) => ({ ...s }));
  }
  async getKeyBundle(email: string) {
    return this.bundles.get(email) ?? null;
  }
  async putKeyBundle(email: string, bundle: unknown) {
    this.bundles.set(email, bundle);
  }
  async audit(e: AuditEvent) {
    this.events.push(e);
  }
  async recentAudit(email: string, limit: number) {
    return this.events.filter((e) => e.email === email).slice(-limit).reverse();
  }
  async close() {}
}

type SessionDoc = Omit<Session, 'id'> & { _id: string };
type BundleDoc = { _id: string; bundle: unknown; updated_at: number };
type AuditDoc = AuditEvent & { expire_at: Date };

const AUDIT_DAYS = 365;

/** MongoDB Atlas store. Holds sessions, the wrapped key bundle and the audit log; no journal data. */
export class MongoStore implements Store {
  private constructor(
    private client: MongoClient,
    private sessions: Collection<SessionDoc>,
    private bundles: Collection<BundleDoc>,
    private events: Collection<AuditDoc>,
  ) {}

  static async connect(uri: string, dbName: string): Promise<MongoStore> {
    const client = new MongoClient(uri, { appName: 'memory-journal', serverSelectionTimeoutMS: 10_000 });
    await client.connect();
    const db: Db = client.db(dbName);
    const store = new MongoStore(client, db.collection('sessions'), db.collection('key_bundles'), db.collection('audit'));
    await Promise.all([
      store.sessions.createIndex({ refresh_hash: 1 }, { unique: true }),
      store.sessions.createIndex({ prev_hash: 1 }, { sparse: true }),
      store.sessions.createIndex({ email: 1 }),
      store.events.createIndex({ email: 1, at: -1 }),
      store.events.createIndex({ expire_at: 1 }, { expireAfterSeconds: 0 }),
    ]);
    return store;
  }

  private static toSession({ _id, ...rest }: SessionDoc): Session {
    return { id: _id, ...rest };
  }

  async createSession({ id, ...rest }: Session) {
    await this.sessions.insertOne({ _id: id, ...rest });
  }
  async getSession(id: string) {
    const d = await this.sessions.findOne({ _id: id });
    return d && MongoStore.toSession(d);
  }
  async findByRefreshHash(hash: string) {
    const d = await this.sessions.findOne({ refresh_hash: hash });
    return d && MongoStore.toSession(d);
  }
  async findByPrevHash(hash: string) {
    const d = await this.sessions.findOne({ prev_hash: hash });
    return d && MongoStore.toSession(d);
  }
  async rotate(id: string, oldHash: string, newHash: string, now: number, expiresAt: number) {
    const r = await this.sessions.updateOne(
      { _id: id, refresh_hash: oldHash, revoked_at: null },
      { $set: { prev_hash: oldHash, refresh_hash: newHash, last_used_at: now, expires_at: expiresAt } },
    );
    return r.modifiedCount === 1;
  }
  async touch(id: string, now: number) {
    await this.sessions.updateOne({ _id: id }, { $set: { last_used_at: now } });
  }
  async revoke(id: string, now: number) {
    await this.sessions.updateOne({ _id: id, revoked_at: null }, { $set: { revoked_at: now } });
  }
  async listSessions(email: string) {
    return (await this.sessions.find({ email }).sort({ last_used_at: -1 }).toArray()).map(MongoStore.toSession);
  }
  async getKeyBundle(email: string) {
    return (await this.bundles.findOne({ _id: email }))?.bundle ?? null;
  }
  async putKeyBundle(email: string, bundle: unknown, now: number) {
    await this.bundles.updateOne({ _id: email }, { $set: { bundle, updated_at: now } }, { upsert: true });
  }
  async audit(e: AuditEvent) {
    await this.events.insertOne({ ...e, expire_at: new Date(e.at + AUDIT_DAYS * 86_400_000) });
  }
  async recentAudit(email: string, limit: number) {
    return (await this.events.find({ email }, { projection: { _id: 0, expire_at: 0 } }).sort({ at: -1 }).limit(limit).toArray()) as AuditEvent[];
  }
  async close() {
    await this.client.close();
  }
}
