import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { argon2id as wasmArgon2id } from 'hash-wasm';
import {
  CryptoError,
  PAD_BLOCK,
  changePassphrase,
  createKeyBundle,
  dataKeyFromHex,
  dataKeyToHex,
  deleteEntry,
  deriveFileKey,
  derivePassphraseKey,
  diffManifest,
  entryFileName,
  entryIdFromFileName,
  fileHash,
  fromB64,
  fromHex,
  generateDataKey,
  generateRecoveryCode,
  keyIdOf,
  newManifest,
  openBytes,
  openEntry,
  openManifest,
  parseKeyBundle,
  parseRecoveryCode,
  putEntry,
  sealBytes,
  sealEntry,
  sealManifest,
  setRecoveryCode,
  toB64,
  toHex,
  unlockWithPassphrase,
  unlockWithRecoveryCode,
  utf8,
  verifyEntryFile,
  type Argon2idFn,
  type CryptoErrorCode,
  type KeyBundle,
} from '../src/index.ts';
import { DK_HEX, ENTRY, NOW, PASSPHRASE, WEAK_KDF, buildVectors, fixedRandom } from './vectors-lib.ts';

const vectors = JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));
const subtle = webcrypto.subtle;
const weak = { kdf: WEAK_KDF, unsafeAllowWeakKdf: true } as const;

/** Assert a (sync or async) call fails with a specific spec error code. */
async function rejects(fn: () => unknown, code: CryptoErrorCode) {
  let err: unknown;
  try {
    await fn();
  } catch (e) {
    err = e;
  }
  expect(err, `expected ${code}`).toBeInstanceOf(CryptoError);
  expect((err as CryptoError).code).toBe(code);
}

const dk = dataKeyFromHex(DK_HEX);
const fk = deriveFileKey(dk);

describe('encoding', () => {
  it('base64url matches Node for every length', () => {
    for (let n = 0; n < 40; n++) {
      const b = fixedRandom(`b64-${n}`)(n);
      expect(toB64(b)).toBe(Buffer.from(b).toString('base64url'));
      expect(fromB64(toB64(b))).toEqual(b);
    }
  });
  it('rejects non-canonical and invalid base64url', async () => {
    await rejects(() => fromB64('AB'), 'bad-format'); // leftover bits not zero
    await rejects(() => fromB64('A'), 'bad-format');
    await rejects(() => fromB64('AA+A'), 'bad-format');
    expect(fromB64('AA')).toEqual(new Uint8Array([0]));
  });
  it('hex round-trips', () => {
    expect(toHex(fromHex('00ff10'))).toBe('00ff10');
  });
});

describe('data key', () => {
  it('is 32 random bytes and round-trips through hex for the Keystore', () => {
    const a = generateDataKey();
    expect(a).toHaveLength(32);
    expect(generateDataKey()).not.toEqual(a);
    expect(dataKeyFromHex(dataKeyToHex(a))).toEqual(a);
  });
  it('derives a file key and key id that differ from the data key', () => {
    expect(fk).toHaveLength(32);
    expect(toHex(fk)).not.toBe(DK_HEX);
    expect(keyIdOf(dk)).toMatch(/^[0-9a-f]{16}$/);
    expect(keyIdOf(generateDataKey())).not.toBe(keyIdOf(dk));
  });
  it('rejects a key of the wrong size', async () => {
    await rejects(() => dataKeyFromHex('00ff'), 'bad-format');
  });
});

describe('recovery code', () => {
  const r = generateRecoveryCode();
  it('is 36 Crockford characters in groups of four', () => {
    expect(r.code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){8}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(parseRecoveryCode(r.code)).toEqual(r.secret);
  });
  it('forgives case, spacing and look-alike letters', () => {
    const sloppy = r.code.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o').replace(/1/g, 'l');
    expect(parseRecoveryCode(sloppy)).toEqual(r.secret);
  });
  it('catches a typo with the checksum', async () => {
    const i = r.code.search(/[0-9A-Z]/);
    const ch = r.code[i] === '7' ? '8' : '7';
    await rejects(() => parseRecoveryCode(r.code.slice(0, i) + ch + r.code.slice(i + 1)), 'bad-recovery-code');
    await rejects(() => parseRecoveryCode(r.code.slice(0, -1)), 'bad-recovery-code');
    await rejects(() => parseRecoveryCode(r.code.replace(/.$/, 'U')), 'bad-recovery-code');
  });
});

