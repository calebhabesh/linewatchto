import type { Map as MapLibreMap } from "maplibre-gl";
import type { GeographicCatalog } from "../app/geographic-catalog.ts";
import type { ImpactSelection, MapImpact } from "../app/linewatch-data.ts";
import { recordGeographicMapLifecycle } from "../app/geographic-lifecycle.ts";
import {
  createGeographicImpactHoverFade,
  createGeographicStationHoverAnimator,
  updateGeographicStationHover,
} from "./geographic-map-operations.ts";
import { createSvgImage, generateOverlapBadgeSvg, mapBadgePixelRatio, parseOverlapBadgeKey } from "./map-overlap-svg.ts";
import { addMissingBusBadgeImage } from "./geographic-bus-layers.ts";
import { addMissingGoBusBadgeImage } from "./geographic-go-bus-layers.ts";
import { addMissingNightBadgeImage } from "./geographic-night-layers.ts";
import { addMissingStationBayImage } from "./geographic-station-plan-layers.ts";
import { addMissingVehicleBubbleImage } from "./geographic-vehicle-bubbles.ts";
import {
  GEOGRAPHIC_POINTER_LAYERS,
  impactBadgeAtPoint,
  resolveGeographicMapPress,
  stationAtPoint,
  stationNameDrawn,
  type GeographicMapPress,
  type GeographicPressOverlays,
  type GeographicTargetType,
} from "./geographic-map-press.ts";

/** The alert a pointer is over: a line alert's stretch or a station alert. */
export type GeographicHoverTarget = { type: GeographicTargetType; id: string };

/**
 * What the Map View's listeners read and tell the map component (plan 21,
 * H7). Reads are called on each event, so they return the latest state;
 * everything else reports what the rider did, and the component decides what
 * changes.
 */
export type GeographicMapListenerHost = {
  overlays(): GeographicPressOverlays;
  catalog(): GeographicCatalog | null;
  selectedStationId(): string | null;
  selection(): ImpactSelection;
  reducedMotion(): boolean;
  /** Whether a stop press can open its departures (else a press falls through to the line under it). */
  canSelectSurfaceStop(): boolean;
  container(): HTMLElement | null;
  zoomSlider(): HTMLInputElement | null;

  /** The pointer is over this alert, or none. */
  hoverAlert(target: GeographicHoverTarget | null): void;
  /** A station drawn over a line alert took the pointer from it. */
  hoverStationOverAlert(): void;
  /** The pointer is over this overlap badge (`targetType:targetId`), or none. */
  hoverBadge(key: string | null): void;
  /** The first alert of the hovered badge, which its chooser rows raise. */
  hoverBadgeImpact(impact: MapImpact | null): void;

  /** A press on one alert stretch or station alert. */
  pressImpactTarget(targetType: GeographicTargetType, targetId: string, coordinate: [number, number]): void;
  /** A press on an alert's direction arrows or a planned closure's station ring. */
  selectImpact(selection: ImpactSelection): void;
  /** Any press on the map, resolved front to back (`resolveGeographicMapPress`). */
  press(press: GeographicMapPress, coordinate: [number, number]): void;

  /** The rider dragged or zoomed the map. */
  cameraAdjustedByUser(): void;
  /** The camera came to rest (after a gesture or a flight). */
  moveEnd(zoom: number): void;
};

export type GeographicMapListeners = {
  /** The station under the pointer, and whether its own name is drawn. */
  hoveredStation(): { stationId: string | null; nameDrawn: boolean };
  /** Fades the hovered alerts' outlines in and out, as on the System Map. */
  fadeHoveredImpacts(hovered: { segmentIds: readonly string[]; stationIds: readonly string[] }): void;
  /** Stops hover rAF fades and clears hover state (used when parking the map). */
  clearHover(): void;
  dispose(): void;
};

const BADGE_LAYER = "transit-impact-badges";

