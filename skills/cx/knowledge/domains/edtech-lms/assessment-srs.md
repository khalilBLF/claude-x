# Assessment engines and spaced repetition

> Read when: building quizzes, exams, item banks, grading (auto and manual), regrades, time limits, academic-integrity measures, or a flashcard/spaced-repetition system with FSRS (ts-fsrs, py-fsrs), including migration to ts-fsrs v6.

## Data model for assessments
```
items(id, bank_id, type, skill_ids[], difficulty, status)            -- stable identity
item_versions(item_id, version, stem, options_json, key_json, scoring_json, created_at)  -- immutable
assessments(id, blueprint_json)        -- e.g. 10 items: 4 from skill A (easy/med), 6 from B
attempts(id, user_id, assessment_id, seed, started_at, deadline_at, submitted_at, scoring_version)
responses(attempt_id, item_id, item_version, answer_json, answered_at, client_seq)          -- append-only
scores(attempt_id, item_id, points, max_points, auto boolean, grader_id, graded_at, rationale)
```
- `key_json` and `scoring_json` never leave the server before submission (and for reusable banks, never at all: show explanations, not raw keys).
- The `seed` drives item selection and option shuffling; store it so the attempt can be re-rendered identically for review and disputes.
- `deadline_at` is computed at start on the server; late submissions are accepted and marked late (penalty policy applied in scoring), not silently dropped.

## Item types and scoring rules
| Type | Scoring | Pitfalls |
|---|---|---|
| Single choice | 1/0 | shuffled options: key by option id, never by index |
| Multiple response | partial credit: `max(0, (correct_selected − wrong_selected) / correct_total)` or all-or-nothing; state which | "select all" gaming without negative marking |
| Numeric | tolerance absolute or relative; units parsed | locale decimal comma (`3,5` in FR/DZ) |
| Short text | normalized compare (case, spaces, Arabic diacritics/tatweel, alef/hamza variants, French accents as configured) + accepted variants list | over-normalization accepts wrong answers; log near-misses for review |
| Ordering / matching | pairwise or position-based partial credit | define tie handling |
| Essay / speaking | rubric, human or AI-assisted with human sign-off | AI grades need disclosure, calibration and appeal |
- Points as decimals with fixed scale; round only the final displayed grade with one documented rule.
- Regrades: change the key or scoring in a new `item_version`/`scoring_version`, recompute scores for affected attempts, keep the old scores in history, notify, and re-send grades to the LMS (AGS).
- Item analysis after each sitting: p-value (proportion correct) and point-biserial discrimination; items with negative discrimination are likely mis-keyed.

## Time limits and resumption
- Server time is the clock; the client shows a countdown from `deadline_at − server_now` (sync offset at start).
- Accommodations (extra time) are per user per assessment and applied at start.
- Autosave responses every change (debounced) with `client_seq`; on reconnect, the server keeps the highest `client_seq` per item.

## Academic integrity that works (and its limits)
Ordered by value per cost:
1. Item banks large enough for randomization (3-5x the items per attempt) and parameterized items (numbers vary per seed).
2. Time windows and per-item time budgets; open-book design (questions that require application, not recall).
3. Follow-up oral or written explanation on a random subset (catches outsourced answers better than detectors).
4. Logging signals (focus loss, paste events, unusual answer timing) for human review.
Limits:
- Browser signals are noisy: notifications, screen readers and dictation tools trigger focus/paste events. Never auto-fail on them.
- Webcam/screen proctoring processes biometric and home-environment data: legal basis, minimization, retention limits, alternatives for students who cannot, and parental consent for children.
- AI-text detectors have false positives, notably for non-native writers; do not use them as sole evidence.

