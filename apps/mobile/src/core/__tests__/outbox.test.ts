import {
  DRIVE_FOLDER,
  MANIFEST_FILE,
  KEY_BUNDLE_FILE,
  deriveFileKey,
  generateDataKey,
  keyIdOf,
  newManifest,
  openManifest,
  verifyEntryFile,
  type Manifest,
} from '@memory-journal/crypto';
import { emptyEntry, sealForUpload, type DriveApi, type DriveFile } from '@memory-journal/core';
import { Outbox, type OutboxStore } from '../outbox';

class FakeDrive implements DriveApi {
  folders = new Map<string, string>();
  files = new Map<string, { name: string; parent: string; bytes: Uint8Array }>();
  uploads: string[] = [];
  failOn: string | null = null;
  private n = 0;
  async findFolder(name: string) {
    return this.folders.get(name) ?? null;
  }
  async createFolder(name: string) {
    const id = `f${++this.n}`;
    this.folders.set(name, id);
    return id;
  }
  async listFiles(folderId: string): Promise<DriveFile[]> {
    return [...this.files].filter(([, f]) => f.parent === folderId).map(([id, f]) => ({ id, name: f.name, modifiedTime: '' }));
  }
  async download(id: string) {
    return this.files.get(id)!.bytes;
  }
  async create(parent: string, name: string, bytes: Uint8Array) {
    if (name === this.failOn) throw new Error('network down');
    const id = `x${++this.n}`;
    this.files.set(id, { name, parent, bytes });
    this.uploads.push(name);
    return id;
  }
  async update(id: string, bytes: Uint8Array) {
    const f = this.files.get(id)!;
    if (f.name === this.failOn) throw new Error('network down');
    f.bytes = bytes;
    this.uploads.push(f.name);
  }
  byName(name: string) {
    return [...this.files.values()].find((f) => f.name === name)?.bytes;
  }
}

class MemStore implements OutboxStore {
  m = new Map<string, Uint8Array>();
  list = () => [...this.m.keys()];
  read = async (f: string) => this.m.get(f)!;
  write = async (f: string, b: Uint8Array) => void this.m.set(f, b);
  remove = (f: string) => void this.m.delete(f);
}

describe('outbox', () => {
  const dk = generateDataKey();
  const fk = deriveFileKey(dk);
  let t = 1_700_000_000_000;
  const now = () => ++t;
  const entry = (id: string, food: string) => ({ ...emptyEntry(id, new Date(2026, 11, 4, 20)), food: [food] });

  function save(m: Manifest, id: string, rev: number, food: string) {
    return sealForUpload(fk, m, [{ rev, entry: entry(id, food) }], now());
  }

  it('uploads entries before the manifest, keeps only the newest copy, and empties itself', async () => {
    const store = new MemStore();
    const box = new Outbox(store, now);
    const drive = new FakeDrive();
    let m = newManifest(keyIdOf(dk));
    const a = save(m, 'a', 1, 'luchi');
    m = a.manifest;
    await box.add(a.items);
    const b = save(m, 'a', 2, 'biryani'); // same entry edited again before any upload
    m = b.manifest;
    await box.add(b.items);
    expect(box.size()).toBe(2);

    expect(await box.flush(drive)).toBe(2);
    expect(drive.uploads).toEqual(['e-a.mj', MANIFEST_FILE]);
    expect(store.list()).toEqual([]);
    expect(drive.folders.has(DRIVE_FOLDER)).toBe(true);

    const onDrive = openManifest(fk, drive.byName(MANIFEST_FILE)!);
    expect(onDrive.seq).toBe(m.seq);
    expect(() => verifyEntryFile(onDrive, 'a', drive.byName('e-a.mj')!)).not.toThrow();
  });

  it('keeps everything queued when an upload fails, then succeeds later', async () => {
    const store = new MemStore();
    const box = new Outbox(store, now);
    const drive = new FakeDrive();
    const s = save(newManifest(keyIdOf(dk)), 'b', 1, 'momo');
    await box.add(s.items);
    drive.failOn = MANIFEST_FILE;
    await expect(box.flush(drive)).rejects.toThrow('network down');
    expect(box.size()).toBe(2);
    drive.failOn = null;
    expect(await box.flush(drive)).toBe(2);
    expect(box.size()).toBe(0);
  });

  it('holds back entries newer than the last manifest (a save still in progress)', async () => {
    const store = new MemStore();
    const box = new Outbox(store, now);
    const drive = new FakeDrive();
    const s = save(newManifest(keyIdOf(dk)), 'c', 1, 'dosa');
    await box.add(s.items);
    const half = save(s.manifest, 'd', 1, 'idli');
    await box.add(half.items.filter((i) => i.name !== MANIFEST_FILE)); // manifest not written yet
    await box.add([{ name: KEY_BUNDLE_FILE, bytes: new Uint8Array([1]) }]);

    await box.flush(drive);
    expect(drive.uploads).toEqual(['e-c.mj', KEY_BUNDLE_FILE, MANIFEST_FILE]);
    expect(box.size()).toBe(1); // e-d.mj waits for its manifest
  });

  it('ignores stray files in the outbox folder', async () => {
    const store = new MemStore();
    store.m.set('.DS_Store', new Uint8Array());
    const box = new Outbox(store, now);
    expect(box.size()).toBe(0);
    expect(await box.flush(new FakeDrive())).toBe(0);
  });
});
