import { useLayoutEffect, useRef, type RefObject } from "react";

/** Leaving: gone quickly, before the toolbar gliding toward it arrives. */
const EXIT: KeyframeAnimationOptions = { duration: 140, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" };
/** Returning: just after the toolbar has started to make room. */
const ENTRANCE: KeyframeAnimationOptions = { duration: 200, delay: 80, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "backwards" };
const SHOWN: Keyframe = { opacity: 1, transform: "none", transformOrigin: "right center" };
const FADED: Keyframe = { opacity: 0, transform: "scale(0.96)", transformOrigin: "right center" };

/**
 * Takes the first item of a right-aligned row out (`out`) and back, with one
 * change of layout and no animated layout. Leaving, the item is lifted out of
 * the row where it is drawn (absolutely positioned there) and fades out in
 * place; returning, it takes its place at once and fades in. The row's other
 * items hold still (the row is right-aligned), and anything placed against the
 * row is placed once (`settle`). Only opacity and transform animate, on the
 * compositor: animating the item's width laid the page out every frame, and
 * dropped most of its frames while a Map View was loading. Out, the item is
 * `hidden` and inert. Web Animations only: no stylesheet keyframes.
 *
 * `when` resolves once the change may show (a map view switch's crossfade):
 * until then the item stays as it is. The first render and reduced motion
 * change at once.
 */
export function useRowItemFade(
  ref: RefObject<HTMLElement | null>,
  out: boolean,
  options: { reducedMotion: boolean; when?: () => Promise<void>; settle?: () => void },
): void {
  const first = useRef(true);
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    optionsRef.current = options;
  });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (first.current) {
      first.current = false;
      element.hidden = out;
      element.inert = out;
      return;
    }
    let cancelled = false;
    let animation: Animation | null = null;
    const apply = () => {
      // A switch reversed before it showed leaves the item where it is.
      if (cancelled || element.hidden === out) return;
      const { reducedMotion, settle } = optionsRef.current;
      const still = reducedMotion
        || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
        || typeof element.animate !== "function";
      element.inert = out;
      if (still) {
        element.hidden = out;
        settle?.();
        return;
      }
      // While it fades, what is placed against the row keeps its state (the right-hand
      // buttons' captions, observeDesktopControlRail). Leaving, that is the state it
      // has; returning, it is settled first with the item back in the row.
      if (out) {
        element.dataset.fading = "true";
        lift(element);
        settle?.();
      } else {
        element.hidden = false;
        settle?.();
        element.dataset.fading = "true";
      }
      const current = element.animate(out ? [SHOWN, FADED] : [FADED, SHOWN], out ? EXIT : ENTRANCE);
      animation = current;
      // A fade cut short (the view switched back) lands where it was going.
      const finish = () => {
        element.hidden = out;
        for (const property of ["position", "left", "top", "width"]) element.style.removeProperty(property);
        delete element.dataset.fading;
        if (current.playState !== "idle") current.cancel();
      };
      current.onfinish = finish;
      current.oncancel = finish;
    };
    const when = optionsRef.current.when;
    if (when) void when().then(apply);
    else apply();
    return () => {
      cancelled = true;
      animation?.cancel();
    };
  }, [out, ref]);
}

/** Takes an element out of the flow, absolutely positioned where it is drawn. */
function lift(element: HTMLElement): void {
  const drawn = element.getBoundingClientRect();
  element.style.position = "absolute";
  element.style.width = `${drawn.width}px`;
  const container = element.offsetParent;
  const box = container && container !== document.body
    ? container.getBoundingClientRect()
    : { left: -window.scrollX, top: -window.scrollY };
  element.style.left = `${drawn.left - box.left - (container?.clientLeft ?? 0)}px`;
  element.style.top = `${drawn.top - box.top - (container?.clientTop ?? 0)}px`;
}
