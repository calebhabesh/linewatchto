import type { MouseEvent } from "react";
import { followScrollTo, SCROLL_TAKEOVER_EVENTS } from "./follow-scroll";

/** The app's own Reduce Motion setting (`.motion-paused`) or the system's. */
export function prefersReducedMotion(element: Element): boolean {
  return element.closest(".motion-paused") !== null
    || Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

/** Room left below a section the panel scrolled to show, so its bottom edge does not touch the panel's. */
const REVEAL_BOTTOM_GAP = 12;

function transitionsFinished(element: Element | null | undefined): Promise<void> {
  // A transition turned back is cancelled, not finished: either way it has stopped.
  return Promise.all(element?.getAnimations().map((animation) => animation.finished) ?? [])
    .then(() => undefined, () => undefined);
}

function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
    const overflowY = getComputedStyle(node).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return null;
}

/**
 * Scrolls the least the section's scroller allows so an opened section shows whole, its header
 * staying in view when it is taller than the scroller. A section already in view does not move.
 * Given `until`, it follows the section as it grows, frame by frame, so the scroll and the
 * opening are one movement; it stops when `until` settles or the rider scrolls or presses a key.
 */
export function revealOpenedSection(section: HTMLElement, until?: Promise<unknown>) {
  const scroller = scrollParent(section);
  if (!scroller) return;
  const step = () => {
    const box = scroller.getBoundingClientRect();
    const style = getComputedStyle(scroller);
    const top = box.top + scroller.clientTop + (parseFloat(style.scrollPaddingTop) || 0);
    const bottom = box.top + scroller.clientTop + scroller.clientHeight - (parseFloat(style.scrollPaddingBottom) || 0);
    const rect = section.getBoundingClientRect();
    const shift = Math.min(rect.bottom + REVEAL_BOTTOM_GAP - bottom, rect.top - top);
    // Instant: the panel's own smooth scroll-behavior would restart on every frame and lag behind.
    if (shift > 0.5) scroller.scrollBy({ top: shift, behavior: "instant" });
  };
  if (!until) {
    step();
    return;
  }
  let stopped = false;
  let settled = false;
  const stop = () => {
    stopped = true;
  };
  for (const type of SCROLL_TAKEOVER_EVENTS) scroller.addEventListener(type, stop, { passive: true, once: true });
  const cleanup = () => {
    for (const type of SCROLL_TAKEOVER_EVENTS) scroller.removeEventListener(type, stop);
  };
  void until.then(() => {
    settled = true;
  });
  const frame = () => {
    if (stopped || !section.isConnected || !(section as HTMLDetailsElement).open || section.classList.contains("collapsing")) {
      cleanup();
      return;
    }
    step();
    if (settled) {
      cleanup();
      return;
    }
    window.requestAnimationFrame(frame);
  };
  window.requestAnimationFrame(frame);
}

/** Room left above a section a jump scrolled to, where the panel is tall enough to bring it to the top. */
const JUMP_TOP_GAP = 8;

/**
 * Scrolls a station or stop panel to one of its sections, opening it first if it is closed, and
 * follows it while it opens and loads. `onArrive` runs once the scroll gets there.
 */
export function jumpToPanelSection(section: HTMLElement, { reducedMotion, onArrive }: {
  reducedMotion?: boolean;
  onArrive?: () => void;
} = {}) {
  const scroller = scrollParent(section);
  if (!scroller) return;
  const still = reducedMotion || prefersReducedMotion(section);
  if (section instanceof HTMLDetailsElement) openSection(section, still);
  followScrollTo(section, {
    scroller,
    still,
    gap: JUMP_TOP_GAP,
    isCancelled: () => section.classList.contains("collapsing"),
    onArrive,
  });
}

/** Opens a section from code with the motion its summary gives it, or turns one still closing back open. */
function openSection(details: HTMLDetailsElement, still: boolean) {
  const closing = details.classList.contains("collapsing");
  if (details.open && !closing) return;
  const body = details.querySelector<HTMLElement>(":scope > .station-section-body");
  if (still) {
    details.classList.remove("collapsing");
    details.open = true;
  } else if (closing) {
    details.classList.remove("collapsing");
    settleExpanding(details, body, false);
  } else {
    openFromClosedRows(details, body);
    settleExpanding(details, body, false);
  }
}

/**
 * Opening starts from the closed rows for one frame (`opening`), so the very first open animates
 * too: a closed `<details>` never lays out its body, which otherwise appears already open; it is
 * `expanding` until the body's transition ends. Closing holds the body open behind `collapsing`
 * until its transition (`--disclosure-motion`) has finished, not for a set time, which cut off its
 * last frames; a click before then turns it back from where it is. The element's `toggle` event
 * still reports each change. Reduced motion opens and closes at once, as a plain `<details>`.
 */
function handleDisclosureClick(event: MouseEvent<HTMLDetailsElement>, bodySelector: string, reveal: boolean) {
  const target = event.target as HTMLElement;
  const summary = target.closest("summary");
  if (!summary || summary.parentElement !== event.currentTarget) return;
  const details = event.currentTarget;
  if (prefersReducedMotion(details)) {
    // The native toggle follows this click; show the section once it has opened.
    if (reveal && !details.open) {
      window.requestAnimationFrame(() => {
        if (details.open) revealOpenedSection(details);
      });
    }
    return;
  }
  event.preventDefault();
  const wrapper = details.querySelector<HTMLElement>(bodySelector);
  if (details.classList.contains("collapsing")) {
    // Its transition is replaced by the one back, so it never finishes and never closes the list.
    details.classList.remove("collapsing");
    settleExpanding(details, wrapper, reveal);
    return;
  }
  if (details.open) {
    details.classList.remove("expanding");
    details.classList.add("collapsing");
    void transitionsFinished(wrapper).then(() => {
      if (!details.classList.contains("collapsing")) return;
      details.open = false;
      details.classList.remove("collapsing");
    });
    return;
  }
  openFromClosedRows(details, wrapper);
  settleExpanding(details, wrapper, reveal);
}

function openFromClosedRows(details: HTMLDetailsElement, wrapper: HTMLElement | null) {
  details.classList.add("opening");
  details.open = true;
  // Lay out the closed state before letting it transition open.
  if (wrapper) void getComputedStyle(wrapper).gridTemplateRows;
  void details.offsetHeight;
  details.classList.remove("opening");
}

function settleExpanding(details: HTMLDetailsElement, wrapper: HTMLElement | null, reveal: boolean) {
  details.classList.add("expanding");
  const finished = transitionsFinished(wrapper);
  void finished.then(() => {
    // A close started meanwhile owns the classes now.
    if (!details.classList.contains("collapsing")) details.classList.remove("expanding");
  });
  if (reveal) revealOpenedSection(details, finished);
}

/**
 * Summary clicks for the animated disruption lists (My Commutes, My Stations):
 * `<details>` with a `.saved-commute-impact-content-wrapper` around its body.
 */
export function handleAnimatedDisclosureClick(event: MouseEvent<HTMLDetailsElement>) {
  handleDisclosureClick(event, ".saved-commute-impact-content-wrapper", false);
}

/**
 * Summary clicks for a station or stop panel's sections (`.station-section`, body in
 * `.station-section-body`): the shared opening motion, and the panel scrolls to show what opened.
 */
export function handleStationSectionClick(event: MouseEvent<HTMLDetailsElement>) {
  handleDisclosureClick(event, ":scope > .station-section-body", true);
}
