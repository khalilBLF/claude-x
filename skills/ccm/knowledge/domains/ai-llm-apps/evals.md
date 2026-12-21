# LLM evals: golden sets, judges, regression gates (verified 2026-12-18)

Open when adding or changing evals for an LLM feature, choosing an LLM-as-judge, or wiring a CI gate for prompts,
models, retrieval, or agents. An eval suite is the only thing that turns "the new prompt seems better" into a verdict.

## Order of work
1. Error analysis before metrics. Read real traces (inputs, retrieved context, tool calls, outputs). Hamel Husain's
   guidance: review at least ~30 yourself before asking a model to propose failures, aim for ~100 diverse traces,
   write free-form notes per trace (open coding), group them into a failure taxonomy (axial coding), stop when new
   traces stop showing new failure kinds.
2. One check per failure mode. Code assertions first (schema valid, contains citation IDs that exist, no forbidden
   tool called, answer language = Arabic, latency < budget). LLM judges only for what code cannot decide.
3. Golden set: inputs + expected properties (not necessarily exact outputs). Version it in the repo
   (`evals/cases/*.jsonl`), each case with an ID, tags (failure mode, language, difficulty), and source
   (production, synthetic, adversarial).
4. Baseline: run the current system, store per-case results and aggregate metrics (`evals/baseline.json`).
5. Gate: every change re-runs the set; compare to baseline; fail on regressions beyond tolerance.

## Writing cases
- Include: common real requests, known past bugs (one case per fixed bug, forever), adversarial inputs (prompt
  injection inside documents and tool results), no-answer questions, long inputs, Arabic/French/Darija variants when
  users write them, and edge formats (empty, huge, malformed).
- Synthetic data: define dimensions first (e.g. user type x intent x complexity x language), hand-write ~20
  combinations, generate more combinations, then turn each into a natural query in a second step. Review generated
  cases; synthetic sets cannot tell you how frequent a failure is in production.
- Keep a held-out split that prompt authors do not look at while iterating, to catch overfitting to the eval set.

## Metrics
- Prefer binary pass/fail per check over 1-5 scales (raters disagree on adjacent points and drift to the middle).
- Report: pass-all rate, per-check pass rate, per-tag pass rate, cost and latency (p50/p95) per case.
- Avoid generic "helpfulness/coherence" scores and n-gram/embedding similarity to a reference (BLEU/ROUGE/BERTScore)
  as gates; they reward the wrong things. Cosine similarity is fine for retrieval diagnostics.
- RAG: recall@k / MRR for retrieval, faithfulness and citation validity for generation (see `rag.md`).
- Agents: task success checked against final environment state (files, DB rows, API calls made), plus turn count,
  tool-call count, cost, and forbidden-action count. Also inspect where runs fail: tabulate the last successful step
  vs the failing step across traces to find the weakest transition.
- Nondeterminism: run each case N times (3-5) for agents and judge-based checks; report pass rate with N, and treat
  differences smaller than run-to-run noise as no change.

## LLM-as-judge
- One judge per failure mode with a narrow binary question, the exact rubric, and 2-4 labelled examples
  (pass and fail). Ask for a short reason then the verdict; parse the verdict with structured outputs.
- Validate the judge against human labels before trusting it: ~100-200 labelled cases per failure mode with both
  passes and failures, split train/dev/test; tune on dev, report true positive rate (catches real failures) and true
  negative rate (passes good outputs) on test. Pick thresholds by the cost of a miss vs a false alarm.
- Known biases (Eugene Yan's survey): position bias in pairwise comparisons (swap order and require agreement),
  verbosity bias (prefers longer answers), self-preference (judge favors its own model family: use a different
  model family or validate). Pairwise works better for subjective qualities; direct binary scoring for objective
  checks like faithfulness. Use Cohen's kappa rather than raw agreement when comparing judges to humans.
- Pin the judge model ID and its prompt version; a judge upgrade is a change that needs its own re-validation.
- Judges cost tokens: cache the judge's static rubric prefix, run on Batches for nightly suites (50% off).

## Regression gate shape
```text
evals/
  cases/*.jsonl          # {id, input, expected:{...}, tags:[...]}
  checks.py|ts           # code assertions + judge calls, each returns {check, pass, reason}
  run                    # runs cases (N repeats), writes results/<timestamp>.json
  baseline.json          # last accepted aggregate + per-case results
gate: fail if pass_all < baseline.pass_all - tol, or any case tagged "must-pass" fails, or cost/latency budget exceeded
```
- Store raw outputs; a failing gate must show the diff of failing cases, not only a number.
- Update the baseline only in a reviewed commit that says why.
- CI without API keys or network: run code-only checks on recorded outputs, report the live suite as
  NOT_RUN(unavailable). Never report PASS for a suite that did not run.

## Evaluating agents and tools (Anthropic, "Writing effective tools for agents")
- Tasks should be realistic and need many tool calls, each with a verifiable outcome; keep graders lenient on format.
- Run each task in its own simple agent loop; collect transcripts, tool-call counts, tokens, runtime, errors.
- Read transcripts to find confusion (wrong tool, repeated calls, truncated outputs, bad parameters), fix tool
  names/descriptions/outputs, re-run; confirm gains on a held-out task set.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Scores rise, users unhappy | eval set does not reflect real traffic | refresh cases from production traces; error analysis |
| 100% pass rate | eval too easy | add hard and adversarial cases; it should fail sometimes |
| Judge flips verdicts between runs | vague rubric, Likert scale | binary question, examples, structured verdict |
| Judge agrees with itself, not with experts | not validated, labelled by non-experts | expert labels, TPR/TNR on held-out test |
| "Improvement" within noise | single run per case | N repeats, compare against variance |
| Gate silently skipped in CI | missing key treated as pass | NOT_RUN(unavailable) must block merge or be flagged |

## Sources
- Hamel Husain, "AI Evals: Everything You Need to Know" - https://hamel.dev/blog/posts/evals-faq/ (ideas only; no license stated)
- Eugene Yan, "Evaluating the Effectiveness of LLM-Evaluators" (2024-08-18) - https://eugeneyan.com/writing/llm-evaluators/ (ideas only)
- Anthropic, "Writing effective tools for agents" - https://www.anthropic.com/engineering/writing-tools-for-agents
- Claude cookbooks, automated evaluations recipe (MIT) - https://github.com/anthropics/claude-cookbooks
