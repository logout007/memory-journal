import { concat, fromB64, fromBase32, fromHex, toB64, toBase32, toHex, utf8 } from './encoding.ts';
import { fail } from './errors.ts';
import {
  KEY_LEN,
  NONCE_LEN,
  gcmOpen,
  gcmSeal,
  hkdf,
  nobleArgon2id,
  random,
  sha256,
  type CryptoOptions,
} from './primitives.ts';

/** HKDF salt for everything derived from the data key (SPEC §2). */
export const SALT = 'memory-journal/v1';

// ---------------------------------------------------------------- data key

/** The data key (DK): 32 random bytes, made once on the phone. */
export function generateDataKey(opts?: CryptoOptions): Uint8Array {
  return random(opts, KEY_LEN);
}

function checkDataKey(dk: Uint8Array): void {
  if (!(dk instanceof Uint8Array) || dk.length !== KEY_LEN) fail('bad-format', 'Data key must be 32 bytes');
}

/** The phone keeps DK as 64 hex characters in the Keystore and uses it as the SQLCipher key. */
export const dataKeyToHex = (dk: Uint8Array): string => (checkDataKey(dk), toHex(dk));

export function dataKeyFromHex(hex: string): Uint8Array {
  const dk = fromHex(hex);
  checkDataKey(dk);
  return dk;
}

/** FK: encrypts every file on Drive. */
export function deriveFileKey(dk: Uint8Array): Uint8Array {
  checkDataKey(dk);
  return hkdf(dk, SALT, 'file', KEY_LEN);
}

/**
 * Key for the phone's local SQLCipher database. Derived from DK so that restoring
 * DK (passphrase, recovery code or PIN) also reopens the local database.
 */
export function deriveDbKey(dk: Uint8Array): Uint8Array {
  checkDataKey(dk);
  return hkdf(dk, SALT, 'sqlcipher', KEY_LEN);
}

/** Public 8-byte id of a data key, as 16 hex characters. */
export function keyIdOf(dk: Uint8Array): string {
  checkDataKey(dk);
  return toHex(hkdf(dk, SALT, 'key-id', 8));
}

// ---------------------------------------------------------------- passphrase

export interface KdfParams {
  alg: 'argon2id';
  /** Argon2 version, 19 = 0x13. */
  v: 19;
  /** Memory in KiB. */
  m: number;
  t: number;
  p: number;
  /** base64url, 16 bytes. */
  salt: string;
}

export type KdfCost = Pick<KdfParams, 'm' | 't' | 'p'>;

export const DEFAULT_KDF: KdfCost = { m: 65536, t: 3, p: 1 };
export const MIN_KDF: KdfCost = { m: 19456, t: 2, p: 1 };
export const MAX_KDF: KdfCost = { m: 262144, t: 10, p: 4 };
export const MIN_PASSPHRASE_CHARS = 10;

const normalize = (passphrase: string): string => passphrase.normalize('NFKC');

/** Throws `weak-passphrase` if the passphrase is too short. */
export function checkPassphrase(passphrase: string): void {
  if (typeof passphrase !== 'string' || [...normalize(passphrase)].length < MIN_PASSPHRASE_CHARS) {
    fail('weak-passphrase', `Passphrase needs at least ${MIN_PASSPHRASE_CHARS} characters`);
  }
}

function checkCost(c: KdfCost, min: KdfCost | null): void {
  const ok = (x: number, lo: number, hi: number) => Number.isInteger(x) && x >= lo && x <= hi;
  // Argon2 needs at least 8 KiB of memory per lane.
  if (!ok(c.m, Math.max(min?.m ?? 0, 8 * c.p), MAX_KDF.m) || !ok(c.t, min?.t ?? 1, MAX_KDF.t) || !ok(c.p, min?.p ?? 1, MAX_KDF.p)) {
    fail('kdf-limits', `Argon2id cost out of range: m=${c.m} t=${c.t} p=${c.p}`);
  }
}

/** KEK_pass = Argon2id(NFKC(passphrase), salt, m, t, p). */
export async function derivePassphraseKey(passphrase: string, kdf: KdfParams, opts?: CryptoOptions): Promise<Uint8Array> {
  if (kdf.alg !== 'argon2id' || kdf.v !== 19) fail('unsupported-version', 'Unknown KDF');
  checkCost(kdf, null);
  const salt = fromB64(kdf.salt);
  if (salt.length !== 16) fail('bad-format', 'KDF salt must be 16 bytes');
  const out = await (opts?.argon2id ?? nobleArgon2id)(utf8(normalize(passphrase)), salt, {
    m: kdf.m,
    t: kdf.t,
    p: kdf.p,
    dkLen: KEY_LEN,
  });
  if (out.length !== KEY_LEN) fail('bad-format', 'Argon2id returned the wrong length');
  return out;
}