describe('key bundle', async () => {
  const recovery = generateRecoveryCode();
  const bundle = await createKeyBundle(dk, PASSPHRASE, { ...weak, recovery });

  it('unlocks with the passphrase, also when sent as JSON text', async () => {
    expect(await unlockWithPassphrase(bundle, PASSPHRASE)).toEqual(dk);
    expect(await unlockWithPassphrase(JSON.stringify(bundle), PASSPHRASE)).toEqual(dk);
  });
  it('treats NFC and NFD spellings of a passphrase as the same', async () => {
    expect(await unlockWithPassphrase(bundle, PASSPHRASE.normalize('NFD'))).toEqual(dk);
  });
  it('refuses a wrong passphrase', async () => {
    await rejects(() => unlockWithPassphrase(bundle, PASSPHRASE + '!'), 'wrong-passphrase');
  });
  it('unlocks with the recovery code and refuses another one', async () => {
    expect(await unlockWithRecoveryCode(bundle, recovery.code)).toEqual(dk);
    await rejects(() => unlockWithRecoveryCode(bundle, generateRecoveryCode().code), 'wrong-recovery-code');
  });
  it('holds no plaintext key and no passphrase', () => {
    const text = JSON.stringify(bundle);
    expect(text).not.toContain(DK_HEX);
    expect(text).not.toContain(toB64(dk));
    expect(text).not.toContain('luchi');
  });
  it('changing the passphrase keeps the data key and the recovery code', async () => {
    const next = await changePassphrase(bundle, dk, 'a whole new phrase here', weak);
    expect(await unlockWithPassphrase(next, 'a whole new phrase here')).toEqual(dk);
    await rejects(() => unlockWithPassphrase(next, PASSPHRASE), 'wrong-passphrase');
    expect(await unlockWithRecoveryCode(next, recovery.code)).toEqual(dk);
    expect(next.key_id).toBe(bundle.key_id);
  });
  it('can replace a lost recovery code', async () => {
    const fresh = generateRecoveryCode();
    const next = setRecoveryCode(bundle, dk, fresh);
    expect(await unlockWithRecoveryCode(next, fresh.code)).toEqual(dk);
    await rejects(() => unlockWithRecoveryCode(next, recovery.code), 'wrong-recovery-code');
  });
  it('refuses short passphrases and weak or huge Argon2 cost', async () => {
    await rejects(() => createKeyBundle(dk, 'short pw', weak), 'weak-passphrase');
    await rejects(() => createKeyBundle(dk, PASSPHRASE, { kdf: WEAK_KDF }), 'kdf-limits');
    const huge = structuredClone(bundle) as KeyBundle;
    (huge.slots[0] as { kdf: { m: number } }).kdf.m = 4 * 1024 * 1024; // 4 GiB: refuse before running
    await rejects(() => unlockWithPassphrase(huge, PASSPHRASE), 'kdf-limits');
  });
  it('fails closed when the bundle is tampered with', async () => {
    const cheaper = structuredClone(bundle) as KeyBundle;
    (cheaper.slots[0] as { kdf: { t: number } }).kdf.t = 3;
    await rejects(() => unlockWithPassphrase(cheaper, PASSPHRASE), 'wrong-passphrase');

    const otherId = { ...structuredClone(bundle), key_id: '0000000000000000' };
    await rejects(() => unlockWithPassphrase(otherId, PASSPHRASE), 'wrong-passphrase'); // key id is in the AAD

    await rejects(() => parseKeyBundle('{"type":"mj-key-bundle","v":2}'), 'unsupported-version');
    await rejects(() => parseKeyBundle('not json'), 'bad-format');
    await rejects(() => parseKeyBundle({ ...bundle, slots: [bundle.slots[0], bundle.slots[0]] }), 'bad-format');
  });
  it('rejects a slot moved in from another key', async () => {
    const other = await createKeyBundle(generateDataKey(), PASSPHRASE, weak);
    const mixed = { ...bundle, slots: [other.slots[0]!] };
    await rejects(() => unlockWithPassphrase(mixed, PASSPHRASE), 'wrong-passphrase');
  });
});

