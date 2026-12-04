import { gcm } from '@noble/ciphers/aes.js';
import { randomBytes as nobleRandom } from '@noble/ciphers/utils.js';
import { argon2idAsync } from '@noble/hashes/argon2.js';
import { hkdf as nobleHkdf } from '@noble/hashes/hkdf.js';
import { sha256 as nobleSha256 } from '@noble/hashes/sha2.js';
import { utf8 } from './encoding.ts';
import { fail } from './errors.ts';

export const NONCE_LEN = 12;
export const TAG_LEN = 16;
export const KEY_LEN = 32;

/** Source of random bytes. Defaults to crypto.getRandomValues. */
export type RandomFn = (length: number) => Uint8Array;

export interface Argon2idParams {
  /** Memory in KiB. */
  m: number;
  t: number;
  p: number;
  dkLen: number;
}

/**
 * Argon2id. Swap in a faster one (hash-wasm in the browser, native on the phone)
 * as long as it reproduces test/vectors.json.
 */
export type Argon2idFn = (password: Uint8Array, salt: Uint8Array, params: Argon2idParams) => Promise<Uint8Array>;

export interface CryptoOptions {
  random?: RandomFn;
  argon2id?: Argon2idFn;
  /** Clock for created_at / updated_at. Milliseconds since epoch. */
  now?: () => number;
}

export const defaultRandom: RandomFn = (n) => nobleRandom(n);

export const nobleArgon2id: Argon2idFn = (password, salt, { m, t, p, dkLen }) =>
  argon2idAsync(password, salt, { m, t, p, dkLen, version: 0x13, maxmem: m * 1024 + 16 * 1024 * 1024 });

export const random = (o: CryptoOptions | undefined, n: number): Uint8Array => {
  const b = (o?.random ?? defaultRandom)(n);
  if (!(b instanceof Uint8Array) || b.length !== n) fail('bad-format', 'Random source returned the wrong length');
  return b;
};

export const sha256 = (b: Uint8Array): Uint8Array => nobleSha256(b);

export const hkdf = (ikm: Uint8Array, salt: string | Uint8Array, info: string, length: number): Uint8Array =>
  nobleHkdf(nobleSha256, ikm, typeof salt === 'string' ? utf8(salt) : salt, utf8(info), length);

/** AES-256-GCM. Returns ciphertext followed by the 16-byte tag. */
export function gcmSeal(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): Uint8Array {
  return gcm(key, nonce, aad).encrypt(plaintext);
}

/** AES-256-GCM open. Returns null if the tag does not verify. */
export function gcmOpen(key: Uint8Array, nonce: Uint8Array, sealed: Uint8Array, aad: Uint8Array): Uint8Array | null {
  if (sealed.length < TAG_LEN) return null;
  try {
    return gcm(key, nonce, aad).decrypt(sealed);
  } catch {
    return null;
  }
}