// ---------------------------------------------------------------- recovery code

const RECOVERY_BYTES = 20;
const RECOVERY_CHECK_BITS = 20;
const RECOVERY_CHARS = ((RECOVERY_BYTES * 8 + RECOVERY_CHECK_BITS) / 5) | 0; // 36

export interface RecoveryCode {
  /** What the user prints, e.g. 7K3M-Q9TB-... (36 characters in groups of 4). */
  code: string;
  /** The 20-byte secret behind it. */
  secret: Uint8Array;
}

function formatRecovery(secret: Uint8Array): string {
  const body = toBase32(concat(secret, sha256(secret).subarray(0, 3)), RECOVERY_BYTES * 8 + RECOVERY_CHECK_BITS);
  return body.match(/.{4}/g)!.join('-');
}

export function generateRecoveryCode(opts?: CryptoOptions): RecoveryCode {
  const secret = random(opts, RECOVERY_BYTES);
  return { code: formatRecovery(secret), secret };
}

/** Parse a typed recovery code. Forgives case, spaces, dashes and O/I/L look-alikes. */
export function parseRecoveryCode(code: string): Uint8Array {
  const clean = String(code)
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  const bytes = clean.length === RECOVERY_CHARS ? fromBase32(clean) : null;
  if (!bytes) return fail('bad-recovery-code', `A recovery code has ${RECOVERY_CHARS} characters from 0-9 and A-Z`);
  const secret = bytes.slice(0, RECOVERY_BYTES);
  if (formatRecovery(secret).replace(/-/g, '') !== clean) fail('bad-recovery-code', 'Recovery code has a typo (checksum failed)');
  return secret;
}

// ---------------------------------------------------------------- key bundle

export interface PassphraseSlot {
  kind: 'passphrase';
  kdf: KdfParams;
  nonce: string;
  ct: string;
}

export interface RecoverySlot {
  kind: 'recovery';
  salt: string;
  nonce: string;
  ct: string;
}

export interface KeyBundle {
  v: 1;
  type: 'mj-key-bundle';
  key_id: string;
  created_at: number;
  slots: (PassphraseSlot | RecoverySlot)[];
}

const slotAad = (kind: string, keyId: string) => utf8(`memory-journal/v1/keyslot/${kind}/${keyId}`);

function wrap(kek: Uint8Array, dk: Uint8Array, kind: string, keyId: string, opts?: CryptoOptions) {
  const nonce = random(opts, NONCE_LEN);
  return { nonce: toB64(nonce), ct: toB64(gcmSeal(kek, nonce, dk, slotAad(kind, keyId))) };
}

function unwrap(kek: Uint8Array, slot: { nonce: string; ct: string }, kind: string, keyId: string): Uint8Array | null {
  const nonce = fromB64(slot.nonce);
  if (nonce.length !== NONCE_LEN) fail('bad-format', 'Slot nonce must be 12 bytes');
  const dk = gcmOpen(kek, nonce, fromB64(slot.ct), slotAad(kind, keyId));
  if (dk && dk.length !== KEY_LEN) fail('bad-format', 'Wrapped key has the wrong length');
  return dk;
}

async function passphraseSlot(dk: Uint8Array, keyId: string, passphrase: string, cost: KdfCost, opts?: CryptoOptions): Promise<PassphraseSlot> {
  const kdf: KdfParams = { alg: 'argon2id', v: 19, m: cost.m, t: cost.t, p: cost.p, salt: toB64(random(opts, 16)) };
  const kek = await derivePassphraseKey(passphrase, kdf, opts);
  return { kind: 'passphrase', kdf, ...wrap(kek, dk, 'passphrase', keyId, opts) };
}

function recoverySlot(dk: Uint8Array, keyId: string, secret: Uint8Array, opts?: CryptoOptions): RecoverySlot {
  const salt = random(opts, 16);
  const kek = hkdf(secret, salt, 'recovery', KEY_LEN);
  return { kind: 'recovery', salt: toB64(salt), ...wrap(kek, dk, 'recovery', keyId, opts) };
}

export interface CreateBundleOptions extends CryptoOptions {
  /** Argon2id cost. Defaults to DEFAULT_KDF. */
  kdf?: KdfCost;
  /** Add a recovery slot for this code (from generateRecoveryCode). */
  recovery?: RecoveryCode | string;
  /** Tests only: allow Argon2id cost below MIN_KDF. */
  unsafeAllowWeakKdf?: boolean;
}