describe('sealed files', () => {
  const record = { id: ENTRY.id, rev: 1, updated_at: NOW, entry: ENTRY };
  const file = sealEntry(fk, record);

  it('round-trips an entry', () => {
    expect(openEntry(fk, ENTRY.id, file)).toEqual({ v: 1, ...record });
  });
  it('has the MJ v1 header and a padded size', () => {
    expect([...file.subarray(0, 4)]).toEqual([0x4d, 0x4a, 1, 1]);
    expect((file.length - 4 - 12 - 16) % PAD_BLOCK).toBe(0);
    const tiny = sealBytes(fk, 'entry', 'x', utf8('{}'));
    const bigger = sealBytes(fk, 'entry', 'x', utf8(JSON.stringify({ t: 'a'.repeat(400) })));
    expect(tiny.length).toBe(bigger.length); // both fit in one 512-byte block
  });
  it('uses a fresh nonce every time', () => {
    expect(toHex(sealEntry(fk, record))).not.toBe(toHex(file));
  });
  it('contains no plaintext', () => {
    expect(Buffer.from(file).toString('latin1')).not.toContain('luchi');
  });
  it('refuses the wrong key, a renamed file, or a flipped bit', async () => {
    await rejects(() => openEntry(deriveFileKey(generateDataKey()), ENTRY.id, file), 'decrypt-failed');
    await rejects(() => openEntry(fk, 'some-other-entry', file), 'decrypt-failed');
    for (const at of [20, file.length - 1]) {
      const bad = file.slice();
      bad[at]! ^= 1;
      await rejects(() => openEntry(fk, ENTRY.id, bad), 'decrypt-failed');
    }
  });
  it('refuses the wrong kind, an unknown version, and junk', async () => {
    await rejects(() => openManifest(fk, file), 'bad-format');
    const v2 = file.slice();
    v2[2] = 2;
    await rejects(() => openEntry(fk, ENTRY.id, v2), 'unsupported-version');
    await rejects(() => openEntry(fk, ENTRY.id, utf8('hello')), 'bad-format');
  });
  it('checks ids', async () => {
    await rejects(() => sealEntry(fk, { ...record, id: 'other' }), 'id-mismatch');
    await rejects(() => sealEntry(fk, { ...record, id: '../etc', entry: {} }), 'bad-format');
    await rejects(() => sealEntry(fk, { ...record, rev: 0 }), 'bad-format');
    expect(entryFileName(ENTRY.id)).toBe(`e-${ENTRY.id}.mj`);
    expect(entryIdFromFileName(entryFileName(ENTRY.id))).toBe(ENTRY.id);
    expect(entryIdFromFileName('manifest.mj')).toBeNull();
  });
});

describe('manifest', () => {
  const keyId = keyIdOf(dk);
  const f1 = sealEntry(fk, { id: 'a', rev: 1, updated_at: NOW, entry: {} });
  const f2 = sealEntry(fk, { id: 'b', rev: 1, updated_at: NOW, entry: {} });
  let m = newManifest(keyId);
  m = putEntry(m, 'a', 1, f1);
  m = putEntry(m, 'b', 1, f2);
  m = deleteEntry(m, 'b');

  it('counts every write and keeps tombstones', () => {
    expect(m.seq).toBe(3);
    expect(m.entries.a).toEqual({ rev: 1, sha256: fileHash(f1) });
    expect(m.entries.b).toEqual({ rev: 2, deleted: true });
    expect(deleteEntry(m, 'b')).toBe(m);
  });
  it('round-trips sealed', () => {
    expect(openManifest(fk, sealManifest(fk, m), { keyId, minSeq: 3 })).toEqual(m);
  });
  it('refuses a rollback and a manifest for another key', async () => {
    await rejects(() => openManifest(fk, sealManifest(fk, m), { minSeq: 4 }), 'rollback');
    await rejects(() => openManifest(fk, sealManifest(fk, m), { keyId: '0000000000000000' }), 'key-mismatch');
    await rejects(() => putEntry(m, 'a', 1, f1), 'rollback');
  });
  it('checks entry files against their hash', async () => {
    verifyEntryFile(m, 'a', f1);
    await rejects(() => verifyEntryFile(m, 'a', f2), 'hash-mismatch');
    await rejects(() => verifyEntryFile(m, 'b', f2), 'hash-mismatch');
  });
  it('tells a device what to download and delete', () => {
    expect(diffManifest(m, {})).toEqual({ download: ['a'], remove: [] });
    expect(diffManifest(m, { a: 1, b: 1 })).toEqual({ download: [], remove: ['b'] });
    expect(diffManifest(putEntry(m, 'a', 2, f1), { a: 1 })).toEqual({ download: ['a'], remove: [] });
  });
});