/** Wires one MapLibre map's pointer, press and camera events, once, when its style has loaded. */
export function attachGeographicMapListeners(map: MapLibreMap, host: GeographicMapListenerHost): GeographicMapListeners {
  let dragging = false;
  let dragEndTimer: number | null = null;
  let hoveredStationId: string | null = null;
  let hoveredStationNameDrawn = true;

  // Hover eases in and out like the System Map's; reduced motion jumps.
  const reducedMotion = () => host.reducedMotion()
    || (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const stationHoverAnimator = createGeographicStationHoverAnimator(map, { reducedMotion });
  const impactHoverFade = createGeographicImpactHoverFade(map, { reducedMotion });

  const setHoveredStation = (stationId: string | null) => {
    if (hoveredStationId === stationId) return;
    hoveredStationId = stationId;
    stationHoverAnimator.setHovered(stationId);
    hoveredStationNameDrawn = stationId ? stationNameDrawn(map, host.catalog(), stationId) : true;
    updateGeographicStationHover(map, stationId, host.selectedStationId(), { nameDrawn: hoveredStationNameDrawn });
    const container = host.container();
    if (container) {
      if (stationId) container.dataset.hoveredStation = stationId;
      else delete container.dataset.hoveredStation;
    }
  };

  // Station hover: the same ring and lifted name as the System Map, so a
  // pointer shows which station a press selects. Touch has no hover.
  // Taps send compatibility mouse events; only a hovering pointer shows
  // hover (the System Map's `(hover: hover) and (pointer: fine)`).
  const pointerHovers = typeof window.matchMedia === "function"
    ? window.matchMedia("(hover: hover) and (pointer: fine)")
    : null;
  map.on("mousemove", (e) => {
    if (dragging || (pointerHovers && !pointerHovers.matches)) return;
    const stationId = stationAtPoint(map, e.point, host.overlays());
    setHoveredStation(stationId);
    if (stationId) host.hoverStationOverAlert();
    map.getCanvas().style.cursor = stationId || map.queryRenderedFeatures(e.point, {
      layers: GEOGRAPHIC_POINTER_LAYERS.filter((layerId) => map.getLayer(layerId)),
    }).length > 0 || impactBadgeAtPoint(map, e.point, host.overlays()) ? "pointer" : "";
  });
  map.getCanvasContainer().addEventListener("mouseleave", () => setHoveredStation(null));
  map.on("style.load", () => {
    hoveredStationId = null;
    stationHoverAnimator.reset();
    impactHoverFade.reset();
    const container = host.container();
    if (container) delete container.dataset.hoveredStation;
  });

  // Overlap badges outline their alerts; their chooser rows raise the first.
  map.on("mousemove", BADGE_LAYER, (e) => {
    // The badge behind an open chooser is hidden and takes no hover.
    const props = e.features?.find((feature) => !feature.properties?.chooserOpen)?.properties;
    if (!props) {
      host.hoverBadge(null);
      return;
    }
    if ((props.targetType === "segment" || props.targetType === "station") && props.targetId) {
      host.hoverAlert({ type: props.targetType, id: props.targetId });
      // Mouse only: a tap's emulated mousemove would leave the outline stuck on.
      if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
        host.hoverBadge(`${props.targetType}:${props.targetId}`);
      }
    }
    if (props.rawImpacts) {
      try {
        const raw = typeof props.rawImpacts === "string" ? JSON.parse(props.rawImpacts) : props.rawImpacts;
        if (Array.isArray(raw) && raw.length > 0) {
          host.hoverBadgeImpact({
            kind: raw[0].kind,
            cardId: raw[0].cardId,
            travelDirection: raw[0].travelDirection ?? "bidirectional",
            sourceAlertIds: raw[0].sourceAlertIds ?? [raw[0].cardId],
          });
          return;
        }
      } catch {}
    }
    if (props.impactKind && props.cardId) {
      host.hoverBadgeImpact({
        kind: props.impactKind,
        cardId: props.cardId,
        travelDirection: props.travelDirection ?? "bidirectional",
        sourceAlertIds: props.allCardIds ?? [props.cardId],
      });
    }
  });
  map.on("mouseleave", BADGE_LAYER, () => {
    host.hoverBadgeImpact(null);
    host.hoverAlert(null);
    host.hoverBadge(null);
  });

  for (const [layerId, type, property] of [
    ["transit-impacts-line", "segment", "segmentId"],
    ["transit-station-impacts", "station", "stationId"],
  ] as const) {
    map.on("mousemove", layerId, (event) => {
      const id = event.features?.[0]?.properties?.[property];
      if (!id) return;
      if (type === "segment" && stationAtPoint(map, event.point, host.overlays())) return;
      host.hoverAlert({ type, id });
    });
    map.on("mouseleave", layerId, () => host.hoverAlert(null));
  }

  // Bus route badges (S5, S6), station plan bay badges (S7) and live vehicle
  // bubbles are drawn when the map first needs them, only for those in view.
  // MapLibre 6 asks the resolver before drawing; a styleimagemissing listener
  // cannot supply the image for the request that fired it.
  map.setMissingStyleImageResolver((id) => {
    if (addMissingVehicleBubbleImage(map, id)) return;
    if (addMissingBusBadgeImage(map, id) || addMissingGoBusBadgeImage(map, id) || addMissingNightBadgeImage(map, id)) return;
    addMissingStationBayImage(map, id);
  });
  // Overlap badges are drawn on demand the same way.
  map.on("styleimagemissing", (e) => {
    const id = e.id;
    if (!id || !id.startsWith("overlap-badge:")) return;
    const badgeInfo = parseOverlapBadgeKey(id);
    if (!badgeInfo) return;
    const pixelRatio = mapBadgePixelRatio();
    createSvgImage(generateOverlapBadgeSvg(badgeInfo, pixelRatio))
      .then((img) => {
        if (map.hasImage && !map.hasImage(id)) map.addImage(id, img, { pixelRatio });
      })
      .catch(() => {});
  });

  // A press on one alert layer acts on that alert, unless a badge (or, for a
  // line, a station) drawn over it takes the press. The map's own click
  // handler below then resolves the press too, and finds nothing to do there.
  map.on("click", "transit-station-impacts", (e) => {
    if (impactBadgeAtPoint(map, e.point, host.overlays())) return;
    const stationId = e.features?.[0]?.properties?.stationId;
    if (stationId) host.pressImpactTarget("station", stationId, e.lngLat.toArray());
  });
  map.on("click", "transit-impacts-line", (e) => {
    const overlays = host.overlays();
    if (impactBadgeAtPoint(map, e.point, overlays) || stationAtPoint(map, e.point, overlays)) return;
    const segmentId = e.features?.[0]?.properties?.segmentId;
    if (segmentId) host.pressImpactTarget("segment", segmentId, e.lngLat.toArray());
  });
  map.on("click", "transit-impact-arrows", (e) => {
    const overlays = host.overlays();
    if (impactBadgeAtPoint(map, e.point, overlays) || stationAtPoint(map, e.point, overlays)) return;
    const props = e.features?.[0]?.properties;
    if (props) host.selectImpact({ kind: props.impactKind, id: props.impactCardId });
  });
  map.on("click", "transit-planned-station-selection", () => {
    const selection = host.selection();
    if (selection?.kind === "planned-closure") host.selectImpact(selection);
  });
  // Every other press (a badge, station, vehicle, stop, surface line or the
  // empty map) is resolved here, so one press selects one thing.
  map.on("click", (e) => {
    const coordinate = e.lngLat.toArray() as [number, number];
    host.press(resolveGeographicMapPress(map, e.point, coordinate, host.overlays(), {
      canSelectSurfaceStop: host.canSelectSurfaceStop(),
    }), coordinate);
  });

  map.on("dragstart", () => {
    host.cameraAdjustedByUser();
    dragging = true;
    host.hoverAlert(null);
    setHoveredStation(null);
  });
  map.on("dragend", () => {
    if (dragEndTimer !== null) window.clearTimeout(dragEndTimer);
    dragEndTimer = window.setTimeout(() => {
      dragEndTimer = null;
      dragging = false;
    }, 80);
  });
  // The selection flash keeps its cadence through user pans and zooms.
  map.on("zoomstart", (e) => {
    if (e.originalEvent) host.cameraAdjustedByUser();
  });
  map.on("zoom", () => {
    const slider = host.zoomSlider();
    if (slider) slider.value = String(map.getZoom());
  });
  map.on("moveend", () => {
    recordGeographicMapLifecycle("moveend");
    const slider = host.zoomSlider();
    if (slider) slider.value = String(map.getZoom());
    host.moveEnd(map.getZoom());
  });

  return {
    hoveredStation: () => ({ stationId: hoveredStationId, nameDrawn: hoveredStationNameDrawn }),
    fadeHoveredImpacts: (hovered) => impactHoverFade.setHovered(hovered),
    clearHover() {
      hoveredStationId = null;
      hoveredStationNameDrawn = true;
      stationHoverAnimator.reset();
      impactHoverFade.reset();
      const container = host.container();
      if (container) delete container.dataset.hoveredStation;
      const canvas = map.getCanvas?.();
      if (canvas) canvas.style.cursor = "";
    },
    dispose() {
      if (dragEndTimer !== null) {
        window.clearTimeout(dragEndTimer);
        dragEndTimer = null;
      }
      stationHoverAnimator.dispose();
      impactHoverFade.dispose();
    },
  };
}
