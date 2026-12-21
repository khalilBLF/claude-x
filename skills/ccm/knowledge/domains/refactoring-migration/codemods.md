# Codemods (deep file)

Open when a change repeats across many files: API renames, import moves, deprecated call replacement, framework upgrade leftovers, flag removal. A codemod is code: test it on fixtures, review its output, keep it in the PR.

## Choose the tool
| Situation | Tool | Why |
|---|---|---|
| The framework ships one for this upgrade | official codemod from the migration guide (for example Next.js `npx @next/codemod`, Angular `ng update`, `go fix ./...`) | encodes the maintainers' knowledge of edge cases |
| Pattern-shaped change, any language, quick | ast-grep 0.51 (verified 2026-12) | structural patterns with metavariables, no AST API to learn |
| JS/TS change needing scope or type-ish logic | jscodeshift 17.4 (verified 2026-12) | full AST, fixture-based tests |
| Python, keep comments and formatting exactly | libcst 1.10 (verified 2026-12-21) | concrete syntax tree round-trips source |
| Python version syntax upgrades | `ruff check --select UP --fix` (pyupgrade rules) if ruff is in the repo | zero custom code |
| Java/Kotlin, Spring/JUnit/Jakarta migrations | OpenRewrite 8.x (pin `rewrite-recipe-bom` to the version its changelog lists) | large curated recipe catalog, Maven/Gradle plugins |
| Stale feature flags | Piranha-style flag removal, or ast-grep rules per flag | removes dead branches, not just the call |
| < 10 sites | LSP rename / manual edits | a codemod costs more than it saves |

## ast-grep
Ad hoc rewrite (shows a diff; `-i` to confirm each, `-U` to apply all):
```bash
ast-grep run --lang ts --pattern 'oldFetch($URL, $$$REST)' --rewrite 'newFetch($URL, $$$REST)' src/
ast-grep run --lang ts --pattern 'oldFetch($URL, $$$REST)' --rewrite 'newFetch($URL, $$$REST)' -U src/
```
`$X` matches one node, `$$$X` matches zero or more (arguments, statements). An unmatched metavariable becomes an empty string in the rewrite: check the output for missing pieces.
Rule file for repeatable or lint-style use (`sg scan` / `ast-grep scan` with the project's `sgconfig.yml`):
```yaml
id: replace-moment-format
language: typescript
rule:
  pattern: moment($D).format($F)
fix: formatDate($D, $F)
message: use formatDate from lib/date
severity: warning
```
Keep such rules in the repo after the migration to block re-introduction in CI.

## jscodeshift
```js
export default function transformer(file, api) {
  const j = api.jscodeshift;
  return j(file.source)
    .find(j.CallExpression, { callee: { name: 'oldFn' } })
    .forEach((p) => { p.node.callee.name = 'newFn'; })
    .toSource({ quote: 'single' });
}
```
Run: `npx jscodeshift -t transforms/rename.js --parser=tsx --extensions=ts,tsx --dry --print src/` (dry run), then without `--dry --print`. Default parser is `babel` and default extensions `js`: TypeScript needs `--parser=ts|tsx` and `--extensions`. Tests: `defineTest(__dirname, 'rename')` with `__testfixtures__/rename.input.ts` and `.output.ts`, or `applyTransform` for inline cases. Also handle imports: renaming a call without updating `import { oldFn }` leaves a broken build.
Traps: `-t` accepts a URL; never run a transform you have not read. The printer may reformat touched nodes; run the repo formatter afterwards and keep that in the same codemod commit only if limited to touched files.

## libcst (Python)
```python
import libcst as cst

class RenameCall(cst.CSTTransformer):
    def leave_Call(self, original: cst.Call, updated: cst.Call) -> cst.Call:
        if isinstance(updated.func, cst.Name) and updated.func.value == "old_fn":
            return updated.with_changes(func=cst.Name("new_fn"))
        return updated

src = open(path, encoding="utf-8").read()
new = cst.parse_module(src).visit(RenameCall()).code
```
Use `libcst.codemod` (`python -m libcst.tool codemod ...`) for multi-file runs with its context and import helpers (`AddImportsVisitor`, `RemoveImportsVisitor`). Keep `encoding="utf-8"` explicit: Arabic string literals and comments must survive byte-for-byte.

## OpenRewrite (JVM)
Run recipes through the build plugin without editing the build file, for example with Maven: `mvn -U org.openrewrite.maven:rewrite-maven-plugin:run -Drewrite.recipeArtifactCoordinates=<group:artifact:version> -Drewrite.activeRecipes=<recipe.Name>`; use the `dryRun` goal first to get a patch. Pick recipes from the official catalog for the exact from/to versions (Spring Boot, JUnit 4->5, javax->jakarta). Check current plugin and recipe versions in the docs before running.

## Workflow and verification
1. Write 3-10 fixture pairs including negative cases (same name in another scope, a string literal containing the name, a shadowed import, JSX, decorators, async variants).
2. Dry run on the repo; read a sample from every top-level directory; count matches (`--json` or grep) and compare with a plain text search to find misses.
3. Apply; run formatter on changed files only; typecheck; tests; `gate.mjs`.
4. Commit codemod output alone (message names the script); manual fixes in a following commit.
5. Leave a lint rule (ast-grep rule, ESLint restricted syntax, ruff rule) that prevents the old pattern from coming back.
Verdicts: codemod output with typecheck and tests PASS = PASS; unreviewed bulk output = not done. Tool not installable in the sandbox (network) = NOT_RUN(unavailable): fall back to scripted search-and-edit with the same fixtures, or LSP rename.

## Sources
- https://ast-grep.github.io/guide/rewrite-code.html
- https://ast-grep.github.io/reference/yaml.html
- https://raw.githubusercontent.com/facebook/jscodeshift/main/README.md
- https://docs.openrewrite.org/changelog
- https://www.uber.com/blog/piranha/
- https://pypi.org/project/libcst/ (version 1.9.0 via PyPI JSON, 2026-12-18)