/** Wrap the data key with a passphrase (and optionally a recovery code). */
export async function createKeyBundle(dk: Uint8Array, passphrase: string, opts: CreateBundleOptions = {}): Promise<KeyBundle> {
  checkPassphrase(passphrase);
  const cost = opts.kdf ?? DEFAULT_KDF;
  checkCost(cost, opts.unsafeAllowWeakKdf ? null : MIN_KDF);
  const keyId = keyIdOf(dk);
  const slots: KeyBundle['slots'] = [await passphraseSlot(dk, keyId, passphrase, cost, opts)];
  if (opts.recovery) {
    const secret = typeof opts.recovery === 'string' ? parseRecoveryCode(opts.recovery) : opts.recovery.secret;
    slots.push(recoverySlot(dk, keyId, secret, opts));
  }
  return { v: 1, type: 'mj-key-bundle', key_id: keyId, created_at: (opts.now ?? Date.now)(), slots };
}

const isStr = (x: unknown): x is string => typeof x === 'string';
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Validate a bundle from Drive or the key vault (JSON text or parsed object). */
export function parseKeyBundle(input: string | unknown): KeyBundle {
  let b: unknown = input;
  if (typeof input === 'string') {
    try {
      b = JSON.parse(input);
    } catch {
      fail('bad-format', 'Key bundle is not JSON');
    }
  }
  if (!isObj(b) || b.type !== 'mj-key-bundle') return fail('bad-format', 'Not a key bundle');
  if (b.v !== 1) fail('unsupported-version', `Key bundle version ${String(b.v)} is not supported`);
  if (!isStr(b.key_id) || !/^[0-9a-f]{16}$/.test(b.key_id) || typeof b.created_at !== 'number' || !Array.isArray(b.slots)) {
    fail('bad-format', 'Key bundle fields are wrong');
  }
  const slots = b.slots.map((s): PassphraseSlot | RecoverySlot => {
    if (!isObj(s) || !isStr(s.nonce) || !isStr(s.ct)) return fail('bad-format', 'Bad key slot');
    if (s.kind === 'passphrase') {
      const k = s.kdf;
      if (!isObj(k) || !isStr(k.salt) || typeof k.m !== 'number' || typeof k.t !== 'number' || typeof k.p !== 'number') {
        return fail('bad-format', 'Bad KDF params');
      }
      if (k.alg !== 'argon2id' || k.v !== 19) return fail('unsupported-version', 'Unknown KDF');
      return { kind: 'passphrase', kdf: { alg: 'argon2id', v: 19, m: k.m, t: k.t, p: k.p, salt: k.salt }, nonce: s.nonce, ct: s.ct };
    }
    if (s.kind === 'recovery' && isStr(s.salt)) return { kind: 'recovery', salt: s.salt, nonce: s.nonce, ct: s.ct };
    return fail('bad-format', 'Unknown key slot');
  });
  const count = (kind: string) => slots.filter((s) => s.kind === kind).length;
  if (count('passphrase') !== 1 || count('recovery') > 1) fail('bad-format', 'A bundle has one passphrase slot and at most one recovery slot');
  return { v: 1, type: 'mj-key-bundle', key_id: b.key_id as string, created_at: b.created_at as number, slots };
}

function checkKeyId(bundle: KeyBundle, dk: Uint8Array): Uint8Array {
  if (keyIdOf(dk) !== bundle.key_id) fail('key-mismatch', 'Unwrapped key does not match the bundle key id');
  return dk;
}

/** Unwrap the data key with the passphrase. Throws `wrong-passphrase`. */
export async function unlockWithPassphrase(input: KeyBundle | string, passphrase: string, opts?: CryptoOptions): Promise<Uint8Array> {
  const bundle = parseKeyBundle(input);
  const slot = bundle.slots.find((s): s is PassphraseSlot => s.kind === 'passphrase')!;
  const kek = await derivePassphraseKey(passphrase, slot.kdf, opts);
  const dk = unwrap(kek, slot, 'passphrase', bundle.key_id);
  return checkKeyId(bundle, dk ?? fail('wrong-passphrase', 'Wrong passphrase'));
}

/** Unwrap the data key with the printed recovery code. */
export async function unlockWithRecoveryCode(input: KeyBundle | string, code: string): Promise<Uint8Array> {
  const bundle = parseKeyBundle(input);
  const secret = parseRecoveryCode(code);
  const slot = bundle.slots.find((s): s is RecoverySlot => s.kind === 'recovery');
  if (!slot) return fail('wrong-recovery-code', 'This bundle has no recovery code');
  const dk = unwrap(hkdf(secret, fromB64(slot.salt), 'recovery', KEY_LEN), slot, 'recovery', bundle.key_id);
  return checkKeyId(bundle, dk ?? fail('wrong-recovery-code', 'Wrong recovery code'));
}

/**
 * New passphrase, same data key. Only the passphrase slot changes, so no
 * entry needs re-encrypting and the recovery code keeps working.
 */
