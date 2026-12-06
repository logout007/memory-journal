# One Entry Per Day + Just Talk Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every check-in or quick note on a date merges into that date's single entry. Guided
check-in skips questions already answered in a guided session today. A new Just talk mode files
a free note. Each day carries a check-in count, shown on the heatmap and entry views.

**Architecture:**
- Two new `Entry` keys (`checkins`, `guided`) in core, with `readEntry` defaults.
- A pure, unit-tested `mergeDay` in the mobile filer does all merging.
- The CheckIn screen and a new QuickNote screen both end in: file a fresh partial entry →
  `mergeDay` into today's newest entry → score → commit.

**Tech Stack:** TypeScript, Expo / React Native (jest), React web (vitest), core package (vitest).

**Spec:** `docs/superpowers/specs/2026-12-06-day-entry-checkins-design.md`

## Global Constraints

- Never change `apps/mobile/src/screens/Lock.tsx` vault calls or try counters.
- No server changes. Entries stay sealed blobs.
- HUD look only:
  - use `../ui/hud` components (`Screen`, `Panel`, `Label`, `HudButton`, `HudInput`, `Heading`) and `c`/`s` from `../ui/theme`
  - use `VoiceRing`/`LevelBars`/`Cursor` exactly as `CheckIn.tsx` does
- The heatmap colour stays the mood level. The check-in count goes only in labels/tooltips.
- Web CSP is `style-src 'self'`: no inline `style` strings or `<style>` tags in the web app.
- `npm test` and `npm run typecheck` at the repo root must pass after every task.

## Review Focus

- **An entry saved before this change** (no `checkins`/`guided` keys) is today's entry. It must
  count as 1 check-in with all 7 guided fields done, so the owner isn't re-asked everything tonight.
- **Two older duplicate entries on today's date:** merge into the newest (`created_at`) only.
- **A guided check-in where every answer is "skip":** it still counts as a check-in, but adds no
  field to `guided`, so those questions come back next time.
- **Just talk with the model missing:** the note text must land whole in `events` and
  `raw_transcript`. It must not go through `splitList`, which would split on "and" / "with".
- **Lists merging "Biryani" into "biryani":** no duplicate, and the first spelling is kept.

---

### Task 1: Core entry fields

**Files:**
- Modify: `packages/core/src/template.ts`
- Test: `packages/core/test/core.test.ts`

**Interfaces:**
- Produces:
  - `Entry.checkins: number`
  - `Entry.guided: Field[]`
  - `export const GUIDED_FIELDS: readonly Field[] = ['mood','food','people','places','work','events','remember']`
  - `emptyEntry` sets `checkins: 0, guided: []`

- [ ] **Step 1: Write the failing tests**

```ts
it('emptyEntry starts with no check-ins', () => {
  const e = emptyEntry('x');
  expect(e.checkins).toBe(0);
  expect(e.guided).toEqual([]);
});
it('readEntry treats a pre-checkins entry as one full guided check-in', () => {
  const e = readEntry({ id: 'a', date: '2026-12-06', mood: 'ok', created_at: 1 });
  expect(e.checkins).toBe(1);
  expect(e.guided).toEqual([...GUIDED_FIELDS]);
});
it('readEntry keeps valid checkins/guided and drops junk', () => {
  expect(readEntry({ id: 'a', checkins: 3, guided: ['food', 'bogus'] }).guided).toEqual(['food']);
  expect(readEntry({ id: 'a', checkins: 3 }).checkins).toBe(3);
  expect(readEntry({ id: 'a', checkins: -2 }).checkins).toBe(1);
  expect(readEntry(emptyEntry('z')).checkins).toBe(0);
});
```

- [ ] **Step 2: Run `npm test -w packages/core`.** It should fail: `checkins` is undefined.
- [ ] **Step 3: Implement.** In `readEntry`:
  - `checkins`: a non-negative integer is kept; anything else becomes 1.
  - `guided`: when the key is absent, use `[...GUIDED_FIELDS]`; when present, keep only valid `FIELDS` members.
  - Export `GUIDED_FIELDS` from the package index if `template.ts` exports aren't re-exported
    wholesale.
- [ ] **Step 4: Run `npm test -w packages/core` and `npm run typecheck`.** Expect PASS.
  - Fix any other place that builds an `Entry` literal so it type-checks (web/server test fixtures).
