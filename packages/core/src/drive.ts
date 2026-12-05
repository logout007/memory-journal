/**
 * Minimal Google Drive v3 client over fetch, for the `drive.file` scope:
 * the app only sees files it created. Works in the browser and React Native.
 */

export interface DriveFile {
  id: string;
  name: string;
  size?: number;
  modifiedTime?: string;
}

export interface DriveApi {
  findFolder(name: string): Promise<string | null>;
  createFolder(name: string): Promise<string>;
  listFiles(folderId: string): Promise<DriveFile[]>;
  download(fileId: string): Promise<Uint8Array>;
  create(folderId: string, name: string, bytes: Uint8Array): Promise<string>;
  update(fileId: string, bytes: Uint8Array): Promise<void>;
}

export class DriveError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const q = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** `getToken` returns a fresh OAuth access token with the drive.file scope. */
export class DriveClient implements DriveApi {
  constructor(
    private getToken: () => Promise<string>,
    private fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {}

  private async call(url: string, init: RequestInit = {}): Promise<Response> {
    const res = await this.fetchImpl(url, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${await this.getToken()}` } });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new DriveError(res.status, `Drive ${res.status}: ${detail.slice(0, 200)}`);
    }
    return res;
  }

  async findFolder(name: string): Promise<string | null> {
    const query = `name = ${q(name)} and mimeType = '${FOLDER_MIME}' and trashed = false`;
    const r = await this.call(`${API}/files?spaces=drive&fields=files(id,name,createdTime)&orderBy=createdTime&q=${encodeURIComponent(query)}`);
    const { files } = (await r.json()) as { files: { id: string }[] };
    return files[0]?.id ?? null;
  }

  async createFolder(name: string): Promise<string> {
    const r = await this.call(`${API}/files?fields=id`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME }),
    });
    return ((await r.json()) as { id: string }).id;
  }

  async listFiles(folderId: string): Promise<DriveFile[]> {
    const out: DriveFile[] = [];
    let page = '';
    do {
      const query = `${q(folderId)} in parents and trashed = false`;
      const r = await this.call(
        `${API}/files?spaces=drive&pageSize=1000&fields=nextPageToken,files(id,name,size,modifiedTime)&q=${encodeURIComponent(query)}${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`,
      );
      const body = (await r.json()) as { nextPageToken?: string; files: { id: string; name: string; size?: string; modifiedTime?: string }[] };
      for (const f of body.files) out.push({ id: f.id, name: f.name, size: f.size ? Number(f.size) : undefined, modifiedTime: f.modifiedTime });
      page = body.nextPageToken ?? '';
    } while (page);
    return out;
  }

  async download(fileId: string): Promise<Uint8Array> {
    const r = await this.call(`${API}/files/${encodeURIComponent(fileId)}?alt=media`);
    return new Uint8Array(await r.arrayBuffer());
  }

  async create(folderId: string, name: string, bytes: Uint8Array): Promise<string> {
    const boundary = `mj${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    const enc = new TextEncoder();
    const head = enc.encode(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [folderId], mimeType: 'application/octet-stream' })}\r\n` +
        `--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`,
    );
    const tail = enc.encode(`\r\n--${boundary}--`);
    const body = new Uint8Array(head.length + bytes.length + tail.length);
    body.set(head);
    body.set(bytes, head.length);
    body.set(tail, head.length + bytes.length);
    const r = await this.call(`${UPLOAD}/files?uploadType=multipart&fields=id`, {
      method: 'POST',
      headers: { 'content-type': `multipart/related; boundary=${boundary}` },
      body,
    });
    return ((await r.json()) as { id: string }).id;
  }

  async update(fileId: string, bytes: Uint8Array): Promise<void> {
    await this.call(`${UPLOAD}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/octet-stream' },
      body: bytes as Uint8Array<ArrayBuffer>,
    });
  }
}

/** Name → newest file with that name (Drive allows duplicate names; the newest wins). */
export function filesByName(files: DriveFile[]): Map<string, DriveFile> {
  const m = new Map<string, DriveFile>();
  for (const f of files) {
    const cur = m.get(f.name);
    if (!cur || (f.modifiedTime ?? '') > (cur.modifiedTime ?? '')) m.set(f.name, f);
  }
  return m;
}