export async function changePassphrase(
  input: KeyBundle | string,
  dk: Uint8Array,
  newPassphrase: string,
  opts: Omit<CreateBundleOptions, 'recovery'> = {},
): Promise<KeyBundle> {
  const bundle = parseKeyBundle(input);
  checkKeyId(bundle, dk);
  checkPassphrase(newPassphrase);
  const cost = opts.kdf ?? DEFAULT_KDF;
  checkCost(cost, opts.unsafeAllowWeakKdf ? null : MIN_KDF);
  const slot = await passphraseSlot(dk, bundle.key_id, newPassphrase, cost, opts);
  return { ...bundle, slots: [slot, ...bundle.slots.filter((s) => s.kind !== 'passphrase')] };
}

/** Add or replace the recovery slot (e.g. after the old printout is lost). */
export function setRecoveryCode(input: KeyBundle | string, dk: Uint8Array, recovery: RecoveryCode | string, opts?: CryptoOptions): KeyBundle {
  const bundle = parseKeyBundle(input);
  checkKeyId(bundle, dk);
  const secret = typeof recovery === 'string' ? parseRecoveryCode(recovery) : recovery.secret;
  return { ...bundle, slots: [...bundle.slots.filter((s) => s.kind !== 'recovery'), recoverySlot(dk, bundle.key_id, secret, opts)] };
}

// ---------------------------------------------------------------- local PIN slot (phone only)

/**
 * The app's PIN fallback (SPEC §3.1). It wraps DK with Argon2id(PIN) and is kept
 * only in the phone's Keystore-backed storage, never on Drive or the server:
 * a short PIN is safe only where the app can count wrong tries and wipe it.
 */
export interface PinSlot {
  v: 1;
  kind: 'pin';
  key_id: string;
  kdf: KdfParams;
  nonce: string;
  ct: string;
}

export const PIN_KDF: KdfCost = MIN_KDF;
const PIN_RE = /^\d{6,12}$/;

export function checkPin(pin: string): void {
  if (typeof pin !== 'string' || !PIN_RE.test(pin)) fail('weak-pin', 'A PIN is 6 to 12 digits');
  if (/^(\d)\1+$/.test(pin) || '01234567890123'.includes(pin) || '98765432109876'.includes(pin)) {
    fail('weak-pin', 'Pick a PIN that is not a repeated digit or a run like 123456');
  }
}

export async function createPinSlot(dk: Uint8Array, pin: string, opts: Omit<CreateBundleOptions, 'recovery'> = {}): Promise<PinSlot> {
  checkPin(pin);
  const cost = opts.kdf ?? PIN_KDF;
  checkCost(cost, opts.unsafeAllowWeakKdf ? null : MIN_KDF);
  const keyId = keyIdOf(dk);
  const kdf: KdfParams = { alg: 'argon2id', v: 19, m: cost.m, t: cost.t, p: cost.p, salt: toB64(random(opts, 16)) };
  const kek = await derivePassphraseKey(pin, kdf, opts);
  return { v: 1, kind: 'pin', key_id: keyId, kdf, ...wrap(kek, dk, 'pin', keyId, opts) };
}

export function parsePinSlot(input: string | unknown): PinSlot {
  let s: unknown = input;
  if (typeof input === 'string') {
    try {
      s = JSON.parse(input);
    } catch {
      fail('bad-format', 'PIN slot is not JSON');
    }
  }
  if (!isObj(s) || s.kind !== 'pin') return fail('bad-format', 'Not a PIN slot');
  if (s.v !== 1) fail('unsupported-version', 'PIN slot version not supported');
  const k = s.kdf;
  if (!isStr(s.key_id) || !isStr(s.nonce) || !isStr(s.ct) || !isObj(k) || !isStr(k.salt) || typeof k.m !== 'number' || typeof k.t !== 'number' || typeof k.p !== 'number') {
    return fail('bad-format', 'PIN slot fields are wrong');
  }
  if (k.alg !== 'argon2id' || k.v !== 19) fail('unsupported-version', 'Unknown KDF');
  return { v: 1, kind: 'pin', key_id: s.key_id, kdf: { alg: 'argon2id', v: 19, m: k.m, t: k.t, p: k.p, salt: k.salt }, nonce: s.nonce, ct: s.ct };
}

/** Unwrap DK with the PIN. Throws `wrong-pin`; the caller counts tries. */
export async function unlockWithPin(input: PinSlot | string, pin: string, opts?: CryptoOptions): Promise<Uint8Array> {
  const slot = parsePinSlot(input);
  const dk = unwrap(await derivePassphraseKey(pin, slot.kdf, opts), slot, 'pin', slot.key_id);
  if (!dk) return fail('wrong-pin', 'Wrong PIN');
  if (keyIdOf(dk) !== slot.key_id) fail('key-mismatch', 'PIN slot key id does not match');
  return dk;
}
