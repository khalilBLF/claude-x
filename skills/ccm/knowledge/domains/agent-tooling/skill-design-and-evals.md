# Skill design and evaluation: skills that trigger, stay cheap and measurably help

> Read when: designing a new skill or plugin skill, a skill "never fires" or fires on the wrong tasks, a skill grew past a few hundred lines, you must prove a skill helps (A/B against no skill), or you are building a router skill that covers many domains. Field tables live in `claude-code-extensions.md`. Verified 2026-12-19 on platform.claude.com (skill best practices), agentskills.io (description optimization), code.claude.com (skills, headless).

## Contents
1. How a skill is chosen  2. Description formula  3. Body architecture  4. Degrees of freedom  5. Trigger evals
6. Output evals  7. Router skills  8. Failure catalog

## 1. How a skill is chosen (what you are optimizing)
- Only `name` + `description` (+ `when_to_use` in Claude Code) sit in context before use; the body loads on invocation. The description carries 100% of the triggering decision.
- Hard limits: portable spec `name` <= 64 chars, lowercase letters/digits/hyphens, no `anthropic`/`claude`; `description` 1-1,024 chars, no XML tags. Claude Code truncates `description` + `when_to_use` at 1,536 chars in the listing. Write to 1,024 so the skill also uploads to claude.ai / the API.
- Agents consult skills mostly for work beyond their baseline: "read this PDF" may not trigger a PDF skill however good the wording. Do not chase triggers on trivial asks; chase the specialized ones (unfamiliar API, house workflow, rare format).
- After auto-compaction Claude Code re-attaches recently used skills, first 5,000 tokens each, 25,000 total. Anything a skill must never forget goes in its first ~5k tokens, not at the bottom.

## 2. Description formula
`<what, with concrete verbs and objects>. Use when <user intents, including ones that do not name the domain>. <Boundary: not for X (use Y)>.`
- Third person ("Generates...", "Use when..."): the description is injected into the system prompt; "I can help" / "you can use" degrades selection.
- Intent over mechanics: match what users ask ("my boss wants a chart from this export"), not how the skill works ("uses pandas").
- Be pushy within scope: name file types, tools, synonyms, other languages your users write in ("even if they do not say CSV").
- Boundaries fix false triggers better than more keywords: one clause naming the adjacent skill it must not steal from.
- Never paste failing queries' exact words into the description (overfits); add the concept they share.
- Gerund or noun-phrase names (`processing-pdfs`, `pdf-processing`); never `helper`, `utils`, `tools`.

## 3. Body architecture (progressive disclosure)
| Layer | Budget | Holds |
|---|---|---|
| Description | <= 1,024 chars | triggers + boundary |
| SKILL.md body | < 500 lines; critical rules in first ~5k tokens | workflow, defaults, decision table, pointers "open X when Y" |
| Reference files | any size, one level deep from SKILL.md | API tables, schemas, examples; TOC at top when > 100 lines |
| Scripts | not loaded, only their output costs tokens | deterministic steps, validators |
- One level deep: when a referenced file points to another, Claude may only `head` the second and act on a partial read.
- Name files by content (`form_validation_rules.md`), organize by domain (`reference/finance.md`) so one task reads one file.
- Say whether to run or read each script ("Run `validate.py`" vs "see `validate.py` for the algorithm").
- No dated advice in the main path ("before August use..."): current method first, a collapsed "old patterns" section after.
- One term per concept across all files; mixed synonyms ("field/box/control") produce mixed behaviour.
- Fully qualify MCP tools in instructions (`ServerName:tool_name` in the portable docs; `mcp__server__tool` in Claude Code permission rules).
- Do not explain what the model knows (what a PDF is, how HTTP works): each paragraph must change an action.

## 4. Degrees of freedom: match strictness to fragility
| Task shape | Freedom | Write |
|---|---|---|
| Many valid approaches, context decides (review, design) | high | numbered heuristics, a default and an escape hatch |
| Preferred pattern, some variation | medium | parameterized template or pseudocode |
| Fragile, ordered, destructive (migrations, releases, form filling) | low | "Run exactly: `python scripts/migrate.py --verify --backup`. Do not add flags." |
- Plan-validate-execute for batch/destructive work: Claude writes `changes.json`, a script validates it with specific errors ("Field `signature_date` not found. Available: ..."), only then apply, then verify.
- Scripts must solve, not defer: handle missing files/permissions with a defined fallback; justify every constant in a comment (no "TIMEOUT = 47").
- Checklists Claude copies into its reply ("- [ ] Step 1 ...") stop step-skipping in 5+ step workflows.
- Give one default tool, not a menu ("use pdfplumber; for scanned PDFs pdf2image + pytesseract").

