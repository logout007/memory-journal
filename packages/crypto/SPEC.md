# Memory Journal encryption and file format, v1

This is the contract between the phone, the website and the server. Any
implementation must reproduce `test/vectors.json` byte for byte.

The server never sees a key or plaintext. Drive only ever holds the files
described here.

## 1. Primitives

| Use | Primitive |
| --- | --- |
| Passphrase → key | Argon2id (RFC 9106), version 0x13 |
| Key derivation from a key | HKDF-SHA256 (RFC 5869) |
| Encryption | AES-256-GCM, 96-bit random nonce, 128-bit tag |
| File hashes | SHA-256 |
| Randomness | a CSPRNG (`crypto.getRandomValues`) |

Text is UTF-8. Binary values inside JSON are **base64url without padding**.

## 2. Keys

```
                passphrase (NFKC)            recovery code (160-bit)
                      │ Argon2id(salt, m, t, p)       │ HKDF(info "recovery")
                      ▼                               ▼
                  KEK_pass                        KEK_rec
                      └──────── wrap (AES-GCM) ───────┘
                                    │
                             DK: data key, 32 random bytes
              ┌─────────────────────┼───────────────────────────┐
              │ hex                 │ HKDF(info "file")          │ HKDF(info "key-id", 8 bytes)
              ▼                     ▼                            ▼
     SQLCipher key (phone)   FK: file key (Drive files)     key id (public)
```

- **DK** is made once, on the phone, from the CSPRNG. It never changes, so
  changing the passphrase does not re-encrypt any data. On the phone it lives
  in the Android Keystore behind a strong biometric.
- **FK** = HKDF-SHA256(ikm = DK, salt = `"memory-journal/v1"`, info = `"file"`, L = 32).
  It encrypts every file on Drive.
- **DB key** = HKDF-SHA256(DK, salt = `"memory-journal/v1"`, info = `"sqlcipher"`, L = 32).
  The phone's SQLCipher database key (passed as 64 hex characters). Deriving it
  from DK means any way of recovering DK also reopens the local database, and
  it never shares a key with the Drive files.
- **key id** = hex(HKDF-SHA256(DK, salt = `"memory-journal/v1"`, info = `"key-id"`, L = 8)).
  It is public. It lets a client check it unwrapped the right key.
- **KEK_pass** = Argon2id(password = NFKC(passphrase), salt = 16 random bytes,
  m, t, p from the slot, output 32 bytes).
- **KEK_rec** = HKDF-SHA256(ikm = recovery secret, salt = slot salt, info = `"recovery"`, L = 32).
  The recovery secret is already 160 random bits, so it needs no slow KDF.

### Argon2id cost

| | m (KiB) | t | p |
| --- | --- | --- | --- |
| Default for new bundles | 65536 (64 MiB) | 3 | 1 |
| Minimum accepted when creating | 19456 (19 MiB) | 2 | 1 |
| Maximum accepted when reading | 262144 (256 MiB) | 10 | 4 |

The cost is stored in the bundle, so it can rise later without breaking old
bundles. The read limit stops a tampered bundle from freezing a device.

### Passphrase rules

At least 10 characters after NFKC normalisation. Clients should push for a
longer phrase; the passphrase is the only thing between Drive and the journal.

### Recovery code

20 random bytes, then 20 bits of checksum (the first 20 bits of SHA-256 of
the 20 bytes), written in Crockford base32 as 36 characters in groups of
four:

```
7K3M-Q9TB-0WXD-...-HC4R
```

On input, case, spaces and dashes are ignored, and `O`→`0`, `I`/`L`→`1`.
A bad checksum is reported before any decryption is tried.

## 3. Key bundle (`key.json`)

The wrapped DK. It is stored on Drive and in the server's key vault. Without
the passphrase or the recovery code it is useless.

```json
{
  "v": 1,
  "type": "mj-key-bundle",
  "key_id": "9f2c51d0a6b37e48",
  "created_at": 1796342400000,
  "slots": [
    {
      "kind": "passphrase",
      "kdf": { "alg": "argon2id", "v": 19, "m": 65536, "t": 3, "p": 1, "salt": "<16 bytes>" },
      "nonce": "<12 bytes>",
      "ct": "<32-byte DK + 16-byte tag>"
    },
    {
      "kind": "recovery",
      "salt": "<16 bytes>",
      "nonce": "<12 bytes>",
      "ct": "<32-byte DK + 16-byte tag>"
    }
  ]
}
```

Each slot is `AES-256-GCM(KEK, nonce, DK, AAD)` with
AAD = `"memory-journal/v1/keyslot/" + kind + "/" + key_id`.

A bundle holds exactly one passphrase slot and at most one recovery slot.
After unwrapping, the client recomputes the key id from DK and rejects the
bundle if it differs.

Changing the passphrase replaces the passphrase slot only. The recovery slot
and every data file stay as they are.

### 3.1 Local PIN slot (phone only)

