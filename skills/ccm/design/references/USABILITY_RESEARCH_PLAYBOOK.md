# Usability Research Playbook

A practical method for reducing uncertainty by observing representative people attempt representative tasks. This is not a substitute for formal research ethics, accessibility expertise, or statistical study design.

## 1. Start with the question

Write one research question before choosing a method.

Good questions:
- Can a first-time user find and understand the main action without coaching?
- Can a returning user recover a draft after an interruption?
- Do people understand the difference between the two plan options?
- Can keyboard-only users complete the key workflow and recover from an error?

Weak questions:
- Do users like this design?
- Is this screen modern?
- Which color is best?

Separate product desirability, comprehension, usability, accessibility, and visual preference. They are different questions and need different evidence.

## 2. Choose the method

| Method | Best for | Cannot establish alone |
|---|---|---|
| Contextual interview | Goals, environment, workarounds, vocabulary | Actual success in a designed interface |
| Moderated usability test | Task completion, comprehension, errors, recovery | Population-wide prevalence from a small sample |
| Unmoderated task test | Bounded workflows and directional signals | Why a participant behaved a certain way when context is unavailable |
| Heuristic review | Fast expert diagnosis | Whether representative users actually experience the issue |
| Analytics | Real usage patterns at scale | Intent, comprehension, accessibility, or causality without further evidence |
| Controlled experiment | Comparing a predeclared change and outcome | Long-term user value or ethical legitimacy by itself |

Use prototypes before building expensive production UI when the main uncertainty is structural or behavioral. Prototype fidelity should match the research question; a paper flow can test information architecture, while a code prototype is more appropriate for realistic timing and responsive interaction.

## 3. Recruitment and sample planning

Recruit based on the tasks, context, experience level, language, assistive technology, and device that matter. Avoid recruiting only colleagues who already know the product. Include relevant edge-case users where the stakes or user population require it.

A small qualitative formative round can often reveal high-impact usability issues. NN/g's five-participant rule is a heuristic for many qualitative studies, not a universal number, guarantee, or statistical sample size. Quantitative measurement, subgroup analysis, regulated/high-stakes services, rare events, and diverse assistive-technology needs require a purpose-built sample plan.

Record the sample honestly: recruitment method, number invited, number who participated, relevant inclusion criteria, and known gaps. Never imply that a convenience sample represents the full customer population.

## 4. Prepare a test session

### Before the session

- Obtain informed consent and explain what will be recorded, why, who can access it, and when it will be deleted.
- Do not collect real passwords, payment card details, government identifiers, or unnecessary sensitive personal data.
- Use synthetic accounts, fictional records, and safe test transactions.
- Prepare a stable prototype, test data, device, browser, assistive technology (when relevant), and backup plan.
- Define tasks, success conditions, stop conditions, and critical failure conditions before observing.
- Pilot the session with one person who is not part of the intended participant sample if possible.

### Moderator introduction

Tell participants that the interface is being evaluated, not their intelligence or skill. Explain that there are no trick questions and they may stop at any point. Avoid revealing the intended path.

### Task writing

A task should give context and a goal but not a sequence of clicks.

Poor: “Click Settings, choose Billing, then select Change plan.”

Better: “Your team has grown and the current plan no longer fits. Find out what changing plans would involve, but do not submit a payment.”

Use realistic names, numbers, and content. Tasks should have one primary outcome and explicit safety boundaries.

## 5. Observe behavior

During each task, capture:

- First action and time to first meaningful action.
- Whether the task was completed, partially completed, abandoned, or completed with help.
- Misclicks, backtracking, repeated attempts, pauses, and points of uncertainty.
- Misinterpretations of labels, status, system feedback, or consequences.
- Error prevention, error recognition, and recovery quality.
- Participant statements (quoted accurately) separately from observer interpretation.

Do not immediately rescue a participant. If the person is blocked, wait long enough to observe the strategy, then use a neutral prompt such as “What would you expect to happen here?” Do not ask leading questions such as “Did you notice the button?”

## 6. Classify findings

Every finding should be recorded with this structure:

```text
ID:
TASK / ROUTE / STATE:
OBSERVED EVIDENCE: what happened, not what the observer guessed
USER / CONTEXT AFFECTED:
IMPACT: what user or business outcome was blocked or degraded
FREQUENCY: n/N in this tested sample only
SEVERITY: Critical / High / Medium / Low
CONFIDENCE: High / Medium / Low
ROOT-CAUSE HYPOTHESIS:
RECOMMENDED CHANGE:
HOW TO VERIFY THE FIX:
```

Severity guidance:

- **Critical:** prevents a core task, causes a serious privacy/security/trust risk, or makes an essential action unavailable to a segment of users.
- **High:** causes repeated task failure, major misunderstanding, or costly/unrecoverable errors.
- **Medium:** creates substantial friction, delay, or avoidable recovery work.
- **Low:** minor inconsistency or polish issue with limited task impact.

Do not use frequency alone to assign severity. A low-frequency blocker may still be critical for a specific user group. Do not report “60% of users” from 3 out of 5 participants; report “3 of 5 participants in this qualitative round.”

## 7. Synthesize and iterate

1. Cluster observations by task and underlying cause, not just visual location.
2. Separate observed fact from explanation and proposed solution.
3. Identify the smallest change likely to remove the failure.
4. Update the prototype or implementation.
5. Retest the same critical task and add regression tasks for adjacent paths.
6. Preserve unresolved findings and explain why they remain open.

A “preference” is not automatically a defect. Prioritize task failure, comprehension, accessibility, trust, and repeated friction over personal taste.

## 8. Report template

```text
STUDY:
DATE / ENVIRONMENT:
QUESTION:
METHOD:
PARTICIPANT PROFILE / COUNT:
SAMPLE LIMITATIONS:
TASKS:
TOP FINDINGS (ranked by impact):
CHANGES MADE:
RETEST RESULTS:
OPEN RISKS:
WHAT THIS STUDY DOES NOT ESTABLISH:
```

## 9. Ethical and privacy safeguards

- Minimize personal data; prefer synthetic test records.
- Make recording optional where it is not essential.
- Limit access to raw notes and recordings.
- Set a deletion date and follow it.
- Avoid tests that pressure participants into real payments, public posts, account deletion, or irreversible actions.
- Do not use deceptive urgency, shame, coercion, or manipulative persuasion as test stimuli unless the study is specifically approved to assess a known harmful pattern and the participant is protected.

## 10. Source notes

- Nielsen Norman Group, “Qualitative User-Research Methods: An Overview” (20 November 2026): method choice depends on the research question; usability testing, interviews, field studies, and diary studies answer different questions. https://www.nngroup.com/articles/qual-research-methods/
- Nielsen Norman Group, “Usability 101: Introduction to Usability” (reviewed 15 July 2026): usability includes learnability, efficiency, memorability, errors, and satisfaction, and improves through early repeated testing. https://www.nngroup.com/articles/usability-101-introduction-to-usability/
- Nielsen Norman Group, “How Many Test Users in a Usability Study?”: five participants is a rule of thumb for many qualitative studies, with stated exceptions; it is not a universal statistical sample. https://www.nngroup.com/articles/how-many-test-users/
- GOV.UK Service Manual, “Making prototypes”: choose a prototype to explore and test alternatives before production commitment; fidelity can range from sketches to working code. https://www.gov.uk/service-manual/design/making-prototypes