describe('interop with independent implementations', () => {
  it('Argon2id matches hash-wasm (what the website can use) for both vector costs', async () => {
    for (const v of vectors.argon2id) {
      const out = await wasmArgon2id({
        password: utf8(v.passphrase.normalize('NFKC')),
        salt: fromB64(v.kdf.salt),
        memorySize: v.kdf.m,
        iterations: v.kdf.t,
        parallelism: v.kdf.p,
        hashLength: 32,
        outputType: 'hex',
      });
      expect(out).toBe(v.kek_hex);
    }
  });
  it('accepts a swapped-in Argon2id', async () => {
    const wasm: Argon2idFn = async (password, salt, { m, t, p, dkLen }) =>
      wasmArgon2id({ password, salt, memorySize: m, iterations: t, parallelism: p, hashLength: dkLen, outputType: 'binary' });
    const v = vectors.argon2id[0];
    expect(toHex(await derivePassphraseKey(v.passphrase, v.kdf, { argon2id: wasm }))).toBe(v.kek_hex);
    expect(await unlockWithPassphrase(vectors.key_bundle, PASSPHRASE, { argon2id: wasm })).toEqual(dk);
  });
  it('HKDF matches WebCrypto', async () => {
    const base = await subtle.importKey('raw', dk, 'HKDF', false, ['deriveBits']);
    const bits = await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: utf8('memory-journal/v1'), info: utf8('file') }, base, 256);
    expect(toHex(new Uint8Array(bits))).toBe(vectors.file_key_hex);
  });
  it('WebCrypto AES-GCM opens a sealed entry file (browser path)', async () => {
    const file = fromHex(vectors.entry.file_hex);
    const key = await subtle.importKey('raw', fromHex(vectors.file_key_hex), 'AES-GCM', false, ['decrypt']);
    const aad = new Uint8Array([...file.subarray(0, 4), ...utf8(`memory-journal/v1/entry/${ENTRY.id}`)]);
    const padded = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: file.subarray(4, 16), additionalData: aad }, key, file.subarray(16)));
    const end = padded.lastIndexOf(0x80);
    expect(JSON.parse(new TextDecoder().decode(padded.subarray(0, end)))).toEqual({ v: 1, ...vectors.entry.record });
  });
});

describe('test vectors', () => {
  it('this implementation reproduces vectors.json byte for byte', async () => {
    expect(JSON.parse(JSON.stringify(await buildVectors()))).toEqual(vectors);
  });
  it('the vectors open with the documented keys', async () => {
    expect(vectors.key_id).toBe(keyIdOf(dk));
    expect(await unlockWithPassphrase(vectors.key_bundle, PASSPHRASE)).toEqual(dk);
    expect(await unlockWithRecoveryCode(vectors.key_bundle, vectors.recovery.code)).toEqual(dk);
    const m = openManifest(fk, fromHex(vectors.manifest.file_hex), { keyId: vectors.key_id });
    verifyEntryFile(m, ENTRY.id, fromHex(vectors.entry.file_hex));
    expect(openEntry(fk, ENTRY.id, fromHex(vectors.entry.file_hex)).entry).toEqual(ENTRY);
  });
});
