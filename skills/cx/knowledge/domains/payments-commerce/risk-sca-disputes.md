# Declines, retries, SCA/3DS, fraud monitoring and disputes

> Read when: authorization rate is low, renewals fail, a payment needs 3DS/SCA, card testing hits checkout, early fraud warnings or disputes arrive, the account nears a card-network monitoring program, or you design dunning/retry logic. Webhook mechanics live in `webhooks-idempotency.md`, Stripe object basics in `stripe.md`, ledger effects of chargebacks in domain `accounting-ledgers`. Verified: 2026-12-21 (Stripe 3DS and disputes docs, VAMP and Mastercard program pages, acquirer retry guides, PSR agreed text).

## Declines: classify before you retry
| Class | Typical signals | Action |
|---|---|---|
| Needs the customer (soft, authentication) | Stripe decline code `authentication_required`; PaymentIntent `requires_action` | Bring the customer on-session (email/push link to a page that confirms the same PaymentIntent); never blind-retry off-session |
| Temporary (soft) | `insufficient_funds`, `processing_error`, `try_again_later`, issuer unavailable | Retry on a schedule (days, aligned with paydays), stop at your cap |
| Hard / "do not retry" | `lost_card`, `stolen_card`, `pickup_card`, `invalid_account`, `expired_card`; Visa "do not reattempt" category; Mastercard Merchant Advice Code 03 or 21 | Never retry the same card; ask for a new payment method; for lost/stolen, treat as a fraud signal |
| Ambiguous | `do_not_honor`, `generic_decline` | At most a couple of spaced retries, then ask for another method |
Network reattempt rules (PayPal's acquirer guide and Chargebacks911, checked 2026-12-21):
| Network | Never retry | Soft-decline cap | Fee past the cap |
|---|---|---|---|
| Visa | Category 1 codes `04 07 12 14 15 41 43 46 57 R0 R1 R3` (code 14's category varies by acquirer) | 20 per 30 days per credential (Categories 2-4, e.g. `51`, `05`, `54`) | USD 0.10 domestic, 0.25 cross-border per attempt (cross-border raised April 2026); acquirers may add more |
| Mastercard | CNP codes `04 14 15 41 43 54`; MAC 03/21 | 10 per 24 h and 35 per 30 days per PAN, merchant and amount | about USD 0.50 / EUR 0.55 per attempt; MAC 03/21 re-declined within 30 days is billed separately |
Visa counts token and PAN attempts separately. Keep your own cap far below (say 4 attempts over 2-3 weeks for a renewal) and persist the count per card+amount so restarts and parallel workers cannot pass it.

Retry engineering:
- One retry scheduler owns all attempts (provider smart retries *or* yours, never both).
- Store `decline_code`, network advice code and attempt number on each `payment_attempts` row; the retry decision reads the latest row, not the subscription status.
- Same idempotency key only for the *same* attempt (a network timeout); a new attempt gets a new key, or the provider returns the old failure.

## SCA (EEA/UK) and 3DS in practice
- **Customer-initiated (CIT)** payments in scope of SCA need authentication unless an exemption applies. **Merchant-initiated (MIT)** payments (renewals, usage charges, no-show fees) are out of scope *if* the mandate was set up with an authenticated CIT: save the card with `setup_future_usage: 'off_session'` on the first payment or a SetupIntent, then charge with `off_session: true`.
- PSD2 RTS exemptions (requested by the acquirer, issuer may refuse with a soft decline): low value up to EUR 30 (issuer counters cap at 5 consecutive or EUR 100 cumulative); transaction risk analysis up to EUR 100 / 250 / 500 when the acquirer's fraud rate is at most 0.13% / 0.06% / 0.01%. An exemption you request generally keeps fraud liability on your side; 3DS authentication is what can shift it.
- Let the provider decide 3DS dynamically (Stripe Radar requests it by risk and regulation). Force it only from your own fraud engine: `payment_method_options.card.request_three_d_secure: 'any'` (prefers frictionless) or `'challenge'`. You cannot turn 3DS off via the API.
- 3DS UI: never put the `sandbox` attribute on the 3DS iframe (issuer pages break); allow `https://js.stripe.com` and `https://hooks.stripe.com` in CSP `frame-src`; native SDK challenge timeouts must be at least 5 minutes.
- Read the outcome from the charge (`payment_method_details.card.three_d_secure.result`, `authentication_flow`, ECI). Stripe states liability shift is expected for authenticated payments with eligible fraud disputes but never guaranteed: do not promise it in code comments, UI or support macros.
- Wallets (Apple Pay, Google Pay) carry cryptograms that often satisfy SCA without a challenge: offer them first on mobile web.
- EU Payment Services Regulation (PSR, replaces the PSD2 conduct rules): text agreed, not yet in the Official Journal when checked in December 2026; it applies 21 months after entry into force, so the PSD2 RTS above still govern. Agreed-text changes that touch merchants (article numbers may move): MITs are out of SCA only when the mandate was set up with SCA through a remote channel; exemptions stay optional for the issuer; a payee's PSP that applies an exemption is liable to the payer's PSP for the loss, and a payee that fails to support SCA refunds the payer's PSP. Design for SCA at mandate setup and log every exemption request with its outcome.
- Test with the provider's 3DS cards: Stripe `4000002500003155` requires auth off-session until set up for future use; `4000008400001629` authenticates then declines.

## Card testing (enumeration) defense
Signals: bursts of small or zero-amount attempts, many distinct cards per IP/device/account, high decline ratio with `incorrect_cvc`/`card_declined`, SetupIntents without purchases.
1. Rate-limit PaymentIntent/SetupIntent creation and confirmation per IP, device, account and email (sliding window, e.g. 5 confirms per 10 minutes per session), and globally per minute with alerting.
2. Require sign-in or a CAPTCHA/turnstile before showing the card form on free-trial or donation pages (the classic targets).
3. Create payment objects and Checkout Sessions on submit, never on page load for anonymous visitors.
4. Alert when the decline rate over 15 minutes exceeds roughly 2x the weekly baseline; auto-tighten (CAPTCHA always on) until a human reviews.
5. Block (Radar rules or your own) on velocity of distinct cards per customer/IP, not on single declines.
Card testing also counts toward the VAMP enumeration ratio below and drags down issuer approval rates for real customers.

## Network monitoring programs (numbers that end accounts)
- Visa Acquirer Monitoring Program (VAMP): ratio = (TC40 fraud reports + TC15 disputes) / settled card-not-present transactions, computed only when the merchant has at least 1,500 of those reports and disputes in the month. Merchant "excessive" threshold: 1.5% since 2026-04-01 in AP, Europe, LAC and North America; CEMEA stays 2.2%. Acquirer portfolio bands: 0.5% above standard, 0.7% excessive. Enrolled merchants pay USD 8 per fraudulent or disputed transaction; a first violation in 12 months gets a 3-month grace period. A fraud report and a dispute on the same payment both count.
- VAMP enumeration ratio (card testing): excessive at 20% or more, measured once a merchant has 300,000+ enumerated transactions a month. Card testing alone can enroll you.
- Rapid Dispute Resolution (auto-refund before a dispute files) removes those disputes from the VAMP count; it costs the refund, so scope it by amount.
- Track your ratio daily per brand; page someone at 60% of the threshold.
- Mastercard (acquirer chargeback program, monthly): Excessive Chargeback Merchant at 100-299 chargebacks and a 1.5-2.99% rate; High Excessive at 300+ and 3%+. Excessive Fraud Merchant needs all of: 1,000+ sales, USD/EUR 50,000+ fraud chargebacks (reason 4837), fraud-to-sales 0.5%+, and 3DS share under 10% (50% in regulated countries); fines rise from 500 in month 2 to 100,000 from month 19. All four must hold, so lifting the 3DS share above the floor takes you out of EFM.

## Early fraud warnings (EFW)
- Card issuers send fraud reports (Visa TC40, Mastercard SAFE) before or instead of disputes; Stripe emits `radar.early_fraud_warning.created`.
- Policy: refund proactively when the amount is at or below the dispute fee (Stripe's guidance), or when the account is near a monitoring threshold; cancel shipment/access first.
- A refund does not erase the warning; only a reversal (typically within about 2 hours of capture, before settlement) can prevent the fraud report. Fast auth-then-review flows with delayed capture give you that window.

## Disputes: engineering for wins
Timeline (Stripe, cards): customers usually file within 120 days (from the service date for future services); you have about 7-21 days to respond; the issuer decides about 60-75 days after evidence. While a dispute is open you cannot refund that payment. The dispute-received fee is generally non-refundable; a separate countered fee may apply to manual responses and is returned on a win. Smart Disputes builds evidence and can auto-respond at the deadline for a percentage on wins, with no countered fee; appeals (where enabled) carry a non-refundable fee. Inquiries (`warning_needs_response`, mostly Amex, Discover, and Mexican domestic cards) must be answered: an ignored Discover inquiry becomes a dispute you cannot contest, and a partial refund does not stop escalation. SEPA businesses cannot contest Cartes Bancaires disputes; such disputes can open as `lost`.

Capture evidence at transaction time; you cannot reconstruct it later:
| Dispute category | Evidence your system must already store |
|---|---|
| Fraudulent / unrecognized | 3DS result + ECI, AVS/CVC checks, IP, device id, account age, login history, prior undisputed orders from the same account/device/address |
| Product not received | Carrier, tracking number, delivery scan with date, signature/photo for high value, shipping address = billing or verified |
| Digital goods / SaaS | Login and usage logs after purchase with timestamps and IPs, download records, feature usage |
| Subscription canceled | ToS/cancellation policy version accepted with timestamp, renewal reminder emails sent, cancellation attempts (none) |
| Not as described / credit not processed | Product page snapshot, refund policy shown at checkout, support conversation, refund record |
Implementation: a `dispute_evidence` builder that assembles these from your tables by `order_id`; webhook handlers for `charge.dispute.created` (freeze fulfilment/access, debit ledger, open a task with the due date), `charge.dispute.updated`, `charge.dispute.closed` (post the final ledger entry), `charge.dispute.funds_withdrawn`/`funds_reinstated`. Multiple disputes can exist for one payment, and disputed amounts can differ from the charge (FX, combined recurring charges, partial disputes).

Prevention that moves the numbers:
- Recognizable statement descriptor (brand customers know + short support contact); mismatch causes "unrecognized" fraud disputes.
- Easy self-serve cancellation and refunds; a refund costs less than dispute fee + monitoring risk.
- Reminders before annual renewals and trial conversions (network trial rules vary by region: ask your provider).
- Ship high-risk orders to verified addresses; hold first orders above a risk score.

## Metrics a payments owner watches weekly (alarm levels are rules of thumb)
| Metric | Healthy direction | Alarm |
|---|---|---|
| Authorization rate per brand/country/BIN | Stable or rising | Drop of more than 2-3 points week over week |
| Soft-decline recovery rate (dunning) | Rising | Retries after hard declines appear in logs |
| 3DS challenge rate and challenge success | Low challenge, high success | Success under ~80% suggests bad UX or forced challenges |
| EFW-to-dispute conversion | Falling after proactive refunds | Rising |

## Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Renewals fail with `authentication_required` | First payment saved without `setup_future_usage`/SetupIntent | Charging with `off_session` missing | No on-session recovery flow |
| Network excessive-retry fees | Retries after do-not-retry codes | Two schedulers retrying | Attempt counter not persisted per card+amount |
| Sudden spike of small declines | Card testing on a public form | Payment objects created on page load | No per-IP/device limits |
| Lost "fraud" disputes despite 3DS | 3DS result not `authenticated` (attempted/unavailable) | Merchant in a monitoring program (shift lost) | Inquiry ignored |
| Many "unrecognized" disputes | Statement descriptor unclear | No receipt email | Trial converted without reminder |
| Ledger wrong after dispute | Dispute funds withdrawal not posted | Fees not booked | Won dispute reinstatement not handled |

## Sources
- Stripe, Authenticate with 3D Secure: https://docs.stripe.com/payments/3d-secure/authentication-flow (facts)
- Stripe, How disputes work: https://docs.stripe.com/disputes/how-disputes-work (facts)
- Merchant Risk Council, stricter VAMP thresholds (2026): https://merchantriskcouncil.org/learning/resource-center/member-news/blog/2026/stricter-vamp-ratio-thresholds-are-now-in-effect-heres-how-to-stay-compliant (facts)
- Checkout.com, scheme monitoring programs (VAMP regions, minimums, enumeration; Mastercard ECM/EFM): https://www.checkout.com/docs/business-operations/manage-disputes/scheme-monitoring-programs (facts)
- PayPal, avoid excessive retries penalties: https://paypal.com/us/brc/article/avoid-excessive-retries-penalties ; Chargebacks911, Visa excessive reattempts rule: https://chargebacks911.com/visa-excessive-reattempts-rule/ (facts)
- PSR agreed text summary: https://securityboulevard.com/2026/12/psd3-and-the-psr-where-sca-now-reaches-logins-payees-and-new-devices/ (facts; recheck on EUR-Lex once published)
- Checkout.com, TRA exemptions explained (thresholds, liability on the requester): https://www.checkout.com/blog/tra-exemptions-explained (facts); low-value limits from PSD2 RTS (Delegated Regulation (EU) 2018/389, Art. 16)
