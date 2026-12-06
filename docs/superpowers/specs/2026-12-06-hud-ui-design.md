# HUD redesign: phone app and website

Date: 2026-12-06. Status: draft for approval.

## Why

The journal works end to end. It looks like a settings screen: flat charcoal, grey cards,
system font, no motion. The owner wants it to feel futuristic, a place you want to open at
night and talk to, on both the phone and the website. They picked the **HUD Terminal** look
(a ship's log: monospace, glowing green lines, corner brackets) from mockups, and the
**voice ring** as the record button.

## Goals

1. One HUD look shared by the phone and the website.
2. **Voice ring** record button that moves with the user's real voice level.
3. **Ask your past**: the answer appears in a framed panel and types itself out.
4. **Timeline** entry view: a day as a vertical line of fields, mood in amber, tags.
5. **Unlock**: fingerprint with a scan line, PIN as squares, a short "vault opening" animation on success.
6. **Accent colour and font** used everywhere (done first; the rest builds on it).
7. **On this day** card: what was written 1 week, 1 month or 1 year ago.
8. **Mood heatmap**: a grid of days lit by a 1–10 mood score.
9. **Website**: animated grid background behind sign-in and unlock, side menu, heatmap, same answer panel.
10. **Small touches**: a light vibration on record start/stop, and smooth slides between screens.

## Non-goals

- No light theme. The HUD look is dark-only, on the website too: `prefers-color-scheme: light` is dropped.
- No changes to crypto, Drive sync, the server, or how recall picks snippets.
- No new journal features beyond the mood score, On this day, and the heatmap.

## Anti-goals (a failure even if it works)

- Check-in or unlock gets slower or janky. The phone already runs Argon2id, SQLCipher, MiniLM and a 0.5B LLM.
- Text gets hard to read: green-on-black body text must stay ≥ 7:1 contrast. Long text uses near-white (`#d6ffe9`), not pure green.
- Screenshot blocking (FLAG_SECURE) is weakened, or anything new is sent to the server.
- A native build breaks and blocks the app. Skia and Reanimated go in first, alone, and must build and launch before any restyling.

## Approaches considered

| | What | Trade-off |
|---|---|---|
| A | react-native-svg + RN `Animated` + expo-haptics + bundled font | Lightest and lowest build risk; glows are drawn, not truly blurred |
| **B (chosen)** | **@shopify/react-native-skia + react-native-reanimated (+ worklets) + expo-haptics + bundled font** | Real blur and shader glow, smooth UI-thread animation; about 10 MB larger, and more native code in a build setup that has broken before |
| C | No new libraries | No glow on Android, no haptics; would not match the mockups |

**The owner chose B.** The website uses plain CSS plus one small `<canvas>` in every option, with no new web libraries.

## Look (design tokens)

Shared by both apps. On the phone: `apps/mobile/src/ui/theme.ts`; on the web: CSS variables in `apps/web/src/styles.css`.

| Token | Value | Use |
|---|---|---|
| `bg` | `#050807` | screen background |
| `glow` | `#00ff9c` | lines, icons, active state, headings |
| `glowDim` | `#00ff9c66` | borders, inactive rings |
| `glowFill` | `#00ff9c12` | panel fill |
| `text` | `#d6ffe9` | body text (readability) |
| `bright` | `#ffffff` | the answer text |
| `mute` | `#7fae96` | labels, meta |
| `amber` | `#ffb547` | mood score, warnings |
| `red` | `#ff5a4a` | errors (kept) |

- **Font**: JetBrains Mono (OFL licence), Regular and Bold, bundled. On the phone it loads via `expo-font`. On the web it is self-hosted `woff2` under `apps/web/public/fonts` because of the site's CSP; no Google Fonts.
- **Labels**: uppercase, letter-spacing about 0.18em, small (10–11 px). Headings are uppercase and green.
- **Panels**: 1 px `glowDim` border, `glowFill` background, two corner brackets (top-left, bottom-right) in `glow`. Square corners (radius 2).
- **Scanlines**: a very faint horizontal-line overlay on phone screens (Skia, drawn once and static). Grid lines on the website background.
- **Reduced motion**: on the phone, `AccessibilityInfo.isReduceMotionEnabled`; on the web, `prefers-reduced-motion`. Either turns off looping animations; state changes still show.

## Screens

The mockups are in `.superpowers/brainstorm/` (gitignored): `visual-style.html` option C and `hud-screens.html`.

### Phone

- **Home** (top to bottom):
  - header `JOURNAL` with the date line
  - the voice ring (tap to start a check-in; idle it breathes slowly)
  - an "ask your past" box, with the answer panel under it
  - the heatmap (last 12 weeks, 7 rows)
  - the On this day card (hidden when there is nothing)
  - the entry list as timeline rows
  - Settings stays reachable from the header.
- **Check-in**: question card with label `QUESTION`, then the voice ring (live), then a live transcript panel with a blinking cursor, then a voice-level bar row, then a `DONE · NEXT` button. Typing stays available.
- **Entry**:
  - header is the date
  - meta line `ENTRY · N FIELDS · MOOD 7/10`, with the score in amber; no score is shown when it is null
  - summary panel, then the fields as a vertical timeline, then tags as small boxed chips
  - On this day for that date
- **Lock**:
  - `VAULT LOCKED` header, then a fingerprint glyph with a Skia scan line
  - the PIN as six to twelve squares that fill in
  - links `USE PIN · USE PASSPHRASE`, and a status panel with the last entry date and backup state
  - On success: a short (≤ 600 ms) vault-opening animation, with rings expanding and fading, then home
- **Setup, Restore, Settings**: restyled with the same tokens and panels. No layout changes beyond that.
- **Transitions**: Reanimated layout animations (fade plus a short slide) between views in `App.tsx`.
- **Haptics**: `expo-haptics` gives a light impact when recording starts and stops, and a success notification when an entry is saved.

### Voice ring (phone)

- Drawn in a Skia `Canvas`: a core circle with a mic glyph, and 28 radial bars around it, each with a `BlurMask` glow.
- **Live level**: `expo-speech-recognition` emits `volumechange` (−2…10) when started with `volumeChangeEventOptions: { enabled: true, intervalMillis: ~80 }`. This is added to `useDictation` in `apps/mobile/src/services/speech.ts`, which exposes the level.
  - The level is normalised to 0–1 and smoothed in a Reanimated shared value.
  - Bar lengths follow it, with a small per-bar offset so the ring ripples.
- **States**:
  - idle: a slow breathing glow, bars short
  - listening: the bars follow the voice
  - stopped or processing: the bars sweep round once while filing
- One component, `VoiceRing`, is used on Home (idle, opens the check-in) and on Check-in (live).

### Website

- **Background**: a full-page `<canvas>` with a slow drifting grid and a few faint moving points, behind sign-in, unlock and loading. It pauses when the tab is hidden.
- **Layout**: at ≥ 900 px, a left side menu (`ASK`, `ENTRIES`, `HEATMAP`, `DEVICES`, `LOCK`) with the brand `MEMORY//LOG` and the line `VAULT OPEN · LOCAL DECRYPT`. Narrower screens keep the top tabs.
- **Ask**: terminal-style input with a `>` prompt and a blinking cursor.
  - The answer goes in a framed panel and types out character by character, about 25 ms per character. It reveals at once if reduced motion is on.
  - Sources stay the existing fallback, shown only when there is no answer.
- **Heatmap**: the last 26 weeks on the Ask page, and a full-year view in its own tab. Clicking a day opens that entry.
- **On this day** under the answer, with a placeholder when there is nothing yet.
- Entries and Devices are restyled with the same panels.

## Mood score (data change)

- Add `mood_score: number | null` to `Entry` in `packages/core/src/template.ts`. It is 1–10 and `null` means unscored; `emptyEntry` sets `null`.
- **Older data**: entries and Drive files written before this change lack the key. Reading code treats a missing key as `null`, on both the phone and the website. No migration is needed.
- **Filing**:
  - The on-device LLM filing prompt (`apps/mobile/src/core/filer.ts`) also asks for `mood_score` (an integer 1–10, how good the day felt).
  - `mergeLlm` accepts it only if it is an integer in range; otherwise it stays `null`.
  - The rule filer leaves it `null`.
- **Backfill**:
  - In the unlock housekeeping in `App.tsx`, after pending entries are filed, entries with `mood_score == null` and some text get a score.
  - It uses a short scoring prompt to the same model, in small batches, and only if the model is installed.
  - Each scored entry goes through `saveEntry`, which bumps the rev, so the outbox syncs it to Drive and the website sees it.
  - It never runs during a check-in.
- **Heatmap colour**: unscored days are dim, and days with no entry are empty cells. Scores fall into 4 levels: 1–3 dark, 4–6 mid, 7–8 bright, 9–10 brightest with glow.
- **Shared logic** in `packages/core`:
  - `moodLevel(score)`
  - `heatmapDays(entries, endDate, weeks)`, which returns a date-ordered grid
  - `onThisDay(entries, date)`, which looks for an exact same-date entry 1 year, then 1 month, then 1 week back and returns the first found with its label
  - All three have unit tests. The phone and the website both use them.
- The mood score is **not** sent to the server and is not added to recall snippets.

## Build order and gates

1. **Native libraries alone.**
   - `npx expo install @shopify/react-native-skia react-native-reanimated react-native-worklets expo-haptics expo-font`, at the SDK 58 versions.
   - Make one trivial Skia canvas visible somewhere.
   - Dev build via EAS (`EAS_NO_VCS=1`), install over USB, and confirm it launches and the canvas draws.
   - **Gate: if this cannot be made to build, stop and come back to the owner** rather than falling back silently.
2. Tokens, font and panel components (phone and web).
3. Mood score in core (schema, filer, merge, helpers, tests).
4. Voice ring, then Check-in, then Home.
5. Lock and the vault animation; Entry timeline; Setup, Restore and Settings restyle; transitions and haptics.
6. Website: background, layout, ask panel and typing, heatmap and On this day.
7. A final preview APK. The same `adb install -r` keeps the journal data (same signing key).

Each phone step is checked on the real phone through the dev build plus Metro, with the UI read via `uiautomator dump` (FLAG_SECURE blocks screenshots; the owner looks at the phone). Each web step is checked in the browser pane. All existing tests and typechecks stay green, and the work is pushed to `main` in small commits.

## Left to the builder

- Exact animation timings, bar counts, blur radii and spacing, within the mockups' look.
- Component file layout under `apps/mobile/src/ui/`.
- How the website canvas draws its points, keeping it cheap (under about 2% CPU when idle).
- Wording of the scoring prompt, as long as the output is an integer from 1 to 10 or nothing.
