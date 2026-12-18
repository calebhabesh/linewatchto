/**
 * A System Map ⇄ Map View switch (NetworkMap) holds the old view on screen
 * until the new one has drawn, then crossfades them. Chrome that changes with
 * the view (the right-hand Train Markers panel, and the toolbar placed beside
 * it) waits for that crossfade and moves with it, in one beat, instead of
 * moving ahead of the maps while the new view is still loading.
 */

import type { MapViewPreference } from "./visual-preferences.ts";

/** The maps' crossfade; the toolbar's move during a switch uses the same timing. */
export const MAP_VIEW_CROSSFADE: KeyframeAnimationOptions = {
  duration: 140,
  easing: "cubic-bezier(0.4, 0, 0.2, 1)",
};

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

const holds = new Set<object>();
let waiters: Array<() => void> = [];

/** NetworkMap: a switch is waiting for its new view. Returns the release, called once it shows (or is dropped). */
export function holdMapViewSwitch(): () => void {
  const hold = {};
  holds.add(hold);
  return () => {
    if (!holds.delete(hold) || holds.size > 0) return;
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
