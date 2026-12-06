# Memory Journal

A private, voice-first daily journal that doubles as a searchable memory of your life.
The phone is the source of truth. Plain text never leaves your devices: the Drive
backup is AES-256-GCM ciphertext. The recall website decrypts in the browser and sends
only your question plus a few matching snippets to the LLM.

**Setting it up (Google sign-in, Groq, Atlas, Render, EAS): see [SETUP.md](SETUP.md).**

**Picking the project up later? Start with [docs/PROJECT-LOG.md](docs/PROJECT-LOG.md)**: current state, decisions, how to build and debug, and open items.

## Layout

```
apps/
  mobile/   Expo SDK 58 Android app (EAS builds)
  server/   Express API (Docker, on Render): Google sign-in, device sessions, key vault, Groq recall proxy, audit log
  web/      Recall website (Vite + React), served by the server; decrypts and searches in the browser
packages/
  crypto/   Encryption spec + implementation shared by all three (SPEC.md, test vectors)
  core/     Shared template, chunker, question parser, MiniLM tokenizer, hybrid search, Drive client + sync
Dockerfile, render.yaml       one image: API + website, deployed free on Render
```

## How the pieces fit

| Piece | How |
| --- | --- |
| Journal key | 32-byte data key (DK). Wrapped by Argon2id(passphrase) and by a printable recovery code in `key.json` (on the phone, on Drive, and in the server's key vault). |
| Phone unlock | DK sits in the Android Keystore behind a strong biometric. If that fails 3 times, or Android wipes the key after a new fingerprint, a 6–12 digit PIN slot opens it; the PIN slot is erased after 10 wrong tries. The passphrase or recovery code always works. |
| Phone storage | SQLCipher (`op-sqlite`), keyed with HKDF(DK, "sqlcipher"). Locks after 60 s in the background. No screenshots (FLAG_SECURE). Shows a warning on rooted phones. |
| Check-in | Seven sarcastic questions with on-device speech-to-text. An on-device LLM (Qwen2.5 0.5B via `llama.rn`) asks one follow-up and files the answers into the template. Rule-based fallback, and the raw transcript is saved first. |
| Drive backup | `drive.file` scope. Each save seals the entry plus a new manifest (with a rollback-proof `seq`) into an outbox. Files upload right away, or later from a background task that needs no key. |
| Search | MiniLM (all-MiniLM-L6-v2, int8 ONNX, pinned and hash-checked) on the phone and in the browser, sharing one tokenizer, so vectors match. Hybrid keyword + vector ranking (RRF), with dates and fields taken from the question ("what did I eat last weekend"). |
| Recall site | Google sign-in (implicit flow, `drive.file`). Passphrase → DK in the browser (WASM Argon2id). Entries are downloaded from Drive, verified against the manifest and decrypted. Vectors are cached in IndexedDB, sealed. Locks after 15 minutes idle. |
| Server | Lets in one Google account only. 15-minute access tokens, rotating refresh tokens with reuse detection, revocable device sessions, rate limits, strict CSP, and a 365-day audit log in MongoDB. Never sees journal text except the snippets you send to /api/recall. |
| Nudges | Five a day, asking you to journal. They never show what you wrote. |

Deliberate changes from the design notes:

- Vectors are stored as BLOBs in SQLCipher and scanned in JS (the same code as the website), not in sqlite-vec. A personal journal is a few thousand chunks, so the scan is fast, and it avoids building a second native extension into SQLCipher.
- Root detection uses `expo-device` until Play Integrity is set up. That needs a Play Console app.

## Develop

Node 20+.

```bash
npm install          # also builds packages/crypto and packages/core
npm test             # every workspace: crypto, core, server, web, mobile
npm run typecheck
```

Per app:

- **mobile**: `cd apps/mobile && npx expo start` with a dev client, or `eas build --profile preview --platform android`.
  Expo Go can't run it (SQLCipher, llama.rn, ONNX Runtime and speech are native).
- **server**: `npm run dev -w memory-journal-server`. It needs `ALLOWED_EMAIL`, `GOOGLE_CLIENT_IDS` and `JWT_SECRET`; see SETUP.md.
- **web**: `npm run dev -w memory-journal-web` (proxies `/api` to :8080; needs `VITE_GOOGLE_CLIENT_ID` in `apps/web/.env`).

The crypto format is specified in [`packages/crypto/SPEC.md`](packages/crypto/SPEC.md), with
test vectors that the phone, the browser and Node all have to match.
