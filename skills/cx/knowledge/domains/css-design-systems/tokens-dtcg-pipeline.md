# Design tokens: DTCG 2025.10 format and the build pipeline

> Read when: creating or migrating a token file, syncing Figma variables with code, configuring Style Dictionary or Terrazzo, naming tokens, adding a brand or theme, deprecating tokens, or a token build fails after an upgrade. Verified: 2026-12-21.

## The standard in one paragraph
The Design Tokens Community Group (W3C community group) published its first stable report, 2025.10, on 2025-10-28, with three modules: Format, Color and Resolver. Style Dictionary, Tokens Studio and Terrazzo are named reference implementations; Figma, Penpot, Sketch, Framer, Supernova, zeroheight and Knapsack announced support. Files use `.tokens` or `.tokens.json` and media type `application/design-tokens+json` (`application/json` also accepted). The Color and Resolver modules below were read on 2026-12-21.

## Color module: a colour is an object, not a string
`"$value": "#1e40af"` is not valid 2025.10. A colour value is:
```json
{ "$type": "color",
  "$value": { "colorSpace": "oklch", "components": [0.55, 0.2, 262], "alpha": 1, "hex": "#2867e4" } }
```
- `colorSpace` (required): `srgb`, `srgb-linear`, `hsl`, `hwb`, `lab`, `lch`, `oklab`, `oklch`, `display-p3`, `a98-rgb`, `prophoto-rgb`, `rec2020`, `xyz-d65`, `xyz-d50`.
- `components` (required): numbers, or the keyword `"none"` for a missing component (e.g. hue of a grey in `hsl`/`oklch`); `none` and `0` interpolate differently, so keep `none` for achromatic colours you will mix.
- `alpha` optional (0-1, default opaque); `hex` optional 6-digit fallback for tools that only speak sRGB.
- Author in `oklch` (or `display-p3`) and keep `hex` as the sRGB fallback that matches your gamut clamp; aliases (`"{color.blue.600}"`) stay strings.

## Resolver module: themes and brands without duplicated files
A `.resolver.json` file (plain JSON) tells tools how to combine token files:
```json
{ "version": "2025.10",
  "sets": { "core": { "sources": [ { "$ref": "core/primitives.tokens.json" }, { "$ref": "core/semantic.tokens.json" } ] } },
  "modifiers": {
    "theme": { "contexts": { "light": [ { "$ref": "theme/light.tokens.json" } ], "dark": [ { "$ref": "theme/dark.tokens.json" } ] }, "default": "light" },
    "brand": { "contexts": { "acme": [ { "$ref": "brand/acme.tokens.json" } ], "zen": [ { "$ref": "brand/zen.tokens.json" } ] }, "default": "acme" } },
  "resolutionOrder": [ { "$ref": "#/sets/core" }, { "$ref": "#/modifiers/brand" }, { "$ref": "#/modifiers/theme" } ] }
```
- Required: `version` (`"2025.10"`) and `resolutionOrder`; optional `name`, `description`, `$schema`, `sets`, `modifiers`.
- A set's `sources` are inline tokens or `$ref`s; later sources win on conflict. A modifier maps context names to source lists, should have at least two contexts, may declare a `default`, and cannot reference another modifier.
- Later entries in `resolutionOrder` override earlier ones: put the modifier whose values must win (usually `theme`) last.
- Input is an object of strings, e.g. `{ "brand": "zen", "theme": "dark" }`; unknown modifiers or contexts must be rejected, and a missing input is an error unless that modifier has a `default`. Resolution = validate input, flatten in order, then resolve aliases (so a dark file may override `color.bg.surface` and every alias to it follows).
- Build one CSS block per input combination (`[data-brand=zen][data-theme=dark]`) or one file per brand; the combination count is the product of context counts, so keep modifiers few.

## Format facts that break builds
| Item | Rule (Format module 2025.10) |
|---|---|
| Token properties | `$value` (required), `$type`, `$description`, `$extensions`, `$deprecated` |
| Group properties | `$type` (inherited by children), `$description`, `$extends`, `$deprecated`, `$extensions` |
| Names | must not start with `$`, must not contain `{`, `}` or `.` |
| Alias | `"{color.brand.primary}"` resolves to the target token's `$value`; targets whole tokens only |
| Property reference | `{"$ref": "#/color/brand/$value/components/0"}` (JSON Pointer, RFC 6901) |
| Types | `color`, `dimension`, `fontFamily`, `fontWeight`, `duration`, `cubicBezier`, `number`; composite `strokeStyle`, `border`, `transition`, `shadow`, `gradient`, `typography` |
| Dimension | `{ "value": 16, "unit": "px" }`; unit is `px` or `rem`, required even for 0 |
| Duration | `{ "value": 200, "unit": "ms" }`; unit `ms` or `s` |
| `$root` | a token named `$root` in a group is the group's base value; reference it as `{color.accent.$root}` (the bare group path is not a token) |
| `$extends` | a group inherits another group (`"$extends": "{button}"`), deep merge, local wins; must not point to a token; cycles invalid |
| `$deprecated` | `true`, `false` or a string explaining the replacement; on a group it applies to children unless overridden |

