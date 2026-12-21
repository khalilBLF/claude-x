# Token Interoperability

Design tokens are the decisions a team shares across design tools and code: names, types, aliases, modes and ownership, not a bag of CSS variables. Build pipelines (Style Dictionary, Terrazzo, Figma variables export) live in `../../knowledge/domains/css-design-systems/tokens-dtcg-pipeline.md`.

## 1. Specification status (checked 21 Dec 2026)

- **DTCG Format Module 2025.10** is the first stable version of the Design Tokens Community Group format, with a separate **Color** module. It is a W3C Community Group report: not a W3C Recommendation and not on the W3C Standards Track. Say "DTCG 2025.10 format", never "the W3C token standard".
- Files: `.tokens` or `.tokens.json`; media type `application/design-tokens+json` (`application/json` allowed).
- Aliases: `{group.token}` resolves to the target token's `$value`; JSON Pointer references via `$ref` (RFC 6901) must also be supported by tools.
- Colour `$value` is an **object**, not a string: `colorSpace` (`srgb`, `srgb-linear`, `hsl`, `hwb`, `lab`, `lch`, `oklab`, `oklch`, `display-p3`, `a98-rgb`, `prophoto-rgb`, `rec2020`, `xyz-d65`, `xyz-d50`), `components` (numbers, or `none`), optional `alpha` (0–1, default 1) and optional `hex` fallback in 6-digit form. A file with `"$value": "#FFFFFF"` parses as JSON but is not 2025.10-conformant.

Primary sources: https://www.designtokens.org/tr/2025.10/format/, https://www.designtokens.org/tr/2025.10/color, https://www.designtokens.org/faq/

## 2. Naming architecture

1. **Primitive:** raw values (`palette.ink.700`, `space.4`). Never consumed by components.
2. **Semantic:** meaning (`color.text.primary`, `color.surface.canvas`, `color.border.control`, `color.action.primary`). The public API of the system.
3. **Component:** only for a shared component that needs a stable override (`button.primary.background`).

Name by purpose, not appearance (`color.text.secondary`, not `gray-600`). Modes (light/dark, brand, density) remap the semantic tier.

## 3. Example (2025.10 conformant)

```json
{
  "palette": {
    "ink": {
      "950": { "$type": "color", "$value": { "colorSpace": "oklch", "components": [0.22, 0.008, 95], "hex": "#1c1b16" } },
      "0":   { "$type": "color", "$value": { "colorSpace": "oklch", "components": [0.975, 0.006, 95], "hex": "#f8f7f2" } }
    }
  },
  "color": {
    "text": {
      "primary": { "$type": "color", "$value": "{palette.ink.950}", "$description": "Body and headings on color.surface.canvas (16.1:1)" }
    },
    "surface": {
      "canvas": { "$type": "color", "$value": "{palette.ink.0}" }
    }
  }
}
```

The `hex` values are the sRGB conversions of the OKLCH components (computed, not eyeballed); generate them in the pipeline rather than by hand. Confirm your toolchain's support for object colours and `$ref` before treating a file as exchangeable.

## 4. Governance

Per token family: owner and change authority; intended use with an example; supported modes, brands, locales and platforms; validation (contrast pairs, types, dimensions); public API or internal; deprecation path. Never rename a consumed token in place: add the new name, alias the old one to it, mark it `"$deprecated": "use color.text.secondary"` (a string explains, `true` just flags), remove it after an announced window.

## 5. Modes and themes

A dark theme is a remapping of semantic roles, not an inversion. Test every semantic role in every mode: text, icons, control borders (3:1), disabled, focus, elevation, charts, selection and status colours.

## 6. Validation checklist

- [ ] Every token has `$type` (or inherits it from its group) and a purpose.
- [ ] Colour values use the 2025.10 object form; aliases resolve with no cycles.
- [ ] The file is parsed by the target toolchain, not only by `JSON.parse`.
- [ ] Mode mappings are complete; every foreground/background pair is measured in every mode.
- [ ] Deprecated tokens point to their replacement.
- [ ] The spec version and any tool extensions (`$extensions`) are documented.
