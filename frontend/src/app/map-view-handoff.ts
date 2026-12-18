/**
 * A System Map ⇄ Map View switch (NetworkMap) holds the old view on screen
 * until the new one has drawn, then sweeps the new one in over it
 * (components/map-view-sweep.ts). Chrome that changes with the view (the
 * right-hand Train Markers panel, and the toolbar placed beside it) waits for
 * that sweep and moves with it, in one beat, instead of moving ahead of the
 * maps while the new view is still loading.
 *
 * The view toggles answer the press before any of that work starts: a press
 * marks the switch (`markMapViewSwitchPressed`), every toggle shows it as
 * switching from the next frame (`subscribeMapViewSwitch`, `mapViewSwitchState`), and the view
 * changes a frame later. While the new view still has to be built, the old map
 * stays as it was and the toggle is what shows the wait: a spinner in place of
 * its icon, from the start of the switch until the maps change. A switch to a
 * view that has already drawn (parked) shows within a few frames, without one,
 * unless it runs late (a new selection's streets still loading).
 */

/**
 * The fade of what changes with the maps: the Map View's layer deck, the
 * toolbar's move, and the maps themselves where the sweep
 * (components/map-view-sweep.ts) is not available.
 */
export const MAP_VIEW_CROSSFADE: KeyframeAnimationOptions = {
  duration: 190,
  easing: "cubic-bezier(0.4, 0, 0.2, 1)",
};

/** A press that starts no switch within this long (nothing to switch to) stops showing as switching. */
const MAP_VIEW_SWITCH_PRESS_TIMEOUT_MS = 600;

/** How long a switch to a view that has already drawn may take before the toggle shows the wait too. */
export const MAP_VIEW_SWITCH_LATE_MS = 250;

/** What the view toggles show: a switch under way, and whether it waits for a view still being built (the spinner). */
export type MapViewSwitchState = { switching: boolean; waiting: boolean };

const IDLE: MapViewSwitchState = { switching: false, waiting: false };
let switchState = IDLE;
const switchListeners = new Set<() => void>();
let pressTimer: ReturnType<typeof setTimeout> | null = null;
let lateTimer: ReturnType<typeof setTimeout> | null = null;

function publish(next: MapViewSwitchState) {
  if (next.switching === switchState.switching && next.waiting === switchState.waiting) return;
  switchState = next;
  switchListeners.forEach((listener) => listener());
}

function clearPressTimer() {
  if (pressTimer !== null) clearTimeout(pressTimer);
  pressTimer = null;
}

function clearLateTimer() {
  if (lateTimer !== null) clearTimeout(lateTimer);
  lateTimer = null;
}

function endSwitch() {
  clearPressTimer();
  clearLateTimer();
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
export function markMapViewSwitchPressed(): void {
  clearPressTimer();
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
 * has already drawn and shows within a few frames, so it gets no spinner
 * unless it is still waiting after `MAP_VIEW_SWITCH_LATE_MS`.
 * Returns the release, called once it shows (or is dropped).
 */
export function holdMapViewSwitch({ parked = false }: { parked?: boolean } = {}): () => void {
  const hold = {};
  holds.add(hold);
  clearPressTimer();
  clearLateTimer();
  publish({ switching: true, waiting: !parked });
  if (parked) {
    lateTimer = setTimeout(() => {
      lateTimer = null;
      publish({ switching: true, waiting: true });
    }, MAP_VIEW_SWITCH_LATE_MS);
  }
  return () => {
    if (!holds.delete(hold) || holds.size > 0) return;
    endSwitch();
    const ready = waiters;
    waiters = [];
    ready.forEach((resolve) => resolve());
  };
}

/** Resolves when no switch is waiting: at once, or as the new view starts to show. */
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