## Spaced repetition with FSRS
**Library state (verified 2026-12).**
- `ts-fsrs` 6.0.1 (MIT): `DefaultScheduler(options)` async factory, FSRS-7 by default (34 weights, `stabilityFast`, fractional-day intervals); methods `newCard`, `preview`, `review`, `rollback`, `forget`, `retrievability`, `nextInterval`; results `{ card, revlog }`; requires Node.js ≥ 24. Defaults: learning steps `['1m', '10m']`, relearning `['10m']`.
- `fsrs` (py-fsrs) 6.3.4 (MIT): `Scheduler`, `Card`, `Rating`, `ReviewLog`, FSRS-6 with 21 parameters; `review_card(card, rating)`; UTC-only datetimes; JSON serialization via `to_json`/`from_json`; optional `Optimizer` (`pip install "fsrs[optimizer]"`) trains parameters from review logs.
- Ratings: Again = 1, Hard = 2, Good = 3, Easy = 4 (both libraries).

**Migrating to ts-fsrs v6** (breaking):
- Package upgrade and model upgrade are separate: keep `version: 'FSRS-6'` for existing cards until you rebuild memory state from complete review histories with FSRS-7 weights.
- Field renames in the new API: `due`/`last_review` → `dueAt`/`lastReviewAt`, `learning_steps` → `learningStep`, `{ card, log }` → `{ card, revlog }`; persist `scheduleStatus` and a stable `cardId` (it also seeds fuzz).
- Removed: `Card.elapsed_days`, `ReviewLog.elapsed_days/last_elapsed_days`, `afterHandler` callbacks, `Date.prototype` extensions, `fixDate`/`fixState`/`fixRating`; the legacy `fsrs()`/`FSRS` facade remains but is deprecated and uses FSRS-6.
- `Rating`/`State` are frozen objects now: `Rating[3]` reverse lookup no longer works.

**Storage.**
```
cards(card_id, user_id, note_id, model_version, state_json, due_at, schedule_status, updated_at)
revlogs(id, card_id, user_id, grade, reviewed_at, elapsed_days, scheduled_days, state_before_json, state_after_json, duration_ms, client_id)
```
- Write card + revlog in one transaction; `client_id` unique for offline replays.
- Offline review on mobile: replay revlogs in `reviewed_at` order on the server; if the server card changed meanwhile (another device), recompute from the full revlog history rather than last-writer-wins.
- Undo = `rollback` (ts-fsrs) or restore `state_before`; delete nothing, mark the revlog undone.

**Day boundaries and load.**
- Store `due_at` in UTC. "Due today" = due before the learner's next rollover (local time zone + rollover hour, e.g. 4 AM).
- Daily caps: new cards/day and max reviews/day; when over cap, order by retrievability (lowest first) or by due date, and say how many were deferred.
- After a long break, show the backlog size and offer a catch-up plan (spread over N days) instead of 600 reviews at once.
- Fuzz (on by default in py-fsrs, optional in ts-fsrs) spreads cards that would bunch on the same day; keep it on for large decks.
- Desired retention: the main knob for workload; validate choices with the library's simulation or retention-vs-workload tools before exposing extreme values.

**Card design matters more than the algorithm.**
- One fact per card; cloze over long Q/A; audio on both sides for language cards.
- Leeches (cards failed repeatedly): ts-fsrs offers opt-in leech suspension middleware; suspend and ask the learner to rewrite the card.

## Tests worth writing
| Test | Expectation |
|---|---|
| Build the frontend and grep for keys | none |
| Same seed renders same items and option order | identical |
| Multiple response partial credit cases | matches the documented formula |
| Arabic short answer with/without diacritics | accepted per normalization config |
| Regrade after key fix | scores recomputed, history kept, AGS re-sent |
| ts-fsrs: `review` then `rollback` | card identical to before |
| py-fsrs with naive `datetime.now()` | rejected by your wrapper (library expects UTC); aware UTC accepted |
| Offline revlogs from two devices | replayed in time order, no lost reviews |
| Rollover at 4 AM Africa/Algiers | review at 01:30 counts for previous day |
