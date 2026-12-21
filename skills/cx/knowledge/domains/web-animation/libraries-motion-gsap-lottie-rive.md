# Choosing and using animation engines: WAAPI, Motion, GSAP, Lottie, Rive

> Read when: picking an animation library, upgrading Motion/framer-motion or GSAP, integrating Lottie or Rive files, fixing leaks or double animations in React, defining motion tokens, or checking licences. Versions re-read from the npm registry 2026-12-21 (unchanged since 2026-12-19): motion 15.0.3 (MIT), gsap 3.15.1 (GSAP standard no-charge licence), lottie-web 5.13.0 (MIT), @lottiefiles/dotlottie-web 0.84.0 (MIT), @rive-app/canvas 2.61.0 (MIT). Verified: 2026-12-21.

## Decision table
| Situation | Pick | Reason |
|---|---|---|
| A few transitions on state change | CSS | zero JS, compositor-friendly, easy reduced-motion |
| Imperative effect from JS (shake, pulse, counter) | WAAPI | built in, promise-based, cancellable |
| React: enter/exit, shared layout, drag, reorder | Motion | `AnimatePresence`, `layout`, gestures with springs |
| Long choreographed timelines, SVG morph/draw, text splitting, pinned scroll scenes | GSAP | timeline control, plugins, ScrollTrigger |
| Illustrations made in After Effects / Lottie Creator | dotLottie | designer workflow, compressed, themable |
| Interactive characters/controls reacting to input | Rive | state machines and inputs inside the asset |
| Game-like scenes, particles, thousands of objects | canvas/WebGL | see `../game-dev/MODULE.md` |
Pick one general engine per app (CSS/WAAPI + Motion, or CSS/WAAPI + GSAP); two overlapping engines double bundle cost and reduced-motion work.

## WAAPI details worth knowing
- `const a = el.animate(keyframes, { duration, easing, fill: 'both', composite: 'add' })`; `await a.finished` (rejects on cancel: catch it).
- `fill: 'forwards'` keeps animation effects alive forever (memory, and they override later style changes); prefer `a.commitStyles(); a.cancel();` to persist the end state.
- `document.getAnimations()` / `el.getAnimations({ subtree: true })` to find and cancel running animations (also includes CSS animations/transitions).
- Easing: CSS easing strings including `linear(0, 0.6 20%, 1.04 45%, 1)` for spring-like curves.
- `animation.updatePlaybackRate()` for smooth speed changes; `reverse()` for interrupted toggles.

## Motion 15 (motion.dev, formerly framer-motion)
- Import from `motion/react`; the `framer-motion` package is now an implementation dependency of `motion` (same version). Upgrade both together if both appear in a lockfile.
- 13.0 removed the optional `@emotion/is-prop-valid` dependency: pass `<MotionConfig isValidProp={isPropValid}>` yourself if you relied on prop filtering.
- 15.0: SVG values (`cx`, `r`, `strokeWidth`) are written as styles where possible; `AnimatePresence` applies `inert` to exiting elements (they leave the tab order and the accessibility tree immediately); `opacity: 0` on mount is rendered as `0.001`; `layout` and `drag` load on demand (about 30% smaller initial bundle); first 100 projecting layout nodes get `will-change`.
- Bundle: `LazyMotion` + `m` components (`motion/react-m`) with `domAnimation` (no layout/drag), `domDrag` (drag without layout, 15.0) or `domMax`; `motion/mini` for a WAAPI-only `animate()`.
- 14.0 removed the internal APIs kept for `framer-motion` 13.0-13.4: a lockfile with `motion` 14+ next to an old `framer-motion` 13.x (often via a UI kit) breaks; align versions or dedupe.
- Reduced motion: `<MotionConfig reducedMotion="user">` (`"always" | "never" | "user"`) disables transform/layout animations and keeps opacity/colour; `useReducedMotion()` for custom branches.
- `AnimatePresence`: direct children need stable `key`s; `mode="wait"` for sequential swaps, `"popLayout"` for lists; exit animations need the element to stay mounted until done, so never conditionally render the `AnimatePresence` itself.
- `layout` animations use transforms (FLIP); add `layout="position"` when only position changes to avoid text scale distortion; `LayoutGroup` for siblings that affect each other.
- Springs: `type: 'spring', bounce: 0.2, visualDuration: 0.3` keeps durations designable.

