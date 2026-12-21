# Barcodes, GS1 data and offline stock sync

> Read when: adding barcode or QR scanning, generating labels, parsing GS1-128/DataMatrix/QR with lot, expiry or serial, choosing internal codes, or syncing stock operations from offline POS terminals and handheld scanners.

## Identifiers
| Code | Digits | Typical carrier | Use |
|---|---|---|---|
| GTIN-13 (EAN-13) | 13 | EAN-13 | consumer units outside North America |
| GTIN-12 (UPC-A) | 12 | UPC-A | North America |
| GTIN-8 | 8 | EAN-8 | very small packs |
| GTIN-14 | 14 | ITF-14, GS1-128 | cases/cartons (indicator digit 1-8 + inner GTIN) |
| SSCC | 18 | GS1-128 AI (00) | one logistics unit (pallet, parcel) |
| GLN | 13 | AI (414) etc. | a location or party |
- Canonical storage: GTIN-14 as text (left-pad with zeros). Compare and index only the canonical form; keep the scanned raw string for audit.
- A GS1 company prefix shows which GS1 member organisation issued it (613 is GS1 Algeria), not where the product was made.
- Never invent GTINs for real retail products: they come from the brand owner's GS1 licence. For in-store items without one, use restricted circulation numbers (GTIN-13 starting with 2, or GTIN-12 starting with 0/2 per local rules): valid only inside your organisation; their internal structure (e.g. price or weight embedded) is defined by the local GS1 organisation, so make the decoder configurable.
- Check digit: mod 10 with weights 3,1,3,... from the right (excluding the check digit). Validate on every scan and import; reject with a clear message.

## GS1 element strings
Barcodes like GS1-128, GS1 DataMatrix and GS1 QR carry a string of Application Identifiers (AI) followed by data:
| AI | Meaning | Format |
|---|---|---|
| 00 | SSCC | 18 digits, fixed |
| 01 | GTIN | 14 digits, fixed |
| 02 | GTIN of contained trade items | 14 digits, fixed |
| 10 | batch/lot | up to 20 chars, variable |
| 11 | production date | YYMMDD |
| 13 | packaging date | YYMMDD |
| 15 | best before | YYMMDD |
| 17 | expiration date | YYMMDD |
| 21 | serial number | up to 20 chars, variable |
| 30 | variable count | up to 8 digits, variable |
| 310n | net weight in kg, n decimals | 6 digits, fixed |
| 37 | count of trade items in a logistic unit | up to 8 digits, variable |
| 400 | customer purchase order | up to 30 chars, variable |
- Fixed-length AIs need no separator. After a variable-length field, a separator is required unless it is the last field. In the symbol it is FNC1; scanners transmit it as the GS character (ASCII 29, `\x1d`).
- Predefined-length AI prefixes (00-04, 11-20, 31-36, 41 per the General Specifications table): load the official table or use a maintained library (Python `biip` 5.2.0, verified 2026-12) instead of hand-coding offsets.
- Human-readable text puts AIs in parentheses `(01)…(17)…(10)…`; the scanned data has no parentheses. Parsers that split on `(` work on printed labels only.
- Symbology identifiers tell you the format when the scanner is configured to send them: `]C1` GS1-128, `]e0` GS1 DataBar, `]d2` GS1 DataMatrix, `]Q3` GS1 QR. Enable them on scanners; they make parsing unambiguous.
- Dates: `YYMMDD`. Day `00` means the last day of that month (leap years included). For regulated healthcare products, day `00` is not allowed since 2025-01-01: reject or flag such scans in pharma flows. Century (General Specifications 7.12, as implemented by `biip` 5.2.0): let `diff = YY − (current year mod 100)`; `diff` 51..99 → previous century, −99..−50 → next century, otherwise the current century. So in 2026 `YY=76` is 2076 and `YY=77` is 1977; production dates (AI 11) from the 1990s still resolve correctly. Never `2000 + YY` in systems meant to last.
- Units in `310n`: `3102 001250` = 12.50 kg. Convert to integer grams immediately.

```ts
// minimal parser for common AIs; production code should load the full AI table
const FIXED: Record<string, number> = { '00': 18, '01': 14, '02': 14, '11': 6, '13': 6, '15': 6, '17': 6 };
const VAR: Record<string, number> = { '10': 20, '21': 20, '30': 8, '37': 8, '400': 30 };
export function parseGs1(raw: string) {
  let s = raw.replace(/^\](C1|d2|Q3|e0)/, ''), out: Record<string, string> = {};
  while (s.length) {
    const ai = ['400', '310'].find(p => s.startsWith(p)) ?? s.slice(0, 2);
    if (ai === '310') { out['310' + s[3]] = s.slice(4, 10); s = s.slice(10); continue; }
    if (FIXED[ai]) { out[ai] = s.slice(ai.length, ai.length + FIXED[ai]); s = s.slice(ai.length + FIXED[ai]); continue; }
    if (!VAR[ai]) throw new Error(`unknown AI at "${s.slice(0, 6)}"`);
    const end = s.indexOf('\x1d'); const val = s.slice(ai.length, end < 0 ? undefined : end);
    if (val.length > VAR[ai]) throw new Error(`AI ${ai} too long`);
    out[ai] = val; s = end < 0 ? '' : s.slice(end + 1);
  }
  return out;
}
export function gs1Century(yy: number, now = new Date()): number {      // GenSpecs 7.12
  const cy = now.getUTCFullYear(), c = cy - (cy % 100), diff = yy - (cy % 100);
  return diff >= 51 ? c - 100 : diff <= -50 ? c + 100 : c;
}
export function gs1Date(yymmdd: string, now = new Date()): Date {
  const yy = +yymmdd.slice(0, 2), y = gs1Century(yy, now) + yy, m = +yymmdd.slice(2, 4), d = +yymmdd.slice(4, 6);
  return d === 0 ? new Date(Date.UTC(y, m, 0)) : new Date(Date.UTC(y, m - 1, d)); // day 00 = last day of month m
}
```

