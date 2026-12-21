# Speech practice, progress models and children's data

> Read when: designing a language-learning speaking exercise, turning pronunciation scores into feedback, modelling progress and mastery, designing streaks or certificates, or building anything used by children or schools.

Audio capture, providers, formats, latency and Arabic speech specifics belong to `speech-voice` (`MODULE.md`, `arabic-speech.md`, `audio-pipeline.md`). This file covers the learning product built on top.

## The speaking practice loop
```
prompt (reference text + model audio + optional IPA/diacritics)
  → record (push-to-talk, max length, level meter)
  → quality gate (silence, clipping, low SNR, wrong language) → ask to retry, no score
  → scripted pronunciation assessment against the reference text (speech-voice)
  → feedback (word → phoneme), replay learner vs model, one focused tip
  → retry or move on (adaptive), log attempt event
```
- Score against the reference text in scripted mode; free transcription "corrects" learner errors (see `speech-voice` rule on scripted assessment).
- Show feedback at the word level first, phoneme detail on tap; one actionable tip per attempt beats a wall of red.
- Use scores relatively: calibrate thresholds per locale, exercise type and age group on your own recordings; children's and accented speech score lower on adult-trained models, so a fixed "70 = pass" punishes them.
- Retry policy: max 3 tries per item before showing the model again and moving on; frustration loops cause drop-off.
- Latency target for drills: feedback within ~1-2 s of the end of speech; stream the upload while recording.
- Arabic/Darja learners: reference text with diacritics for teaching items, MSA vs dialect targets explicit per course, French loanwords handled as accepted variants (details in `speech-voice/arabic-speech.md`).
- Fallbacks: mic denied → listening/typing variant; noisy room → "skip speaking for 15 min" option; offline → queue recording only if the user agreed to storage, else disable.

## Storing speech data
- Default: keep scores and features, delete raw audio after scoring (minutes, not months). Keep audio only with explicit opt-in (e.g. "let my teacher listen") and a retention period.
- Never use learners' recordings to train or fine-tune models, or let vendors do so, without separate consent; for children under COPPA this is a third-party disclosure needing its own verifiable parental consent.
- Recordings are personal data and, for voiceprints, biometric identifiers under the amended COPPA rule.

## Progress and mastery
Separate three things:
| Measure | Question | Source |
|---|---|---|
| Activity | did they show up? | sessions, minutes |
| Completion | did they finish the content? | lesson/AU completion events |
| Mastery | can they do it later without help? | spaced, scored evidence per skill |
**Bayesian Knowledge Tracing (simple, explainable mastery per skill).** Parameters per skill: `P(L0)` prior, `T` learn rate, `G` guess, `S` slip.
```
after a correct answer: P(L|obs) = P(L)(1−S) / (P(L)(1−S) + (1−P(L))G)
after a wrong answer:   P(L|obs) = P(L)S / (P(L)S + (1−P(L))(1−G))
then:                   P(L) ← P(L|obs) + (1 − P(L|obs)) T
mastered when P(L) ≥ 0.95 (common convention; tune)
```
- Fit parameters per skill from data once you have it; start with conservative defaults and cap `G` and `S` (e.g. < 0.3 and < 0.1) to avoid degenerate fits.
- Elo-style ratings for item difficulty and learner ability work well for adaptive item selection; target ~70-85% expected success for practice items.
- Mastery decays: combine with SRS retrievability for vocabulary-type skills (show "needs review" instead of losing the badge).
- Everything is derived from an append-only event log (`attempt`, `review`, `completion`), so models can be re-run when improved.

## Motivation without dark patterns
- Streaks with grace: freezes or weekly goals instead of daily all-or-nothing; no guilt notifications; quiet hours by default for minors.
- Leaderboards opt-in and cohort-sized; none for young children.
- Rewards for effort and improvement, not only correctness; never sell streak repairs to children.
- Notification frequency caps; respect OS-level notification settings.

## Certificates
- Issue verifiable credentials: Open Badges 3.0 (aligned with W3C Verifiable Credentials) or at minimum a signed PDF + public verification URL with a non-guessable id.
- The credential states what was assessed (assessment version, date, issuer), not just "completed".
- Revocation list for mistakes and fraud.

## Children and students: data rules for code
Engineering summary, not legal advice; country specifics in `privacy-compliance`.
**United States, under 13: COPPA (amended rule)**, verified 2026-12-19:
- Amendments published 2025-04-22, effective 2025-06-23, full compliance required since 2026-04-22.
- Separate verifiable parental consent is required to disclose children's data to third parties for purposes not integral to the service (e.g. targeted ads, AI model training); bundled consent is not enough.
- A written data-retention policy (what, why, deletion timeframe) published in the privacy notice; indefinite retention is not allowed.
- A written information security program for children's data (designated staff, annual risk assessment, safeguards, testing, annual review); written assurances from vendors.
- "Personal information" includes biometric identifiers such as voiceprints and facial templates.
- Civil penalties up to $53,088 per violation (as reported by Finnegan, 2026).
- Schools acting for parents in educational contexts, and FERPA duties for education records, are counsel questions per contract; build the controls either way.
**EU**: GDPR art. 8 consent age 16 by default, member states may lower to 13; children merit specific protection in profiling and marketing.
**Algeria**: Law 18-07 art. 8 requires the legal representative's consent for minors' data (see `privacy-compliance/algeria-18-07.md` for deadlines and authority filings).

**Controls to implement:**
1. Neutral age screen (ask birth year/month without hinting the threshold; no pre-filled age); remember the result to stop retry gaming.
2. Under-age path: child profile under a verified guardian account; collect nickname only; no email/phone from the child.
3. Guardian verification proportional to risk (card check, signed form, ID check via a vendor with deletion), recorded with method and date.
4. Off by default: public profiles, free chat with strangers, location, third-party analytics/ads SDKs, personalized ads, session replay.
5. Separate consent toggles: core service, voice features, sharing with teacher/school, third parties, model training.
6. Guardian dashboard: view data, export, delete, revoke consent; deletion propagates to vendors (speech provider, LRS, analytics).
7. Retention schedule per data type enforced by jobs (raw audio minutes, attempts N years or until account deletion, logs 30-90 days).
8. LLM tutors: no personal data in prompts beyond the first name the guardian allowed, content filtering for age, logs minimized; the LLM vendor is a third party unless integral and contracted.
9. Teacher/school access scoped to their class rosters (LTI/NRPS roles per context), audited.

## Tests worth writing
| Test | Expectation |
|---|---|
| Recording with silence/clipping | no score, retry prompt |
| Raw audio after scoring | deleted within the configured window |
| BKT update sequence correct, correct, wrong | P(L) moves as formulas predict (unit test with fixed params) |
| Under-13 signup | no data stored before guardian consent except what consent flow needs |
| Guardian revokes voice consent | speaking exercises disabled, stored audio deleted, vendor deletion queued |
| Third-party SDK scan in kids build | no ads/analytics SDKs present |
