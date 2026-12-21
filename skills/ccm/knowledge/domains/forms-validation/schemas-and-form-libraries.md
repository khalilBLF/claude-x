# Schemas and form libraries in depth

> Read when: writing Zod 4 or Valibot schemas for forms, cross-field or async validation, choosing between React Hook Form, TanStack Form and Conform, mapping server errors to fields, building wizards or dynamic field arrays, or validating forms in Vue, Svelte or Angular. Versions from the npm registry 2026-12-19. Verified: 2026-12-21.

## Standard Schema is the integration point
Zod 4.6, Valibot 1.6 and ArkType expose the Standard Schema interface (`@standard-schema/spec` 1.1), so form libraries accept them without adapters: TanStack Form takes a schema directly in `validators`, React Hook Form via `@hookform/resolvers/standard-schema`, tRPC/Hono/Next libraries likewise. Write the schema once in a module with no server-only imports, and import it from both sides.

## Zod 4 for forms
```ts
import * as z from 'zod';
const toAscii = (s: string) => s.replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x660))
                                .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x6F0));
export const Signup = z.object({
  email: z.email({ error: 'auth.email.invalid' }),
  password: z.string().min(12, { error: 'auth.password.min' }),
  confirm: z.string(),
  age: z.string().trim().min(1).transform(toAscii).pipe(z.coerce.number().int().min(16)),
  newsletter: z.stringbool().default(false),
  iban: z.string().transform(s => toAscii(s).replace(/\s+/g, '').toUpperCase()).pipe(z.iban()).optional(),
}).refine(d => d.password === d.confirm, { path: ['confirm'], error: 'auth.password.mismatch' });
```
- `error` replaces Zod 3's `message`; pass translation keys and translate at render time with the active locale (Arabic plurals for counts: see `../arabic-rtl-i18n/MODULE.md`), or configure `z.config(z.locales.ar())` for built-in messages.
- `z.flattenError(err).fieldErrors` for flat forms; `z.treeifyError(err)` for nested/array forms; `.flatten()`/`.format()` on the error are deprecated.
- `z.stringbool()` parses `"true"/"false"/"on"/"off"/"1"/"0"`; `z.coerce.boolean()` makes any non-empty string `true`.
- `z.coerce.number()` turns `""` into `0`: guard empties first (`z.string().trim().min(1).pipe(z.coerce.number())`).
- Built-in formats worth using: `z.email()`, `z.url()`, `z.e164()`, `z.iban()`, `z.uuid()`, `z.iso.date()`; `z.iban()` checks electronic format and the ISO 7064 mod-97 check digits, accepts uppercase without spaces only, and does not check per-country length.
- Cross-field: `.refine(fn, { path: ['field'] })` is skipped while the object has other issues, so "passwords do not match" appears only after everything else is fixed; pass a `when` predicate to run it earlier (only when the fields it reads are valid), or use `superRefine` with `ctx.issues.push` for several issues.
- Async rules (`.refine(async …)`) require `safeParseAsync`; keep them server-side (DB lookups) and debounce on the client.

## Valibot 1.6 for small bundles
```ts
import * as v from 'valibot';
export const Contact = v.pipe(
  v.object({ email: v.pipe(v.string(), v.trim(), v.email('contact.email')),
             phone: v.pipe(v.string(), v.trim(), v.minLength(9, 'contact.phone')) }),
);
const r = v.safeParse(Contact, data);
if (!r.success) return { errors: v.flatten(r.issues).nested };
```
Cross-field errors on a specific field: `v.forward(v.partialCheck([['password'], ['confirm']], i => i.password === i.confirm, 'mismatch'), ['confirm'])`. Pipes are tree-shaken per action, so a form that imports five actions ships only those.

