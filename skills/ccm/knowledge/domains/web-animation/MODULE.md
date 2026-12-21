# Web animation and motion engineering

> Load when: UI motion, transitions, micro-interactions, page/route transitions, scroll-linked effects, parallax, hero animations; Motion (`motion/react`, formerly framer-motion), GSAP + ScrollTrigger/SplitText, Web Animations API (`el.animate`), CSS `@keyframes`/`transition`/`@starting-style`, scroll-driven animations (`animation-timeline`), View Transitions (`startViewTransition`, `@view-transition`), Lottie/dotLottie, Rive; janky animation, `prefers-reduced-motion`. Skip when: canvas/WebGL games or 3D scenes (`../game-dev/MODULE.md`, `../graphics-media/MODULE.md`), video rendering (Remotion: `../graphics-media/MODULE.md`), INP not caused by animation (`../frontend/platform-and-inp.md`). Pairs with: `../accessibility-a11y/MODULE.md`, `../css-design-systems/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Libraries in `package.json`: `motion`/`framer-motion`, `gsap` (+ `@gsap/react`), `lottie-web`, `@lottiefiles/dotlottie-*`, `@rive-app/*`, `react-spring`, `animejs`. More than one general engine = consolidation candidate.
2. Reduced motion coverage: `grep -rnE "prefers-reduced-motion|useReducedMotion|reducedMotion|matchMedia\(.\(prefers-reduced" src`. None found = every animation is a WCAG and vestibular risk.
3. What is animated: `grep -rnE "@keyframes|transition:|animate\(|gsap\.(to|from)" src`, then look for `top|left|width|height|margin|box-shadow` in those blocks.
4. Scroll work: `addEventListener('scroll'`, `onScroll`, `ScrollTrigger`, `animation-timeline`, IntersectionObserver.
5. Cleanup: GSAP inside `useEffect` without `useGSAP`/`gsap.context().revert()`, WAAPI animations not cancelled, observers not disconnected.
6. Field data: INP and LoAF attribution (see `../frontend/platform-and-inp.md`) and CLS from entrance animations.

## Defaults
| Need | Default (verified 2026-12) | Deviate when |
|---|---|---|
| Hover/press/open-close state | CSS transitions; top-layer entry/exit with `@starting-style` + `transition-behavior: allow-discrete` (Baseline 2024-08). Transitioning `display` itself is not Baseline (no Firefox) and `overlay` is Chromium-only: there the exit is simply skipped | sequence depends on runtime data: WAAPI |
| Imperative one-off | WAAPI `el.animate(keyframes, { duration, easing, fill })` (widely available) | timelines with labels and nesting: GSAP |
| React presence, layout, gestures | Motion 15.0 (`motion/react`), `LazyMotion` + `m`, `<MotionConfig reducedMotion="user">` at root | static sites: CSS only |
| Timelines, SVG morph, text split, scroll storytelling | GSAP 3.15 (all plugins free under the GSAP standard no-charge licence, not OSI) + `useGSAP` | your product is a no-code animation builder: licence prohibits; use Motion/WAAPI |
| Scroll-linked progress/reveal | CSS scroll-driven animations (`scroll()`, `view()`), Baseline 2026-10-27 (Firefox 159, Safari 26) | pinning, scrubbed multi-step scenes: GSAP ScrollTrigger |
| Route/page transitions | View Transitions: same-document (Baseline 2025-10-14), cross-document `@view-transition { navigation: auto }` (Baseline 2026-12-08) | must animate in older engines: Motion `AnimatePresence` |
| Designer vector animation | dotLottie (`.lottie`, zipped) with `@lottiefiles/dotlottie-web` 0.84, WASM self-hosted | a few tiny icons: lottie-web 5.13 light build, or CSS/SVG |
| Interactive vector (state machines, inputs) | Rive (`@rive-app/canvas` 2.61) | simple loops: Lottie or CSS |
| Durations (rule of thumb, not a standard) | micro 100-150 ms, UI panels 200-300 ms, large/page 300-500 ms; exits ~25% shorter than entries | gesture-driven: springs, no fixed duration |
| Easing | `ease-out`-like curves for entries, `ease-in` for exits, springs for drag/flick; CSS `linear()` (widely 2026-06) for spring curves | brand motion tokens exist: use them |

## Rules
1. Animate `transform` (or `translate`/`scale`/`rotate`) and `opacity`; never `top/left/width/height/margin/padding` for motion: those run layout every frame. Use FLIP or Motion `layout` for size/position changes.
2. Budget per frame: 16.7 ms at 60 Hz, 8.3 ms at 120 Hz, shared with input handling. JS-driven animation on the main thread must stay well under that; prefer compositor-driven CSS/WAAPI.
3. Honour reduced motion: under `prefers-reduced-motion: reduce` replace movement, scaling, parallax, zoom and auto-scrolling with an opacity change or no animation; keep feedback that carries meaning (progress, focus).
4. Anything that moves, blinks or scrolls automatically for more than 5 s has pause/stop (WCAG 2.2.2); nothing flashes more than 3 times per second (2.3.1).
5. Application state never waits on an animation: update state immediately, animate the representation; an interrupted animation must leave correct UI.
6. Every animation is cancellable and cleaned up on unmount (GSAP `context.revert()`/`useGSAP`, `animation.cancel()`, `observer.disconnect()`); React StrictMode mounts effects twice in development.
7. Do not hide the LCP element or above-the-fold content behind an entrance animation that waits for JS; animate in from a visible state or skip on first load.
8. `will-change` only on elements about to animate, removed after; each promoted layer costs GPU memory (phones crash or flicker past a few dozen large layers).
9. No animation driven by `scroll` events with layout reads; use scroll-driven CSS, IntersectionObserver or ScrollTrigger; `touchstart`/`touchmove`/`wheel` listeners are `{ passive: true }` unless they must cancel.
10. View transitions: feature-detect `document.startViewTransition`, give each `view-transition-name` one element per snapshot (duplicates skip the transition), and wrap the motion in a reduced-motion query.
11. Lottie/Rive: lazy-load below the fold, pause when off-screen or hidden, static poster as fallback, `aria-hidden="true"` for decoration or a text alternative when it carries meaning.
12. Put the CSS `animation` shorthand before `animation-timeline`/`animation-range`: the shorthand resets `animation-timeline` to `auto`.

**Expert moves.**
- Write motion inside `@media (prefers-reduced-motion: no-preference) { … }` so the default is still; opting in is safer than opting out.
- Cap total stagger: 8 items x 40 ms reads as one gesture; 30 items x 40 ms is a 1.2 s wait. Stagger by `sibling-index()` or only the first 6-8 visible items.
- Hand gesture velocity to a spring on release (Motion drag, GSAP Inertia) so flicks feel physical; fixed-duration tweens after a drag feel broken.
- Prefer independent transform properties (`translate`, `scale`, `rotate`, widely available) so two animations do not overwrite one `transform`; use `animation-composition: add` (widely 2026-01) when they must stack.
- Animate gradients and numbers through `@property`-registered custom properties instead of JS per-frame style writes.
- Use `view-transition-class` (Baseline 2025-10) to style groups of named elements with one rule instead of one rule per name.
- For list reordering, animate with FLIP on `transform` and keep keyboard focus on the moved item; announce the move for screen readers.
- Verify on a mid-range Android at 4x CPU throttling; desktop 120 Hz hides most jank.
- Never animate `box-shadow`, `filter: blur()` or `backdrop-filter` per frame on large areas (repaint every frame): put the end-state shadow on a `::after` and animate its `opacity`.
- Reduced motion is the user's OS setting behind WCAG 2.3.3 (Animation from Interactions, AAA) and the vestibular complaints audits cite; treat it as AA in practice: keep fades, remove travel, zoom and parallax.

## Patterns
**Reduced-motion-first CSS with top-layer exit**
```css
dialog { opacity: 1; transition: opacity 150ms ease-in, display 150ms allow-discrete, overlay 150ms allow-discrete; }
dialog:not([open]) { opacity: 0; }
@starting-style { dialog[open] { opacity: 0; } }
@media (prefers-reduced-motion: no-preference) {
  dialog { transition-property: opacity, translate, display, overlay; translate: 0 0; }
  dialog:not([open]) { translate: 0 8px; }
  @starting-style { dialog[open] { translate: 0 8px; } }
}
```

**WAAPI with cancellation and reduced motion**
```ts
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
export function pulse(el: HTMLElement) {
  if (reduce.matches) return;
  const a = el.animate([{ scale: 1 }, { scale: 1.06 }, { scale: 1 }], { duration: 240, easing: 'ease-out' });
  return () => a.cancel();
}
```

**Motion (React) root config**
```tsx
import { LazyMotion, domAnimation, MotionConfig } from 'motion/react';
export const Providers = ({ children }) => (
  <MotionConfig reducedMotion="user"><LazyMotion features={domAnimation} strict>{children}</LazyMotion></MotionConfig>);
// components use `m.div` from 'motion/react-m' instead of `motion.div` to keep the bundle small
```

**GSAP in React**
```tsx
import gsap from 'gsap'; import { useGSAP } from '@gsap/react'; import { ScrollTrigger } from 'gsap/ScrollTrigger';
gsap.registerPlugin(useGSAP, ScrollTrigger);
useGSAP(() => {
  const mm = gsap.matchMedia();
  mm.add('(prefers-reduced-motion: no-preference)', () => {
    gsap.from('.step', { y: 24, opacity: 0, stagger: 0.05, scrollTrigger: { trigger: '.steps', start: 'top 80%' } });
  });
}, { scope: container });                     // reverted automatically on unmount
```

**Scroll-driven reveal (CSS)**
```css
@supports (animation-timeline: view()) {
  @media (prefers-reduced-motion: no-preference) {
    .reveal { animation: reveal linear both; animation-timeline: view(); animation-range: entry 0% cover 30%; }
  }
}
@keyframes reveal { from { opacity: 0; translate: 0 2rem; } }
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Jank on phones only | layout properties animated, too many layers, JS per frame | transform/opacity, FLIP, CSS/WAAPI, fewer layers |
| Animation runs twice / never stops in dev | GSAP/WAAPI in `useEffect` without cleanup (StrictMode) | `useGSAP` or `ctx.revert()`, `animation.cancel()` |
| Exit animation never plays | element removed before animating; top layer without `allow-discrete` | `AnimatePresence`; `@starting-style` + `display`/`overlay` transitions |
| Scroll-driven animation does nothing | `animation` shorthand after `animation-timeline` reset it | shorthand first, timeline after |
| View transition throws or is skipped | API missing; duplicate `view-transition-name` | feature-detect; unique names per snapshot |
| LCP got worse after adding hero motion | hero starts at `opacity: 0` until JS runs | start visible or CSS-only; skip on first load |
| Vestibular complaints, audit failure | no reduced-motion handling, parallax, auto-carousel | reduced-motion query, pause control |
| Lottie blocked by CSP / slow first frame | WASM fetched from CDN, `blob:` worker | self-host WASM/worker, `wasm-unsafe-eval`, preload |
| Scroll stutters while a listener runs | non-passive `touchmove`/`wheel` listener | `{ passive: true }` or CSS `touch-action` |
| Arabic headline animates as broken, unjoined letters | per-character split (SplitText `chars`, span per letter) | split Arabic by words or lines; keep the text node whole for shaping |
| Layout jumps at animation end | animating `height` then snapping to `auto` | `grid-template-rows: 0fr -> 1fr`, `interpolate-size` (Chromium), or Motion `layout` |
| Exit animation of a panel never plays (React) | `<AnimatePresence>` itself inside `{open && …}` | keep `AnimatePresence` mounted, condition inside it |
| Battery drain / frames keep running after leaving a page | `requestAnimationFrame` loop never cancelled | keep the id, `cancelAnimationFrame` in cleanup, stop when `document.hidden` |
| Dialog exit animates in Chrome, vanishes in Firefox/Safari | `display`/`overlay` transitions not supported there | accept the instant exit, or animate a wrapper and close after `animationend` |

## Security
- Untrusted Lottie JSON: lottie-web's full build evaluates After Effects expressions (needs `unsafe-eval`); use the light build or dotLottie for user-supplied files and validate size.
- CSP for WASM players: `script-src 'wasm-unsafe-eval'`; self-host WASM and workers (same-origin worker URL) instead of widening `connect-src` to CDNs.
- Rive/Lottie files from third parties are code-like assets: pin versions, serve from your origin, cap file size.
- General controls: `../security/MODULE.md`.

## Performance
- Measure in Chrome DevTools Performance (frames track, Long Animation Frames); Rendering panel: Paint flashing and Layer borders show non-composited work.
- `PerformanceObserver` with `type: 'long-animation-frame'` in the field to find scripts that drop frames (Chromium only: LoAF is not Baseline, so Safari/Firefox jank needs lab traces).
- Off-screen: pause Lottie/Rive/canvas loops via IntersectionObserver and `document.visibilityState`.
- Bundles: Motion `LazyMotion`/`m` and the `motion/mini` entry for WAAPI-only needs; GSAP core + only used plugins; dotLottie WASM about 500 KB compressed: preload only where used.
- Many simultaneous canvases: `@rive-app/canvas` (no WebGL context limit) over WebGL runtimes.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain web-animation` | fix or justify |
| Reduced motion | Playwright `page.emulateMedia({ reducedMotion: 'reduce' })`, then `await page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').length)` is 0 after load | PASS/FAIL |
| Cleanup | navigate away and back 3 times; running `document.getAnimations()` count does not grow | PASS/FAIL |
| Frames | DevTools trace with 4x CPU throttle: no frames > 50 ms during the animation | PASS/FAIL (manual or trace script) |
| Visual regression | `toHaveScreenshot({ animations: 'disabled' })` or `kit/visual.mjs` | PASS/FAIL vs baseline |
| CLS/LCP impact | `node "${CLAUDE_SKILL_DIR}/kit/smoke.mjs" --browser --audit` before and after | no regression |

## Review checklist
- [ ] Only transform/opacity (or registered properties) animated per frame.
- [ ] Reduced motion handled (CSS query, `MotionConfig`, `gsap.matchMedia`); auto-moving content pausable.
- [ ] Cleanup on unmount; animations interruptible; state not gated on animation end.
- [ ] Entrance motion does not delay LCP or cause CLS.
- [ ] View transitions feature-detected with unique names.
- [ ] Lottie/Rive lazy, paused off-screen, accessible, self-hosted WASM.
- [ ] Durations and easings from motion tokens; staggers capped.

## Go deeper
- `scroll-and-view-transitions.md`: open for scroll-driven animation timelines and ranges, scroll-snap and carousel motion, same- and cross-document view transitions with names, classes, types and framework integration.
- `libraries-motion-gsap-lottie-rive.md`: open for choosing and using Motion 15, GSAP 3.15 (licence, ScrollTrigger, SplitText, Flip), WAAPI details, dotLottie/lottie-web and Rive runtimes, plus motion tokens.

## Sources
- web-features 3.51.0 Baseline data (Apache-2.0): https://registry.npmjs.org/web-features/
- https://raw.githubusercontent.com/motiondivision/motion/main/CHANGELOG.md
- https://gsap.com/standard-license
- dotLottie web README in the 0.84.0 package (MIT): https://registry.npmjs.org/@lottiefiles/dotlottie-web
- https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/
- https://web.dev/blog/web-platform-04-2026