## GS1 Digital Link (QR on packs)
- A URI that carries the same data: `https://<resolver>/01/<GTIN-14>/10/<lot>/21/<serial>?17=<YYMMDD>`; the GTIN is the primary key, lot and serial are path qualifiers, other AIs are query attributes. The host may be your own domain or a GS1 resolver.
- One QR can serve consumers (the URL opens a product page) and the POS/warehouse (parse the path). Parse path segments by AI, validate the GTIN check digit, and never fetch the URL server-side from a scan (SSRF); you already have the data in the string.
- Retail is moving to 2D codes at the till: GS1 US's "Sunrise 2027" initiative targets POS systems able to scan 2D barcodes by the end of 2027, with the UPC printed beside the 2D code until retailer readiness reaches roughly 90-95% ("a sunrise, not a sunset"). New POS code should accept GTIN from EAN/UPC, GS1 DataMatrix, GS1 QR and Digital Link URIs through one normalizing function, and dedupe when a pack carries both.

## Scanner input in apps
- Keyboard-wedge scanners type the code and usually press Enter. In web apps: a dedicated scan input, `preventDefault` on Enter, and a burst detector (keys < ~30-50 ms apart, ≥ 6 chars) when scanning anywhere on the page. Configure the scanner suffix and the GS character mapping; test with real labels.
- Camera scanning: the `BarcodeDetector` Web API where supported, else a ZXing-based library; request the rear camera, constrain resolution (≥ 720p for DataMatrix), and debounce duplicates (same code within ~1.5 s = one scan unless the user confirms a quantity).
- Feedback: distinct sounds/vibration for success, unknown code, wrong lot/expired lot; pickers do not look at the screen.
- Quantity by scan: scanning a carton GTIN adds its UoM factor; show the base-unit total.

## Labels
- Print with a template engine for the printer language (ZPL for Zebra, or PDF for office printers); barcodes must meet quiet zones and minimum X-dimension for the scanner distance; print human-readable text with AIs in parentheses.
- Lot labels at receiving: GTIN + (10) lot + (17) expiry in a GS1-128 or DataMatrix; this turns every later scan into a lot-accurate move.

## Offline stock sync (POS terminals and handhelds)
Money-side offline rules (sale ledger, receipts, card-offline) live in `payments-commerce` → `pos-offline.md`; mobile outbox mechanics in `mobile`. Stock-specific rules:
1. Devices emit operations, never quantities: `sale`, `return`, `receive`, `transfer_dispatch`, `transfer_receive`, `adjust`, `count`. Each has a device-generated `client_id` (UUIDv7) and a device sequence number; the server applies it through the idempotent move function.
2. Device display stock = last synced level − local unsynced outbound + local unsynced inbound, with "as of" age shown. Do not block a sale on stale numbers; flag it.
3. Conflict policy per operation:
| Operation | Conflict | Server behaviour |
|---|---|---|
| Sale | stock already 0 on server | accept, go negative, open reconciliation task |
| Receive against PO line | another device received the same line | accept up to ordered + tolerance; beyond → review queue (likely double scan) |
| Transfer receive | dispatch not yet synced | park until dispatch arrives (ordering by dependency, not time) |
| Count | moves happened on server after the device's watermark | expected = level at the device's watermark + that device's own later moves; adjustment computed server-side |
| Adjust | lot unknown on server (created offline) | create lot from the operation's GS1 data; flag for QC |
| Catalog edit on device | changed on server too | server wins for price/tax; device edits allowed only for local fields, field-level with version check |
4. Watermark: each sync response returns the highest server move sequence the device has seen; count events carry it. This is what makes offline counts correct.
5. Lots and serials scanned offline are validated again on the server (check digit, expiry, recall status); a sale of a recalled lot made offline raises an alert with the customer reference.
6. Never let a device delete or edit synced operations; corrections are new operations referencing the original `client_id`.

## Tests worth writing
| Test | Expectation |
|---|---|
| `gtinValid('4006381333931')` / last digit changed | true / false |
| `parseGs1(']d2' + '0109506000134352' + '17271231' + '10ABC12' + '\x1d' + '2198765')` | 01, 17, 10=ABC12, 21=98765 |
| `gs1Date('270200')` | 2027-02-28 |
| `gs1Century(77, new Date('2026-06-01'))` / `gs1Century(76, …)` | 1900 / 2000 |
| Healthcare flow with `17` day `00` | rejected |
| Digital Link URI with `/10/` and `?17=` | same fields as the DataMatrix |
| Offline count with server moves after watermark | adjustment ignores them |
| Same receive operation synced twice | one move |
