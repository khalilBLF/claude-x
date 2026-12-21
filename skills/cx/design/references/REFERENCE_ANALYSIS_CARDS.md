# Reference Analysis Cards

Use this document to turn visual or interaction inspiration into traceable design knowledge. Do not treat a gallery link or screenshot as a finished research record.

## 1. Reference intake card

Copy one card per reference:

```text
REFERENCE ID:
NAME / ORGANIZATION:
URL:
SOURCE TYPE: live product / official documentation / case study / gallery / article / research paper
INSPECTED ON:
PAGE / FLOW / COMPONENT:
VIEWPORT / DEVICE:
BROWSER / LOCALE:
RESEARCH QUESTION:
OBSERVED PATTERN:
WHY IT MAY WORK: observed explanation or clearly labeled inference
USER VALUE:
WHAT DOES NOT TRANSFER:
ACCESSIBILITY / PERFORMANCE / PLATFORM CAVEATS:
COPYRIGHT / LICENSE / BRAND LIMITS:
ADAPTABLE PRINCIPLE:
PRODUCT-SPECIFIC INTERPRETATION:
CONFIDENCE: high / medium / low
FOLLOW-UP NEEDED:
```

## 2. Evidence classes

- **Observed:** directly visible in the live interface or official source.
- **Documented:** the source explicitly explains a design rationale, requirement, or behavior.
- **Inferred:** a plausible explanation based on design analysis; must not be presented as the source author's intent.
- **Measured:** supported by a metric, test, or published research result, including its scope and method.
- **Inspirational:** a creative stimulus with no claim of usability or effectiveness.

A source can contain more than one evidence class. Label each important claim individually.

## 3. Comparative synthesis table

| Design question | Reference A | Reference B | Shared principle | Meaningful difference | Our decision | Evidence/confidence |
|---|---|---|---|---|---|---|
| e.g. How should status be surfaced? |  |  |  |  |  |  |

Do not compare references only by “modern”, “clean”, or “premium”. Compare actual mechanisms: task order, content hierarchy, navigation model, focus handling, information density, feedback, type scale, spatial grouping, or motion purpose.

## 4. Reference quality checks

Before adopting a pattern, ask:

1. Is this an actual product experience or merely a promotional image?
2. Can the interaction be inspected, not just the static composition?
3. Does the source serve a comparable task, audience, device, and risk level?
4. Is the design current and still available? Is the URL a canonical source?
5. Is there evidence of usability, or am I reacting to visual finish?
6. What does the source omit from the screenshot (states, keyboard use, loading, errors, mobile, content density)?
7. Is the pattern a platform convention, a proprietary visual identity, or a local design choice?
8. Can I explain the principle without copying the arrangement, illustration, wording, or brand assets?

## 5. Anti-copy translation exercise

For each distinctive reference, write the abstract principle at three levels:

- **Surface:** what is visibly happening? (e.g. status is represented as a compact timeline)
- **Mechanism:** what does it help the user understand or do? (e.g. the user can locate the current stage and anticipate the next one)
- **Adaptation:** what is the product-specific implementation? (e.g. a non-linear workflow uses a dependency map rather than a linear stepper)

Only the mechanism should transfer by default. Surface form should be redesigned for the new content, task, brand, and platform.

## 6. Research stop rule

Stop gathering references when additional examples no longer change the design decision, or when the selected principle has adequate support across the required states and contexts. Research is not a contest to collect the largest number of URLs.

## 7. Review cadence

For each major project, re-check changing live references and platform documentation before implementation. For evergreen typographic or design-history references, verify source identity and rights but do not imply that every principle has recently changed. Keep source inspection dates; do not silently roll old evidence forward.
