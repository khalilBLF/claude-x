# Phone, IBAN, national ID, OTP and other sensitive inputs

> Read when: a form collects phone numbers, IBANs/RIBs, national ID or passport numbers, tax ids, dates of birth or one-time codes; deciding how to validate, normalise, store, look up and display them without keeping secrets in clear; inputs must accept Arabic-Indic digits. Algeria-specific phone rules and Arabic digit conversion live in `../arabic-rtl-i18n/text-search-input.md`; payment cards never go through your forms (`../payments-commerce/MODULE.md`). Verified: 2026-12-21.

## The pipeline for every identifier
1. **Collect** with the right input: `type="tel"` + `autocomplete="tel"` for phones; `type="text" inputmode="numeric"` for numeric ids and codes; `autocapitalize="characters" spellcheck="false"` for IBAN/passport; `dir="ltr"` in RTL pages.
2. **Normalise**: NFC, convert `٠-٩` and `۰-۹` to ASCII, strip spaces, dashes, dots, bidi marks (U+200E/U+200F/U+2066-U+2069), uppercase letters.
3. **Validate** format, length and checksum where an official one exists; do not invent checksums.
4. **Store** the canonical value: phones in E.164; IBAN electronic format; IDs encrypted.
5. **Display** formatted in groups inside an LTR isolate, masked after entry for secrets (`•••• 4821`).
6. **Never** log, put in URLs, send to analytics or error trackers, or echo in emails in full.

## Phones with libphonenumber-js 1.13
| Metadata | Size (package README) | `isValid()` means |
|---|---|---|
| default (`min`) | about 80 kB | length check only (behaves like `isPossible()`) |
| `libphonenumber-js/max` | about 145 kB | exact digit patterns per country and number type |
| `libphonenumber-js/mobile` | max-like, mobile only | non-mobile numbers may be invalid |
```ts
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';   // server: precise validation
export function toE164(raw: string, defaultCountry: 'DZ' | 'FR' | 'SA' = 'DZ') {
  const s = raw.replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x660))
               .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x6F0))
               .replace(/[\u200E\u200F\u2066-\u2069]/g, '');
  const p = parsePhoneNumberFromString(s, defaultCountry);
  if (!p?.isValid()) return null;
  return { e164: p.number, country: p.country, type: p.getType() };   // getType() needs max metadata
}
```
- Client: the default import is fine for instant length feedback; the server repeats with `/max`.
- Ask for the country (select with flag + dial code, default from locale) instead of guessing from the first digits.
- Verify ownership with an OTP before treating the number as the user's (SMS abuse: rate-limit sends per number, IP and account).
- Store E.164 plus country; display nationally for local users (`0550 12 34 56`), internationally otherwise.

## IBAN
- Electronic format: 2-letter country, 2 check digits, up to 30 alphanumerics, 15-34 characters total; check digits use ISO 7064 mod-97 (the number rearranged and converted must leave remainder 1).
- Zod 4.6 `z.iban()` checks the electronic format and mod-97 and rejects spaces and lowercase, but does not check per-country length or BBAN structure; add a country length table (ibantools 4.5 provides one) when the bank does not validate for you.
- Users paste printed format (`FR76 3000 6000 0112 3456 7890 189`): strip and uppercase before validation; display back in groups of 4.
- A valid checksum does not prove the account exists or belongs to the user; payouts need the provider's account verification or a micro-deposit/confirmation-of-payee step.
- Domestic bank details are not always IBANs (Algerian banks commonly hand out a RIB): ask the payout provider which format it accepts before enforcing `z.iban()` on that field.

## National IDs and passports
- Validate only the documented structure: digit count, allowed prefixes, and a checksum only when the issuing authority publishes it. Data-loss-prevention catalogues differ (Microsoft Purview treats the Saudi national ID as 10 digits with no checksum), so do not reject numbers on a community checksum you cannot cite.
- Ask only when a legal or business need exists (KYC, invoicing, government services) and say why next to the field.
- Store encrypted with a key from a KMS (envelope encryption, AES-256-GCM, key id stored with the row); keep a separate keyed hash (HMAC-SHA-256 with its own secret) for uniqueness checks and lookups; never a plain hash (ID spaces are small enough to brute-force).
- Display masked (last 4) after save; reveal only to roles that need it, with an audit log entry.
- Retention: delete or anonymise when the purpose ends; include in data export and erasure flows (`../privacy-compliance/MODULE.md`).

```ts
import { createHmac, createCipheriv, randomBytes } from 'node:crypto';
export function protectId(id: string, encKey: Buffer, macKey: Buffer) {
  const canonical = id.normalize('NFKC').replace(/\s|-/g, '').toUpperCase();
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', encKey, iv);
  const ct = Buffer.concat([c.update(canonical, 'utf8'), c.final()]);
  return { lookup: createHmac('sha256', macKey).update(canonical).digest('hex'),   // unique index
           blob: Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'), last4: canonical.slice(-4) };
}
```
Keys come from the KMS or secret manager at runtime, never from source; rotate the encryption key with re-encryption jobs, and the MAC key only with a full re-index.

## One-time codes (OTP)
- One input: `type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" maxlength="6"`; allow paste; strip spaces. Split boxes (one per digit) break paste, autofill and screen readers unless built very carefully: prefer one field styled with letter-spaced digits (Latin digits only).
- Web OTP API / SMS format `@your.domain #123456` enables autofill on Android Chrome; iOS suggests codes from SMS with `one-time-code`.
- Server: codes from a CSPRNG, single use, short expiry, attempt limits; compare in constant time (`../auth-identity/MODULE.md`).

## Dates of birth and other personal fields
- Three labelled fields (day, month, year) or one `type="date"`; `autocomplete="bday-day|bday-month|bday-year"`. Avoid date pickers that force scrolling decades.
- Validate age on the server with the user's date in their time zone; store the date only, not a timestamp.
- Names: accept Arabic, Latin with accents, apostrophes, hyphens and spaces; count length in graphemes; never "first/last name" as mandatory pairs for cultures without them (single name field plus optional "what should we call you").
- Addresses: free-text lines plus country-specific optional fields; for Algeria the wilaya and commune lists (`../../dz.md`).

## Sources
- libphonenumber-js 1.13.19 README (MIT): https://registry.npmjs.org/libphonenumber-js
- zod 4.6.7 package source and tests for `z.iban()` (MIT): https://registry.npmjs.org/zod
- ibantools 4.5.4 (MIT or MPL-2.0): https://registry.npmjs.org/ibantools
- https://learn.microsoft.com/sv-se/purview/sit-defn-saudi-arabia-national-id
- https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/
