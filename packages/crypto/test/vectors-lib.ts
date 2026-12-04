/**
 * Builds test/vectors.json: fixed inputs and the exact bytes every
 * implementation (phone, browser, server) must reproduce.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import {
  createKeyBundle,
  dataKeyFromHex,
  deriveFileKey,
  derivePassphraseKey,
  generateRecoveryCode,
  keyIdOf,
  newManifest,
  putEntry,
  sealEntry,
  sealManifest,
  toB64,
  toHex,
  utf8,
  type CryptoOptions,
  type KdfParams,
} from '../src/index.ts';

/** Deterministic byte stream: SHA-256(label || counter). Never use outside tests. */
export function fixedRandom(label: string): (n: number) => Uint8Array {
  let counter = 0;
  return (n) => {
    const out = new Uint8Array(n);
    for (let o = 0; o < n; o += 32) {
      const block = sha256(new Uint8Array([...utf8(label), counter >>> 24, (counter >>> 16) & 255, (counter >>> 8) & 255, counter & 255]));
      counter++;
      out.set(block.subarray(0, Math.min(32, n - o)), o);
    }
    return out;
  };
}

export const NOW = 1796342400000; // 2026-12-04T00:00:00Z
export const DK_HEX = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';
export const PASSPHRASE = 'Café luchi at 7, ammu said yes'; // 'é' precomposed; NFKC keeps it
export const WEAK_KDF = { m: 256, t: 2, p: 1 };

export const ENTRY = {
  id: '6f1c2a9e-4b7d-4e2a-9c3f-1a2b3c4d5e6f',
  date: '2026-12-04',
  mood: 'Tired but fine.',
  summary: 'Shipped the auth fix; luchi for dinner.',
  food: ['luchi', 'alur dom', 'mishti doi'],
  people: ['Ammu'],
  places: [],
  work: 'Shipped the auth fix',
  events: [],
  remember: ['Renew passport'],
  tags: ['work', 'food'],
  raw_transcript: 'Q: Food?\nA: Luchi, alur dom and some mishti doi',
  filed_by: 'rules',
  created_at: NOW,
};

export async function buildVectors() {
  const dk = dataKeyFromHex(DK_HEX);
  const fk = deriveFileKey(dk);
  const keyId = keyIdOf(dk);
  const opts = (label: string): CryptoOptions => ({ random: fixedRandom(label), now: () => NOW });

  const kdf = async (label: string, cost: { m: number; t: number; p: number }) => {
    const salt = toB64(fixedRandom(label)(16));
    const params: KdfParams = { alg: 'argon2id', v: 19, ...cost, salt };
    return { passphrase: PASSPHRASE, kdf: params, kek_hex: toHex(await derivePassphraseKey(PASSPHRASE, params)) };
  };

  const recovery = generateRecoveryCode(opts('recovery'));
  const bundle = await createKeyBundle(dk, PASSPHRASE, { ...opts('bundle'), kdf: WEAK_KDF, unsafeAllowWeakKdf: true, recovery });
  const entryFile = sealEntry(fk, { id: ENTRY.id, rev: 1, updated_at: NOW, entry: ENTRY }, opts('entry'));
  const manifest = putEntry(newManifest(keyId), ENTRY.id, 1, entryFile, opts('manifest'));
  const manifestFile = sealManifest(fk, manifest, opts('manifest-file'));

  return {
    spec: 'Memory Journal encryption v1 (packages/crypto/SPEC.md). Random values come from SHA-256(label || u32 counter); see test/vectors-lib.ts.',
    data_key_hex: DK_HEX,
    file_key_hex: toHex(fk),
    key_id: keyId,
    argon2id: [await kdf('kdf-small', WEAK_KDF), await kdf('kdf-default', { m: 65536, t: 3, p: 1 })],
    recovery: { secret_hex: toHex(recovery.secret), code: recovery.code },
    key_bundle: bundle,
    entry: { record: { id: ENTRY.id, rev: 1, updated_at: NOW, entry: ENTRY }, file_hex: toHex(entryFile) },
    manifest: { value: manifest, file_hex: toHex(manifestFile) },
  };
}