## GSAP 3.15
- Licence: the GSAP standard no-charge licence (Webflow) allows commercial use, including all former bonus plugins (SplitText, MorphSVG and others); it prohibits use inside tools that let users build visual animations without code and compete with Webflow, and is not an open-source licence. Record it in your licence inventory.
- React: `@gsap/react` `useGSAP(fn, { scope, dependencies })` creates a `gsap.context` and reverts on unmount; event handlers created later use `contextSafe`.
- `gsap.matchMedia()` for breakpoints and `(prefers-reduced-motion: no-preference)`; everything created inside reverts when the query stops matching.
- Register plugins once at module level: `gsap.registerPlugin(ScrollTrigger, SplitText, Flip)`.
- SplitText: re-split on resize/font load with `autoSplit: true` and build tweens in `onSplit` (returning them lets GSAP revert them); keep the text readable for screen readers with the `aria` option (`"auto" | "hidden" | "none"`; `auto` labels the parent and hides the pieces). Never split Arabic into characters: letters lose their joined forms; split by words or lines only.
- Flip plugin: capture `Flip.getState(targets)`, change the DOM, `Flip.from(state, { duration, ease })`, same idea as Motion `layout` for non-React code.
- Prefer `x`, `y`, `scale`, `autoAlpha` (opacity + visibility) over `left/top/display`.
- SSR: import inside client components; never run tweens during server render.
- npm also carries a GSAP 4 pre-release (`beta` tag 4.0.0-beta.6 on 2026-12-21); production stays on the `latest` 3.15 line until 4.0 ships with a migration guide.

## Lottie and dotLottie
- `.lottie` = ZIP container with one or more Lottie animations plus assets, theming and interactivity; `.json` = single Lottie. Convert large JSON to `.lottie` to cut transfer size.
- `@lottiefiles/dotlottie-web` renders with a WASM engine (about 500 KB compressed) fetched from a CDN on first player creation. Production: self-host it with `setWasmUrl()` (call before `preload()`), add `<link rel="preload" as="fetch" crossorigin>` for above-the-fold players (the version in the URL must match the package), and with a strict CSP self-host the worker (`DotLottieWorker.setWorkerUrl`, same origin) since the default worker uses a `blob:` URL.
- `lottie-web` 5.13: SVG renderer is crisp and accessible to inspection, canvas renderer is faster for many layers; the light build drops expression support (safer for untrusted files and needs no `unsafe-eval`).
- Always: `autoplay` only when visible, `loop` only for loaders, pause on `visibilitychange` and off-screen, honour reduced motion by showing a chosen static frame.
- Accessibility: decorative = `aria-hidden="true"` on the container; meaningful = `role="img"` + translated `aria-label`.

## Rive
- `.riv` binary with artboards, animations and state machines; drive inputs from code (`stateMachineInputs(...)` then set `value` or `fire()`), listen to events for analytics or sound.
- Runtimes: `@rive-app/canvas` (Canvas2D, small, many instances, no WebGL context limit) vs WebGL-based packages for heavy vector effects; React wrappers `@rive-app/react-canvas` 4.45.
- Size the canvas for `devicePixelRatio` (cap at 2 on phones), call `resizeDrawingSurfaceToCanvas()` on resize, `cleanup()` on unmount.
- Free-plan exports play a Rive splash screen, per the package README: check the plan before shipping a branded asset.
- Text in Rive files is not readable by screen readers or translation tools: keep real text in HTML for anything meaningful, and ship Arabic text runs only after checking shaping in the target runtime.

## Motion tokens (put them in the design system)
```css
:root {
  --dur-1: 100ms; --dur-2: 150ms; --dur-3: 200ms; --dur-4: 300ms; --dur-5: 500ms;
  --ease-out: cubic-bezier(0.2, 0, 0, 1); --ease-in: cubic-bezier(0.4, 0, 1, 1);
  --ease-spring: linear(0, 0.35 12%, 0.82 28%, 1.02 45%, 1.01 60%, 1);
}
@media (prefers-reduced-motion: reduce) { :root { --dur-4: 0ms; --dur-5: 0ms; } }
```
DTCG supports `duration` and `cubicBezier` token types, so these can live in `.tokens.json` (see `../css-design-systems/tokens-dtcg-pipeline.md`). Mirror them in JS for Motion/GSAP from the generated TS tokens, never by retyping numbers.

## Sources
- https://raw.githubusercontent.com/motiondivision/motion/main/CHANGELOG.md
- https://gsap.com/standard-license
- dotLottie web README (0.84.0 package, MIT): https://registry.npmjs.org/@lottiefiles/dotlottie-web
- Rive canvas README (2.61.0 package, MIT): https://registry.npmjs.org/@rive-app/canvas
- https://www.designtokens.org/tr/2025.10/format/
