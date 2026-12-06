# Project log and handoff

The running record of what was built, what was decided, and what's left. It's written so that
any future session, human or AI, can pick the project up cold. Add a dated entry at the
bottom of the **Log** whenever something meaningful changes.

Last updated: **2026-12-06**.

---

## Current state (start here)

- **Phone app:** a standalone Android APK is installed on the owner's phone (Nothing A142,
  Android 16), with the HUD redesign. It works without the PC. The journal data on the phone is
  the source of truth.
- **Website:** <https://memory-journal-5smo.onrender.com> on Render's free plan. It auto-deploys
  on every push to `main`. It sleeps after ~15 min idle, and the first visit takes 30–60 s.
- **Branch:** everything is on `main`. The owner's standing rule is to commit and push straight
  to `main`.
- **Tests:** `npm test` at the root (core, crypto, mobile, server, web) and `npm run typecheck`
  all pass at the last entry below.
- **Nothing is in progress.** The owner is away for about a week (from 2026-12-06).
- **One entry per day:** check-ins and "Just talk" notes merge into the day's entry (see the log entry below).

## Where things are

| What | Where |
| --- | --- |
| Architecture overview | [README.md](../README.md) |
| Accounts, keys, deploy, EAS builds | [SETUP.md](../SETUP.md) |
| Encryption spec | [packages/crypto/SPEC.md](../packages/crypto/SPEC.md) |
| HUD redesign design | [docs/superpowers/specs/2026-12-06-hud-ui-design.md](superpowers/specs/2026-12-06-hud-ui-design.md) |
| HUD redesign plan (10 tasks) | [docs/superpowers/plans/2026-12-06-hud-ui.md](superpowers/plans/2026-12-06-hud-ui.md) |
| Phone UI kit (theme, panels, voice ring…) | `apps/mobile/src/ui/` |
| Shared mood / heatmap / on-this-day logic | `packages/core/src/calendar.ts` |
| One-entry-per-day design + plan | [spec](superpowers/specs/2026-12-06-day-entry-checkins-design.md), [plan](superpowers/plans/2026-12-06-day-entry-checkins.md) |
| Day merge rules / session save | `apps/mobile/src/core/filer.ts` (`mergeDay`), `apps/mobile/src/services/daySession.ts` |

## Accounts and secrets (no values here, ever)

- A **dedicated Google account** owns the Google Cloud project (OAuth clients + Drive API),
  the Drive backup, Groq, and MongoDB Atlas. It is the only email on the server allow-list
  (`ALLOWED_EMAIL`). GitHub stays on the owner's personal account.
- The Google OAuth app is in **Testing** mode, with the owner's account added as a test user. In
  Testing mode Google asks the phone to sign in again about every 7 days; the app handles this.
- Expo/EAS account `memory-journal`, project id `eead03ad-c10a-43ff-a4c3-e5a7558c95fb`.
- Secrets live only in **Render → Environment** (`MONGODB_URI`, `GROQ_API_KEY`, the generated
  `JWT_SECRET`, …) and in the gitignored `apps/mobile/.env`. **Never paste keys into chat
  or commit them.** The website client id is public; the rest is not.

## How to build, run and debug

- **Phone build (cloud):** in `apps/mobile`, run
  `$env:EAS_NO_VCS='1'; eas build --platform android --profile preview`.
  - `EAS_NO_VCS=1` is required because the repo uses Git's SHA-256 object format, which EAS rejects.
  - All build profiles set `GRADLE_OPTS` to 2 workers. Without it, the build server runs out of memory compiling Skia.
- **Installing on the phone:** use `adb install -r <apk>` over USB.
  - **Never uninstall the app or clear its data**: that deletes the encrypted journal on the phone.
  - adb is at `C:\Program Files (x86)\DroidCam\adb\adb.exe`. If adb hangs, kill the `adb.exe` process and run `adb start-server`.
  - Downloading the APK on the phone in a browser once gave "package appears to be invalid", from a partial download. USB install avoids this.
- **Live debugging:**
  - The development profile builds a dev client. Run Metro with `npx expo start --dev-client --port 8081`, then `adb reverse tcp:8081 tcp:8081`.
  - Open `exp+memory-journal://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081`.
  - Screenshots are blocked on purpose (FLAG_SECURE). Read the screen with `adb shell uiautomator dump`.
  - **Never type wrong PINs while testing**: 10 wrong tries erase the PIN slot.
- **Website:** push to `main` and Render rebuilds the Docker image (about 5–10 min). Hard-refresh with Ctrl+Shift+R.

## Decisions (don't re-litigate)

