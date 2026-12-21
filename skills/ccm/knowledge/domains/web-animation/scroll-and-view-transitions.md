# Scroll-driven animations and View Transitions

> Read when: building scroll progress bars, reveal-on-scroll, parallax, sticky storytelling, carousels with motion, or page/route transitions with shared elements (same-document SPA or cross-document MPA). Verified: 2026-12-21.

## Support snapshot (web-features 3.51.0)
| Feature | Baseline | Chrome / Firefox / Safari |
|---|---|---|
| Scroll-driven animations (`scroll()`, `view()`, `animation-range`) | Newly, 2026-10-27 | 115 / 159 / 26 |
| View Transitions, same-document | Newly, 2025-10-14 | 111 / 144 / 18 |
| `view-transition-class` | Newly, 2025-10-14 | 125 / 144 / 18.2 |
| Cross-document view transitions | Newly, 2026-12-08 | 126 / 162 / 18.2 |
| View transition types (`types`, `:active-view-transition-type()`) | Newly, 2026-01-13 | 125 / 147 / 18.2 |
| Element-scoped `element.startViewTransition()` | Not Baseline (Chrome 147 only) | — |
| Scroll-triggered animations (`animation-trigger`) | Not Baseline (Chrome 146 only) | — |
| Scroll-state container queries | Chromium only | — |
Older engines must get the end state without motion: wrap in `@supports` and feature detection, never hide content until an animation runs.

## Scroll-driven animations
**Two timelines.**
- `animation-timeline: scroll()` = progress of a scroller (default nearest ancestor scroller, block axis). `scroll(root inline)` for horizontal page progress.
- `animation-timeline: view()` = progress of the element crossing its scrollport. `view(block 20% 10%)` insets the viewing area.
- Named timelines: `scroll-timeline: --gallery x` on a scroller, `view-timeline: --card` on a subject; consumers use `animation-timeline: --card`. A consumer outside the subtree needs `timeline-scope: --card` on a common ancestor.

**Ranges.** `animation-range: entry 0% cover 40%` (named ranges: `cover`, `contain`, `entry`, `exit`, `entry-crossing`, `exit-crossing`). Keyframes can name ranges too: `@keyframes x { entry 0% { … } exit 100% { … } }`.

**Recipes.**
```css
/* reading progress bar */
.progress { transform-origin: 0 50%; animation: grow linear both; animation-timeline: scroll(root); }
.progress:dir(rtl) { transform-origin: 100% 50%; }
@keyframes grow { from { scale: 0 1; } }

/* parallax, opt-in only */
@media (prefers-reduced-motion: no-preference) {
  .hero-img { animation: drift linear both; animation-timeline: view(); animation-range: cover; }
}
@keyframes drift { from { translate: 0 -8%; } to { translate: 0 8%; } }
```
Traps:
1. `animation` shorthand after `animation-timeline` resets the timeline to `auto` (time-based again): write the shorthand first.
2. Duration is ignored for scroll timelines but older code sets `animation-duration: 1ms` hacks: remove them; use `auto`.
3. Use `fill-mode: both` (or `linear both` in the shorthand) so elements outside the range stay in their start/end state.
4. Animating `height`/`top` on scroll still runs layout per frame; keep to transform/opacity/clip-path.
5. `overflow: hidden` on an ancestor creates a scroller: `scroll()` then tracks that element, not the page. Use `overflow: clip` when you only want clipping.
6. Horizontal timelines in RTL: inline progress runs from the inline start (the right side), so test both directions.

**JS equivalent (no CSS change):**
```ts
if ('ScrollTimeline' in window) {
  el.animate({ opacity: [0, 1] }, { timeline: new ViewTimeline({ subject: el }), rangeStart: 'entry 0%', rangeEnd: 'cover 30%', fill: 'both' });
}
```

**When GSAP ScrollTrigger is still the right call.** Pinning with spacer management, scrubbing with smoothing (`scrub: 0.5`), snapping to labels, callbacks on enter/leave, or orchestrating many tweens per scene. Kill triggers on route change (`useGSAP` scope or `ScrollTrigger.getAll().forEach(t => t.kill())` for that view only) and call `ScrollTrigger.refresh()` after fonts/images change layout.

**Carousels.** Use `scroll-snap-type` + native scrolling for movement (works with touch, keyboard, trackpad, reduced motion); animation only decorates (scale/opacity via `view()` on each slide). Auto-advance needs a pause button and stops on hover/focus (WCAG 2.2.2).

## View Transitions, same-document (SPA)
```ts
export function transition(update: () => void | Promise<void>, types: string[] = []) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!document.startViewTransition || reduce) return void update();
  const vt = document.startViewTransition({ update, types });
  return vt.finished;
}
```
- The callback must update the DOM synchronously or return a promise that resolves after the update (frameworks: flush with `flushSync` in React or await the router's navigation promise). Rendering is paused until it settles: keep it fast (data already fetched).
- `vt.ready` resolves when pseudo-elements exist (custom WAAPI on `::view-transition-*`), `vt.finished` after the animation; `vt.skipTransition()` to abort.
- Default animation is a cross-fade of the root. Shared elements: `view-transition-name: product-42` on the thumbnail in the old state and on the hero in the new state. Names must be unique in each snapshot; set them dynamically (`style.viewTransitionName`) on the clicked item only.
- Style groups with `view-transition-class: card` and target `::view-transition-group(*.card)`.
- Types (`types: ['forward']`, CSS `:active-view-transition-type(forward)`) let back and forward navigation animate in mirrored directions; mirror again in RTL. web-features lists the options form `startViewTransition({ update, types })` inside the same-document feature (Baseline 2025-10-14) and the types API under `active-view-transition` (Baseline 2026-01-13, Firefox 147): for Firefox 144-146 users call `startViewTransition(update)` and set direction with a class on `<html>` instead.
- Wrap custom animations in `@media (prefers-reduced-motion: no-preference)`; the update still happens without motion.
- React 19.3 ships a stable `<ViewTransition>` component (see `../frontend/MODULE.md`); prefer it inside React apps over calling the DOM API around state updates.

## View Transitions, cross-document (MPA)
```css
@view-transition { navigation: auto; }                  /* opt-in on BOTH pages, same origin */
@media (prefers-reduced-motion: reduce) { @view-transition { navigation: none; } }
.site-header { view-transition-name: header; }
```
- Both documents must opt in and be same-origin; works with full page loads (Astro, server-rendered sites, classic multi-page apps).
- `pageswap`/`pagereveal` events let you set names or types per navigation (`event.viewTransition.types.add('back')`).
- Render-blocking: the new page shows after its first render; keep pages fast or the transition delays navigation. `<link rel="expect" href="#main" blocking="render">` waits for a specific element; use sparingly.
- Large DOM snapshots cost memory: name only a few elements (header, hero, active card).

## Checklist
- [ ] Feature-detected; content visible and correct without the animation.
- [ ] Reduced motion disables movement for both scroll-driven and view transitions.
- [ ] Unique `view-transition-name` per snapshot; names set only on the involved items.
- [ ] Shorthand before `animation-timeline`; `fill-mode` both; no layout properties.
- [ ] RTL direction checked for horizontal progress and slide directions.
- [ ] ScrollTrigger instances killed on route change; refresh after late layout shifts.

## Sources
- web-features 3.51.0 Baseline data (Apache-2.0): https://registry.npmjs.org/web-features/
- https://web.dev/blog/web-platform-04-2026
- https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/