## 5. Trigger evals (does it load when it should?)
1. Write ~20 realistic queries: 8-10 should trigger, 8-10 should not. Positives vary phrasing (typos, casual), explicitness (domain unnamed), length, and bury the need inside a larger task. Negatives are near-misses that share keywords but need another skill ("update formulas in my Excel budget" for a CSV-analysis skill). "What's the weather" tests nothing.
2. Split 60% train / 40% validation, positives and negatives proportional, fixed across iterations.
3. Run each query 3 times in a fresh headless session; trigger rate = runs that invoked the skill / runs. Pass: positive > 0.5, negative < 0.5. 20 x 3 = 60 runs: script it, and stop each run once the outcome is clear.
4. Improve using train failures only; pick the iteration with the best validation pass rate (often not the last). ~5 iterations; if stuck, rewrite the description's structure instead of tweaking words. If nothing moves, the queries are mislabeled or too easy.
5. Final check on 5-10 fresh queries never used in tuning.

Detection in Claude Code: run `claude -p "$q" --output-format stream-json --verbose` and look for a `tool_use` block named `Skill` whose input names your skill (a user-typed `/skill` is not a trigger). Use an isolated `HOME`/config dir with only the skill under test plus its real neighbours, because triggering depends on which other descriptions compete. Anthropic's `skill-creator` skill (anthropics/skills) automates the split, parallel runs and description proposals.

## 6. Output evals (does it help once loaded?)
- Evaluation-driven: run the tasks without the skill first, write down the concrete failures, build at least 3 scenarios on those gaps, then write the minimum skill that fixes them. Content that fixes no observed failure is cost.
- Case shape: `{query, files, expected_behavior: [3-5 checkable statements]}`; grade with code where possible (file exists, tests pass, JSON validates), an LLM judge with a rubric only for prose. No built-in runner: keep a script in the repo.
- Always A/B: same tasks, skill on vs off, >= 3 runs each. Report pass rate and tokens/cost per task: a skill that adds 2 points of accuracy for 40% more tokens may be a loss.
- Test every model tier you ship to (Haiku needs more explicit steps; Opus is hurt by over-explaining). Re-run on every model upgrade: what was a needed guardrail can become noise.
- Two-instance loop: one session edits the skill, a fresh session uses it on real tasks; bring back observed misses ("forgot to filter test accounts"), not opinions. Watch navigation: files never opened are dead weight or badly signalled; a file opened every time belongs in SKILL.md.

## 7. Router skills (one skill, many domains)
- Keep the routing decision deterministic and cheap: a script scores the task text/paths against keyword and file-glob tables and prints the 1-3 module paths to open; the body tells Claude to run it first. Model-judged routing over 100 module descriptions costs thousands of tokens per task and drifts.
- Each module is self-contained with a fixed section order, so Claude can jump to "Failure catalog" or "Verify" without reading the rest.
- Turn each module's failure catalog into regex probes run by a script: findings with file:line beat prose reminders and cost only their output.
- Measure routing like triggering: a labelled task set per domain, top-3 hit rate, plus "steal" checks that neighbour tasks do not pick the domain.

## 8. Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Fires on unrelated tasks | description lists broad nouns ("data", "files") | add the boundary clause; replace nouns with intents |
| Never fires in practice, fires when named | description names mechanics, not user intents | rewrite around intents; trigger eval with domain-unnamed positives |
| Works in dev, not on claude.ai/API | Claude Code-only frontmatter keys | portable keys only: name, description, license, compatibility, metadata, allowed-tools |
| Rules ignored late in long sessions | critical rules past the 5k tokens re-attached after compaction | move them to the top of SKILL.md |
| Claude acts on half a reference | nested references, long file without TOC | flatten to one level; TOC on files > 100 lines |
| Same task, different results each run | high freedom on a fragile task | low-freedom script + validator |
| Skill improved evals then regressed after model upgrade | instructions tuned to old model's gaps | rerun A/B per model; delete guardrails the new model no longer needs |

## Sources
- Skill authoring best practices - https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices
- Optimizing skill descriptions (trigger evals) - https://agentskills.io/skill-creation/optimizing-descriptions
- Claude Code skills - https://code.claude.com/docs/en/skills ; headless - https://code.claude.com/docs/en/headless
- anthropics/skills, skill-creator (Apache-2.0) - https://github.com/anthropics/skills