1. Phone builds go through Expo EAS in the cloud. There is no local Android Studio build.
2. Hosting is **Render** (free Docker). Google Cloud Run was dropped because billing needed a ₹3000 prepayment.
3. Server DB is **MongoDB Atlas**.
4. 2FA comes from the Google account only.
5. Nudges only ever ask the owner to journal. They never bring up old entries.
6. The recall LLM is Groq `openai/gpt-oss-120b`, with `reasoning_effort: low`. `llama-3.3-70b-versatile` was retired by Groq.
7. Website answers are **one short sentence**. Journal entries show under the answer only when the model can't answer.
8. **HUD Terminal look**, with Skia + Reanimated for the phone graphics. The owner chose Skia over a lighter SVG option.
9. Each day gets a **mood score from 1 to 10**, set on the phone by the on-device LLM. It never goes to the server or into recall.
11. **One entry per day.** Every guided check-in or Just talk note merges into that date's newest entry. Guided skips questions already answered in a guided session today; quick notes never remove questions. Entries from before this rule count as one full guided check-in.
10. "USE PIN" is always offered on the lock screen. This is the same real security as before: biometric is tried first, and the vault erases the PIN slot after 10 wrong tries.

## Known issues and open items

- **Not yet seen by the owner on a recent build:** the website's Heatmap tab click-through, and the mood scores lighting up. Scores need the on-device LLM model (~400 MB, downloaded on Wi-Fi) to be present.
- **Parked edge cases (low risk):**
  - `setMoodScore` (`apps/mobile/src/services/db.ts`) reads and then updates without a transaction. A save of the same entry at the exact same moment could be overwritten.
  - If the owner locks and unlocks again while an old mood-scoring call is still running, two scoring loops can overlap for that unlock. A session-generation token would fix it. There is no data loss either way.
- **Minor polish left:**
  - the Home entry list isn't virtualised
  - small 12 px heatmap tap targets on the website
  - the website composer cursor sits at the far right of the input
  - few UI tests for TypeOut, Heatmap and VaultOpen
- **Not done yet, ideas for later:** an iOS build (never attempted); and publishing the OAuth app out of Testing, which would stop the weekly Google re-sign-in.

## Log

### 2026-12-04 to 2026-12-05: first build and deploy
- The monorepo was built: crypto spec, core, an Expo app, an Express server and a React website.
- Deployed to Render. Google sign-in, Drive backup, Groq recall and the Atlas key vault are working.
- Got the phone running over USB. Fixes along the way:
  - EAS SHA-256 commit ids, via `EAS_NO_VCS=1`
  - the onnxruntime Gradle 9 patch, via patch-package
  - an R8 minify crash: minify is off
  - onnxruntime autolinking, via `react-native.config.js`
  - SQLCipher WAL inside a transaction
  - benign speech "client" errors, now silenced

### 2026-12-06: recall answers + HUD redesign
- Recall moved off the retired Groq model. Answers are now one sentence, with sources only as a fallback.
- **HUD redesign, 10 tasks, done with a separate reviewer per task and a final whole-project review:**
  - Skia, Reanimated, haptics and the JetBrains Mono font
  - `mood_score` and the shared heatmap / on-this-day logic in core
  - on-device mood scoring with a backfill of old entries
  - the phone HUD kit and voice ring
  - Home and Check-in
  - Lock with the vault animation, Entry timeline, and restyled Setup and Settings
  - the website HUD shell with an animated background
  - the website's typed answers, heatmap and on-this-day
- The final review caught, and then fixed:
  - mood scoring continuing after lock
  - made-up scores for empty entries
  - scoring wiping search vectors
  - the phone only looking at the newest 100 entries
  - the missing Gradle memory fix on the preview build
  - unreadable PIN warnings
- A final preview APK is installed on the phone and launches cleanly. The owner checked it: "all good".
- The owner is away for about a week after this.

### 2026-12-06 (later): logo, heatmap width, one entry per day
- **New logo:** a neural constellation (five linked nodes around a glowing core, no brackets).
  - It's used for the app icon, adaptive icon, monochrome icon, splash and favicon, and in the website favicon, header and side menu.
  - The generator script was a one-off and isn't kept. Edit `apps/web/public/logo.svg` / `favicon.svg` by hand if needed.
- **Website heatmap:** fills the full width with no scrollbar. The Heatmap tab drops the 820 px cap on desktop.
- **One entry per day + Just talk:** the owner found that a second check-in asked all 7 questions again.
  - Guided check-in now asks only the questions not yet answered in a guided check-in today.
  - The new **Just talk · quick note** button files a free note into today's fields.
  - Everything merges into one entry, and the heatmap and entry views show "N check-ins".
  - It was built with a reviewer per task and a final review. The final review led to these fixes:
    - the crash-safety save is now queued to Drive
    - mood-score uploads use the fresh entry
    - a failed save shows an error and can be retried without merging twice
- **Open (low risk):**
  - a check-in started before midnight and saved after lands on the next day
  - if the model is missing, a merge leaves the day unscored until the next unlock with the model
