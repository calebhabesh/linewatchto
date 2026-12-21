import type { Map as MapLibreMap } from "maplibre-gl";
import type { GeographicCatalog } from "../app/geographic-catalog.ts";
import {
  getProjectedImpactGroup,
  getStationCoordinates,
  type ProjectedImpactBadgeFeature,
  type ProjectedImpactLinkFeature,
  type ProjectedImpactStationFeature,
} from "../app/geographic-overlays.ts";
import type { ImpactSelection, MapImpact } from "../app/linewatch-data.ts";
import { cachedStreetcarCatalog, nearestStreetcarStop, type StreetcarStopFeature } from "../app/geographic-surface-catalog.ts";
import { cachedBusStops, nearestBusStop, type BusStopFeature } from "../app/geographic-bus-catalog.ts";
import { cachedGoBusStops, nearestGoBusStop, type GoBusStopFeature } from "../app/go-bus-catalog.ts";
import { streetcarVehicleKeyAtPoint, STREETCAR_VEHICLE_LAYER } from "./geographic-streetcar-vehicles.ts";
import { busVehicleKeyAtPoint } from "./geographic-bus-vehicles.ts";
import { goBusVehicleKeyAtPoint } from "./geographic-go-bus-vehicles.ts";
import { stationBayStopCodeAtPoint, STATION_PLAN_BAY_LAYER } from "./geographic-station-plan-layers.ts";
import {
  STREETCAR_BADGE_LAYER,
  STREETCAR_HIT_LAYER,
  STREETCAR_SELECTION_TARGET,
  STREETCAR_STOP_LAYER,
  streetcarStopCodeAtPoint,
} from "./geographic-streetcar-layers.ts";
import {
  BUS_BADGE_LAYER,
  BUS_HIT_LAYER,
  BUS_SELECTION_TARGET,
  BUS_STOP_LAYER,
  busStopCodeAtPoint,
} from "./geographic-bus-layers.ts";
import {
  GO_BUS_BADGE_LAYER,
  GO_BUS_HIT_LAYER,
  GO_BUS_SELECTION_TARGET,
  GO_BUS_STOP_LAYER,
  goBusStopCodeAtPoint,
} from "./geographic-go-bus-layers.ts";
import { NIGHT_PRESS_LAYERS, NIGHT_STOP_SELECTION_TARGET } from "./geographic-night-layers.ts";
import { surfaceSelectionStopCodeAtPoint, surfaceSelectionStopLayers } from "./geographic-surface-selection-layers.ts";
import { ROUTE_STOP_PRESS_LAYERS, routeStopCodeAtPoint } from "./geographic-route-stop-layers.ts";
import { getOverlapBadgeDimensions, MAP_BADGE_DISPLAY_SCALE } from "./map-overlap-svg.ts";

/**
 * What a press or a pointer on the Map View is over (plan 21, H7). Pure reads
 * of the MapLibre map and the drawn overlay data: nothing here changes state.
 * `geographic-map-listeners.ts` wires these to the map's events, and the map
 * component acts on what they return.
 */

type ScreenPoint = { x: number; y: number };
export type GeographicTargetType = "segment" | "station";

/** The drawn alert overlays a press can land on. */
export type GeographicPressOverlays = {
  impactedLinks: { features: ProjectedImpactLinkFeature[] };
  impactedStations: { features: ProjectedImpactStationFeature[] };
  impactBadges: { features: Array<ProjectedImpactBadgeFeature & { properties: { chooserOpen?: boolean } }> };
};

/** The alert chooser a press on overlapping alerts opens. */
export type GeographicOverlapChooserState = {
  markerId: string;
  targetId: string;
  targetType: GeographicTargetType;
  label: string;
  impacts: MapImpact[];
  coordinate: [number, number];
};

/** A press on a surface line: its routes, and the nearest stop on them, offered as a way into its departures (S3). */
export type GeographicSurfaceRoutesPress = {
  mode: "streetcar" | "bus" | "go-bus" | "night";
  routes: string[];
  coordinate: [number, number];
  nearestStop: StreetcarStopFeature | BusStopFeature | GoBusStopFeature | null;
};

/** Badges take presses no smaller than this, so a single-circle badge stays pressable at low zoom. */
export const GEOGRAPHIC_IMPACT_BADGE_MIN_HIT_DIAMETER_PX = 44;

const TRAIN_MARKER_LAYER = "transit-train-markers-symbol";

