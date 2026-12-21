# Usability Research and Reference Intelligence

Load this playbook only when its scope is relevant; routing lives in `../DESIGN.md`. The repository and installed framework versions are the authority. Section numbers are shared across playbooks.

## 17. Usability research and evidence loops

Use `references/ADAPTIVE_DESIGN_STRATEGY.md` to set a project-specific novelty and density budget before committing to an elaborate direction. Use `references/USABILITY_RESEARCH_PLAYBOOK.md` for planning, moderation, note-taking, synthesis, severity, and iteration. Do not substitute an AI critique or a visual score for observing representative people using the interface.

### 17.1 Select a method by the uncertainty

- **Exploratory interview:** learn goals, context, vocabulary, constraints, and current workarounds. Do not treat stated preference as proof of behavior.
- **Moderated usability test:** observe task attempts, hesitation, errors, interpretation, and recovery.
- **Unmoderated task test:** useful for bounded tasks and broader directional signals; less useful when participants need clarification or the flow is complex.
- **Expert heuristic review:** find likely interaction issues quickly; label findings as expert hypotheses, not observed user failures.
- **Analytics / field data:** quantify actual behavior and trends; validate instrumentation, sample bias, and alternative explanations.
- **A/B experiment:** compare a predeclared hypothesis with an appropriate sample and outcome; do not run it when the change is ethically manipulative or the metric rewards harmful behavior.

### 17.2 Participant count is not a magic number

For qualitative formative testing, small iterative rounds can expose important problems early. NN/g describes five participants as a useful rule of thumb for many qualitative studies, while explicitly noting exceptions; it is not a universal statistical sample size. Quantitative estimation, subgroup comparisons, high-stakes workflows, and rare failure modes need a different sample plan. Recruit by relevant behavior and context, not merely by age or demographic convenience. See the methodology note in the playbook.

### 17.3 Observe, do not lead

Give participants realistic tasks, not instructions that reveal the intended path. Ask them to think aloud only when it does not disrupt the task. Do not rescue them immediately; note the point at which help was required. Distinguish what they did, what they said, and what the observer inferred. Ask neutral follow-ups after the attempt.

### 17.4 Synthesize into design changes

Every finding must include the task, observed evidence, affected user/context, impact, frequency within the tested sample, confidence, severity, and a proposed next action. “Three of five participants…” describes that sample only; it does not estimate the population prevalence. Fix high-severity blockers before polishing low-impact preferences.

## 18. Reference intelligence: from examples to reusable knowledge

Use `references/REFERENCE_ANALYSIS_CARDS.md` for every substantial research pass and `references/REFERENCE_CASE_STUDIES.md` for selected documented examples. A URL list is not research. A screenshot is not a principle. Each retained example must answer a concrete question and preserve provenance.

For every important reference:

1. Verify that the live page or official documentation is reachable and relevant on the inspection date.
2. Capture the exact page/flow and viewport being studied; note whether the evidence is a live product, case study, showcase, or documentation.
3. Describe the observable pattern without copying its visual identity.
4. Infer the likely reason it works, but label the reason as an inference unless the source explicitly documents it.
5. Define a transferable principle and a context-specific adaptation.
6. Record what should not be copied and any accessibility, performance, licensing, or platform caveats.
7. Prefer a small, high-signal set over a huge moodboard. Revisit references when the product question changes.

Do not treat award status, visual popularity, Dribbble/Behance presentation, or a site's polished screenshot as proof of usability, business effectiveness, accessibility, or performance.
