# EdTech, LMS and learning apps

> Load when: building course platforms or learning apps: enrollments, lessons, quizzes/item banks, grading and gradebooks, LTI 1.3 tools (Advantage: AGS, NRPS, Deep Linking) for Moodle/Canvas/Brightspace/Blackboard, SCORM 1.2/2004 packages and players, cmi5, xAPI statements and LRS, spaced repetition and flashcards (FSRS, `ts-fsrs`, `fsrs`), language learning with speech practice, progress/mastery, streaks, certificates, proctoring and anti-cheating, students' and children's data (COPPA, FERPA, GDPR art. 8, Algeria 18-07 art. 8). Skip when: audio capture/STT/TTS internals (`speech-voice`), generic consent and erasure (`privacy-compliance`), payments for courses (`payments-commerce`). Pairs with: `speech-voice`, `privacy-compliance`, `auth-identity`, `frontend`. Verified: 2026-12-21.

## Inspect first
1. Standards in play: LTI version (1.3 vs legacy 1.1 OAuth1), `imsmanifest.xml` `schemaversion` (SCORM 1.2 / 2004 edition), `cmi5.xml`, LRS endpoint and `X-Experience-API-Version`.
2. Where grading happens: server or client? `grep -rnE "correct_?answer|isCorrect|answer_?key" src/ app/ components/` in frontend bundles is the first red flag.
3. Grade model: points vs percent, max points per item, rounding, late penalties, regrade path; where the LMS gradebook copy comes from.
4. Spaced repetition: algorithm and library version, card state fields, review logs stored?, learner time zone and day rollover.
5. Progress model: event log or mutable counters; what "completed" and "mastered" mean in code.
6. Audience: minors? schools (district contracts) or consumers? countries? Voice/camera features (biometric data).
7. Offline/mobile learning and sync of attempts/reviews.
8. Speech features: which provider, which scoring mode (read `speech-voice`).

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| LMS integration | LTI 1.3 + Advantage: AGS (grades), NRPS (rosters), Deep Linking (content picking); `ltijs` 7.0.7 (Node, Apache-2.0) or a vetted JWT/OIDC lib | `PyLTI1p3` 2.0.0 for Python (last release 2022: review before adopting) |
| Third-party cookies in LMS iframes | cookieless OIDC state via LTI platform storage (postMessage) where the platform supports it; else open in a new window | |
| Course packages | cmi5 for new xAPI-based content; SCORM 1.2 for widest LMS compatibility, SCORM 2004 4th ed for sequencing | |
| SCORM runtime | `scorm-again` 3.9.0 (MIT) in your player | |
| Learning records | xAPI 2.0 (IEEE 9274.1.1-2023) to an LRS; `@xapi/xapi` 3.0.4 (MIT) | your own event table when no interoperability is needed |
| Spaced repetition | FSRS: JS `ts-fsrs` 6.0.1 (`DefaultScheduler`, FSRS-7 default, Node ≥ 24); Python `fsrs` 6.3.4 (FSRS-6, `Scheduler`, UTC only) | SM-2 only for compatibility with existing decks |
| Desired retention | 0.90 | 0.85 for heavy decks (fewer reviews), 0.95 for exam cram (much more load) |
| Scoring | server-side, versioned scoring function, immutable attempt rows | |
| Grade storage | points earned + points possible per item (decimal), percent derived | |
| Pronunciation | scripted assessment against reference text (`speech-voice`) | |
| Children | neutral age gate → guardian flow; COPPA amended rule fully in force since 2026-04-22 | |

## Rules
1. Never send answer keys, correct options or scoring rules to the client before the attempt is submitted, because every key in a JS bundle or API response is one DevTools click away.
2. Score on the server from the stored attempt; never accept `score`/`grade` from the request body, because learners can post any number to the LMS gradebook through you.
3. Verify every LTI `id_token` fully: signature against the platform JWKS (`kid`), `iss` = registered platform, `aud` contains your client id (`azp` if several), `exp`/`iat`, single-use `nonce`, registered `deployment_id`, `message_type` and version `1.3.0`, because an unchecked launch lets anyone impersonate any student.
4. Post AGS scores with `scoreGiven`, `scoreMaximum`, `activityProgress`, `gradingProgress` and a `timestamp`; retry from a queue; platforms ignore scores older than the last one, so keep timestamps monotonic per user/line item.
5. Store attempts, reviews and xAPI statements as append-only events with client-generated ids (xAPI statement `id` UUID), because retries from flaky school networks otherwise double count.
6. Keep SCORM state small and flushed: commit on milestones and on `pagehide`/`visibilitychange`, not only `unload`; keep `cmi.suspend_data` within the version's smallest permitted maximum (SCORM 1.2: 4,096 chars; 2004 2nd ed: 4,000; 2004 3rd/4th ed: 64,000) and compress when large, because LMSs may truncate beyond it.
7. Use the right SCORM data model per version: 1.2 has one `cmi.core.lesson_status`; 2004 splits `cmi.completion_status` and `cmi.success_status` and uses `cmi.score.scaled` (−1..1); session time formats differ (`HHHH:MM:SS.SS` vs ISO 8601 duration `PT1H5M`).
8. In cmi5, the AU sends `initialized` first and `terminated` last, fetches its auth token once from the launch `fetch` URL, and satisfies the course's `moveOn` criteria; anything else is ignored or rejected by the LMS.
9. Persist every SRS review log (card, grade, review time, elapsed time, state before/after); never only overwrite the card, because parameter optimization, undo (`rollback`) and analytics need the history.
10. Keep SRS times in UTC and compute "today" in the learner's zone with a rollover hour (Anki's documented default is 4 AM; its learn-ahead limit is 20 minutes), because midnight cut-offs split late-night study sessions across two days.
11. Identify learners in xAPI with `account { homePage, name }` (opaque id), not `mbox: mailto:email`, because LRS data is widely shared and exported.
12. Anti-cheating signals (tab switch, paste, focus loss) are evidence for review, never automatic failure; webcam/voice proctoring collects biometric data and needs a legal basis and, for children, verifiable parental consent.
13. Treat children's voice recordings as personal information (the amended COPPA rule lists voiceprints among biometric identifiers): parental consent first, short retention, no vendor training without separate consent.
14. Version content and scoring: an attempt references the exact item version and scoring version, so regrades and disputes are reproducible.