/** The estimated train drawn under a point: the topmost, nearest first. */
export function trainMarkerAtPoint(map: MapLibreMap, point: ScreenPoint): { trainKey: string; coordinate: [number, number] } | null {
  if (!map.getLayer(TRAIN_MARKER_LAYER)) return null;
  const features = map.queryRenderedFeatures([[point.x - 4, point.y - 4], [point.x + 4, point.y + 4]], { layers: [TRAIN_MARKER_LAYER] });
  const feature = features[0];
  const trainKey = feature?.properties?.trainKey;
  if (typeof trainKey !== "string" || !trainKey || feature.geometry.type !== "Point") return null;
  return { trainKey, coordinate: feature.geometry.coordinates as [number, number] };
}

/** Layers a press acts on; the cursor shows a pointer over them. */
export const GEOGRAPHIC_POINTER_LAYERS = [
  TRAIN_MARKER_LAYER,
  "transit-planned-station-selection",
  "transit-impact-badges",
  "transit-station-impacts",
  "transit-impacts-line",
  "transit-impact-arrows",
  STREETCAR_HIT_LAYER,
  STREETCAR_STOP_LAYER,
  STREETCAR_VEHICLE_LAYER,
  BUS_HIT_LAYER,
  BUS_STOP_LAYER,
  GO_BUS_HIT_LAYER,
  GO_BUS_STOP_LAYER,
  STATION_PLAN_BAY_LAYER,
  ...ROUTE_STOP_PRESS_LAYERS,
  ...[STREETCAR_SELECTION_TARGET, BUS_SELECTION_TARGET, NIGHT_STOP_SELECTION_TARGET, GO_BUS_SELECTION_TARGET]
    .flatMap((target) => surfaceSelectionStopLayers(target.prefix)),
];

/** Alert layers whose own click handlers act on a press (so a surface line under them does not). */
const ALERT_PRESS_LAYERS = [
  "transit-station-impacts",
  "transit-impacts-line",
  "transit-impact-arrows",
  "transit-planned-station-selection",
];

/** Layers whose features make a press not one on the empty map. */
const INTERACTIVE_LAYERS = [
  "transit-station-impacts",
  "transit-impacts-line",
  "transit-impact-arrows",
  "transit-stations-outer",
  "transit-stations-hit",
  "transit-station-labels",
  "transit-planned-station-selection",
];

const drawn = (map: MapLibreMap, layers: readonly string[]) => layers.filter((layerId) => map.getLayer(layerId));

/** The overlap badge under a point. A badge hidden behind its open chooser takes no press, so the alert under it does. */
export function impactBadgeAtPoint(
  map: MapLibreMap,
  point: ScreenPoint,
  overlays: Pick<GeographicPressOverlays, "impactBadges">,
): { targetType: GeographicTargetType; targetId: string; coordinate: [number, number] } | null {
  const exactBadge = map.getLayer("transit-impact-badges")
    ? map.queryRenderedFeatures([point.x, point.y], { layers: ["transit-impact-badges"] })
      .find((feature) => !feature.properties?.chooserOpen)
    : undefined;
  if (exactBadge?.properties?.targetType && exactBadge.properties.targetId) {
    return {
      targetType: exactBadge.properties.targetType,
      targetId: exactBadge.properties.targetId,
      coordinate: (exactBadge.geometry as GeoJSON.Point).coordinates as [number, number],
    };
  }

  // Badges draw smaller at low zoom, but their targets do not shrink: a
  // single-circle badge takes a 44 px circle, a wider one its full-size pill.
  const hitRadius = GEOGRAPHIC_IMPACT_BADGE_MIN_HIT_DIAMETER_PX / 2;
  const nearest = overlays.impactBadges.features
    .filter((feature) => (feature.properties.kindCounts?.length ?? 0) > 0 && !feature.properties.chooserOpen)
    .map((feature) => {
      const projected = map.project(feature.geometry.coordinates);
      const dx = Math.abs(projected.x - point.x);
      const dy = Math.abs(projected.y - point.y);
      const distance = Math.hypot(dx, dy);
      const kinds = feature.properties.kindCounts?.length ?? 1;
      const pill = getOverlapBadgeDimensions(kinds);
      const hit = kinds === 1
        ? distance <= hitRadius
        : dx <= pill.width * MAP_BADGE_DISPLAY_SCALE / 2 && dy <= pill.height * MAP_BADGE_DISPLAY_SCALE / 2;
      return { feature, distance, hit };
    })
    .filter(({ hit }) => hit)
    .sort((a, b) => a.distance - b.distance)[0]?.feature;
  return nearest
    ? { targetType: nearest.properties.targetType, targetId: nearest.properties.targetId, coordinate: nearest.geometry.coordinates }
    : null;
}

/**
 * The station a press at `point` selects: its marker (a little enlarged) or
 * its name. As on the System Map, an overlap badge or a station alert ring
 * under the point takes the press instead, and a station drawn over a line
 * alert takes it from the line.
 */
