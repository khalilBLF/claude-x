# Writing that works and docs CI that keeps it true

> Read when: writing or editing any user-facing page (quickstart, how-to, tutorial, error message help, release notes), docs for non-native English readers or for translation (Arabic, French), making docs readable by AI agents, or setting up docs linting, link checking, prose linting, code-sample tests and preview builds. Reference comments and doc-site choice: `reference-docs-and-docstrings.md`.

## 1. Sentence and page rules that change outcomes
Adapted from the Google developer documentation style guide (CC BY 4.0) and practice.
- Address the reader as "you", in present tense and active voice: "The command creates a bucket", not "A bucket will be created".
- Condition before instruction: "To rotate the key, run `x`" and "If the build fails, check `y`". Readers act on the first clause they see.
- One action per numbered step; put the expected result right after the step ("The output ends with `Ready on :3000`"). Sequences are numbered lists, options are bulleted lists.
- Headings are tasks in sentence case: "Install the CLI", not "Installation" or "CLI Installation Process". Readers scan headings to find their task.
- Descriptive link text that makes sense alone ("see the rate-limit reference"), never "click here".
- Code-related text in code font: commands, file names, env vars, field names, values.
- Placeholders are visibly fake and consistent: one style per site (`<PROJECT_ID>` or `PROJECT_ID`), explained once below the block ("Replace `<PROJECT_ID>` with ...").
- Cut the words that hide difficulty or add nothing: "simply", "just", "easy", "obviously", "please note that". If a step is hard, say how long it takes and what can go wrong.
- Define every acronym on first use per page; use one term per concept across the whole site (not "workspace" here and "project" there). Keep a glossary for the product's nouns.

## 2. Write for non-native readers, translators and RTL
- Sentences under about 25 words, one idea each; no idioms, sports or culture metaphors, or humor that does not translate.
- Keep nouns explicit instead of chains of "it" and "this"; repeat the noun.
- Dates in ISO (`2026-12-19`) or with the month written out; units always stated (`ms`, `MB`, `DZD`).
- Never translate commands, flags, code or error messages quoted from the product; translate the explanation around them. In Arabic pages, wrap Latin code and paths in LTR spans and test the rendered page in RTL (see `../arabic-rtl-i18n/MODULE.md`).
- Screenshots go stale and cannot be translated or searched: prefer text and code; when needed, automate them (Playwright scripts that regenerate them in CI) and give each one alt text that states what it shows.

## 3. Code samples readers can paste
- Complete and runnable: imports, required env vars and versions included; no `...` hiding a required line.
- Copy-safe: no `$ ` prompts inside copyable command blocks, output in a separate block labelled as output, one command per line unless chained intentionally.
- Fence every block with a language tag (`bash`, `ts`, `python`, `text` for output): highlighters, copy buttons, translators and AI agents all use it.
- Pin what matters (`npm install pkg@^4`, `python>=3.12`) and state the version the sample was tested with.
- Show the error path when the API can fail in normal use (rate limit, 404); a sample that only shows the happy path teaches the happy path.
- Test samples in CI (doctests, compiled example folders, a job that runs the quickstart): see MODULE "Doc tests and examples that cannot lie".

## 4. Docs CI pipeline (cheap first, each step a separate job)
| Check | Tool and shape | Notes |
|---|---|---|
| Markdown structure | `markdownlint-cli2` with a committed config | heading levels, list style, bare URLs, fence language |
| Spelling | `cspell` or `typos` with a project word list | add product terms and Arabic/French names to the list instead of disabling |
| Prose style | Vale: `.vale.ini` with `StylesPath`, `Packages = Google` (or `Microsoft`, `write-good`), a `[*.md]` section with `BasedOnStyles`; run `vale sync` in CI before linting | start with errors only (`MinAlertLevel = error`), add a project vocabulary, raise the level later |
| Links | `lychee` (`lychee.toml`; GitHub Action `lycheeverse/lychee-action`): `--offline` for internal links on every PR, full external check nightly with `--cache`; `--include-fragments` checks `#anchors` | external links flake: never block PRs on them |
| Build | site build with warnings as errors: `mkdocs build --strict`, `sphinx-build -W`, Docusaurus `onBrokenLinks: 'throw'` (the default; detection runs only in `docusaurus build`) and `markdown.hooks.onBrokenMarkdownLinks` (the old top-level `onBrokenMarkdownLinks` is deprecated since 3.9) | the build is the only check that sees the final URLs |
| Samples | doctests, `cargo test --doc`, `go test` examples, compile `docs/examples/` | samples drift faster than prose |
| Preview | deploy each PR to a preview URL and link it in the PR | reviewers read the page, not the Markdown |
| Read the Docs | `.readthedocs.yaml` with `version: 2`, `build.os` and `build.tools` (all required by the v2 config schema) | pin the Python version used to build |

Ownership: docs paths in `CODEOWNERS`, and a rule that a PR changing behavior, config or CLI output includes the doc diff or says why not.

## 5. Make docs work for AI agents and search
- Every page stands alone: no "as mentioned above"; restate the prerequisite or link it. Retrieval systems and agents read one chunk, not the whole site.
- Descriptive H2/H3 headings that contain the key nouns ("Configure webhook retries"), so chunks carry their own context.
- No essential information only in images, tabs that hide content from the HTML, or client-rendered widgets; serve a plain `.md` version of each page and an `/llms.txt` index (format in MODULE).
- State versions on the page ("Applies to v4+"), because agents mix versions when pages do not say.
- Put the exact error text in troubleshooting headings or first lines: users and agents search by the message.

## 6. Measure whether docs work
- Time to first success on the quickstart (a new person or a clean container, timed); the target is minutes, not an afternoon.
- Site search queries with zero results, and the top queries: each is a missing page or a missing term.
- Support tickets and issues tagged "docs", and page feedback ("Was this helpful?") with a free-text field.
- Freshness: a `last_reviewed` date or owner per page, plus a report of pages untouched for a year whose code changed.

## 7. Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Users fail at step 3 of the quickstart | missing expected output, an implicit prerequisite, a placeholder copied literally | add expected output per step, a prerequisites list, visible placeholder style |
| Link checker red on every PR | external sites flaky or rate-limiting | offline check on PRs, external nightly with cache and retries |
| Prose linter ignored by everyone | hundreds of warnings on day one | errors only at first, project vocabulary, ratchet up |
| Broken anchors after heading edits | links to `#old-heading` | `--include-fragments` in lychee, explicit heading ids for linked sections |
| Docs site builds locally, fails on Read the Docs | missing or outdated `.readthedocs.yaml` (`build.os`, `build.tools`) | add the v2 config with pinned OS and tool versions |
| Agents answer with an old API | pages do not state versions; old pages rank first | version labels, banners on old versions, `.md` exports of latest |

## Sources
- Google developer documentation style guide, highlights (CC BY 4.0, rules adapted): https://developers.google.com/style/highlights ; license: https://developers.google.com/site-policies
- Vale packages and `vale sync`: https://docs.vale.sh/keys/packages.md
- lychee README (flags, config, action): https://raw.githubusercontent.com/lycheeverse/lychee/master/README.md
- Docusaurus config reference (broken link options, 3.10): https://docusaurus.io/docs/api/docusaurus-config
- Read the Docs configuration file v2: https://docs.readthedocs.com/platform/stable/config-file/v2.html