- [ ] **Step 5: Commit** with `feat(core): per-day checkins count and guided fields on Entry`.

### Task 2: Mobile filer — mergeDay, ruleNote, question helpers

**Files:**
- Modify: `apps/mobile/src/core/filer.ts`, `apps/mobile/src/core/questions.ts`
- Test: `apps/mobile/src/core/__tests__/core.test.ts`

**Interfaces:**
- Consumes: Task 1 fields.
- Produces:
  - `mergeDay(day: Entry | null, part: Entry, o: { kind: 'check-in' | 'note'; at: Date; answered: Field[] }): Entry`
  - `ruleNote(entry: Entry, text: string): Entry`
  - `noteFilePrompt(text: string): { system: string; user: string }`
  - `answeredFields(answers: Answer[]): Field[]`: fields with at least one non-skip answer, unique.
  - In questions.ts: `remainingQuestions(seed: number, done: readonly Field[]): Prompted[]`
  - In questions.ts: `soFar(e: Entry | null, f: Field): string`: '' when empty; list fields are
    joined with ', '; capped at 80 chars with '…'.

**Merge rules:**
- `day === null` → `part` with:
  - `date = localDate(o.at)`
  - `checkins = 1`
  - `guided = o.answered`
  - `raw_transcript = header + '\n' + part.raw_transcript`
- Otherwise the result keeps `day.id`, `day.date` and `day.created_at`, and:
  - List fields: `day` items, then `part` items not already present (case-insensitive trim).
    `tags` is capped at 5.
  - `mood`, `work`: the non-empty values joined with `'; '`.
  - `summary`: the non-empty values joined with `' '`, capped at 300 chars.
  - `raw_transcript = day.raw_transcript + '\n\n' + header + '\n' + part.raw_transcript`
  - `mood_score = null`: the caller re-scores the whole day.
  - `filed_by = part.filed_by`
  - `checkins = day.checkins + 1`
  - `guided` = the union of `day.guided` and `o.answered`, in GUIDED_FIELDS order
- `header` is `— HH:MM · check-in` or `— HH:MM · quick note` (local time, zero-padded).

- [ ] **Step 1: Write the failing tests.**
  - `mergeDay(null, part, …)` gives `checkins` 1 and the header line.
  - Merging lunch `['Biryani']` into a day with `['biryani','dal']` gives `['biryani','dal']`.
  - `mood` 'tired' + 'better now' gives 'tired; better now'.
  - The result keeps `day.id`, `day.created_at` and `checkins+1`, and has `mood_score` null.
  - `guided` union order: `['food']` ∪ `['mood']` gives `['mood','food']`.
  - `ruleNote(e, 'had biryani with Riya and then slept')`:
    - `events` equals `['had biryani with Riya and then slept']`
    - `raw_transcript` contains the text
    - `filed_by` is 'rules'
  - `answeredFields` drops skips and de-duplicates (follow-up answers share a field).
  - `remainingQuestions(1, ['mood','food'])` leaves 5 questions, none for mood or food.
    `remainingQuestions(1, GUIDED_FIELDS)` is `[]`.
  - `soFar` with `food ['biryani','dal']` gives 'biryani, dal'. An empty field gives ''.
- [ ] **Step 2: Run `npm test -w memory-journal-mobile`.** Expect FAIL.
- [ ] **Step 3: Implement.**
  - `ruleNote` sets `raw_transcript` to `Note: <text>`, `events` to `[text.trim()]`, `summary` to
    the first 160 chars, and `filed_by` to 'rules'. Empty/skip text returns the entry unchanged.
  - `noteFilePrompt` reuses `llmFilePrompt`'s system text, with the user content being the note.
- [ ] **Step 4: Run the tests.** Expect PASS. Run `npm run typecheck`.
- [ ] **Step 5: Commit** with `feat(mobile): merge sessions into one entry per day`.

### Task 3: Mobile screens — guided skips, Just talk, counts

**Files:**
- Modify: `apps/mobile/src/services/db.ts`, `apps/mobile/src/services/llm.ts`,
  `apps/mobile/src/screens/CheckIn.tsx`, `apps/mobile/src/screens/Home.tsx`,
  `apps/mobile/src/screens/EntryView.tsx`, `apps/mobile/src/ui/Heatmap.tsx`, `apps/mobile/App.tsx`
- Create: `apps/mobile/src/screens/QuickNote.tsx`

