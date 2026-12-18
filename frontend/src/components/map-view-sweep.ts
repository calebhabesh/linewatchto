import type { MapViewPreference } from "../app/visual-preferences";

/**
 * The motion of a System Map ⇄ Map View switch (NetworkMap): once the new view
 * has drawn, one wide soft edge passes over the whole map, left to right into
 * the Map View and back the other way. The Map View is the opaque one and lies
 * on top, so the edge is a mask on it in both directions, above a still System
 * Map; neither map moves, scales or dims.
 *
 * The edge is a registered custom property, so it can animate: without
 * `CSS.registerProperty` the switch fades instead (MAP_VIEW_CROSSFADE).
 */
export const MAP_VIEW_SWEEP_EDGE = "--map-view-sweep-edge";

export const MAP_VIEW_SWEEP = {
  /** The edge's soft width, as a share of the map's: wide enough that neither side shows a line. */
  feather: 0.7,
  timing: { duration: 380, easing: "cubic-bezier(0.35, 0, 0.35, 1)" } satisfies KeyframeAnimationOptions,
};

let edgeRegistered = false;
export function canSweepMapView(): boolean {
  if (edgeRegistered) return true;
  if (typeof CSS === "undefined" || typeof CSS.registerProperty !== "function") return false;
  try {
    CSS.registerProperty({ name: MAP_VIEW_SWEEP_EDGE, syntax: "<length>", inherits: false, initialValue: "0px" });
  } catch (error) {
    // Already registered (a hot reload of this module).
    if (!(error instanceof DOMException && error.name === "InvalidModificationError")) return false;
  }
  edgeRegistered = true;
  return true;
}

/**
 * Opaque behind the edge and clear ahead of it, eased across the feather.
 * `left` is the element's own offset in the map, so parts of different sizes
 * share one edge.
 */
export function mapViewSweepMask(left: number, feather: number): string {
  const stops = Array.from({ length: 9 }, (_, index) => {
    const t = index / 8;
    const alpha = 1 - t * t * (3 - 2 * t);
    return `rgb(0 0 0 / ${alpha.toFixed(3)}) calc(var(${MAP_VIEW_SWEEP_EDGE}) - ${Math.round(left + feather * (1 - t))}px)`;
  });
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

function setMask(element: HTMLElement, image: string | null) {
  for (const property of ["mask-image", "-webkit-mask-image"]) {
    if (image) element.style.setProperty(property, image);
    else element.style.removeProperty(property);
  }
}

/**
 * Passes the edge over `elements` (the Map View's parts, in `bounds`, the
 * map's box), showing them when switching `to` the Map View and clearing them
 * when leaving it. The animations start paused at their first frame: the
 * caller plays them. `clear` takes the masks off.
 */
export function createMapViewSweep({ elements, bounds, to }: {
  elements: readonly HTMLElement[];
  bounds: { left: number; width: number };
  to: MapViewPreference;
}): { animations: Animation[]; clear: () => void } {
  const feather = bounds.width * MAP_VIEW_SWEEP.feather;
  const travel = [{ [MAP_VIEW_SWEEP_EDGE]: "0px" }, { [MAP_VIEW_SWEEP_EDGE]: `${bounds.width + feather}px` }];
  if (to === "diagram") travel.reverse();
  const lefts = elements.map(element => element.getBoundingClientRect().left - bounds.left);
  const animations = elements.map((element, index) => {
    setMask(element, mapViewSweepMask(lefts[index], feather));
    const animation = element.animate(travel, { ...MAP_VIEW_SWEEP.timing, fill: "both" });
    animation.pause();
    return animation;
  });
  return { animations, clear: () => elements.forEach(element => setMask(element, null)) };
}
