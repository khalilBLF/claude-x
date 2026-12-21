# Invoices, credit notes and tax (with Algeria TVA facts)

> Read when: generating invoices or receipts with tax, numbering them, issuing credit notes or refunds on invoices, computing tax-inclusive/exclusive prices, SaaS proration, or building for Algerian businesses (TVA, G50, IFU, mandatory invoice mentions).

Tax law is a fact base that changes yearly. Code holds rates and rules as dated configuration; an accountant confirms them. Nothing here is tax advice.

## Invoice lifecycle
```
draft ──issue──> issued ──settle──> paid
  │                │  └─ partial settlements (allocation rows)
  └─ delete ok     └─ credit_note (full or partial) ──> cancelled / reduced
```
- Draft: editable, no legal number, no ledger entry.
- Issue (one transaction): lock counter, assign number, freeze lines (name, unit price, qty, discount, tax code, rate, base, tax), render the PDF from frozen data, post `receivable +gross | revenue -net | tax_collected -tax`.
- After issue the row and its lines are immutable. Changes: a credit note (own number series, references invoice number and date) and, if needed, a new invoice.
- Store the rendered PDF hash and the template version; regenerated PDFs must match byte content of the data, not today's template.

## Numbering
```sql
CREATE TABLE invoice_counters (
  entity_id bigint, series text, fiscal_year int, next_no int NOT NULL,
  PRIMARY KEY (entity_id, series, fiscal_year));
-- inside the issue transaction
UPDATE invoice_counters SET next_no = next_no + 1
 WHERE entity_id = $1 AND series = $2 AND fiscal_year = $3
RETURNING next_no - 1 AS no;          -- row lock held until commit: gapless, no duplicates
```
- Format `F-2026-000041`; credit notes `AV-2026-000007` (or the series your accountant uses).
- Fiscal year comes from the issue date in the entity's zone, not UTC: an invoice issued 00:30 on 1 January in Algiers is next year's series.
- Offline POS receipts keep device numbers; legal invoices get server numbers at sync (see `payments-commerce` → `pos-offline.md`).
- A cancelled invoice keeps its number and shows its cancellation; never reuse.

## Tax math that survives audits
1. Decide price basis per catalog: tax-exclusive (B2B norm) or tax-inclusive (B2C shelves). Store which on every line.
2. Exclusive: `tax = round(net x rate)`. Inclusive: `net = round(gross / (1 + rate))`, `tax = gross - net` (derive the second from the first so they always add up).
3. Rounding mode comes from the jurisdiction (commonly half-up, ties away from zero, on tax amounts); store it in config next to the level. Rounding level: per line or per rate on the document total. Per-rate totals give fewer surprises (`sum(lines)` then tax once per rate); per-line is needed when each line is shown with its own tax. Pick one, write it in config, test it.
4. Rate selection: `tax_rates(code, rate, valid_from, valid_to)`; the invoice date chooses, and the chosen rate is copied onto the line.
5. Discounts: document-level discounts are allocated to lines in proportion to net (largest-remainder allocation) before tax, so each rate's base is correct.
6. Credit notes reverse at the original lines' rates and bases; partial credit notes allocate the credited amount across the original rate bases proportionally.
7. Show tax per rate on the document (base, rate, tax) and the totals HT, TVA, TTC.

```ts
// per-rate document rounding, integers only; mode from config (half-up shown, half-even for FX residues)
const halfUp = (n: bigint, d: bigint) => (2n * (n % d) >= d ? n / d + 1n : n / d);   // n, d > 0
const halfEven = (n: bigint, d: bigint) => { const q = n / d, r = n % d, twice = 2n * r;
  return twice > d || (twice === d && q % 2n === 1n) ? q + 1n : q; };
const roundBy = { half_up: halfUp, half_even: halfEven } as const;
export function taxByRate(lines: { netMinor: bigint; ratePpm: bigint }[], mode: keyof typeof roundBy = 'half_up') {
  const base = new Map<bigint, bigint>();                                        // 19% = 190_000 ppm
  for (const l of lines) base.set(l.ratePpm, (base.get(l.ratePpm) ?? 0n) + l.netMinor);
  return [...base].map(([ratePpm, b]) => ({ ratePpm, base: b, tax: roundBy[mode](b * ratePpm, 1_000_000n) }));
}
```
(Positive amounts; credit notes compute on positive bases and post negatives.)

## SaaS specifics
- Prepaid annual plan: invoice and receivable at the start, revenue recognized monthly from `deferred_revenue` (one scheduled entry per month, idempotency key `rev:<sub>:<yyyy-mm>`).
- Upgrade mid-period: credit note for the unused part of the old plan + invoice for the new plan pro rata; never mutate the first invoice. If the provider (Stripe Billing) produces proration invoices, mirror them as documents, do not recompute.
- Usage billing: rate usage into an invoice at period close from a frozen usage snapshot; late usage goes to the next invoice with its original period stated.
- Refunds: refund ≤ amount settled on that invoice; post `revenue/tax reversal` through a credit note, and `cash/psp_clearing` through the refund settlement.

