# Memory Journal

A private, voice-first daily journal that doubles as a searchable memory of your life.
The phone is the source of truth; plain text never leaves your devices.

Design notes and decisions: see the blueprint and design doc shared in chat.

## Layout

```
apps/
  mobile/   Expo (SDK 58) Android app  ← built
  server/   Node.js (Express) API + static recall site, Cloud Run  ← next
  web/      Recall website (decrypts in the browser)  ← next
packages/
  crypto/   Shared encryption spec + reference implementation  ← built (SPEC.md)
```

## What works in the app (v0.1)

| Feature | How |
| --- | --- |
| Biometric lock on every open | 32-byte journal key in Android Keystore via `expo-secure-store` with `requireAuthentication`. A new fingerprint invalidates it. |
| Encrypted database | `op-sqlite` built with SQLCipher, keyed by the Keystore key. |
| Auto-lock | Closes the DB after 60 s in the background. |
| No screenshots | `expo-screen-capture` (FLAG_SECURE). |
| Voice check-in | 7 sarcastic questions, on-device speech-to-text only (`requiresOnDeviceRecognition`). Typing also works. |
| On-device LLM | Qwen2.5 0.5B Instruct Q4_K_M via `llama.rn`, downloaded once (~400 MB) from the home screen. Asks one follow-up per rich answer and files answers into the template. |
| Never lose a day | Raw transcript saved before filing; rule-based filer is the fallback; entries left `pending` are re-filed on next unlock. |
| Template chunking | One chunk per filled field; only long text split (~200 tokens, ~30 overlap). |
| Search | SQLite FTS5 keyword search over field chunks. Vector search comes next. |
| Nudges | Daily at 9, 12, 15, 18, 21 with generic sarcastic lines. Nothing from the journal on the lock screen. |

## Run it on your phone

Needs Node 20+, JDK 17, and Android Studio's SDK (or use EAS cloud builds, below).

```bash
cd apps/mobile
npm install
npm test            # 15 unit tests for template, filer, chunker, questions, nudges
npm run typecheck
npm run android     # builds a dev client and installs it on a USB-connected phone
```

Expo Go will not work: SQLCipher, llama.rn and speech recognition are native modules, so this needs a development build.

No Android SDK on your laptop? Build in the cloud instead:

```bash
npx eas-cli@latest build --profile development --platform android
```

### Phone setup

1. Settings → Security: enrol a fingerprint (the app refuses to unlock without a strong biometric).
2. Google app → Settings → Voice → Offline speech recognition: download English (India).
3. Open the app → **Download model** on Wi-Fi.
4. **Turn on sarcastic nudges** from the empty home screen.

## Next slices

1. ~~`packages/crypto`~~ done: Argon2id key bundle with a printable recovery code, AES-256-GCM `.mj` files, manifest with rollback protection. See [`packages/crypto/SPEC.md`](packages/crypto/SPEC.md).
2. Passphrase setup in the app, then Drive sync: `drive.file` scope, upload queue after each entry, daily catch-up.
3. Vector search: MiniLM via ONNX Runtime + sqlite-vec, embed when charging.
4. App PIN fallback (wipe local key after 10 wrong tries).
5. `apps/server` on Cloud Run and `apps/web` recall site.
