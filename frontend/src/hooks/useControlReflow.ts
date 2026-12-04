import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import { prefersReducedMotion } from "../components/disclosure-motion";

const REFLOW: KeyframeAnimationOptions = { duration: 220, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };
const CONTENT_ENTRANCE: KeyframeAnimationOptions = { duration: 200, easing: "ease-out" };
const MIN_CHANGE_PX = 0.5;

/**
 * Eases a row of controls from one layout to the next when their contents
 * change together. Controls are the descendants marked `data-reflow="<id>"`:
 * one that stays goes from the width and place it was drawn at to its new
 * ones, and one that is new fades in. `contentRef`, the list they filter, fades
 * in with them. Call the returned `capture` just before the state change;
 * `version` changes with that change. A change part way through another carries
 * on from what is drawn. Reduced motion changes at once.
 *
 * The motion waits for the changed page to be painted once: a long list's first
 * frame can take longer than the motion itself, which then was never seen.
 */
export function useControlReflow(
  ref: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  version: unknown,
): () => void {
  const before = useRef<Map<string, DOMRect> | null>(null);
  const running = useRef<Animation[]>([]);

  const capture = useCallback(() => {
    const container = ref.current;
    before.current = container
      ? new Map(controlsIn(container).map((control) => [control.dataset.reflow!, control.getBoundingClientRect()]))
      : null;
  }, [ref]);

  useLayoutEffect(() => {
    const container = ref.current;
    const drawn = before.current;
    before.current = null;
    if (!container || !drawn) return;
    for (const animation of running.current) animation.cancel();
    running.current = [];
    if (prefersReducedMotion(container) || typeof container.animate !== "function") return;

    const controls = controlsIn(container).map((control) => ({
      control,
      from: drawn.get(control.dataset.reflow!),
      to: control.getBoundingClientRect(),
    }));
    const animate = (element: HTMLElement, frames: Keyframe[], timing = REFLOW) => {
      const animation = element.animate(frames, timing);
      animation.pause();
      running.current.push(animation);
    };
    for (const { control, from, to } of controls) {
      if (!from) {
        animate(control, [{ opacity: 0 }, { opacity: 1 }]);
      } else if (Math.abs(from.width - to.width) >= MIN_CHANGE_PX) {
        // Min and max, so a flexed control follows too.
        animate(control, [
          { minWidth: `${from.width}px`, maxWidth: `${from.width}px` },
          { minWidth: `${to.width}px`, maxWidth: `${to.width}px` },
        ]);
      }
    }
    // The widths carry their neighbours along; what they leave (a control gone
    // or new, a wrapped row) is made up by moving.
    const moves = controls.flatMap(({ control, from }) => {
      if (!from) return [];
      const start = control.getBoundingClientRect();
      const x = from.left - start.left;
      const y = from.top - start.top;
      return Math.hypot(x, y) >= MIN_CHANGE_PX ? [{ control, x, y }] : [];
    });
    for (const { control, x, y } of moves) {
      animate(control, [{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }]);
    }
    if (contentRef.current) animate(contentRef.current, [{ opacity: 0 }, { opacity: 1 }], CONTENT_ENTRANCE);

    const started = running.current;
    let frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(() => {
        for (const animation of started) animation.play();
      });
    });
    return () => {
      window.cancelAnimationFrame(frame);
      // Never left paused at its first frame.
      for (const animation of started) if (animation.playState === "paused") animation.cancel();
    };
  }, [contentRef, ref, version]);

  return capture;
}

function controlsIn(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>("[data-reflow]")];
}