## Algeria: facts for configuration (checked 2026-12-21)
Sources are secondary (Upgrowth guide, Deloitte summary of Finance Law 2026, a legal-doctrine article). Not verified on mfdgi.gov.dz or the Journal officiel in this task: confirm with the client's accountant before go-live.
| Topic | Fact as reported | Engineering consequence |
|---|---|---|
| Normal TVA rate | 19% (art. 21 CTCA) | `tax_rates('TVA19', 0.19, ...)` |
| Reduced rate | 9% (art. 23 CTCA), listed goods/services only; Finance Law 2026 (Loi 25-17) extends it to some services (e.g. bus passenger transport, vocational training) | rate chosen per product tax code, not per shop |
| Zero rate | reported as not existing; exports exempt with deduction rights | model `EXEMPT_EXPORT` as exempt code with 0 tax, separate from "out of scope" |
| Exemptions | listed products (e.g. bread, milk, listed medicines, art. 9) | `EXEMPT` code; still printed on the invoice line |
| Filing | declaration n° 50 (G50), monthly (quarterly for some taxpayers), due by the 20th of the following month; return required even at zero turnover. Online filing via Jibayatic is mandatory from 2026-01-01 for the real and simplified-real regimes (LF 2026, reported by TSA 2026-01-21); optional for IFU | monthly tax report per rate from postings to `tva_collected`/`tva_deductible`; close period before the 20th; export figures in the G50 boxes' layout for manual entry |
| Late payment | 10% + 3% per month, capped at 25% (art. 402-2 CIDTA) | alert on unfiled periods |
| IFU (flat-rate regime) | outside TVA scope; must not show TVA on invoices (fine reported at 25,000 DA) | entity flag `vat_regime: 'real'|'simplified'|'ifu'`; IFU → no tax lines at all |
| Cash payment | invoice paid in cash above 1,000,000 DA TTC gives the buyer no deduction right (art. 30 CTCA) | store payment method on settlements; warn B2B users at checkout |
| Invoice decree | Décret exécutif n° 05-468 of 10 Dec 2005: invoice, transfer voucher, delivery note, summary invoice | numbering "uninterrupted and chronological", cancelled invoices marked as cancelled |
| Seller mentions | commercial register number, statistical identification number, payment method and date, invoice date and serial number, unit and total HT, total TTC in figures and words, nature and rate of taxes, signature and stamp | template fields; amount in words in Arabic/French |
| Buyer mentions | name/legal form, activity, address, RC and statistical id (business); name and address (consumer) | buyer master data required before issuing B2B invoices |
| Tax id | VAT deduction needs supplier and client NIF and detailed TVA (Upgrowth) | store NIF for both parties; validate presence, not format, unless the accountant gives the format |
| E-invoicing | the decree allows electronic issue/transmission by derogation under a joint ministerial order; no general mandate confirmed here | keep PDF + structured JSON; do not promise "e-facture compliance" |
Unverified (do not hard-code; make them config with an accountant's sign-off): droit de timbre on cash settlements and its rate/thresholds, whether "article d'imposition" must appear, rounding rule for TVA on invoices, amount-in-words wording.

DZD: ISO exponent 2, but centimes are not used in practice; `../../dz.md` stores whole dinars. Choose one for the ledger (minor units with exponent 2 is safer for interoperability; display without decimals) and convert at the edges.

## Other markets (verified 2026-12-21)
- France: from 2026-09-01 every company must be able to receive e-invoices and large/mid-size companies must issue them and e-report transaction and payment data; SMEs and micro-enterprises issue from 2027-09-01 (impots.gouv.fr). Exchange goes through an approved platform (plateforme agréée). New mentions from 2026-09-01: client SIREN, operation category (goods, services, or both), VAT-on-debits option where chosen, delivery address when it differs (economie.gouv.fr). B2C and international sales fall under e-reporting, not e-invoicing.
- EU ViDA (adopted 2025-03-11): member states may impose domestic e-invoicing; digital reporting for cross-border B2B starts 2030-07-01.
- Engineering consequence everywhere: the structured invoice (EN 16931-style header, lines, tax breakdown) is the legal record and the PDF is a rendering; keep the platform's status lifecycle (submitted, rejected, accepted, paid) on the invoice, and never "fix" a rejected e-invoice in place: issue a credit note and a new invoice.
- Before coding any market: the official schema (UBL/CII/national XML), clearance vs reporting model, signature rules and archive duration, from the tax authority's own site.
- Currency exponents differ: TND has 3 decimals (millimes), XOF 0; take the exponent from an ISO 4217 table, never `/100`.

## Tests worth writing
| Test | Expectation |
|---|---|
| Inclusive price 1190 at 19% | net 1000, tax 190, sum exact |
| Ten lines at 9% and 19% | per-rate bases add up to HT; HT + TVA = TTC |
| Discount 10% on mixed rates | allocation exact to the minor unit; per-rate base reduced proportionally |
| Partial credit note 30% | tax reversed per original rate; totals never exceed original |
| Rate change mid-year | invoice dated before change uses old rate on reprint |
| IFU entity | no tax lines, template hides TVA |
| Issue at 23:59:59 31 Dec Algiers time from a UTC server | old fiscal year series |
| 50 concurrent issues | numbers contiguous |