**Interfaces:**
- Consumes: Task 2 functions; the existing `scoreMood`, `commitEntry`, `saveEntry`,
  `setCheckInActive`, `releaseModel` and `useDictation`.
- Produces:
  - `latestOnDate(date: string): Promise<Entry | null>`: the newest by `created_at`.
  - `fileNote(base: Entry, text: string): Promise<Entry>`: the LLM JSON via `noteFilePrompt`,
    merged with `mergeLlm(ruleNote(base, text), …)`, falling back to `ruleNote`.
  - The App view union gains `{ name: 'note' }`.
  - `CheckIn` props gain `onNote: () => void`.

- [ ] **Step 1: Make CheckIn filter its questions.**
  - On mount, read `latestOnDate(localDate())`.
  - Questions are `remainingQuestions(Date.now(), today?.guided ?? [])`.
  - While loading, show the busy VoiceRing.
- [ ] **Step 2: Handle a complete day.** If no questions remain, show a Panel "Today's check-in
  is complete" with a `HudButton` "Just talk" (`onNote`) and a line button "Back" (`onCancel`).
- [ ] **Step 3: Show what's logged.** Under each question, when `soFar(today, field)` is
  non-empty, show `<Label>So far: {soFar}</Label>`.
- [ ] **Step 4: Rewrite `finish`.**
  - Re-read `day = await latestOnDate(localDate())`.
  - Save a rules-only merge first (crash safety).
  - `part = await fileEntry(emptyEntry(uuid), all)`
  - `merged = mergeDay(day, part, { kind: 'check-in', at: new Date(), answered: answeredFields(all) })`
  - If `merged.mood_score == null`, set `merged.mood_score = await scoreMood(merged)`.
  - `commitEntry(merged)`, then release the model and call `onDone(merged)`.
- [ ] **Step 5: Create `QuickNote.tsx`.**
  - Same layout as CheckIn, minus the question/follow-up and counter.
  - Heading "Just talk". The panel label is "Note", with the hint "Say anything about today.
    It goes into today's entry."
  - One button: "■ Save note".
  - Saving follows the Step 4 pipeline with `fileNote`, `kind: 'note'` and `answered: []`.
    Empty text does nothing.
  - `setCheckInActive(true)` while mounted, exactly like CheckIn.
- [ ] **Step 6: Add the Just talk button to Home.** Below the "Tap to check in" label, add a
  `HudButton kind="line" title="Just talk · quick note"` calling a new `onNote` prop. Wire
  `view: 'note'` in App.tsx, with `onDone` going to the entry view like CheckIn.
- [ ] **Step 7: Show the count.**
  - EntryView: after the mood label, when `entry.checkins > 1`, show `· {n} CHECK-INS`.
  - Phone Heatmap `accessibilityLabel`: `Entry ${date}` + `, ${n} check-ins` when it's more than 1.
    Pass the counts the same way moods are passed; if the component lacks the entry, add an
    optional `counts?: Map<string, number>` prop.
- [ ] **Step 8: Verify.** Run `npm test` and `npm run typecheck` (PASS).
- [ ] **Step 9: Commit** with `feat(mobile): guided check-in skips answered questions; Just talk notes`.

### Task 4: Web — check-in count in heatmap tooltip and entry modal

**Files:**
- Modify: `apps/web/src/Heatmap.tsx`, `apps/web/src/App.tsx`
- Test: the existing web test file (`apps/web/src/*.test.tsx`)

- [ ] **Step 1: Write the failing test.** Render `Heatmap` with an entry day and
  `counts = new Map([[id, 3]])`, mood 7. The button's `title` should be
  `<fmtDate> · mood 7/10 · 3 check-ins`.
  - With 1 check-in and no mood, the title is just the date.
- [ ] **Step 2: Implement.**
  - Change `label` to join the parts with `' · '`.
  - Add an optional `counts` prop. `HeatmapView` builds it from `journal.entries`.
  - In `EntryModal`, show `N check-ins` in the meta line when the count is above 1.
- [ ] **Step 3: Verify.** Run `npm test -w memory-journal-web`, `npm run typecheck` and
  `npm run build -w memory-journal-web` (PASS).
- [ ] **Step 4: Commit** with `feat(web): show check-in count per day`.

### After the tasks

- Final whole-change review.
- Push to `main`.
- EAS preview build (it carries the new logo too), then `adb install -r`.
- Add a dated PROJECT-LOG entry.
