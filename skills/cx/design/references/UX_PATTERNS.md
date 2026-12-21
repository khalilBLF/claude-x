# Product UX Patterns — Research, Flows, and Interaction Quality

## 1. Model the task before drawing the screen

For every important flow, write:

- User intent and trigger.
- Preconditions and required information.
- Normal path and decision points.
- Expected system response and timing.
- Alternative routes and cancellation.
- Failure modes and recovery.
- Completion evidence and next step.

A screen map is not a task model. Draw the transitions between states, including failure and interruption. For higher-risk tasks, use a state diagram or table before implementation.

## 2. Vocabulary and mental model

Label with the user's nouns, not the database's (a "workspace" is not a "tenant"); show current settings, active filters and previous choices instead of making people remember them; every action has a visible way back (cancel, undo, edit, retry). Card-sort or tree-test labels when the IA is new and the stakes justify it.

## 3. Feedback timing

Thresholds and the pending/skeleton/progress rules are in `../playbooks/interaction-contracts-and-motion.md` §6.2. No false precision: "about 2 minutes" only with a credible estimate; "73 %" only from real progress.

## 4. Error prevention and recovery

Think in three layers:

1. **Prevent:** constrain invalid input, clarify formats, use previews, and keep dangerous actions visually distinct.
2. **Contain:** avoid losing data; keep partial input and limit the scope of an error.
3. **Recover:** describe the issue in user language and provide retry, undo, edit, restore, or contact paths.

For destructive actions:

- Use confirmation when the consequence is substantial and cannot be undone.
- Prefer undo when the action is reversible and the recovery is safe.
- Name the object and consequence: “Delete workspace ‘Northwind’?” is more informative than “Are you sure?”
- Never use a confirmation dialog as a substitute for clear explanation.

## 5. Navigation

Navigation labels match page titles word for word; global navigation, local navigation, tabs, filters and actions each look different; breadcrumbs orient but never replace navigation; search appears when users know what they want or the space exceeds what a menu can show. Shareable state (filters, sort, page, selected item) lives in the URL.

## 6. Forms

One column; labels above fields (fastest to scan, survives long Arabic and French labels); fields sized to the expected input; optional fields marked "(optional)" when most are required, and the reverse; no preselected consent or paid options; examples for unfamiliar formats placed before the field; errors on blur or submit, never while typing; a failed submit keeps every value. Payment and booking show the final total, date and time zone, location, policies and the cancellation terms before commitment. Validation logic: `../../knowledge/domains/forms-validation/MODULE.md`.

## 7. Empty, loading, partial, offline, and error states

Every data-driven page needs a deliberate state plan:

- **Initial empty:** explain the purpose and the first action.
- **No results:** show why the query may return nothing and how to broaden it; preserve filters.
- **Loading:** use skeletons for known content shape, spinners for discrete actions, and stable layout space to reduce shift.
- **Partial:** label which information is available and which is still pending.
- **Stale:** show when the data was last refreshed if freshness matters.
- **Offline:** indicate what remains usable and whether edits are queued.
- **Error:** preserve context and provide an action.
- **Success:** show the result and what happens next.

Do not use a single generic empty-state card for every situation.

## 8. Data-heavy interfaces

- Start from the question: trend, comparison, ranking, distribution, relationship, composition, or exact lookup.
- Choose the simplest visualization that answers it accurately.
- Label axes, units, time windows, data source, and meaningful events.
- Do not truncate values where the distinction matters; provide full values on demand.
- Tables are preferable when exact comparisons and lookup are primary.
- Charts are preferable when pattern, distribution, or trend is primary.
- Add a textual or tabular alternative for people who cannot perceive the visual encoding.
- Never distort scale or omit context to make a result look better.

## 9. Trust and ethical interaction

Do not design deceptive patterns:

- No fake scarcity, fake countdowns, or fabricated activity.
- No preselected marketing consent or hidden paid add-ons.
- No guilt/shame copy to stop cancellation.
- No confusing opt-out, obstructive cancellation, or misleading button hierarchy.
- No hidden terms or surprise fees.
- No privacy claims beyond what the product actually does.
- No disguised ads or endorsements.

The interface should make material consequences understandable before the user acts.

## 10. Usability testing plan

For a meaningful flow, prepare a short task-based test:

- Recruit people who resemble the target audience where possible.
- Give a realistic task, not step-by-step instructions.
- Observe completion, wrong turns, hesitations, misunderstood labels, recovery, and confidence.
- Ask what they expected to happen, not whether they “like” the colors.
- Record task success, time on task when relevant, error rate, and qualitative observations.
- Prioritize fixes by frequency, severity, and number of users affected.

A teammate's approval is not a substitute for testing with intended users. If no users are available, label the review as an internal heuristic evaluation.


## 11. Authentication, privacy, and file handling

### Authentication

- Use correct autocomplete tokens (`username`, `current-password`, `new-password`, one-time-code) and support password managers and paste.
- Do not force password composition rules unless required by the identity system; explain the actual requirements.
- Make show/hide password available without moving focus or clearing the value.
- Avoid account-enumeration leaks in recovery flows; keep error behavior consistent where security requires it.
- Keep error copy actionable without exposing secrets or internal implementation details.

### Permissions and sensitive data

- Request permissions at the moment the user needs the capability, not as an unexplained first-run wall.
- Explain the purpose and practical consequence before requesting a sensitive permission.
- Ask for the least privilege required and let the user understand/revoke access where the platform allows.
- Avoid displaying sensitive values in screenshots, notifications, logs, or analytics events.
- Never promise encryption, privacy, or compliance unless the product architecture and policy substantiate the claim.

### File upload and import

- State accepted formats, limits, and any content requirements before selection.
- Display file name, size, and removal/cancel action; support retry after failure.
- Show upload and processing as distinct phases when their behavior differs.
- Preserve the user's context if one file fails in a batch.
- Do not claim that a file is safe, scanned, private, or permanently deleted unless the backend confirms it.
