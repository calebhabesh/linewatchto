/**
 * A System Map ⇄ Map View switch (NetworkMap) holds the old view on screen
 * until the new one has drawn, then crossfades them. Chrome that changes with
 * the view (the right-hand Train Markers panel, and the toolbar placed beside
 * it) waits for that crossfade and moves with it, in one beat, instead of
 * moving ahead of the maps while the new view is still loading.
 *
 * The view toggles answer the press before any of that work starts: a press
 * marks the switch (`markMapViewSwitchPressed`), every toggle shows it as
 * switching from the next frame (`useMapViewSwitchState`), and the view
 * changes a frame later. A switch still waiting for its new view
 * `MAP_VIEW_SWITCH_WAIT_INDICATOR_MS` after the press shows a spinner on the
 * toggle; a switch to a parked view never does.
 */

import type { MapViewPreference } from "./visual-preferences.ts";

/** The maps' crossfade; the toolbar's move during a switch uses the same timing. */
export const MAP_VIEW_CROSSFADE: KeyframeAnimationOptions = {
  duration: 140,
  easing: "cubic-bezier(0.4, 0, 0.2, 1)",
};

/**
 * From the start of a switch to a view that is not parked, a veil in the new
 * view's ground colour fades in over the old view, part of the way, so the map
 * still reads; the new view then crossfades in over it (or, leaving the Map
 * View, the veil fades out with it). Only the veil's opacity animates.
 */
export const MAP_VIEW_SWITCH_VEIL = {
  opacity: 0.45,
  timing: { duration: 180, easing: "cubic-bezier(0.2, 0, 0, 1)" } satisfies KeyframeAnimationOptions,
};

/**
 * A switch still waiting for its new view this long after the press shows the
 * toggle's spinner. A first Map View open on a fast desktop crossfades at
 * about 330-345 ms (December 2026), so at 300 the spinner flicked on for a
 * frame just before the maps changed.
 */
export const MAP_VIEW_SWITCH_WAIT_INDICATOR_MS = 400;
/** A press that starts no switch within this long (nothing to switch to) stops showing as switching. */
const MAP_VIEW_SWITCH_PRESS_TIMEOUT_MS = 600;

/**
 * Only delay leaving Map View when an exit animation (the desktop layer deck
 * roll-up via `onTransitionStart`) needs time to finish. Switching
 * System Map → Map View and mobile switches run immediately.
 */
export function shouldDelayMapViewToggle({
  nextView,
  hasTransitionStart,
  reducedMotion,
}: {
  nextView: MapViewPreference;
  hasTransitionStart: boolean;
  reducedMotion: boolean;
}): boolean {
  return nextView === "diagram" && hasTransitionStart && !reducedMotion;
}

/** What the view toggles show: a switch under way, and whether it has waited long enough for the spinner. */
export type MapViewSwitchState = { switching: boolean; waiting: boolean };

const IDLE: MapViewSwitchState = { switching: false, waiting: false };
let switchState = IDLE;
const switchListeners = new Set<() => void>();
let pressedAt: number | null = null;
let pressTimer: ReturnType<typeof setTimeout> | null = null;
let waitTimer: ReturnType<typeof setTimeout> | null = null;

function publish(next: MapViewSwitchState) {
  if (next.switching === switchState.switching && next.waiting === switchState.waiting) return;
  switchState = next;
  switchListeners.forEach((listener) => listener());
}

function clearTimers() {
  if (pressTimer !== null) clearTimeout(pressTimer);
  if (waitTimer !== null) clearTimeout(waitTimer);
  pressTimer = null;
  waitTimer = null;
}

function endSwitch() {
  clearTimers();
  pressedAt = null;
  publish(IDLE);
}

/** For `useSyncExternalStore`: the toggles' switch state. */
export function subscribeMapViewSwitch(listener: () => void): () => void {
  switchListeners.add(listener);
  return () => switchListeners.delete(listener);
}

export function mapViewSwitchState(): MapViewSwitchState {
  return switchState;
}

export function idleMapViewSwitchState(): MapViewSwitchState {
  return IDLE;
}

/** A view toggle was pressed: the toggles show the switch at once, ahead of the view change. */
export function markMapViewSwitchPressed(now: number = performance.now()): void {
  pressedAt = now;
  if (pressTimer !== null) clearTimeout(pressTimer);
  pressTimer = setTimeout(() => {
    pressTimer = null;
    if (holds.size === 0) endSwitch();
  }, MAP_VIEW_SWITCH_PRESS_TIMEOUT_MS);
  publish({ switching: true, waiting: switchState.waiting });
}

const holds = new Set<object>();
let waiters: Array<() => void> = [];

/**
 * NetworkMap: a switch is waiting for its new view. `parked` says that view
 * was kept from an earlier visit and shows within a few frames, so it gets no
 * spinner. Returns the release, called once it shows (or is dropped).
 */
export function holdMapViewSwitch({ parked = false }: { parked?: boolean } = {}, now: number = performance.now()): () => void {
  const hold = {};
  holds.add(hold);
  if (pressTimer !== null) clearTimeout(pressTimer);
  pressTimer = null;
  if (waitTimer !== null) clearTimeout(waitTimer);
  waitTimer = null;
  if (!parked) {
    const delay = Math.max(0, (pressedAt ?? now) + MAP_VIEW_SWITCH_WAIT_INDICATOR_MS - now);
    waitTimer = setTimeout(() => {
      waitTimer = null;
      if (holds.has(hold)) publish({ switching: true, waiting: true });
    }, delay);
  }
  publish({ switching: true, waiting: false });
  return () => {
    if (!holds.delete(hold) || holds.size > 0) return;
    endSwitch();
    const ready = waiters;
    waiters = [];
    ready.forEach((resolve) => resolve());
  };
}

/** Resolves when no switch is waiting: at once, or as the maps start to crossfade. */
export function mapViewSwitchShown(): Promise<void> {
  if (holds.size === 0) return Promise.resolve();
  return new Promise((resolve) => waiters.push(resolve));
}

/**
 * Takes a view or toolbar out of use while a switch holds it on screen, all
 * but the view toggle the rider pressed: an `inert` ancestor would take the
 * toggle's focus (Chromium blurs it), and its focus ring with it. Everything
 * off the path from `root` down to `keep` is made inert. Returns the undo.
 */
export function inertAllBut(root: Element, keep: Element | null): () => void {
  if (!keep || !root.contains(keep) || keep === root) {
    const already = root.hasAttribute("inert");
    root.setAttribute("inert", "");
    return () => { if (!already) root.removeAttribute("inert"); };
  }
  const made: Element[] = [];
  for (let node: Element = keep; node !== root && node.parentElement; node = node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling === node || sibling.hasAttribute("inert")) continue;
      sibling.setAttribute("inert", "");
      made.push(sibling);
    }
    if (node.parentElement === root) break;
  }
  return () => made.forEach((element) => element.removeAttribute("inert"));
}
