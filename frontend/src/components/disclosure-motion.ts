import type { MouseEvent } from "react";

/** The app's own Reduce Motion setting (`.motion-paused`) or the system's. */
export function prefersReducedMotion(element: Element): boolean {
  return element.closest(".motion-paused") !== null
    || Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

/**
 * Summary clicks for the animated disruption lists (My Commutes, My Stations):
 * `<details>` with a `.saved-commute-impact-content-wrapper` around its body.
 *
 * Opening starts from the closed rows for one frame (`opening`), so the very
 * first open animates too: a closed `<details>` never lays out its body, which
 * otherwise appears already open. Closing holds the body open behind
 * `collapsing` until its transition (`--disclosure-motion`) has finished, not
 * for a set time, which cut off its last frames; a click before then turns it
 * back from where it is. The element's `toggle` event still reports each
 * change. Reduced motion opens and closes at once, as a plain `<details>`.
 */
export function handleAnimatedDisclosureClick(event: MouseEvent<HTMLDetailsElement>) {
  const target = event.target as HTMLElement;
  const summary = target.closest("summary");
  if (!summary || summary.parentElement !== event.currentTarget) return;
  const details = event.currentTarget;
  if (prefersReducedMotion(details)) return;
  event.preventDefault();
  const wrapper = details.querySelector<HTMLElement>(".saved-commute-impact-content-wrapper");
  if (details.classList.contains("collapsing")) {
    // Its transition is replaced by the one back, so it never finishes and never closes the list.
    details.classList.remove("collapsing");
    return;
  }
  if (details.open) {
    details.classList.add("collapsing");
    Promise.all(wrapper?.getAnimations().map((animation) => animation.finished) ?? []).then(() => {
      if (!details.classList.contains("collapsing")) return;
      details.open = false;
      details.classList.remove("collapsing");
    }, () => undefined);
    return;
  }
  details.classList.add("opening");
  details.open = true;
  // Lay out the closed state before letting it transition open.
  if (wrapper) void getComputedStyle(wrapper).gridTemplateRows;
  void details.offsetHeight;
  details.classList.remove("opening");
}