**Expert moves.**
- Item bank + per-attempt seeded randomization (store the seed) beats any proctoring tech for integrity at a fraction of the privacy cost; add question pools ≥ 3-5x the items per attempt.
- Desired retention drives workload non-linearly: above 0.90 each extra point costs steeply more reviews for the same deck; expose it as "study intensity", not a percentage.
- Run the FSRS optimizer per learner once they have enough reviews (py-fsrs `Optimizer`, `pip install "fsrs[optimizer]"`); until then use defaults.
- Cap new cards per day and show the predicted review load for tomorrow; backlog after a break is re-spread, not dumped.
- Separate completion (did they finish) from mastery (can they do it, measured by spaced, scored evidence); dashboards that mix them reward clicking through.
- Streaks: grace days/freezes and no shame messaging, especially for kids; streak pressure without grace drives quitting and cheating.
- Grade passback is eventually consistent: show "sent / pending / failed" per learner to teachers and let them retry.
- Offer LTI Dynamic Registration (Canvas documents the flow): one pasted URL replaces six copied fields; read back the granted scopes, because admins can remove AGS/NRPS before approving.

## Patterns
**LTI launch validation (Node, `jose`).**
```ts
import { createRemoteJWKSet, jwtVerify } from 'jose';
const JWKS = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
export async function verifyLaunch(idToken: string, p: { issuer: string; clientId: string; jwksUrl: string; deployments: string[] }) {
  const jwks = JWKS.get(p.jwksUrl) ?? JWKS.set(p.jwksUrl, createRemoteJWKSet(new URL(p.jwksUrl))).get(p.jwksUrl)!;
  const { payload } = await jwtVerify(idToken, jwks, { issuer: p.issuer, audience: p.clientId, maxTokenAge: '5m' });
  const c = (k: string) => payload[`https://purl.imsglobal.org/spec/lti/claim/${k}`];
  if (c('version') !== '1.3.0') throw new Error('bad version');
  if (!p.deployments.includes(c('deployment_id') as string)) throw new Error('unknown deployment');
  if (!(await nonces.consume(payload.nonce as string))) throw new Error('nonce replay');  // single use, TTL
  return payload;
}
```

**AGS score (after server-side grading).**
```ts
await fetch(`${lineItemUrl}/scores`, { method: 'POST', headers: {
    Authorization: `Bearer ${await platformToken(['https://purl.imsglobal.org/spec/lti-ags/scope/score'])}`,
    'Content-Type': 'application/vnd.ims.lis.v1.score+json' },
  body: JSON.stringify({ userId: ltiUserId, scoreGiven: attempt.points, scoreMaximum: attempt.maxPoints,
    activityProgress: 'Completed', gradingProgress: 'FullyGraded', timestamp: attempt.gradedAt.toISOString() }) });