Example (Format module only; colours written as aliases to primitives your tool generates):
```json
{
  "space": { "$type": "dimension",
    "1": { "$value": { "value": 4, "unit": "px" } },
    "2": { "$value": { "value": 8, "unit": "px" } } },
  "duration": { "$type": "duration",
    "fast": { "$value": { "value": 120, "unit": "ms" } } },
  "color": { "$type": "color",
    "text": {
      "default": { "$value": "{color.neutral.900}", "$description": "Body text on surface" },
      "muted": { "$value": "{color.neutral.600}" },
      "subtle": { "$value": "{color.neutral.500}", "$deprecated": "Use color.text.muted (fails 4.5:1 on surface)" } } }
}
```

## Migration from pre-standard files
| Old (Style Dictionary 3, draft DTCG) | 2025.10 |
|---|---|
| `"value": "16px"`, `"type": "dimension"` | `"$value": { "value": 16, "unit": "px" }`, `"$type": "dimension"` |
| `"value": "200ms"` | `"$value": { "value": 200, "unit": "ms" }` |
| `"{color.primary.value}"` | `"{color.primary}"` |
| `"comment"` | `"$description"` |
| tool-specific metadata at top level | under `"$extensions": { "com.vendor.tool": { ... } }` (reverse-domain keys) |
| `"$value": "#1e40af"` (colour string) | `"$value": { "colorSpace": "srgb", "components": [0.118, 0.251, 0.686], "hex": "#1e40af" }` |
| one file per theme duplicating every token | base set + theme overrides combined by a `.resolver.json` (above) |
Migrate with a script, run the build, and diff generated CSS: the diff must be empty except for intended changes.

## Tiers and naming
- **Primitive** (option tokens): full palettes, spacing scale, radii, font stacks. Named by value position: `color.blue.600`, `space.4`.
- **Semantic** (decision tokens): `color.bg.surface`, `color.text.muted`, `color.border.focus`, `space.inset.md`, `radius.control`. Themes and brands override only this tier.
- **Component**: `button.primary.bg`, `input.border.invalid`. Create only when a component needs to diverge from the semantic decision; otherwise components read semantic tokens directly.
- Naming order: `category.role.variant.state` (`color.bg.accent.hover`). States live in names only when they change value; prefer relative colour for hover/active in CSS.
- Do not encode mode in names (`color.bg.dark`); the mode is the resolver/build context.

## Pipeline that stays honest
```
Figma variables / tokens repo (.tokens.json, reviewed in PRs)
   -> validate (schema + alias resolution + contrast table + no cycles)
   -> build (Style Dictionary 5.8 or Terrazzo CLI 2.11)
       -> css/variables.css   (:root + [data-theme=...] + [data-brand=...])
       -> tailwind/theme.css  (@theme inline mapping to the variables)
       -> ts/tokens.ts        (typed names for JS: charts, canvas, emails)
       -> native outputs      (Android XML, iOS Swift, Flutter) when needed
   -> publish as a versioned package; apps pin it
```
- Source of truth is the repo, not Figma: designers export to a branch, CI validates, humans review the diff.
- Generated files are build output: do not hand-edit; add a header comment saying so.
- Version semantically: renaming or removing a token is a major change; ship `$deprecated` with the replacement for at least one minor version first, and lint consumers for deprecated names.
- Keep `$extensions` for tool data (Figma ids, scopes) so round-trips do not lose information.

## Multi-brand and multi-tenant
- Brands share primitives' structure and semantic names; each brand overrides semantic values (and maybe a few primitives). Output `[data-brand="x"]` blocks or one CSS file per brand loaded per tenant.
- Runtime tenant colours (from a database): accept only a few seed colours, derive the semantic set server-side in OKLCH, enforce the contrast floor (clamp lightness until text pairs pass), then emit variables. Never accept arbitrary CSS.
- Dark mode per brand: derive from the brand seed with separate lightness targets; do not invert.

## Validation script ideas (CI)
- Parse every `.tokens.json`; fail on: string dimensions/durations, missing `$type` after inheritance, unresolved alias, alias cycles, names with `.`/`{`/`}`.
- For each theme: resolve `color.text.*` against `color.bg.*` pairs that the design actually uses (list them in a `pairs.json`) and fail below 4.5:1 (3:1 for large text and UI borders).
- Report tokens with zero usages in the codebase (grep generated variable names) and tokens used but deprecated.

## Sources
- https://www.designtokens.org/
- https://www.designtokens.org/TR/2025.10/
- https://www.designtokens.org/tr/2025.10/format/
- https://www.designtokens.org/tr/2025.10/color/ ; https://www.designtokens.org/tr/2025.10/resolver/
- https://www.w3.org/community/design-tokens/2025/10/28/design-tokens-specification-reaches-first-stable-version/
- npm registry (style-dictionary 5.8.1 Apache-2.0, @terrazzo/cli 2.11.0 MIT): https://registry.npmjs.org/
