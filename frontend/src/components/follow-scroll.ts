/** Input that hands scrolling back to the rider. */
export const SCROLL_TAKEOVER_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

const CORRECTION_MS = 180;
const activeScrolls = new WeakMap<HTMLElement, () => void>();

/**
 * Scrolls to a target whose place is still changing: a section that is opening, or one below content
 * that loads as it comes into view. `scrollIntoView` measures once, at the start, and then stops
 * short or overshoots; this reads the destination again on every frame. It ends with the target at
 * the top of the scroller, or the scroller at its end, and stops if the rider takes over.
 */
export function followScrollTo(target: HTMLElement, { scroller, still, gap, holdMs = 800, isCancelled, onArrive }: {
  scroller: HTMLElement;
  /** Goes there at once: Reduce Motion. */
  still: boolean;
  /** Room left above the target; its own `scroll-margin-top` when left out. */
  gap?: number;
  /** How long it keeps the target in place once nothing has moved, for content still loading in. */
  holdMs?: number;
  isCancelled?: () => boolean;
  onArrive?: () => void;
}) {
  activeScrolls.get(scroller)?.();

  const isPage = scroller === document.scrollingElement;
  const topGap = gap ?? (parseFloat(getComputedStyle(target).scrollMarginTop) || 0);
  const destination = () => {
    const scrollerTop = isPage ? 0 : scroller.getBoundingClientRect().top + scroller.clientTop;
    const top = scroller.scrollTop + target.getBoundingClientRect().top - scrollerTop - topGap;
    return Math.max(0, Math.min(top, scroller.scrollHeight - scroller.clientHeight));
  };
  // What is left to scroll shrinks to nothing, so a destination that moves carries the scroll with it.
  let distance = destination() - scroller.scrollTop;
  let duration = still || Math.abs(distance) < 2 ? 0 : Math.min(560, 280 + Math.abs(distance) * 0.15);
  let startedAt = performance.now();
  let arrived = false;
  let settledAt = 0;
  let frameId = 0;

  const stop = () => {
    window.cancelAnimationFrame(frameId);
    for (const type of SCROLL_TAKEOVER_EVENTS) scroller.removeEventListener(type, stop);
    if (activeScrolls.get(scroller) === stop) activeScrolls.delete(scroller);
  };
  const step = (now: number) => {
    if (!target.isConnected || isCancelled?.()) {
      stop();
      return;
    }
    const end = destination();
    if (arrived && now - startedAt >= duration && Math.abs(end - scroller.scrollTop) > 1) {
      // Something moved after the scroll arrived: ease over to it instead of jumping.
      distance = end - scroller.scrollTop;
      duration = still ? 0 : CORRECTION_MS;
      startedAt = now;
      settledAt = now + duration;
    }
    const progress = duration === 0 ? 1 : Math.min(1, Math.max(0, (now - startedAt) / duration));
    const remaining = progress < 0.5 ? 1 - 4 * progress ** 3 : 4 * (1 - progress) ** 3;
    const next = end - distance * remaining;
    // Instant: a scroller's own smooth scroll-behavior would restart on every frame and lag behind.
    if (Math.abs(next - scroller.scrollTop) > 0.5) scroller.scrollTo({ top: next, behavior: "instant" });
    if (progress === 1 && !arrived) {
      arrived = true;
      settledAt = now;
      onArrive?.();
    }
    if (arrived && now - settledAt >= holdMs) {
      stop();
      return;
    }
    frameId = window.requestAnimationFrame(step);
  };

  for (const type of SCROLL_TAKEOVER_EVENTS) scroller.addEventListener(type, stop, { passive: true });
  activeScrolls.set(scroller, stop);
  frameId = window.requestAnimationFrame(step);
}