export function stationAtPoint(
  map: MapLibreMap,
  point: ScreenPoint,
  overlays: Pick<GeographicPressOverlays, "impactBadges">,
): string | null {
  if (impactBadgeAtPoint(map, point, overlays)) return null;
  for (const ringLayer of ["transit-station-impacts", "transit-planned-station-selection"]) {
    if (map.getLayer(ringLayer) && map.queryRenderedFeatures([point.x, point.y], { layers: [ringLayer] }).length > 0) return null;
  }
  const layers = drawn(map, ["transit-stations-hit", "transit-station-labels", "transit-station-labels-hover"]);
  if (layers.length === 0) return null;
  const stationId = map.queryRenderedFeatures([point.x, point.y], { layers })[0]?.properties?.stationId;
  return typeof stationId === "string" && stationId ? stationId : null;
}

/** Whether the station's own name is drawn (not lost to a collision). */
export function stationNameDrawn(map: MapLibreMap, catalog: GeographicCatalog | null, stationId: string): boolean {
  const coordinates = catalog && getStationCoordinates(catalog, stationId);
  const labelLayers = drawn(map, ["transit-station-labels", "transit-commute-endpoint-labels"]);
  if (!coordinates || labelLayers.length === 0) return false;
  const point = map.project(coordinates);
  return map.queryRenderedFeatures(
    [[point.x - 160, point.y - 80], [point.x + 160, point.y + 80]],
    { layers: labelLayers },
  ).some((feature) => feature.properties?.stationId === stationId);
}

