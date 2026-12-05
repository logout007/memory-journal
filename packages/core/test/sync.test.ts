import { describe, expect, it } from 'vitest';
import { createKeyBundle, deriveFileKey, generateDataKey, keyIdOf, newManifest, unlockWithPassphrase } from '@memory-journal/crypto';
import {
  DriveClient,
  emptyEntry,
  keyBundleItem,
  openRemote,
  pullEntries,
  readKeyBundle,
  readManifest,
  sealForUpload,
  uploadItems,
  type DriveApi,
  type DriveFile,
} from '../src/index.ts';

/** In-memory Drive that records the order of writes. */
class FakeDrive implements DriveApi {
  files = new Map<string, DriveFile & { parent: string; bytes: Uint8Array }>();
  writes: string[] = [];
  private n = 0;
  async findFolder(name: string) {
    return [...this.files.values()].find((f) => f.name === name && f.parent === 'root')?.id ?? null;
  }
  async createFolder(name: string) {
    const id = `f${++this.n}`;
    this.files.set(id, { id, name, parent: 'root', bytes: new Uint8Array() });
    return id;
  }
  async listFiles(folderId: string) {
    return [...this.files.values()].filter((f) => f.parent === folderId).map(({ id, name, modifiedTime }) => ({ id, name, modifiedTime }));
  }
  async download(id: string) {
    return this.files.get(id)!.bytes.slice();
  }
  async create(folderId: string, name: string, bytes: Uint8Array) {
    const id = `f${++this.n}`;
    this.files.set(id, { id, name, parent: folderId, bytes, modifiedTime: new Date(++this.n).toISOString() });
    this.writes.push(name);
    return id;
  }
  async update(id: string, bytes: Uint8Array) {
    this.files.get(id)!.bytes = bytes;
    this.writes.push(this.files.get(id)!.name);
  }
}

const PASS = 'correct horse battery staple';
const weak = { kdf: { m: 256, t: 2, p: 1 }, unsafeAllowWeakKdf: true } as const;
const entry = (id: string, food: string[]) => ({ ...emptyEntry(id, new Date(2026, 11, 4)), food, filed_by: 'rules' as const });

describe('Drive sync', () => {
  it('phone uploads, a new device restores with the passphrase', async () => {
    const drive = new FakeDrive();
    // Phone: set up and upload two entries.
    const dk = generateDataKey();
    const fk = deriveFileKey(dk);
    const remote = (await openRemote(drive, true))!;
    const bundle = await createKeyBundle(dk, PASS, weak);
    const first = sealForUpload(fk, newManifest(keyIdOf(dk)), [
      { rev: 1, entry: entry('a1', ['biryani']) },
      { rev: 1, entry: entry('b2', ['luchi']) },
    ]);
    await uploadItems(drive, remote, [keyBundleItem(bundle), ...first.items]);
    expect(drive.writes.at(-1)).toBe('manifest.mj'); // manifest always last
    // Edit one entry: update in place, no duplicate files.
    const second = sealForUpload(fk, first.manifest, [{ rev: 2, entry: entry('a1', ['biryani', 'raita']) }]);
    await uploadItems(drive, remote, second.items);
    expect([...drive.files.values()].filter((f) => f.name === 'e-a1.mj')).toHaveLength(1);

    // New device: nothing but Drive and the passphrase.
    const r2 = (await openRemote(drive))!;
    const dk2 = await unlockWithPassphrase((await readKeyBundle(drive, r2))!, PASS);
    const m = await readManifest(drive, r2, deriveFileKey(dk2), keyIdOf(dk2));
    expect(m.seq).toBe(3);
    const got = await pullEntries(drive, r2, deriveFileKey(dk2), m, {});
    expect(got.failed).toEqual([]);
    expect(got.entries.map((e) => [e.entry.id, e.rev, e.entry.food]).sort()).toEqual([
      ['a1', 2, ['biryani', 'raita']],
      ['b2', 1, ['luchi']],
    ]);
    // Only what's missing is fetched next time.
    expect((await pullEntries(drive, r2, deriveFileKey(dk2), m, { a1: 2, b2: 1 })).entries).toEqual([]);
  });

  it('reports a tampered entry and still returns the rest', async () => {
    const drive = new FakeDrive();
    const dk = generateDataKey();
    const fk = deriveFileKey(dk);
    const remote = (await openRemote(drive, true))!;
    const up = sealForUpload(fk, newManifest(keyIdOf(dk)), [
      { rev: 1, entry: entry('a1', ['x']) },
      { rev: 1, entry: entry('b2', ['y']) },
    ]);
    await uploadItems(drive, remote, up.items);
    const f = [...drive.files.values()].find((x) => x.name === 'e-a1.mj')!;
    f.bytes[40]! ^= 1;
    const got = await pullEntries(drive, remote, fk, up.manifest, {});
    expect(got.entries.map((e) => e.entry.id)).toEqual(['b2']);
    expect(got.failed).toMatchObject([{ id: 'a1' }]);
  });

  it('refuses a rolled-back manifest', async () => {
    const drive = new FakeDrive();
    const dk = generateDataKey();
    const fk = deriveFileKey(dk);
    const remote = (await openRemote(drive, true))!;
    await uploadItems(drive, remote, sealForUpload(fk, newManifest(keyIdOf(dk)), [{ rev: 1, entry: entry('a1', []) }]).items);
    await expect(readManifest(drive, remote, fk, keyIdOf(dk), 5)).rejects.toMatchObject({ code: 'rollback' });
  });

  it('returns null when there is no journal folder yet', async () => {
    expect(await openRemote(new FakeDrive())).toBeNull();
  });
});

describe('DriveClient', () => {
  it('sends a multipart upload with metadata and bytes, and the bearer token', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: 'new-id' }), { status: 200 });
    }) as unknown as typeof fetch;
    const c = new DriveClient(async () => 'tok', fake);
    expect(await c.create('folder1', 'e-a1.mj', new Uint8Array([1, 2, 3]))).toBe('new-id');
    const { url, init } = calls[0]!;
    expect(url).toContain('uploadType=multipart');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    const body = new TextDecoder('latin1').decode(init.body as Uint8Array);
    expect(body).toContain('{"name":"e-a1.mj","parents":["folder1"],"mimeType":"application/octet-stream"}');
    expect(body).toContain('\x01\x02\x03');
  });
  it('escapes quotes in queries and surfaces errors', async () => {
    let seen = '';
    const fake = (async (url: string) => {
      seen = decodeURIComponent(url);
      return new Response('nope', { status: 403 });
    }) as unknown as typeof fetch;
    await expect(new DriveClient(async () => 't', fake).findFolder("it's")).rejects.toMatchObject({ status: 403 });
    expect(seen).toContain("name = 'it\\'s'");
  });
});
