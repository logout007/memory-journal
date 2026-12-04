# @memory-journal/crypto

The shared encryption and file format for the phone, the website and the server.
The format itself is in [SPEC.md](SPEC.md); this package is the reference
implementation. It is pure TypeScript on audited `@noble` libraries, so the
same code runs on Hermes, in the browser and in Node.

```bash
npm install
npm test          # 40 tests, incl. cross-checks against hash-wasm and WebCrypto
npm run typecheck
npm run build     # ESM + .d.ts into dist/
npm run vectors   # regenerate test/vectors.json (format changes only)
```

## Use

```ts
import * as mj from '@memory-journal/crypto';

// First setup on the phone
const dk = mj.generateDataKey();                 // also the SQLCipher key: mj.dataKeyToHex(dk)
const recovery = mj.generateRecoveryCode();      // show recovery.code once, to print
const bundle = await mj.createKeyBundle(dk, passphrase, { recovery });
// upload JSON.stringify(bundle) to Drive as key.json, and to the key vault

// Writing an entry
const fk = mj.deriveFileKey(dk);
const file = mj.sealEntry(fk, { id: entry.id, rev, updated_at: Date.now(), entry });
manifest = mj.putEntry(manifest, entry.id, rev, file);
// upload file as mj.entryFileName(entry.id), then mj.sealManifest(fk, manifest) as manifest.mj

// New phone or the website
const dk2 = await mj.unlockWithPassphrase(bundleJson, passphrase);
const m = mj.openManifest(mj.deriveFileKey(dk2), manifestBytes, { keyId: mj.keyIdOf(dk2), minSeq: lastSeenSeq });
mj.verifyEntryFile(m, id, bytes);
const { entry } = mj.openEntry(mj.deriveFileKey(dk2), id, bytes);
```

Every failure throws `CryptoError` with a `code` from SPEC §6 (`wrong-passphrase`,
`decrypt-failed`, `rollback`, ...).

## Platform notes

- **Randomness** comes from `crypto.getRandomValues`. On React Native, pass
  `{ random: (n) => Crypto.getRandomBytes(n) }` from `expo-crypto`, or install
  a `getRandomValues` polyfill before importing this package.
- **Argon2id** in pure JS takes about 1.3 s at the default 64 MiB on a laptop
  and several seconds on a phone. It runs only at setup, restore and website
  unlock. For speed, pass `{ argon2id }` with `hash-wasm` in the browser or a
  native module on the phone; the test suite shows how, and any swap-in must
  reproduce `test/vectors.json`.
- **AES-GCM** output matches native WebCrypto, so the website may use
  `crypto.subtle` for bulk decryption.
