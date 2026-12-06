# One entry per day: guided check-in + Just talk (short design)

Date: 2026-12-06. Approved by the owner in chat.

## Why

Every check-in currently creates a new entry and asks all 7 questions again. A second visit on
the same day ("I had a second meal") means re-logging the whole day, and the day ends up split
across entries. The owner wants to drop small notes during the day and do the detailed
7-question check-in at night, with everything landing in one record for that day.

## Goals

- **One entry per day.** Every check-in or note on a date merges into that date's entry.
- **Guided check-in stays the default.** It asks only the questions not yet answered *in a
  guided check-in today*.
  - When a quick note already put something in that question's field, the question is still
    asked, but it shows what is logged ("Food so far: biryani. Anything else?").
  - If all 7 were answered, it says today is complete and offers Just talk.
- **Just talk is a separate, always-available mode,** even before today's guided check-in.
  - One free recording or typed note, with no questions and no follow-ups.
  - The on-device model files it into the day's fields.
- **A check-in count per day.** It increases with every guided session or Just talk note.
  - Shown in the heatmap cell's label/tooltip (phone and web), e.g.
    "6 Dec 2026 · mood 7/10 · 3 check-ins".
  - Also shown on the entry page.

## Non-goals

- The heatmap colour does not change. It stays the mood score (decision 9 in PROJECT-LOG).
- No editing or deleting of individual notes inside a day.
- No change to the server, which only stores sealed blobs.

## Approaches considered

1. **Merge into one entry per day (chosen).** Search, heatmap, on-this-day and mood scoring
   already assume one entry per date. This keeps them correct.
2. **Separate entries per session, merged only for display.** Rejected:
   - every consumer would need merge logic
   - search would return fragments
   - mood would be scored per fragment

## Design

- **New `Entry` fields:**
  - `checkins: number`. `readEntry` defaults it to 1 for old entries and 0 for a new empty one.
  - `guided: Field[]`: the fields answered in a guided check-in that day. An entry saved
    before this change counts as one full guided check-in: `readEntry` sets `guided` to all 7
    `GUIDED_FIELDS` (and `checkins` to 1).
  - Both travel inside the sealed entry, so they sync to Drive and the website.
- **Merge rules,** for a new session's filed result merged into today's entry:
  - List fields: union, de-duplicated case-insensitively.
  - Text fields (`mood`, `work`): new text appended to the old.
  - `summary`: re-made from the merged entry.
  - `raw_transcript`: appended with a time header (`— 14:05 · quick note` / `— 21:30 · check-in`).
  - `mood_score`: cleared and re-scored by the existing backfill. The filer's own score is
    kept if it gives one.
  - `checkins` + 1.
  - Guided fields that got a non-skip answer are added to `guided`.
  - The same `id` is kept and the save is a normal update (rev bump), so sync and search
    re-index work unchanged.
- **Duplicate entries already on one date** (from before this change): the merge target is the
  newest entry for that date. The older ones are left alone.
- **Just talk filing:**
  - Uses the same LLM JSON prompt as guided filing, with the note as the transcript.
  - Without the model, the rules fallback saves the text in `raw_transcript` and as one `events`
    item, so nothing is lost.
- **Phone UI:**
  - Home gets a second action, **Just talk**, next to the check-in ring.
  - The guided screen skips answered fields and shows "so far" for fields filled by notes.
  - The Just talk screen is the existing voice ring + transcript box with a single
    **Save note** button.
- **Web:**
  - The heatmap tooltip includes the check-in count.
  - The entry modal shows "N check-ins".

## Left to the builder

- Exact copy of the "today is complete" message and the "so far" line.
- Where the merge function lives. Suggested: `apps/mobile/src/core/filer.ts`, pure and unit-tested.
