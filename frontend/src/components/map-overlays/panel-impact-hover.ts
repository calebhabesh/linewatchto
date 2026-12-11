import type { MapImpactKind } from "../../app/linewatch-data";

/** An alert a side panel row is hovering or keyboard-focusing, so the map can raise it. */
export type PanelImpactHover = { kind: MapImpactKind; id: string };

type Listener = (impact: PanelImpactHover | null) => void;

let current: PanelImpactHover | null = null;
const listeners = new Set<Listener>();

function same(a: PanelImpactHover | null, b: PanelImpactHover | null) {
  return a?.kind === b?.kind && a?.id === b?.id;
}

/** Raises `impact` on the visible map as a hover would; null ends the panel hover. */
export function setPanelImpactHover(impact: PanelImpactHover | null) {
  const next = impact ? { kind: impact.kind, id: impact.id } : null;
  if (same(current, next)) return;
  current = next;
  listeners.forEach((listener) => listener(current));
}

/** Ends the panel hover only if `impact` still owns it (a later row may have taken over). */
export function endPanelImpactHover(impact: PanelImpactHover) {
  if (same(current, impact)) setPanelImpactHover(null);
}

/** Calls `listener` now and on every change; returns the unsubscribe. */
export function subscribePanelImpactHover(listener: Listener) {
  listeners.add(listener);
  listener(current);
  return () => {
    listeners.delete(listener);
  };
}

/*
 * The other way: the alert hovered on a map, by mouse, keyboard focus or a
 * chooser row, so the side panel can light its card. Each map owns its own
 * entry (both System Maps and the Map View stay mounted), so one map letting
 * go never clears another's; the most recently hovered one wins. A panel
 * hover is never published here: the card under the pointer shows its own.
 */
type MapListener = (impact: PanelImpactHover | null) => void;

const mapHovers = new Map<string, PanelImpactHover>();
const mapListeners = new Set<MapListener>();
let currentMapHover: PanelImpactHover | null = null;

/** The alert a map is hovering, or null once that map lets go. `owner` names the map. */
export function setMapImpactHover(owner: string, impact: PanelImpactHover | null) {
  mapHovers.delete(owner);
  if (impact) mapHovers.set(owner, { kind: impact.kind, id: impact.id });
  const next = [...mapHovers.values()].at(-1) ?? null;
  if (same(currentMapHover, next)) return;
  currentMapHover = next;
  mapListeners.forEach((listener) => listener(currentMapHover));
}

export function currentMapImpactHover() {
  return currentMapHover;
}

/** Calls `listener` now and on every change; returns the unsubscribe. */
export function subscribeMapImpactHover(listener: MapListener) {
  mapListeners.add(listener);
  listener(currentMapHover);
  return () => {
    mapListeners.delete(listener);
  };
}