## Choosing the form layer
| | Native + Server Action | React Hook Form 7.94 | TanStack Form 1.33 | Conform 1.21 |
|---|---|---|---|---|
| Works without JS | yes | no | no | yes (built on native forms) |
| Re-render model | none (uncontrolled) | uncontrolled refs | fine-grained subscriptions | uncontrolled |
| Field arrays / nested | manual names | `useFieldArray` | first-class, typed paths | `fields.items.getFieldList()` |
| Async field validation | server only | `validate` async + manual debounce | `onChangeAsync` + `onChangeAsyncDebounceMs` | server round trip |
| Server errors into fields | return state | `setError` | `onSubmitAsync` returns `{ fields }` | `lastResult` from `parseWithZod` |
| Pick when | simple CRUD in RSC apps | rich client forms, big ecosystem | complex typed forms, cross-framework | progressive enhancement with Zod/Valibot |

**TanStack Form essentials.** `useForm({ defaultValues, validators: { onChange: Schema }, onSubmit })`; `<form.Field name="email" validators={{ onBlur: z.email() }}>{f => …}</form.Field>`; read `f.state.meta.errors`, `isValid`, `errorMap.onChange`; block submit with `canSubmit`, `isSubmitting`; schema validation returns errors, not transformed values: parse again in `onSubmit` to get the output type.

**React Hook Form essentials.** `mode: 'onTouched'` (validate on first blur, then on change); `register('qty', { valueAsNumber: true })` for numbers; `Controller` only for non-native inputs; `shouldUnregister: false` (default) keeps values of hidden wizard steps; `reValidateMode: 'onChange'` default after submit; `setError('root.server', …)` for form-level errors.

**Conform essentials.** Server: `const submission = parseWithZod(formData, { schema })` from `@conform-to/zod/v4` (Zod 4) or `/v3`; return `submission.reply()` on failure. Client: `useForm({ lastResult, onValidate: ({ formData }) => parseWithZod(formData, { schema }), shouldValidate: 'onBlur' })`; spread `getInputProps(fields.email, { type: 'email' })` to get ids, `aria-invalid` and `aria-describedby` wired.

## Mapping errors to accessible UI
- Every field component accepts `error?: string`, renders `<p id={`${id}-error`}>` and sets `aria-invalid` + `aria-describedby` (append to any hint id: `aria-describedby="email-hint email-error"`).
- Server-only errors (email taken, stock changed) arrive in the same field map; form-level errors go in the summary.
- After submit: if 1 error, focus the field; if more, focus the summary (`tabIndex={-1}`), whose links jump to fields (`href="#email"`).
- Do not announce every keystroke validation; live announcements only for async results ("Username available").

## Wizards and dynamic forms
- One schema per step (`Full.pick({ ... })`) plus the full schema on final submit; the server validates the full object again.
- Step in the URL (`?step=2`) so Back works and refresh keeps position; draft saved server-side for long forms (insurance, onboarding), never secrets in `localStorage`.
- Conditional fields: `z.discriminatedUnion('type', [...])` models "company vs individual" cleanly; hidden branches are not validated or submitted.
- Repeating groups (passengers, items): stable keys (ids, not indexes) so errors and focus follow the right row; announce add/remove.

## Other frameworks
- **Angular 22**: Signal Forms are stable (see `../frontend/MODULE.md`); validators per field with schema adapters; keep server error mapping explicit.
- **SvelteKit**: form actions + `use:enhance` give progressive enhancement; `fail(400, { values, errors })` keeps values; superforms adds schema adapters for Zod/Valibot.
- **Vue/Nuxt**: VeeValidate with Standard Schema or Zod adapters; `useForm({ validationSchema })`; server routes still parse.

## Sources
- https://tanstack.com/form/latest/docs/framework/react/guides/validation
- https://react.dev/reference/react-dom/components/form
- npm registry packages read 2026-12-19 (zod 4.6.7 incl. its `z.iban()` source and tests, valibot 1.6.0, @hookform/resolvers, @conform-to/zod 1.21.5, @standard-schema/spec 1.1.0): https://registry.npmjs.org/