/** Routes on the surface lines under a press, in route order (MapLibre returns array properties as JSON). */
export function surfaceRoutesFromFeatures(features: Array<{ properties?: Record<string, unknown> | null }>): string[] {
  const routes = new Set<string>();
  for (const feature of features) {
    const value = feature.properties?.routes;
    const list = typeof value === "string" ? (() => {
      try { return JSON.parse(value) as unknown; } catch { return []; }
    })() : value;
    if (Array.isArray(list)) for (const route of list) if (typeof route === "string") routes.add(route);
  }
  return [...routes].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

function uniqueMapImpacts(impacts: MapImpact[]): MapImpact[] {
  const seen = new Set<string>();
  return impacts.filter((impact) => {
    const key = `${impact.kind}:${impact.cardId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * What pressing an alert target opens: its one alert, or the chooser over
 * several. A badge lists every alert it counts, which a badge joining touching
 * overlaps gathers from several stretches; a stretch or station lists its own.
 */
export function impactTargetPress(
  overlays: GeographicPressOverlays,
  targetType: GeographicTargetType,
  targetId: string,
  coordinate: [number, number],
  { badge: fromBadge = false }: { badge?: boolean } = {},
): { kind: "select"; selection: NonNullable<ImpactSelection> } | { kind: "chooser"; chooser: GeographicOverlapChooserState } | null {
  const markerId = `geographic-${targetType}-${targetId}`;
  const group = fromBadge ? null : getProjectedImpactGroup(
    targetType,
    targetId,
    overlays.impactedLinks.features,
    overlays.impactedStations.features,
  );
  if (!group) {
    const badge = overlays.impactBadges.features.find(
      (feature) => feature.properties.targetType === targetType && feature.properties.targetId === targetId,
    );
    if (!badge) return null;
    const raw = badge.properties.rawImpacts ?? [];
    if (raw.length <= 1) return raw[0] ? { kind: "select", selection: { kind: raw[0].kind, id: raw[0].cardId } } : null;
    return {
      kind: "chooser",
      chooser: {
        markerId,
        targetId,
        targetType,
        label: badge.properties.label ?? "Alerts",
        impacts: raw.map((impact) => ({
          kind: impact.kind,
          cardId: impact.cardId,
          travelDirection: impact.travelDirection ?? "bidirectional",
          sourceAlertIds: impact.sourceAlertIds ?? [impact.cardId],
        })),
        coordinate,
      },
    };
  }
  const impacts = uniqueMapImpacts(group.impacts);
  if (impacts.length <= 1) {
    return impacts[0] ? { kind: "select", selection: { kind: impacts[0].kind, id: impacts[0].cardId } } : null;
  }
  return { kind: "chooser", chooser: { markerId, targetId, targetType, label: group.label, impacts, coordinate } };
}

/** What a press on the map (not on one alert layer) does, in the order things are drawn over each other. */
export type GeographicMapPress =
  | { kind: "impact-badge"; targetType: GeographicTargetType; targetId: string; coordinate: [number, number] }
  | { kind: "station"; stationId: string }
  /** A live streetcar (S4), bus (S8) or GO bus (S9): its card. */
  | { kind: "vehicle"; card: "vehicle" | "bus-vehicle" | "go-bus-vehicle"; key: string }
  /** An estimated train marker: its card, where the marker is drawn. */
  | { kind: "train"; trainKey: string; coordinate: [number, number] }
  | { kind: "surface-stop"; stopCode: string }
  | ({ kind: "surface-routes" } & GeographicSurfaceRoutesPress)
  /** The empty map: clears the selection and filters. */
  | { kind: "background" }
  /** On an alert, station ring or station, whose own layer handler acts on it. */
  | { kind: "none" };

/**
 * Resolves a press, front to back: an overlap badge, a station, an estimated
 * train, a live vehicle (streetcars over buses over GO buses), a stop (a station plan's bus
 * bay over an open route's stops over streetcar stops over bus stops), then a surface line's routes
 * (streetcar over bus over night over GO bus) unless an alert drawn there
 * takes the press, else the empty map.
 */
export function resolveGeographicMapPress(
  map: MapLibreMap,
  point: ScreenPoint,
  coordinate: [number, number],
  overlays: Pick<GeographicPressOverlays, "impactBadges">,
  { canSelectSurfaceStop }: { canSelectSurfaceStop: boolean },
): GeographicMapPress {
  const badge = impactBadgeAtPoint(map, point, overlays);
  if (badge) return { kind: "impact-badge", ...badge };

  const stationId = stationAtPoint(map, point, overlays);
  if (stationId) return { kind: "station", stationId };

  const train = trainMarkerAtPoint(map, point);
  if (train) return { kind: "train", ...train };

  const streetcarKey = streetcarVehicleKeyAtPoint(map, point);
  if (streetcarKey) return { kind: "vehicle", card: "vehicle", key: streetcarKey };
  const busKey = busVehicleKeyAtPoint(map, point);
  if (busKey) return { kind: "vehicle", card: "bus-vehicle", key: busKey };
  const goBusKey = goBusVehicleKeyAtPoint(map, point);
  if (goBusKey) return { kind: "vehicle", card: "go-bus-vehicle", key: goBusKey };

  const stopCode = stationBayStopCodeAtPoint(map, point)
    ?? routeStopCodeAtPoint(map, point)
    ?? streetcarStopCodeAtPoint(map, point) ?? busStopCodeAtPoint(map, point)
    ?? surfaceSelectionStopCodeAtPoint(map, point, NIGHT_STOP_SELECTION_TARGET.prefix)
    ?? goBusStopCodeAtPoint(map, point);
  if (stopCode && canSelectSurfaceStop) return { kind: "surface-stop", stopCode };

  const alertLayers = drawn(map, ALERT_PRESS_LAYERS);
  const onAlert = alertLayers.length > 0
    && map.queryRenderedFeatures([point.x, point.y], { layers: alertLayers }).length > 0;
  if (!onAlert) {
    const lines = [
      { mode: "streetcar", layers: [STREETCAR_HIT_LAYER, STREETCAR_BADGE_LAYER], nearest: (routes: string[]) => {
        const streetcars = cachedStreetcarCatalog();
        return streetcars ? nearestStreetcarStop(streetcars, coordinate, routes)?.stop ?? null : null;
      } },
      { mode: "bus", layers: [BUS_HIT_LAYER, BUS_BADGE_LAYER], nearest: (routes: string[]) => {
        const stops = cachedBusStops();
        return stops ? nearestBusStop(stops, coordinate, routes)?.stop ?? null : null;
      } },
      { mode: "night", layers: NIGHT_PRESS_LAYERS, nearest: () => null },
      { mode: "go-bus", layers: [GO_BUS_HIT_LAYER, GO_BUS_BADGE_LAYER], nearest: (routes: string[]) => {
        const stops = cachedGoBusStops();
        return stops ? nearestGoBusStop(stops, coordinate, routes)?.stop ?? null : null;
      } },
    ] as const;
    for (const line of lines) {
      const layers = drawn(map, line.layers);
      if (layers.length === 0) continue;
      const routes = surfaceRoutesFromFeatures(map.queryRenderedFeatures(
        [[point.x - 3, point.y - 3], [point.x + 3, point.y + 3]],
        { layers },
      ));
      if (routes.length > 0) {
        const nearestStop = canSelectSurfaceStop ? line.nearest(routes) : null;
        return { kind: "surface-routes", mode: line.mode, routes, coordinate, nearestStop };
      }
    }
  }

  const features = map.queryRenderedFeatures([point.x, point.y], { layers: drawn(map, INTERACTIVE_LAYERS) });
  return features.length === 0 ? { kind: "background" } : { kind: "none" };
}