The app's fallback when the fingerprint fails three times. It is the same
shape as a passphrase slot, as its own JSON object:

```json
{ "v": 1, "kind": "pin", "key_id": "...", "kdf": { "alg": "argon2id", "v": 19, "m": 19456, "t": 2, "p": 1, "salt": "..." }, "nonce": "...", "ct": "..." }
```

- AAD = `"memory-journal/v1/keyslot/pin/" + key_id`.
- A PIN is 6 to 12 digits, not a repeated digit or a run like 123456.
- A PIN has little entropy, so the slot is kept **only** in the phone's
  Keystore-backed storage, never on Drive or the server. The app counts wrong
  PINs there and deletes the slot and the local key after 10. The data then
  comes back from Drive with the passphrase or recovery code.

## 4. Sealed files (`.mj`)

Every other file is one binary envelope:

| Offset | Size | Field |
| --- | --- | --- |
| 0 | 2 | magic `4D 4A` ("MJ") |
| 2 | 1 | format version, `01` |
| 3 | 1 | kind: `01` entry, `02` manifest, `03` index (reserved for chunks and vectors) |
| 4 | 12 | nonce |
| 16 | n + 16 | AES-256-GCM ciphertext and tag |

- Key: FK.
- AAD = the 4 header bytes, then UTF-8 `"memory-journal/v1/" + kind name + "/" + id`,
  where kind name is `entry`, `manifest` or `index`, and id is the entry id
  (or `"manifest"`). A file cannot be renamed or swapped for another entry's
  file without failing to decrypt.
- Plaintext = UTF-8 JSON, padded: one `0x80` byte, then `0x00` bytes up to the
  next multiple of 512. File sizes then reveal only a rough length.
- Nonces are random. A journal writes far fewer than the 2³² messages that
  random 96-bit nonces allow under one key.

### Entry (`e-<id>.mj`)

```json
{ "v": 1, "id": "<entry id>", "rev": 3, "updated_at": 1796342400000, "entry": { ...template... } }
```

- `id` must match the file's id, and `entry.id` if present.
- `rev` starts at 1 and rises by one on every change.
- `entry` is the journal template object (date, mood, summary, food, people,
  places, work, events, remember, tags, raw_transcript, ...). This format does
  not check its fields, so the template can grow without a format change.

Entry ids are random UUIDs, limited to `[A-Za-z0-9_-]{1,64}`. They carry no date
or content, so file names leak nothing.

### Manifest (`manifest.mj`)

```json
{
  "v": 1,
  "key_id": "9f2c51d0a6b37e48",
  "seq": 42,
  "updated_at": 1796342400000,
  "entries": {
    "<id>": { "rev": 3, "sha256": "<hex of the whole .mj file>" },
    "<id>": { "rev": 2, "deleted": true }
  }
}
```

- `seq` rises on every write. A reader keeps the highest seq it has seen and
  refuses an older manifest, which stops Drive from rolling the journal back.
- `sha256` covers the whole sealed entry file. A reader checks it before
  decrypting, so a stale or swapped entry file is caught even if its AAD is valid.
- A deleted entry keeps a tombstone (`deleted: true`), so other devices delete
  it too instead of restoring it.

## 5. Drive layout

One app-created folder (the `drive.file` scope only sees files the app made):

```
Memory Journal/
  key.json        key bundle (§3)
  manifest.mj     manifest (§4)
  e-<id>.mj       one file per entry (§4)
```

## 6. Errors

Implementations report these codes rather than raw library errors:

| Code | Meaning |
| --- | --- |
| `bad-format` | Not a v1 file, bad JSON, wrong field types |
| `unsupported-version` | A version or algorithm this build does not know |
| `kdf-limits` | Argon2 cost outside the allowed range |
| `weak-passphrase` | Under 10 characters |
| `wrong-passphrase` | Passphrase slot did not decrypt |
| `bad-recovery-code` | Recovery code checksum or length is wrong |
| `wrong-recovery-code` | Recovery slot did not decrypt |
| `decrypt-failed` | A sealed file did not decrypt (wrong key, tampered, or swapped) |
| `id-mismatch` | The id inside a file is not the id asked for |
| `hash-mismatch` | A file does not match the manifest's hash |
| `key-mismatch` | Key id or manifest key id does not match DK |
| `rollback` | Manifest seq is lower than one already seen |
| `weak-pin` | PIN is not 6-12 digits, or is trivially guessable |
| `wrong-pin` | PIN slot did not decrypt |

## 7. Implementations

- Reference: `@memory-journal/crypto` (TypeScript, `@noble/ciphers` and
  `@noble/hashes`), used unchanged on the phone (Hermes), in the browser and in Node.
- A client may swap in a faster Argon2id (WASM in the browser, native on the
  phone) through the `argon2id` option, as long as it passes the vectors.
- In the browser, native WebCrypto AES-GCM produces the same bytes; the test
  suite checks this.
