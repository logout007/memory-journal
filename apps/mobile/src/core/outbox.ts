import { MANIFEST_FILE, KEY_BUNDLE_FILE } from '@memory-journal/crypto';
import { openRemote, uploadItems, type DriveApi, type OutboxItem } from '@memory-journal/core';

/**
 * Sealed files waiting for Drive. They are written while the journal is unlocked
 * and uploaded later (often by the background task, which has no key): every file
 * here is already ciphertext, or the public key bundle.
 *
 * Each file is stored as `<stamp>__<name>`. Saving the same entry twice leaves two
 * stamps; only the newest is uploaded. A flush uploads everything up to the newest
 * manifest, so the manifest on Drive always matches the entry files it lists.
 */
export interface OutboxStore {
  list(): string[];
  read(file: string): Promise<Uint8Array>;
  write(file: string, bytes: Uint8Array): Promise<void>;
  remove(file: string): void;
}

interface Pending {
  file: string;
  stamp: string;
  name: string;
}

const SEP = '__';

function parse(file: string): Pending | null {
  const i = file.indexOf(SEP);
  if (i < 0) return null;
  const stamp = file.slice(0, i);
  if (!/^\d{15}-\d{6}$/.test(stamp)) return null;
  try {
    return { file, stamp, name: decodeURIComponent(file.slice(i + SEP.length)) };
  } catch {
    return null;
  }
}

export class Outbox {
  private counter = 0;
  private flushing: Promise<number> | null = null;

  constructor(
    private store: OutboxStore,
    private now: () => number = Date.now,
  ) {}

  private stamp(): string {
    this.counter = (this.counter + 1) % 1_000_000;
    return `${String(this.now()).padStart(15, '0')}-${String(this.counter).padStart(6, '0')}`;
  }

  /** Queue items in order (entries before their manifest, as sealForUpload returns them). */
  async add(items: OutboxItem[]): Promise<void> {
    const ordered = [...items.filter((i) => i.name !== MANIFEST_FILE), ...items.filter((i) => i.name === MANIFEST_FILE)];
    for (const it of ordered) await this.store.write(`${this.stamp()}${SEP}${encodeURIComponent(it.name)}`, it.bytes);
  }

  private all(): Pending[] {
    return this.store
      .list()
      .map(parse)
      .filter((p): p is Pending => !!p)
      .sort((a, b) => a.stamp.localeCompare(b.stamp));
  }

  /** Distinct files still to upload. */
  size(): number {
    return new Set(this.all().map((p) => p.name)).size;
  }

  /** Upload, then delete what was sent. Returns the number of files uploaded. One flush at a time. */
  flush(drive: DriveApi): Promise<number> {
    this.flushing ??= this.doFlush(drive).finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private async doFlush(drive: DriveApi): Promise<number> {
    const all = this.all();
    if (!all.length) return 0;
    const lastManifest = all.filter((p) => p.name === MANIFEST_FILE).at(-1)?.stamp;
    // Entries written after the newest manifest belong to a save still in progress.
    const ready = all.filter((p) => p.name === KEY_BUNDLE_FILE || (lastManifest !== undefined && p.stamp <= lastManifest));
    if (!ready.length) return 0;
    const newest = new Map<string, Pending>();
    for (const p of ready) newest.set(p.name, p);

    const items: OutboxItem[] = [];
    for (const p of newest.values()) items.push({ name: p.name, bytes: await this.store.read(p.file) });
    const remote = await openRemote(drive, true);
    if (!remote) throw new Error('Could not open the Drive folder');
    await uploadItems(drive, remote, items);

    for (const p of ready) if (p.stamp <= newest.get(p.name)!.stamp) this.store.remove(p.file);
    return items.length;
  }
}
