import { concat, fromUtf8, utf8 } from './encoding.ts';
import { fail } from './errors.ts';
import { KEY_LEN, NONCE_LEN, TAG_LEN, gcmOpen, gcmSeal, random, type CryptoOptions } from './primitives.ts';

/** File kinds (SPEC §4). */
export const KIND = { entry: 1, manifest: 2, index: 3 } as const;
export type Kind = keyof typeof KIND;

export const MAGIC = [0x4d, 0x4a] as const; // "MJ"
export const FORMAT_VERSION = 1;
export const HEADER_LEN = 4;
export const PAD_BLOCK = 512;

/** Plaintext padding: 0x80, then zeros up to a multiple of 512 bytes. */
export function pad(b: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil((b.length + 1) / PAD_BLOCK) * PAD_BLOCK);
  out.set(b);
  out[b.length] = 0x80;
  return out;
}

export function unpad(b: Uint8Array): Uint8Array {
  let i = b.length - 1;
  while (i >= 0 && b[i] === 0) i--;
  if (i < 0 || b[i] !== 0x80 || b.length % PAD_BLOCK !== 0) fail('bad-format', 'Bad padding');
  return b.subarray(0, i);
}

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function checkId(id: string): void {
  if (typeof id !== 'string' || !ID_RE.test(id)) fail('bad-format', 'Ids are 1-64 characters from A-Z, a-z, 0-9, _ and -');
}

const header = (kind: Kind) => new Uint8Array([MAGIC[0], MAGIC[1], FORMAT_VERSION, KIND[kind]]);
const aadFor = (kind: Kind, id: string) => concat(header(kind), utf8(`memory-journal/v1/${kind}/${id}`));

function checkFileKey(fk: Uint8Array) {
  if (!(fk instanceof Uint8Array) || fk.length !== KEY_LEN) fail('bad-format', 'File key must be 32 bytes');
}

/** Seal bytes into an `.mj` envelope bound to its kind and id. */
export function sealBytes(fk: Uint8Array, kind: Kind, id: string, plaintext: Uint8Array, opts?: CryptoOptions): Uint8Array {
  checkFileKey(fk);
  checkId(id);
  const nonce = random(opts, NONCE_LEN);
  return concat(header(kind), nonce, gcmSeal(fk, nonce, pad(plaintext), aadFor(kind, id)));
}

/** Open an `.mj` envelope. Throws `decrypt-failed` if the key, kind or id is wrong or the file was changed. */
export function openBytes(fk: Uint8Array, kind: Kind, id: string, file: Uint8Array): Uint8Array {
  checkFileKey(fk);
  checkId(id);
  if (!(file instanceof Uint8Array) || file.length < HEADER_LEN + NONCE_LEN + TAG_LEN || file[0] !== MAGIC[0] || file[1] !== MAGIC[1]) {
    fail('bad-format', 'Not a Memory Journal file');
  }
  if (file[2] !== FORMAT_VERSION) fail('unsupported-version', `File format version ${file[2]} is not supported`);
  if (file[3] !== KIND[kind]) fail('bad-format', `Expected a ${kind} file`);
  const nonce = file.subarray(HEADER_LEN, HEADER_LEN + NONCE_LEN);
  const pt = gcmOpen(fk, nonce, file.subarray(HEADER_LEN + NONCE_LEN), aadFor(kind, id));
  if (!pt) return fail('decrypt-failed', `Could not decrypt ${kind} ${id}`);
  return unpad(pt);
}

export const sealJson = (fk: Uint8Array, kind: Kind, id: string, value: unknown, opts?: CryptoOptions): Uint8Array =>
  sealBytes(fk, kind, id, utf8(JSON.stringify(value)), opts);

export function openJson(fk: Uint8Array, kind: Kind, id: string, file: Uint8Array): unknown {
  const text = fromUtf8(openBytes(fk, kind, id, file));
  try {
    return JSON.parse(text);
  } catch {
    return fail('bad-format', `${kind} ${id} is not JSON`);
  }
}