```

**FSRS review (TypeScript, ts-fsrs 6).**
```ts
import { DefaultScheduler, Rating } from 'ts-fsrs';
const scheduler = await DefaultScheduler({ desiredRetention: 0.9, enableFuzz: true });
const card = scheduler.newCard({ cardId: 'deck42:word17', now: new Date() });
const { card: next, revlog } = scheduler.review({ card, grade: Rating.Good, now: new Date() });
await db.tx(async (t) => { await t.cards.save(next); await t.revlogs.insert(revlog); }); // both, atomically
```
Python: `card, log = Scheduler().review_card(card, Rating.Good)`; datetimes must be timezone-aware UTC.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Students score 100% instantly | answer keys in client bundle / API | server-side scoring, keys never sent before submit |
| Grades in LMS edited by students | score taken from request body | compute from stored attempt |
| Launch works in one course, fails in another | `deployment_id` not registered | register per deployment; clear error page |
| Launch fails in Safari/Chrome iframes | OIDC `state` in third-party cookie | LTI platform storage (postMessage) or new-window launch |
| LMS shows old grade | score timestamps not increasing | monotonic `timestamp`, queue + retry |
| Progress lost on mobile | commit only on `unload` | commit on milestones + `pagehide`/`visibilitychange` |
| SCORM resume broken after long course | `suspend_data` truncated (4,096 in 1.2) | compress, store less, or move to SCORM 2004/cmi5 |
| Completion never registers in LMS | 2004 keys on a 1.2 API (or reverse) | version-specific data model |
| Duplicate xAPI statements | retries without statement `id` | client UUID per statement |
| Reviews due at odd times / "missed" days | naive local datetimes, midnight cut-off | UTC storage, learner zone + rollover hour |
| FSRS upgrade breaks scheduling | ts-fsrs v6 removed legacy fields/hooks | migrate per its guide; keep `version: 'FSRS-6'` until revlogs are rebuilt |
| Honest student auto-failed | tab-switch auto-fail | flag for review |
| Grades never appear though posts return 200 | AGS score without `timestamp`, or scopes cut at registration | send `timestamp`; check granted scopes |
| Optimizer has nothing to learn from | review log dropped (`const { card } = review(...)`) | store card + revlog atomically |

## Security
Baseline in `security` and `auth-identity`; learning-specific:
- LTI: per-platform registrations (issuer, client id, JWKS URL, auth endpoints, deployments); tool keys rotated via your own JWKS; nonce store with TTL.
- Roles from LTI claims (`Instructor`, `Learner`, `Administrator`) are per context: authorize per course, never global.
- Content uploads (SCORM zips): unzip safely (no path traversal, size and file-count limits), serve from a separate origin with a strict CSP, because packages contain arbitrary JS.
- Rate-limit quiz submission and hint endpoints; record attempt start/end server-side for time limits.
- Exports of grades and rosters are personal data with retention and access rules (`privacy-compliance`).

## Performance
- Gradebook views are aggregates: maintain per-learner, per-course projections from attempt events.
- Due-card queries: index `(user_id, due_at)` and fetch a bounded batch; precompute tomorrow's load nightly.
- LRS writes in batches (`POST /statements` with arrays); queue when offline.
- SCORM players: lazy-load package assets from a CDN with long cache; manifest parsing once per package version.

## Verify
| Check | Command | Verdict |
|---|---|---|
| LTI | 1EdTech certification suite or a reference platform (e.g. a local Moodle/Canvas) launch; replayed nonce → rejected; wrong `aud` → rejected | PASS/FAIL |
| AGS | score posted twice with same timestamp, then newer | LMS shows newest; retries idempotent |
| Answer keys | `grep -rE "correctAnswer|isCorrect|answer_key" dist/` after build | 0 hits |
| SCORM | package tested on SCORM Cloud or the target LMS; suspend/resume on mobile | PASS/FAIL |
| xAPI | send same statement id twice | one stored statement |
| SRS | property test: review then `rollback` restores the card; due dates monotonic for `Good` streaks | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain edtech-lms` | no high findings |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |

## Review checklist
- [ ] Keys and scoring only on the server; attempts immutable and versioned.
- [ ] LTI id_token fully verified (sig, iss, aud, exp, nonce, deployment, version).
- [ ] AGS posts with monotonic timestamps through a retry queue.
- [ ] SCORM/cmi5 data model matches the version; commits survive mobile tab kills.
- [ ] Review logs stored with every SRS update; UTC + learner zone rollover.
- [ ] xAPI actors use opaque accounts; statements carry ids.
- [ ] Children: age gate, guardian consent, voice treated as biometric, no ads/profiling, retention policy.
- [ ] Integrity measures are proportionate; no automatic punishment from browser signals.

## Go deeper
- `lti-scorm-xapi.md`: open for LTI 1.3 launch/Deep Linking/AGS/NRPS details and cookieless launches, SCORM 1.2 vs 2004 runtime and packaging, cmi5 launch rules, xAPI 2.0 statements and LRS behaviour.
- `assessment-srs.md`: open for item banks, randomization, scoring and partial credit, regrades, time limits, integrity measures that work, and FSRS integration (ts-fsrs v6 migration, py-fsrs, optimizer, day rollover, load control).
- `speech-learning-kids.md`: open for the language-learning practice loop (pronunciation feedback product design on top of `speech-voice`), progress and mastery models, streak design, and students'/children's data rules (COPPA amended rule, GDPR art. 8, Algeria 18-07, schools).

## Sources
- https://open-spaced-repetition.github.io/ts-fsrs
- https://pypi.org/project/fsrs/
- https://adlnet.gov/news/2023/11/22/xAPI-Officially-Becomes-a-Published-IEEE-Standard
- https://docs.anthology.com/docs/lti/core/poidc-login-lti_storage_target
- https://www.finnegan.com/en/insights/articles/coppas-amended-rule-is-now-in-full-effect-what-operators-need-to-know.html
- https://scorm.com/scorm-explained/technical-scorm/run-time/run-time-reference/
- https://developerdocs.instructure.com/services/canvas/external-tools/lti/file.registration
