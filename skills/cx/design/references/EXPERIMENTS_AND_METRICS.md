# Experiments and Product Metrics

Measure whether the interface helps people complete meaningful tasks. Do not confuse engagement with value.

## 1. Metric hierarchy

Define one measure at each applicable layer:

- **User outcome:** the real task completed, decision understood, or problem solved.
- **Behavioral signal:** completion, abandonment, errors, retries, time-to-first-success, or return-to-task.
- **Quality guardrail:** accessibility defects, support contacts, data errors, privacy incidents, refund/cancellation rate, or user-reported confusion.
- **Business outcome:** conversion, retention, revenue, or operating cost, interpreted alongside user benefit.

A business metric should not override a guardrail that protects users. A click-through increase is not automatically a better experience.

## 2. Write a hypothesis before testing

```text
USER / CONTEXT:
OBSERVED PROBLEM:
CHANGE:
EXPECTED MECHANISM:
PRIMARY OUTCOME:
GUARDRAILS:
SEGMENTS / EDGE CASES:
MEASUREMENT WINDOW:
KNOWN CONFOUNDERS:
DECISION RULE:
```

A good hypothesis predicts how a specific change improves a specific task for a specific context. “This will increase engagement” is too vague.

## 3. Instrumentation principles

- Name events after user actions and product outcomes, not internal implementation details.
- Use stable, documented event schemas.
- Avoid duplicate event firing and define when an event counts as complete.
- Do not log passwords, payment details, private text, full form values, personal messages, or sensitive identifiers.
- Minimize identifiers, retention, and event payloads. Follow applicable consent, privacy, and organizational requirements.
- Validate data quality before interpreting a change.
- Segment only when there is a legitimate product question and enough data to avoid misleading inference.

## 4. Experiment discipline

- Predefine the primary metric and guardrails.
- Decide the experiment duration and stopping rule before looking at results.
- Avoid repeatedly checking and stopping as soon as a preferred result appears.
- Check that assignment and exposure are correct.
- Watch for novelty, seasonality, channel mix, sample-ratio mismatch, and other confounders.
- Do not run A/B tests on tiny samples and present noisy differences as proof.
- Do not use experimentation to validate deceptive, coercive, or privacy-invasive patterns.

## 5. Responsible conversion design

Never optimize a metric by introducing:

- Hidden fees or late disclosure of mandatory terms.
- False scarcity, fabricated countdowns, or invented social proof.
- Preselected paid add-ons or consent boxes that obscure the choice.
- Visual obstruction that makes declining or cancelling harder.
- Shame, guilt, or repeated pressure after a user declines.
- Ambiguous wording that hides whether an action is reversible or billable.

Show total costs and important conditions before commitment. Make equally important choices comparably understandable. A persuasive interface can still be honest.

## 6. Performance targets and interpretation

The current web.dev Core Web Vitals guidance describes “good” thresholds at the 75th percentile for real-user page views:

- LCP ≤ 2.5 seconds.
- INP ≤ 200 milliseconds.
- CLS ≤ 0.1.

These are field-oriented metrics. A local lab run helps diagnose an issue, but it is not a substitute for field data from the users and devices that matter. Read the current documentation and performance measurement context before making release claims: https://web.dev/articles/defining-core-web-vitals-thresholds

## 7. Decision report

```text
QUESTION:
HYPOTHESIS:
PRIMARY METRIC:
GUARDRAILS:
DATA SOURCE / QUALITY:
WINDOW / SAMPLE:
RESULT:
UNCERTAINTY / CONFOUNDERS:
USER IMPACT:
DECISION: ship / iterate / revert / gather more evidence
FOLLOW-UP:
```
