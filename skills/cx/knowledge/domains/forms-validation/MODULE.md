# Forms and validation

> Load when: building or fixing forms: sign-up, checkout, settings, multi-step wizards, search filters; Zod 4 / Valibot / ArkType / Standard Schema, React Hook Form, TanStack Form, Conform, Formik, VeeValidate, Angular Signal/Reactive Forms, SvelteKit form actions/superforms, React 19 `useActionState`, Server Actions; error messages and error summaries; phone, IBAN, national-ID, OTP and Arabic-digit inputs; file uploads and presigned URLs; double submit. Skip when: API request validation with no UI (`../api-design/MODULE.md`, `../backend/MODULE.md`), payment card fields (`../payments-commerce/MODULE.md`), sign-in flows (`../auth-identity/MODULE.md`). Pairs with: `../accessibility-a11y/MODULE.md`, `../arabic-rtl-i18n/MODULE.md`, `../frontend/MODULE.md`, `../privacy-compliance/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Form stack: native `<form>` + actions, React Hook Form, TanStack Form, Conform, Formik 2.4 (slow-moving, controlled re-renders: not for new code), framework-native (Angular Signal Forms, SvelteKit actions). One per app.
2. Schema: `grep -rnE "from ['\"](zod|valibot|yup|arktype|joi)" src`; is the same schema imported by client and server? Zod 3 vs 4 (`zod/v4` paths, `z.email()`).
3. Server side: every action/route that receives the form parses input with the schema before use; look for `formData.get(` used raw.
4. Error UX: where errors render, `aria-invalid`/`aria-describedby`, error summary, focus after failed submit, values kept after server error.
5. Sensitive identifiers: phone, IBAN, national ID, date of birth: how they are normalised, stored, logged and displayed.
6. Uploads: through the app server or direct to storage; size limits at proxy, framework (Next Server Actions default 1 MB body) and storage; type checks.

## Defaults
| Choice | Default (verified 2026-12) | Deviate when |
|---|---|---|
| Schema | Zod 4.6 shared by client and server | bundle-critical widgets: Valibot 1.6 (modular); both implement Standard Schema 1.1 |
| React + server | native `<form action>` + Server Action/Function + `useActionState`, schema parsed on the server | rich client-only interactions: add a form library |
| Client form library | React Hook Form 7.94 + `@hookform/resolvers` 7 (`/standard-schema` or `/zod`; needs RHF >= 7.55); RHF 8 is beta only | deeply typed nested/array forms with field-level async rules: TanStack Form 1.33 (Standard Schema passed directly); progressive enhancement with server errors: Conform 1.21 (`@conform-to/zod/v4`) |
| When to validate | on submit; then on blur for touched fields; after a field shows an error, re-check it on input | instant-format fields (card, phone): format on input, validate on blur |
| Error display | inline text under the field + `aria-invalid` + `aria-describedby`; summary with links at top on submit; focus summary (multi-error) or the single invalid field | single-field forms: inline only |
| Input semantics | correct `type`, `inputmode`, `autocomplete` token, `enterkeyhint`; `dir="ltr"` for phone/email/IBAN/code in RTL | — |
| Numeric codes (OTP, PIN, ZIP, phone, card) | `type="text" inputmode="numeric" autocomplete="one-time-code"` etc. | true quantities with steppers: `type="number"` |
| Phone | libphonenumber-js 1.13 with `/max` metadata on the server (default `min` metadata only checks length), store E.164 | DZ-only quick check: `../arabic-rtl-i18n/text-search-input.md` |
| IBAN | strip spaces, uppercase, then `z.iban()` (mod-97, electronic format) + country length table | — |
| Uploads | presigned direct-to-storage with size and type conditions, server-side content sniffing after upload | small avatars under the body limit: through the action |

## Rules
1. The server validates every field with the schema, whatever the client did; client validation is UX only.
2. One schema per form, imported by both sides; derive types from it (`z.infer`/`v.InferOutput`), never hand-write a parallel TS type.
3. Normalise before validating: trim, NFC, convert Arabic-Indic/Persian digits to ASCII, strip spaces/dashes from phone/IBAN, uppercase IBAN/BIC. Validate the canonical value and store that.
4. Return errors as data keyed by field path (`{ fieldErrors, formErrors }`), never throw for user mistakes; keep submitted values (React resets uncontrolled fields after an action, including one that returns a validation error).
5. Every error message says what to do in the user's language with the field name ("Enter a phone number that starts with 05, 06 or 07"), never "Invalid input".
6. Errors are perceivable without colour: icon or text prefix, `aria-invalid="true"`, linked by `aria-describedby`; on submit move focus to the error summary or the only invalid field.
7. Never block paste, autofill or password managers; use the right `autocomplete` tokens (WCAG 1.3.5 and 3.3.8).
8. Do not ask twice for what the user already entered in the same flow (WCAG 3.3.7); prefill from earlier steps.
9. Prevent duplicate submits: disable or mark the submit pending and send an idempotency key for creating actions.
10. Labels are visible `<label for>` text; placeholders show examples, never the label. Group radios/checkboxes in `fieldset` + `legend`.
11. Identifiers (national ID, IBAN, passport) are validated, masked in UI after entry, never logged, never put in URLs, and stored encrypted (plus a keyed hash when you must look them up).
12. Uploads are untrusted: enforce size before reading the body, check magic bytes not the client MIME/extension, store under random keys, re-encode images, serve from a separate origin or with `Content-Disposition: attachment`.

**Expert moves.**
- "Reward early, punish late": mark a field valid as soon as it becomes valid, but show a new error only on blur or submit.
- Keep server errors and client errors in the same shape so one renderer handles both; Conform and TanStack Form `onSubmitAsync` returning `{ fields }` give this for free.
- Use `z.stringbool()` for checkbox/query/env strings (accepts true/1/yes/on/y/enabled and their opposites, case-insensitive) and `z.coerce.number()` only after rejecting empty strings: `z.coerce.boolean()` turns `"false"` into `true`, `Number("")` is `0`. An unchecked checkbox is absent from FormData: `z.stringbool().default(false)`.
- Server Actions are dispatched one at a time per client: never use them for reads or search-as-you-type (use a route handler or a query); keep each action short.
- Validate async uniqueness (username, email) with a 300-500 ms debounce, an `AbortController` per request, and the server re-checking under a unique constraint.
- Use `:user-invalid` (widely available 2026-05) and `field-sizing: content` (Baseline 2026-06) instead of JS "touched" flags and auto-grow scripts.
- On iOS, inputs with font-size under 16px zoom the page on focus: set 16px instead of disabling zoom.
- Multi-step wizards: validate each step with `schema.pick()`/a step schema, persist drafts server-side or in `sessionStorage` (never secrets), and keep the browser Back button working (step in the URL).
- Test forms with JavaScript disabled once: a server-action form that still works is also resilient to hydration delays on slow phones.

## Patterns
**Server Action with value preservation (React 19, Zod 4)**
```ts
'use server';
const Schema = z.object({ name: z.string().trim().min(2), phone: z.string().trim(), terms: z.stringbool() });
export async function save(_: State, fd: FormData): Promise<State> {
  const raw = Object.fromEntries(fd);
  const r = Schema.safeParse(raw);
  if (!r.success) return { values: raw, errors: z.flattenError(r.error).fieldErrors };
  const user = await requireUser();                       // auth inside the action
  await db.profile.update({ where: { userId: user.id }, data: r.data });
  return { values: {}, errors: {}, ok: true };
}
```
```tsx
const [state, action, pending] = useActionState(save, { values: {}, errors: {} });
<form action={action} noValidate>
  <label htmlFor="name">{t('name')}</label>
  <input id="name" name="name" defaultValue={state.values.name ?? ''} aria-invalid={!!state.errors.name}
         aria-describedby={state.errors.name ? 'name-err' : undefined} autoComplete="name" />
  {state.errors.name && <p id="name-err">{state.errors.name[0]}</p>}
  <button disabled={pending}>{pending ? t('saving') : t('save')}</button>
</form>
```

**React Hook Form + Standard Schema**
```tsx
import { standardSchemaResolver } from '@hookform/resolvers/standard-schema';
const { register, handleSubmit, setError, formState: { errors, isSubmitting } } =
  useForm({ resolver: standardSchemaResolver(Schema), mode: 'onTouched' });
<input type="text" inputMode="numeric" {...register('qty', { valueAsNumber: true })} />
```
Map server errors back with `setError(path, { message })` and `setFocus` on the first.

**Error summary (after failed submit)**
```tsx
<div role="alert" tabIndex={-1} ref={summaryRef}>
  <h2>{t('fixErrors', { count })}</h2>
  <ul>{entries.map(([f, m]) => <li key={f}><a href={`#${f}`}>{m}</a></li>)}</ul>
</div>
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| All fields empty after a server error | React resets uncontrolled forms after actions | return submitted values; `defaultValue` from state |
| Unchecked box saved as `true` | `z.coerce.boolean()` on `"false"`/`"off"` | `z.stringbool()` or checkbox presence |
| Number field fails `z.number()` | inputs always give strings | `valueAsNumber`, `z.coerce.number()` with empty check |
| Phone `0550…` stored as `550…` | `type="number"` drops leading zero | `type="tel"`, string schema, E.164 |
| Arabic user's digits rejected | `٠٥٥٠` not converted before regex | normalise digits first |
| IBAN rejected when pasted | spaces/lowercase from bank statement | strip and uppercase before `z.iban()` |
| Screen reader hears nothing on submit | errors rendered as red text only | summary with `role="alert"`, `aria-describedby`, focus |
| Duplicate orders | double click, retry on slow network | pending state + idempotency key |
| 413 / "Body exceeded 1 MB limit" | upload through Server Action (limit counts multipart overhead too) | presigned direct upload, or `experimental.serverActions.bodySizeLimit` with 10-20 KB headroom |
| Checkout/sign-up autofill does nothing | `<form autocomplete="off">` or missing field tokens | remove it; `autocomplete` token per field |
| XSS from uploaded "image" | SVG/HTML accepted by MIME header | magic-byte check, re-encode, separate origin |
| Values lost on Back in wizard | step state only in memory | step in URL + draft persistence |
| Validation passes client, fails server with odd message | different schema versions or transforms | shared schema module; same Zod major |

## Security
- Mass assignment and tenant checks: parse to an explicit object; never spread `Object.fromEntries(fd)` into a DB write (`../backend/MODULE.md`).
- Server Actions are public POST endpoints: auth and authorization inside each. Next's `Origin` vs host check is CSRF defence only: requests without an `Origin` header (curl, scripts) skip it. Behind a proxy that rewrites the host, list the public host in `experimental.serverActions.allowedOrigins` (`*` = one label, `**` = many); never disable.
- Mass assignment: `data: Object.fromEntries(fd)` lets users set `role`/`tenantId`; write only parsed fields (probe `formdata-mass-assignment`).
- Bot defence: rate-limit per IP/account, honeypot field, accessible challenge (Turnstile-class) only on abuse; no puzzle-only CAPTCHA (WCAG 3.3.8).
- Identifiers: AES-GCM at rest via KMS-managed keys, HMAC-SHA-256 with a separate key for equality lookups, display last 4 only; exclude from logs, analytics, error trackers and URLs (`../privacy-compliance/MODULE.md`).
- Uploads: allowlist types by content, cap size and count, strip metadata (EXIF GPS), scan when files are shared with other users, never use the client filename in a path.

## Performance
- Uncontrolled inputs (RHF, native forms) avoid re-rendering the whole form per keystroke; with controlled inputs isolate each field component.
- Lazy-load heavy schema parts (country metadata, libphonenumber `max` = about 145 KB) on the server or on demand; validate phones on blur, not per key.
- Debounce async checks and cancel stale requests; show pending state on the field.
- Long selects (countries, wilayas, banks): native `<select>` up to a few hundred options; beyond that a virtualised combobox.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Schema tests | table tests per field: valid, invalid, Arabic digits, spaces, empty, max length | PASS/FAIL |
| Server rejects tampering | `curl -X POST` the action/route with missing/extra/oversized fields | 4xx with field errors, no write |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain forms-validation` | fix or justify |
| Keyboard + SR | Playwright: submit empty with Enter, expect focus on summary, `aria-invalid` set | PASS/FAIL |
| Axe in error state | axe scan after failed submit (`../accessibility-a11y/testing-and-compliance.md`) | PASS/FAIL |
| No-JS path | Playwright context `javaScriptEnabled: false`, submit form | works or documented as JS-only |
| Uploads | oversized file, renamed `.svg` as `.png`, zero-byte file | rejected with clear messages |
| Flow | `node "${CLAUDE_SKILL_DIR}/kit/flow.mjs"` for the form feature | PASS/FAIL |

## Review checklist
- [ ] Shared schema, parsed on the server before any use.
- [ ] Values preserved after server errors; errors keyed by field.
- [ ] Labels, `fieldset`/`legend`, `autocomplete`, `inputmode`, LTR fields in RTL.
- [ ] Errors linked, announced, focus moved; messages actionable and translated.
- [ ] Inputs normalised (digits, spaces, case) before validation and storage.
- [ ] No `type="number"` for codes/phones; no paste blocking.
- [ ] Pending state and idempotency on create actions.
- [ ] Identifiers masked, encrypted, never logged; uploads size/type checked by content.

## Go deeper
- `schemas-and-form-libraries.md`: open for Zod 4 / Valibot / Standard Schema idioms, cross-field and async rules, React Hook Form, TanStack Form, Conform and Server Actions error mapping, wizards, Angular/Svelte/Vue notes.
- `identifiers-and-sensitive-inputs.md`: open for phone (libphonenumber-js metadata choices), IBAN, national IDs, OTP fields, dates of birth, masking, encryption and keyed-hash lookup without storing secrets in clear.
- `file-uploads.md`: open for presigned uploads (S3/R2/GCS), limits per layer, content sniffing, image re-encoding, resumable uploads, progress, accessible drop zones.

## Sources
- https://react.dev/reference/react-dom/components/form
- https://nextjs.org/docs/app/api-reference/config/next-config-js/serverActions
- https://tanstack.com/form/latest/docs/framework/react/guides/validation
- https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/
- https://zod.dev/api
- npm packages re-read 2026-12-21 (zod 4.6.7, @hookform/resolvers 7.0.24, valibot 1.6.0, react-hook-form 7.94.0, @tanstack/react-form 1.33.6, @conform-to/react 1.21.5, libphonenumber-js 1.13.19): https://registry.npmjs.org/
- web-features 3.51.0 Baseline data (Apache-2.0): https://registry.npmjs.org/web-features/
