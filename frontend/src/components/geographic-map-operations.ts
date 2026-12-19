import type { Map as MapLibreMap, GeoJSONSource, ExpressionSpecification, FilterSpecification } from "maplibre-gl";
import { createSdfImageData } from "./map-sprite-sdf.ts";
import { MAP_HOVER_FADE_MS, mapHoverFadeEase } from "./map-overlays/hover-fade.ts";
import { drawTrainMarkerImage, readTrainMarkerPaint } from "./train-marker-art.ts";
import {
  createSvgImage,
  generateOverlapBadgeSvg,
  parseOverlapBadgeKey,
  mapBadgePixelRatio,
} from "./map-overlap-svg.ts";
import type { GeographicCatalog } from "../app/geographic-catalog.ts";
import { getImpactColor, partitionCatalogFeatures } from "../app/geographic-overlays.ts";
import {
  GEOGRAPHIC_LINE_BADGE_FULL_ZOOM,
  GEOGRAPHIC_LINE_BADGE_HALF_ZOOM,
  GEOGRAPHIC_LINE_BADGE_HIDDEN_ZOOM,
  projectGeographicLineBadges,
  GEOGRAPHIC_LINE_BREADCRUMB_BASE_ZOOM,
  GEOGRAPHIC_LINE_BREADCRUMB_LEVELS,
  GEOGRAPHIC_ROUTE_OFFSET_SIDES,
  GEOGRAPHIC_ROUTE_OFFSET_STOPS,
  projectGeographicLineBreadcrumbs,
} from "../app/map-line-badges.ts";
import { ALL_LINE_COLORS } from "../app/geographic-config.ts";
import { REGIONAL_ROUTE_DEFINITIONS } from "../app/regional-data.ts";
import type { ImpactKind, PlannedClosure } from "../app/linewatch-data.ts";
import { recordGeographicMapLifecycle } from "../app/geographic-lifecycle.ts";
import { cachedStreetcarCatalog } from "../app/geographic-surface-catalog.ts";
import { installStreetcarLayers, updateStreetcarFilter } from "./geographic-streetcar-layers.ts";
import { areStationPlansRequested, installStationPlanLayers } from "./geographic-station-plan-layers.ts";
import { updateBusFilter } from "./geographic-bus-layers.ts";
import { updateGoBusFilter } from "./geographic-go-bus-layers.ts";
import { updateGoBusVehicleFilter } from "./geographic-go-bus-vehicles.ts";
import { updateNightFilter } from "./geographic-night-layers.ts";
import { installStreetcarVehicleLayers, updateStreetcarVehicleFilter } from "./geographic-streetcar-vehicles.ts";
import { updateBusVehicleFilter } from "./geographic-bus-vehicles.ts";
import {
  DEFAULT_STATION_LABEL_PLACEMENT,
  stationLabelPlacements,
  variableAnchorOffset,
} from "../app/geographic-station-label-placement.ts";
import { installTransitOpacity, setTransitPaintProperty } from "./geographic-network-transition.ts";
import { MAP_LABEL_FONT_BOLD, MAP_LABEL_FONT_REGULAR } from "../app/geographic-config.ts";

export const EMPTY_GEOJSON_FEATURE_COLLECTION: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

interface GeographicDynamicSourcesData {
  impactedLinks: GeoJSON.FeatureCollection;
  impactedStations: GeoJSON.FeatureCollection;
  impactBadges: GeoJSON.FeatureCollection;
  impactArrows: GeoJSON.FeatureCollection;
  trainMarkers: GeoJSON.FeatureCollection;
  commuteLinks: GeoJSON.FeatureCollection;
  commuteStations: GeoJSON.FeatureCollection;
  /** A cross-network commute's walk between its two transfer stations. */
  commuteWalk?: GeoJSON.FeatureCollection;
}

interface GeographicSelectionStylingState {
  selectedStationId?: string | null;
  selection?: { kind: string; id: string } | null;
  plannedClosures?: PlannedClosure[];
}

interface GeographicMapDynamicState {
  overlayData: GeographicDynamicSourcesData;
  activeFilteredLine?: string | null;
  selectedStationId?: string | null;
  selection?: { kind: string; id: string } | null;
  plannedClosures?: PlannedClosure[];
}

interface InstallTransitLayersInitialData {
  overlayData?: GeographicDynamicSourcesData;
  activeFilteredLine?: string | null;
  selectedStationId?: string | null;
  selectionId?: string | null;
  selection?: { kind: string; id: string } | null;
  plannedClosures?: PlannedClosure[];
  /** The rider's Streetcar Routes switch (default on); live cars install either way. */
  streetcarRoutes?: boolean;
  /** Defer train marker canvas drawing until Estimated Train Markers are enabled. */
  estimatedTrainsEnabled?: boolean;
}

export function ensureBadgeImages(
  map: MapLibreMap | null,
  features: GeoJSON.Feature<GeoJSON.Point, Record<string, unknown>>[],
): void {
  if (!map || !map.hasImage) return;
  const keys = features.flatMap((feature) => [feature.properties?.badgeImageKey, feature.properties?.badgeHighlightImageKey]);
  for (const key of new Set(keys)) {
    if (typeof key !== "string" || !key || map.hasImage(key)) continue;
    const badgeInfo = parseOverlapBadgeKey(key);
    if (!badgeInfo) continue;
    const pixelRatio = mapBadgePixelRatio();
    const svg = generateOverlapBadgeSvg(badgeInfo, pixelRatio);
    createSvgImage(svg)
      .then((img) => {
        if (map && map.hasImage && !map.hasImage(key)) {
          map.addImage(key, img, { pixelRatio });
        }
      })
      .catch(() => {});
  }
}

type CachedStaticSprite = {
  data: ImageData | { width: number; height: number; data: Uint8ClampedArray };
  options: { sdf?: boolean; pixelRatio: number };
};

const staticSpriteCache = new Map<string, CachedStaticSprite>();

const TTC_LINE_BADGE_SPRITES = [
  { number: "1", background: "#F8C300", foreground: "#000000" },
  { number: "2", background: "#00923F", foreground: "#ffffff" },
  { number: "4", background: "#A21A68", foreground: "#ffffff" },
  { number: "5", background: "#EB8738", foreground: "#ffffff" },
  { number: "6", background: "#969594", foreground: "#ffffff" },
] as const;

const REGIONAL_LINE_BADGE_SPRITES = REGIONAL_ROUTE_DEFINITIONS.map((route) => ({
  number: route.number,
  background: route.color,
  foreground: "#ffffff",
}));

function registerCachedSprite(
  map: MapLibreMap,
  id: string,
  build: () => CachedStaticSprite | null,
): void {
  if (!map.hasImage || map.hasImage(id)) return;
  let sprite = staticSpriteCache.get(id);
  if (!sprite) {
    try {
      const built = build();
      if (!built) return;
      sprite = built;
      staticSpriteCache.set(id, sprite);
    } catch {
      // Ignored if canvas or WebGL image creation is unsupported
      return;
    }
  }
  try {
    map.addImage(id, sprite.data as ImageData, sprite.options);
  } catch {
    // Ignored if WebGL image upload is unsupported
  }
}

export function ensureCommuteEndpointImages(map: MapLibreMap): void {
  if (typeof document === "undefined") return;

  // Commute preview start (origin bullseye) and end (emerald teardrop pin) sprites,
  // drawn with dual dark/white contrast edges so they stay readable over dense downtown badges.
  registerCachedSprite(map, "commute-endpoint-origin", () => {
    const s = 2;
    const cssSize = 28;
    const canvas = document.createElement("canvas");
    canvas.width = cssSize * s;
    canvas.height = cssSize * s;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.scale(s, s);
    const c = cssSize / 2;
    ctx.save();
    ctx.shadowColor = "rgba(15, 23, 42, 0.55)";
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1;
    ctx.beginPath();
    ctx.arc(c, c, 8.5, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(c, c, 8.75, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(15, 23, 42, 0.45)";
    ctx.stroke();
    const grad = ctx.createLinearGradient(c, c - 6.2, c, c + 6.2);
    grad.addColorStop(0, "#22c55e");
    grad.addColorStop(1, "#16a34a");
    ctx.beginPath();
    ctx.arc(c, c, 6.2, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(c, c, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    return { data: ctx.getImageData(0, 0, canvas.width, canvas.height), options: { pixelRatio: s } };
  });

  registerCachedSprite(map, "commute-endpoint-destination", () => {
    const s = 2;
    const cssW = 32;
    const cssH = 40;
    const canvas = document.createElement("canvas");
    canvas.width = cssW * s;
    canvas.height = cssH * s;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.scale(s, s);
    const cx = cssW / 2;
    const headY = 14.5;
    const headR = 10.2;
    const tipY = 36.5;
    ctx.beginPath();
    ctx.ellipse(cx, tipY, 5.2, 2.0, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(15, 23, 42, 0.42)";
    ctx.fill();

    const tracePin = () => {
      ctx.beginPath();
      ctx.moveTo(cx, tipY);
      ctx.bezierCurveTo(cx - 1.4, 31.8, cx - headR, 22.8, cx - headR, headY);
      ctx.arc(cx, headY, headR, Math.PI, 0, false);
      ctx.bezierCurveTo(cx + headR, 22.8, cx + 1.4, 31.8, cx, tipY);
      ctx.closePath();
    };

    ctx.lineJoin = "round";
    tracePin();
    ctx.lineWidth = 4.4;
    ctx.strokeStyle = "rgba(15, 23, 42, 0.55)";
    ctx.stroke();

    tracePin();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();

    const grad = ctx.createLinearGradient(cx, headY - headR, cx, tipY);
    grad.addColorStop(0, "#22c55e");
    grad.addColorStop(1, "#15803d");
    tracePin();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, headY, 4.0, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();

    return { data: ctx.getImageData(0, 0, canvas.width, canvas.height), options: { pixelRatio: s } };
  });
}

function registerMapImages(map: MapLibreMap, network: "ttc" | "regional"): void {
  if (typeof document === "undefined") return;

  registerCachedSprite(map, "direction-arrow", () => {
    const size = 64;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.strokeStyle = "#ffffff";
    ctx.scale(2, 2);
    ctx.lineWidth = 4.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(8, 21);
    ctx.lineTo(16, 9);
    ctx.lineTo(24, 21);
    ctx.stroke();
    const imgData = ctx.getImageData(0, 0, size, size);
    return { data: createSdfImageData(imgData), options: { sdf: true, pixelRatio: 2 } };
  });

  // Register joined opposing-chevron glyph for explicit bidirectionality (side-by-side)
  registerCachedSprite(map, "direction-arrow-bidirectional", () => {
    const size = 64;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.strokeStyle = "#ffffff";
    ctx.scale(2, 2);
    ctx.lineWidth = 3.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    // Forward chevron on left (pointing up along link tangent)
    ctx.moveTo(3, 21);
    ctx.lineTo(9, 9);
    ctx.lineTo(15, 21);
    // Reverse chevron on right (pointing down along link tangent)
    ctx.moveTo(17, 11);
    ctx.lineTo(23, 23);
    ctx.lineTo(29, 11);
    ctx.stroke();
    const imgData = ctx.getImageData(0, 0, size, size);
    return { data: createSdfImageData(imgData), options: { sdf: true, pixelRatio: 2 } };
  });

  const lineBadgeSprites = network === "regional" ? REGIONAL_LINE_BADGE_SPRITES : TTC_LINE_BADGE_SPRITES;
  for (const sprite of lineBadgeSprites) {
    const imageId = `line-badge-${sprite.number}`;
    registerCachedSprite(map, imageId, () => {
      const size = 64;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.beginPath();
      if (sprite.number.length === 1) {
        ctx.arc(size / 2, size / 2, 27, 0, Math.PI * 2);
      } else {
        ctx.roundRect(5, 5, 54, 54, 7);
      }
      ctx.fillStyle = sprite.background;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.95)";
      ctx.stroke();
      ctx.fillStyle = sprite.foreground;
      ctx.font = `700 ${sprite.number.length === 1 ? 36 : 25}px Arial, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(sprite.number, size / 2, size / 2 + 1);
      return { data: ctx.getImageData(0, 0, size, size), options: { pixelRatio: 2 } };
    });
  }
}

/** Station names show from these zooms in Map View (TTC's stations sit closer together). */
export const GEOGRAPHIC_STATION_LABEL_MIN_ZOOM = { ttc: 10.5, regional: 9 } as const;

/**
 * Alert badge size by zoom, as [zoom, scale] stops. A phone's Center view fits
 * the whole network (about zoom 9 on TTC, 7 on GO/UP), where full-size badges
 * pile up and hide the lines; desktop's sits closer in, at full size.
 */
export const GEOGRAPHIC_IMPACT_BADGE_SCALES = {
  ttc: [[9, 0.6], [10.5, 1]],
  regional: [[7, 0.6], [8, 1]],
} as const;

/** An alert badge's scale at this zoom (`GEOGRAPHIC_IMPACT_BADGE_SCALES`, linear). */
export function geographicImpactBadgeScale(network: "ttc" | "regional", zoom: number): number {
  const [[fromZoom, fromScale], [toZoom, toScale]] = GEOGRAPHIC_IMPACT_BADGE_SCALES[network];
  const progress = Math.min(1, Math.max(0, (zoom - fromZoom) / (toZoom - fromZoom)));
  return fromScale + (toScale - fromScale) * progress;
}

/** Line breadcrumbs fade in from here, as the overview line badges fade out. */
/**
 * The selected alert's band and glow, as [zoom, width] stops. Like the System
 * Map's selection flash (about 1.5× its alert tube, with a blue glow), the
 * band is wider than the alert's glyphs so it shows on both sides of them.
 * The attention flash scales these widths.
 */
export const GEOGRAPHIC_SELECTION_BAND_WIDTHS = [[9, 12], [14, 24], [17, 32]] as const;
/** An alert's line width and station ring radius by zoom; the alert chooser keeps clear of both. */
export const GEOGRAPHIC_IMPACT_LINE_WIDTHS = [[9, 3.2], [14, 6.5], [17, 9.5]] as const;
export const GEOGRAPHIC_IMPACT_STATION_RADII = [[9, 7], [14, 12], [17, 18]] as const;
/** The commute route band, wider than every line and alert line it covers (route planner style). */
export const GEOGRAPHIC_COMMUTE_LINE_WIDTHS = [[9, 10], [14, 15], [17, 20]] as const;
export const GEOGRAPHIC_COMMUTE_CASING_WIDTHS = [[9, 14], [14, 19], [17, 25]] as const;
export const GEOGRAPHIC_COMMUTE_GLOW_WIDTHS = [[9, 26], [14, 36], [17, 46]] as const;
/** The dark keyline around the route's own alerts on its band: the alert line plus a 1px edge each side. */
export const GEOGRAPHIC_COMMUTE_IMPACT_KEYLINE_WIDTHS = GEOGRAPHIC_IMPACT_LINE_WIDTHS
  .map(([zoom, width]) => [zoom, width + 2] as const);

/** Alert segments the previewed route rides (catalog link ids), drawn again over its band. */
function commuteRouteImpactFilter(commuteLinks: GeoJSON.FeatureCollection | undefined): FilterSpecification {
  const ids = new Set<string>();
  for (const feature of commuteLinks?.features ?? []) {
    const segmentId = feature.properties?.segmentId;
    if (typeof segmentId === "string") ids.add(segmentId);
  }
  return ["in", ["get", "segmentId"], ["literal", [...ids]]] as unknown as FilterSpecification;
}

/**
 * The hovered outline and the raised alert are MapLibre feature state, not
 * filters or paint changes: both apply in the next frame on the main thread.
 * A filter or `setData` re-tiles in the worker, so the outline, line and
 * arrows of a hovered chooser row arrived a few frames apart. The outline is
 * an eased `hover` amount (createGeographicImpactHoverFade).
 */
const IMPACT_HOVER_AMOUNT: ExpressionSpecification = ["coalesce", ["feature-state", "hover"], 0];
const IMPACT_FEATURE_STATE_SOURCES = ["transit-impacts", "transit-impact-stations", "transit-impact-arrows"] as const;
/** Each dynamic source's feature-state id. */
const DYNAMIC_SOURCE_PROMOTE_IDS: Record<string, string> = {
  "transit-impacts": "segmentId",
  "transit-impact-stations": "stationId",
  "transit-impact-arrows": "arrowId",
};
const RAISED_DASH = [2.5, 1.8];

type ImpactFeatureStateData = {
  impactedLinks: { features: Array<{ properties: { segmentId: string; allCardIds: string[] } }> };
  impactedStations: { features: Array<{ properties: { stationId: string; allCardIds?: string[] } }> };
  impactArrows: { features: Array<{ properties: { arrowId?: string; targetId: string; cardId: string } }> };
};

/**
 * Raises one alert: draws it over the others on its segments and stations in
 * its own colour and dash (a segment is otherwise drawn in its most severe
 * alert's), as the System Map raises its copy of that alert. A raised alert
 * that is not the selection also shows its own direction arrows there in
 * place of the drawn ones. Clears the sources' feature state first, hover
 * amounts included (createGeographicImpactHoverFade writes them again).
 */
export function updateGeographicImpactFeatureState(
  map: MapLibreMap,
  data: ImpactFeatureStateData,
  {
    raised,
    raisedArrows,
  }: {
    raised: { kind: ImpactKind; id: string } | null;
    /** Swap in the raised alert's arrows (a hover); a selection's are already the defaults. */
    raisedArrows: boolean;
  },
): void {
  for (const source of IMPACT_FEATURE_STATE_SOURCES) {
    if (map.getSource(source)) map.removeFeatureState({ source });
  }
  const set = (source: string, id: string, state: Record<string, unknown>) => {
    if (map.getSource(source)) map.setFeatureState({ source, id }, state);
  };
  const raisedSegments = new Set<string>();
  for (const { properties } of data.impactedLinks.features) {
    if (raised && properties.allCardIds.includes(raised.id)) {
      set("transit-impacts", properties.segmentId, { raised: raised.kind });
      raisedSegments.add(properties.segmentId);
    }
  }
  for (const { properties } of data.impactedStations.features) {
    if (raised && properties.allCardIds?.includes(raised.id)) {
      set("transit-impact-stations", properties.stationId, { raised: raised.kind });
    }
  }
  if (raised && raisedArrows) {
    for (const { properties } of data.impactArrows.features) {
      if (!properties.arrowId || !raisedSegments.has(properties.targetId)) continue;
      set("transit-impact-arrows", properties.arrowId, { shown: properties.cardId === raised.id });
    }
  }
}

/** An arrow layer's opacity, zero for an arrow its segment's raised alert has hidden. */
function arrowShownOpacity(opacity: ExpressionSpecification | number): ExpressionSpecification {
  return ["case", ["boolean", ["feature-state", "shown"], ["get", "isDefault"], true], opacity, 0];
}
export const GEOGRAPHIC_SELECTION_GLOW_WIDTHS = [[9, 22], [14, 40], [17, 52]] as const;
export const GEOGRAPHIC_SELECTION_GLOW_OPACITY = 0.55;

export function geographicSelectionWidthExpression(
  stops: ReadonlyArray<readonly [number, number]>,
  multiplier = 1,
): ExpressionSpecification {
  return ["interpolate", ["linear"], ["zoom"], ...stops.flatMap(([zoom, width]) => [zoom, width * multiplier])] as ExpressionSpecification;
}

/** Station names grow with zoom; the hovered copy uses the same sizes. */
const GEOGRAPHIC_STATION_LABEL_SIZE: ExpressionSpecification = [
  "interpolate", ["linear"], ["zoom"], 9, 14, 12, 16, 14, 18, 16, 21,
];
/** Each name's placement beside its station (geographic-station-label-placement.ts). */
const GEOGRAPHIC_STATION_LABEL_ANCHOR: ExpressionSpecification = ["coalesce", ["get", "labelAnchor"], "top"];
const GEOGRAPHIC_STATION_LABEL_OFFSET: ExpressionSpecification = ["coalesce", ["get", "labelOffset"], ["literal", [0, 1.2]]];
/** The System Map's station hover accent (`--station-selection-accent`) and its 30% fill. */
const GEOGRAPHIC_STATION_HOVER_ACCENT = "#38bdf8";
const GEOGRAPHIC_STATION_HOVER_FILL = "rgba(56, 189, 248, 0.3)";
/** A station's eased hover, 0 to 1 (`createGeographicStationHoverAnimator`). */
const STATION_HOVER_AMOUNT: ExpressionSpecification = ["coalesce", ["feature-state", "hover"], 0];
const GEOGRAPHIC_STATION_LABEL_HOVER_HALO = { dark: "rgba(56, 189, 248, 0.6)", light: "rgba(56, 189, 248, 0.45)" } as const;
export const GEOGRAPHIC_LINE_BREADCRUMB_MIN_ZOOM = 9;
const GEOGRAPHIC_LINE_BREADCRUMB_FULL_ZOOM = 10;

/** Only the breadcrumb set for the current zoom level (map-line-badges.ts). */
export function lineBreadcrumbLevelFilter(): ExpressionSpecification {
  return [
    "==",
    ["get", "level"],
    ["min", GEOGRAPHIC_LINE_BREADCRUMB_LEVELS, ["max", 0, ["floor", ["-", ["zoom"], GEOGRAPHIC_LINE_BREADCRUMB_BASE_ZOOM]]]],
  ] as unknown as ExpressionSpecification;
}

/** A route feature's authored line badge sprite (`line-badge-1`, `line-badge-KI`). */
export function lineBreadcrumbSpriteExpression(network: "ttc" | "regional"): ExpressionSpecification {
  const code = network === "regional"
    ? ["upcase", ["slice", ["get", "lineId"], "regional-".length]]
    : ["slice", ["get", "lineId"], "line-".length];
  return ["concat", "line-badge-", code] as unknown as ExpressionSpecification;
}

/** Breadcrumbs fade in with zoom and dim with the other lines under a line filter. */
export function lineBreadcrumbOpacityExpression(activeLine: string | null): ExpressionSpecification {
  const zoomFade = [
    "interpolate",
    ["linear"],
    ["zoom"],
    GEOGRAPHIC_LINE_BREADCRUMB_MIN_ZOOM,
    0,
    GEOGRAPHIC_LINE_BREADCRUMB_FULL_ZOOM,
    1,
  ];
  return (activeLine
    ? ["*", zoomFade, ["case", ["==", ["get", "lineId"], activeLine], 1, 0.2]]
    : zoomFade) as unknown as ExpressionSpecification;
}

export function lineBadgeOpacityExpression(activeLine: string | null): ExpressionSpecification {
  const zoomFade = [
    "interpolate",
    ["linear"],
    ["zoom"],
    GEOGRAPHIC_LINE_BADGE_FULL_ZOOM,
    1,
    GEOGRAPHIC_LINE_BADGE_HALF_ZOOM,
    0.5,
    GEOGRAPHIC_LINE_BADGE_HIDDEN_ZOOM,
    0,
  ];
  return (activeLine
    ? ["*", zoomFade, ["case", ["==", ["get", "lineId"], activeLine], 1, 0.2]]
    : zoomFade) as unknown as ExpressionSpecification;
}

/** The data each GeoJSON source last received, so an unchanged one is not re-sent. */
const sentSourceData = new WeakMap<GeoJSONSource, unknown>();

/** Extract origin/destination station IDs so regular station labels yield to the bold endpoint labels. */
function commuteEndpointStationIds(commuteStations: GeoJSON.FeatureCollection | undefined): string[] {
  if (!commuteStations?.features?.length) return [];
  const ids = new Set<string>();
  for (const feature of commuteStations.features) {
    const props = feature.properties as { isOrigin?: unknown; isDestination?: unknown; stationId?: unknown } | null;
    if ((props?.isOrigin === true || props?.isDestination === true) && typeof props.stationId === "string" && props.stationId) {
      ids.add(props.stationId);
    }
  }
  return [...ids];
}

function stationLabelFilterForCommuteEndpoints(ids: readonly string[]): ExpressionSpecification | null {
  return ids.length > 0
    ? (["!", ["in", ["get", "stationId"], ["literal", [...ids]]]] as unknown as ExpressionSpecification)
    : null;
}

/**
 * Sends each dynamic source its data, skipping a source whose data is the
 * same object it last received: a hover changes the badges or arrows, and
 * re-sending every alert's geometry made MapLibre re-tile all of them.
 */
export function updateGeographicDynamicSources(
  map: MapLibreMap,
  overlayData: GeographicDynamicSourcesData,
): void {
  const send = (sourceId: string, data: GeoJSON.GeoJSON, beforeSend?: () => void) => {
    const source = map.getSource(sourceId) as GeoJSONSource | undefined;
    if (!source || sentSourceData.get(source) === data) return;
    beforeSend?.();
    source.setData(data);
    sentSourceData.set(source, data);
  };
  send("transit-impacts", overlayData.impactedLinks);
  send("transit-impact-stations", overlayData.impactedStations);
  send("transit-impact-badges", overlayData.impactBadges, () => ensureBadgeImages(
    map,
    overlayData.impactBadges.features as GeoJSON.Feature<GeoJSON.Point, Record<string, unknown>>[],
  ));
  send("transit-impact-arrows", overlayData.impactArrows);
  send("transit-train-markers", overlayData.trainMarkers);
  send("transit-commute-links", overlayData.commuteLinks, () => {
    if (!map.setFilter) return;
    const filter = commuteRouteImpactFilter(overlayData.commuteLinks);
    for (const id of ["transit-commute-impacts-keyline", "transit-commute-impacts-line"]) {
      if (map.getLayer?.(id)) map.setFilter(id, filter);
    }
  });
  send("transit-commute-stations", overlayData.commuteStations, () => {
    if (overlayData.commuteStations.features.length > 0) {
      ensureCommuteEndpointImages(map);
    }
    if (map.getLayer?.("transit-station-labels") && map.setFilter) {
      map.setFilter("transit-station-labels", stationLabelFilterForCommuteEndpoints(commuteEndpointStationIds(overlayData.commuteStations)));
    }
  });
  send("transit-commute-walk", overlayData.commuteWalk ?? EMPTY_GEOJSON_FEATURE_COLLECTION);

  recordGeographicMapLifecycle("sourceUpdate");
}

export function updateGeographicLineFilter(
  map: MapLibreMap,
  activeFilteredLine: string | null,
): void {
  updateStreetcarFilter(map, activeFilteredLine);
  updateBusFilter(map, activeFilteredLine);
  updateGoBusFilter(map, activeFilteredLine);
  updateStreetcarVehicleFilter(map, activeFilteredLine);
  updateBusVehicleFilter(map, activeFilteredLine);
  updateGoBusVehicleFilter(map, activeFilteredLine);
  updateNightFilter(map, activeFilteredLine);
  if (map.getLayer("transit-routes")) {
    setTransitPaintProperty(map,
      "transit-routes",
      "line-opacity",
      activeFilteredLine
        ? ["case", ["==", ["get", "lineId"], activeFilteredLine], 1.0, 0.2]
        : 1.0,
    );
  }

  if (map.getLayer("transit-line-badges")) {
    setTransitPaintProperty(map,
      "transit-line-badges",
      "icon-opacity",
      lineBadgeOpacityExpression(activeFilteredLine),
    );
  }

  if (map.getLayer("transit-line-breadcrumbs")) {
    setTransitPaintProperty(map,
      "transit-line-breadcrumbs",
      "icon-opacity",
      lineBreadcrumbOpacityExpression(activeFilteredLine),
    );
  }

  if (map.getLayer("transit-stations-outer")) {
    setTransitPaintProperty(map,
      "transit-stations-outer",
      "circle-opacity",
      activeFilteredLine
        ? ["case", ["in", activeFilteredLine, ["get", "lineIds"]], 1.0, 0.25]
        : 1.0,
    );
    setTransitPaintProperty(map,
      "transit-stations-outer",
      "circle-stroke-opacity",
      activeFilteredLine
        ? ["case", ["in", activeFilteredLine, ["get", "lineIds"]], 1.0, 0.25]
        : 1.0,
    );
  }

  if (map.getLayer("transit-stations-inner")) {
    setTransitPaintProperty(map,
      "transit-stations-inner",
      "circle-opacity",
      activeFilteredLine
        ? ["case", ["in", activeFilteredLine, ["get", "lineIds"]], 1.0, 0.25]
        : 1.0,
    );
  }

  if (map.getLayer("transit-impact-arrows")) {
    setTransitPaintProperty(map,
      "transit-impact-arrows",
      "icon-opacity",
      arrowShownOpacity(activeFilteredLine
        ? [
            "case",
            ["==", ["get", "lineId"], activeFilteredLine],
            ["case", ["get", "isSelected"], 1.0, 0.85],
            0.2,
          ]
        : ["case", ["get", "isSelected"], 1.0, 0.85]),
    );
  }

  if (map.getLayer("transit-impact-arrows-casing")) {
    setTransitPaintProperty(map,
      "transit-impact-arrows-casing",
      "icon-opacity",
      arrowShownOpacity(activeFilteredLine
        ? ["case", ["==", ["get", "lineId"], activeFilteredLine], 0.98, 0.2]
        : 0.98),
    );
  }

  if (map.getLayer("transit-train-markers-halo")) {
    setTransitPaintProperty(map,
      "transit-train-markers-halo",
      "circle-opacity",
      activeFilteredLine ? ["case", ["==", ["get", "lineId"], activeFilteredLine], 1.0, 0.2] : 1.0,
    );
    setTransitPaintProperty(map,
      "transit-train-markers-halo",
      "circle-stroke-opacity",
      activeFilteredLine ? ["case", ["==", ["get", "lineId"], activeFilteredLine], 1.0, 0.2] : 1.0,
    );
  }

  if (map.getLayer("transit-train-markers-symbol")) {
    setTransitPaintProperty(map,
      "transit-train-markers-symbol",
      "icon-opacity",
      activeFilteredLine ? ["case", ["==", ["get", "lineId"], activeFilteredLine], 1.0, 0.2] : 1.0,
    );
  }

  if (map.getLayer("transit-train-markers-label")) {
    setTransitPaintProperty(map,
      "transit-train-markers-label",
      "text-opacity",
      activeFilteredLine ? ["case", ["==", ["get", "lineId"], activeFilteredLine], 1.0, 0.2] : 1.0,
    );
  }
}

export function updateGeographicStationSelection(
  map: MapLibreMap,
  selectedStationId: string | null,
): void {
  if (map.getLayer("transit-station-selection")) {
    map.setFilter("transit-station-selection", [
      "==",
      ["get", "stationId"],
      selectedStationId ?? "",
    ]);
  }
}

/**
 * Which stations the hover layers may draw. A selected station keeps its
 * selection ring instead of a hover ring, as on the System Map. The hovered
 * name's copy draws only when the station's own name lost a collision; it
 * stays on the last such station so it can fade out. How strongly each draws
 * is the eased `hover` feature state (`createGeographicStationHoverAnimator`).
 */
export function updateGeographicStationHover(
  map: MapLibreMap,
  hoveredStationId: string | null,
  selectedStationId: string | null,
  options: { nameDrawn?: boolean } = {},
): void {
  if (map.getLayer("transit-station-hover")) {
    map.setFilter("transit-station-hover", ["!=", ["get", "stationId"], selectedStationId ?? ""]);
  }
  if (hoveredStationId && map.getLayer("transit-station-labels-hover")) {
    map.setFilter("transit-station-labels-hover", [
      "==",
      ["get", "stationId"],
      options.nameDrawn === false ? hoveredStationId : "",
    ]);
  }
}

/** Station hover eases in and out over this long, like the System Map's (station-markers.css). */
export const GEOGRAPHIC_STATION_HOVER_EASE_MS = 120;

type FeatureStateTween = { from: number; to: number; start: number; duration: number };

type FeatureStateFadeOptions = {
  durationMs: number;
  ease: (progress: number) => number;
  reducedMotion: () => boolean;
  now?: () => number;
  requestFrame?: (callback: (time: number) => void) => number;
  cancelFrame?: (handle: number) => void;
};

/**
 * Eases a `hover` feature state (0 to 1) toward 1 for the features shown and
 * 0 for the rest, so what it lights fades in and out. MapLibre applies
 * feature state at once, without paint transitions, so the steps are driven
 * here; reduced motion jumps. A reversed fade covers only the distance it has
 * left, at the same pace.
 */
function createGeographicFeatureStateFade(
  map: Pick<MapLibreMap, "setFeatureState" | "getSource">,
  options: FeatureStateFadeOptions,
) {
  const now = options.now ?? (() => performance.now());
  const requestFrame = options.requestFrame ?? ((callback) => window.requestAnimationFrame(callback));
  const cancelFrame = options.cancelFrame ?? ((handle) => window.cancelAnimationFrame(handle));
  /** Every feature not at 0, by `source` and id. */
  const values = new Map<string, number>();
  const tweens = new Map<string, FeatureStateTween>();
  const shown = new Map<string, Set<string>>();
  let frame: number | null = null;
  const keyOf = (source: string, id: string) => `${source}\n${id}`;

  const write = (key: string, value: number) => {
    if (value === 0) values.delete(key);
    else values.set(key, value);
    const separator = key.indexOf("\n");
    const source = key.slice(0, separator);
    if (map.getSource(source)) map.setFeatureState({ source, id: key.slice(separator + 1) }, { hover: value });
  };
  const step = () => {
    frame = null;
    const time = now();
    for (const [key, tween] of tweens) {
      const progress = tween.duration > 0 ? Math.min(1, Math.max(0, (time - tween.start) / tween.duration)) : 1;
      write(key, tween.from + (tween.to - tween.from) * options.ease(progress));
      if (progress >= 1) tweens.delete(key);
    }
    if (tweens.size > 0) frame = requestFrame(step);
  };
  const target = (key: string, to: number) => {
    const from = values.get(key) ?? 0;
    if (options.reducedMotion()) {
      tweens.delete(key);
      write(key, to);
      return;
    }
    if (tweens.get(key)?.to === to || (from === to && !tweens.has(key))) return;
    tweens.set(key, { from, to, start: now(), duration: options.durationMs * Math.abs(to - from) });
    if (frame === null) frame = requestFrame(step);
  };

  return {
    /** Fades in the `ids` of `source` that were not shown, and out those no longer listed. */
    setShown(source: string, ids: Iterable<string>) {
      const next = new Set(ids);
      const previous = shown.get(source) ?? new Set<string>();
      for (const id of previous) if (!next.has(id)) target(keyOf(source, id), 0);
      for (const id of next) if (!previous.has(id)) target(keyOf(source, id), 1);
      shown.set(source, next);
    },
    /** Writes every current value again, after its sources' feature state was cleared. */
    rewrite() {
      for (const [key, value] of values) write(key, value);
    },
    /** After a style reload, which drops feature state. */
    reset() {
      if (frame !== null) cancelFrame(frame);
      frame = null;
      tweens.clear();
      values.clear();
      shown.clear();
    },
    dispose() {
      if (frame !== null) cancelFrame(frame);
      frame = null;
      tweens.clear();
    },
  };
}

type HoverFadeTiming = Omit<FeatureStateFadeOptions, "durationMs" | "ease">;

/**
 * Eases each station's `hover` feature state, so the ring and the name's glow
 * fade in and out over GEOGRAPHIC_STATION_HOVER_EASE_MS.
 */
export function createGeographicStationHoverAnimator(
  map: Pick<MapLibreMap, "setFeatureState" | "getSource">,
  options: HoverFadeTiming,
) {
  const fade = createGeographicFeatureStateFade(map, {
    ...options,
    durationMs: GEOGRAPHIC_STATION_HOVER_EASE_MS,
    ease: (progress) => progress * progress * (3 - 2 * progress),
  });
  let hovered: string | null = null;
  return {
    setHovered(stationId: string | null) {
      if (stationId === hovered) return;
      hovered = stationId;
      fade.setShown("transit-stations", stationId ? [stationId] : []);
    },
    /** After a style reload, which drops feature state. */
    reset() {
      fade.reset();
      hovered = null;
    },
    dispose: fade.dispose,
  };
}

/**
 * The hovered alerts' outlines fade in and out as the System Map's do
 * (MAP_HOVER_FADE_MS, mapHoverFadeEase in map-overlays/hover-fade.ts): a
 * `hover` feature state on the alert segments and stations
 * (`IMPACT_HOVER_AMOUNT`), so moving between chooser rows crossfades their
 * outlines. updateGeographicImpactFeatureState clears these sources' state,
 * so call `setHovered` after it: it writes the current values again first.
 */
export function createGeographicImpactHoverFade(
  map: Pick<MapLibreMap, "setFeatureState" | "getSource">,
  options: HoverFadeTiming,
) {
  const fade = createGeographicFeatureStateFade(map, { ...options, durationMs: MAP_HOVER_FADE_MS, ease: mapHoverFadeEase });
  return {
    setHovered({ segmentIds, stationIds }: { segmentIds: readonly string[]; stationIds: readonly string[] }) {
      fade.rewrite();
      fade.setShown("transit-impacts", segmentIds);
      fade.setShown("transit-impact-stations", stationIds);
    },
    reset: fade.reset,
    dispose: fade.dispose,
  };
}

export function updateGeographicImpactSelection(
  map: MapLibreMap,
  selection: { kind: string; id: string } | null,
  plannedClosures?: PlannedClosure[],
): void {
  const selectedPlannedClosure = selection?.kind === "planned-closure"
    ? plannedClosures?.find((closure) => closure.id === selection.id)
    : undefined;
  const plannedStationIds = selectedPlannedClosure?.previewStationIds ?? [];

  if (map.getLayer("transit-planned-station-selection")) {
    map.setFilter(
      "transit-planned-station-selection",
      plannedStationIds.length > 0
        ? ["in", ["get", "stationId"], ["literal", plannedStationIds]]
        : ["==", ["get", "stationId"], ""],
    );
    setTransitPaintProperty(map,
      "transit-planned-station-selection",
      "circle-stroke-color",
      selectedPlannedClosure?.activeNow ? "#ef4444" : "#3b82f6",
    );
  }

  const selectionId = selection?.id ?? null;
  for (const layerId of ["transit-impacts-selection-glow", "transit-impacts-selection"]) {
    if (!map.getLayer(layerId)) continue;
    map.setFilter(
      layerId,
      selectionId
        ? ["in", selectionId, ["get", "allCardIds"]]
        : ["==", ["get", "impactCardId"], ""],
    );
  }

  if (map.getLayer("transit-station-impacts-selection")) {
    map.setFilter(
      "transit-station-impacts-selection",
      selectionId
        ? ["in", selectionId, ["get", "allCardIds"]]
        : ["==", ["get", "cardId"], ""],
    );
  }
}

export function updateGeographicSelectionStyling(
  map: MapLibreMap,
  state: GeographicSelectionStylingState,
): void {
  updateGeographicStationSelection(map, state.selectedStationId ?? null);
  updateGeographicImpactSelection(map, state.selection ?? null, state.plannedClosures);
}

export function applyGeographicDynamicState(
  map: MapLibreMap,
  state: GeographicMapDynamicState,
): void {
  updateGeographicDynamicSources(map, state.overlayData);
  updateGeographicLineFilter(map, state.activeFilteredLine ?? null);
  updateGeographicSelectionStyling(map, {
    selectedStationId: state.selectedStationId,
    selection: state.selection,
    plannedClosures: state.plannedClosures,
  });
}

export function applyDynamicDataAndFilters(
  map: MapLibreMap,
  overlay: GeographicDynamicSourcesData,
  activeLine: string | null = null,
  stationId: string | null = null,
  selectionId: string | null = null,
  plannedClosures?: PlannedClosure[],
): void {
  applyGeographicDynamicState(map, {
    overlayData: overlay,
    activeFilteredLine: activeLine,
    selectedStationId: stationId,
    selection: selectionId ? { kind: "selection", id: selectionId } : null,
    plannedClosures,
  });
}

/**
 * Where Map View shows estimated train markers, and the glyph's body length
 * (CSS px) by zoom.
 */
export function estimatedTrainMarkerZoomRange(network: "ttc" | "regional"): {
  minZoom: number;
  lengths: Array<[number, number]>;
} {
  return network === "regional"
    ? { minZoom: 8, lengths: [[8, 22], [10.5, 26], [13, 34], [16, 42]] }
    : { minZoom: 10.5, lengths: [[10.5, 22], [12, 26], [14, 34], [17, 42]] };
}

/**
 * Body lengths (CSS px) the glyph is drawn at. Each is used from the zoom
 * where the marker reaches it, so an image is never shrunk below ~75% of its
 * drawn size (MapLibre does not mipmap icons; shrinking much more looks grainy).
 */
export const TRAIN_MARKER_IMAGE_LENGTHS = [26, 34, 42] as const;
const trainImagePrefix = "train-marker:";

/** The zoom where the marker's body reaches `length` px. */
function zoomForTrainLength(lengths: Array<[number, number]>, length: number): number {
  for (let index = 1; index < lengths.length; index += 1) {
    const [z0, l0] = lengths[index - 1];
    const [z1, l1] = lengths[index];
    if (length <= l1) return z0 + ((length - l0) / (l1 - l0)) * (z1 - z0);
  }
  return lengths[lengths.length - 1][0];
}

export function trainMarkerImageExpression(lengths: Array<[number, number]>): ExpressionSpecification {
  const image = (length: number) => ["concat", trainImagePrefix, ["get", "lineId"], `@${length}`];
  const [first, ...rest] = TRAIN_MARKER_IMAGE_LENGTHS;
  const stops = rest.flatMap((length, index) => [
    zoomForTrainLength(lengths, TRAIN_MARKER_IMAGE_LENGTHS[index]), image(length),
  ]);
  return ["step", ["zoom"], image(first), ...stops] as ExpressionSpecification;
}

/** Scales each image from the marker's length at that zoom (1 at its own length). */
export function trainMarkerIconSizeExpression(lengths: Array<[number, number]>): ExpressionSpecification {
  const length = (zoom: number) => {
    if (zoom <= lengths[0][0]) return lengths[0][1];
    for (let index = 1; index < lengths.length; index += 1) {
      const [z0, l0] = lengths[index - 1];
      const [z1, l1] = lengths[index];
      if (zoom <= z1) return l0 + ((zoom - z0) / (z1 - z0)) * (l1 - l0);
    }
    return lengths[lengths.length - 1][1];
  };
  const imageAt = (zoom: number) => TRAIN_MARKER_IMAGE_LENGTHS.find((size, index) => (
    index === TRAIN_MARKER_IMAGE_LENGTHS.length - 1
    || zoom < zoomForTrainLength(lengths, size)
  ))!;
  const switches = TRAIN_MARKER_IMAGE_LENGTHS.slice(0, -1).map((size) => zoomForTrainLength(lengths, size));
  const zooms = [...new Set([...lengths.map(([zoom]) => zoom), ...switches])].sort((a, b) => a - b);
  const stops: number[] = [];
  for (const zoom of zooms) {
    // Just before an image switch, the smaller image is at full size.
    if (switches.includes(zoom)) stops.push(zoom - 0.001, length(zoom) / imageAt(zoom - 0.001));
    stops.push(zoom, length(zoom) / imageAt(zoom));
  }
  return ["interpolate", ["linear"], ["zoom"], ...stops] as ExpressionSpecification;
}

/**
 * Adds (or redraws, after a theme change) the train glyph for each line, in
 * the train-markers.css paint. Skipped without a DOM (unit tests).
 */
export function registerTrainMarkerImages(map: MapLibreMap, lineIds: string[]) {
  const host = typeof map.getContainer === "function" ? map.getContainer() : null;
  if (!host || typeof window === "undefined") return;
  const art = readTrainMarkerPaint(host, lineIds, ALL_LINE_COLORS);
  if (!art) return;
  const pixelRatio = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  for (const [lineId, color] of art.colors) {
    for (const length of TRAIN_MARKER_IMAGE_LENGTHS) {
      const data = drawTrainMarkerImage(color, art.paint, length, pixelRatio);
      if (!data) return;
      const id = `${trainImagePrefix}${lineId}@${length}`;
      if (map.hasImage(id)) map.updateImage(id, data);
      else map.addImage(id, data, { pixelRatio });
    }
  }
}

export function installTransitLayers(
  map: MapLibreMap,
  activeCatalog: GeographicCatalog,
  network: "ttc" | "regional",
  dark: boolean,
  highContrast: boolean,
  initialData?: InstallTransitLayersInitialData,
): void {
  const { links, stations: catalogStations } = partitionCatalogFeatures(activeCatalog);
  // Each name's side of its station, clear of the lines leaving it.
  const labelPlacements = stationLabelPlacements(activeCatalog);
  const stations = {
    ...catalogStations,
    features: catalogStations.features.map((station) => {
      const placements = labelPlacements.get(station.properties.stationId) ?? [DEFAULT_STATION_LABEL_PLACEMENT];
      return {
        ...station,
        properties: {
          ...station.properties,
          labelAnchor: placements[0].anchor,
          labelOffset: placements[0].offset,
          labelPlacements: variableAnchorOffset(placements),
        },
      };
    }),
  };

  // 1. Static Links Source
  if (map.getSource("transit-links")) {
    (map.getSource("transit-links") as GeoJSONSource).setData(links);
  } else {
    map.addSource("transit-links", { type: "geojson", data: links });
  }

  // 2. Static Stations Source
  if (map.getSource("transit-stations")) {
    (map.getSource("transit-stations") as GeoJSONSource).setData(stations);
  } else {
    // Hover is feature state on the placed name (promoteId names each station).
    map.addSource("transit-stations", { type: "geojson", data: stations, promoteId: "stationId" });
  }

  const lineBreadcrumbs = projectGeographicLineBreadcrumbs(activeCatalog);
  if (map.getSource("transit-line-breadcrumbs")) {
    (map.getSource("transit-line-breadcrumbs") as GeoJSONSource).setData(lineBreadcrumbs);
  } else {
    map.addSource("transit-line-breadcrumbs", { type: "geojson", data: lineBreadcrumbs });
  }

  const lineBadges = projectGeographicLineBadges(activeCatalog);
  if (map.getSource("transit-line-badges")) {
    (map.getSource("transit-line-badges") as GeoJSONSource).setData(lineBadges);
  } else {
    map.addSource("transit-line-badges", { type: "geojson", data: lineBadges });
  }

  // 3. Dynamic Sources - install with empty or initial data
  const initialOverlay = initialData?.overlayData;

  const dynamicSources: Array<{
    id: string;
    data: GeoJSON.FeatureCollection;
  }> = [
    { id: "transit-impacts", data: initialOverlay?.impactedLinks ?? EMPTY_GEOJSON_FEATURE_COLLECTION },
    { id: "transit-impact-stations", data: initialOverlay?.impactedStations ?? EMPTY_GEOJSON_FEATURE_COLLECTION },
    { id: "transit-impact-badges", data: initialOverlay?.impactBadges ?? EMPTY_GEOJSON_FEATURE_COLLECTION },
    { id: "transit-commute-links", data: initialOverlay?.commuteLinks ?? EMPTY_GEOJSON_FEATURE_COLLECTION },
    { id: "transit-commute-stations", data: initialOverlay?.commuteStations ?? EMPTY_GEOJSON_FEATURE_COLLECTION },
    { id: "transit-commute-walk", data: initialOverlay?.commuteWalk ?? EMPTY_GEOJSON_FEATURE_COLLECTION },
    { id: "transit-impact-arrows", data: initialOverlay?.impactArrows ?? EMPTY_GEOJSON_FEATURE_COLLECTION },
    { id: "transit-train-markers", data: initialOverlay?.trainMarkers ?? EMPTY_GEOJSON_FEATURE_COLLECTION },
  ];

  for (const source of dynamicSources) {
    if (map.getSource(source.id)) {
      if (initialOverlay) {
        (map.getSource(source.id) as GeoJSONSource).setData(source.data);
      }
    } else {
      const promoteId = DYNAMIC_SOURCE_PROMOTE_IDS[source.id];
      map.addSource(source.id, { type: "geojson", data: source.data, ...(promoteId ? { promoteId } : {}) });
    }
  }

  if (initialOverlay?.impactBadges) {
    ensureBadgeImages(
      map,
      initialOverlay.impactBadges.features as GeoJSON.Feature<GeoJSON.Point, Record<string, unknown>>[],
    );
  }

  // Register image sprites (chevrons, arrows, and active network's line badges)
  registerMapImages(map, network);
  if ((initialOverlay?.commuteStations?.features?.length ?? 0) > 0) {
    ensureCommuteEndpointImages(map);
  }

  // Match expression for route line colors across both networks
  const routeColorExpr = [
    "match",
    ["get", "lineId"],
    ...Object.entries(ALL_LINE_COLORS).flat(),
    "#888888",
  ] as unknown as ExpressionSpecification;

  // Match expression for station stroke colors
  const stationStrokeColorExpr = [
    "match",
    ["at", 0, ["get", "lineIds"]],
    ...Object.entries(ALL_LINE_COLORS).flat(),
    "#475569",
  ] as unknown as ExpressionSpecification;

  // UP and KI drawn either side of their shared track (map-line-badges.ts),
  // which their breadcrumbs follow.
  const routeOffsetExpr = (
    network === "regional"
      ? [
          "interpolate",
          ["linear"],
          ["zoom"],
          ...GEOGRAPHIC_ROUTE_OFFSET_STOPS.flatMap(([zoom, pixels]) => [
            zoom,
            pixels === 0
              ? 0
              : ["match", ["get", "lineId"], ...Object.entries(GEOGRAPHIC_ROUTE_OFFSET_SIDES).flatMap(([lineId, side]) => [lineId, side * pixels]), 0],
          ]),
        ]
      : 0
  ) as unknown as ExpressionSpecification;

  // --- LAYER 1: Base route casing line layer ---
  if (!map.getLayer("transit-routes-casing")) {
    map.addLayer({
      id: "transit-routes-casing",
      type: "line",
      source: "transit-links",
      paint: {
        "line-color": dark ? "#000000" : "#ffffff",
        "line-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          9,
          3.5,
          14,
          7.5,
          17,
          11.5,
        ],
        "line-opacity": highContrast ? 1.0 : 0.85,
        "line-offset": routeOffsetExpr,
      },
    });
  }

  // --- LAYER 2: Color-coded transit routes ---
  if (!map.getLayer("transit-routes")) {
    map.addLayer({
      id: "transit-routes",
      type: "line",
      source: "transit-links",
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": routeColorExpr,
        "line-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          9,
          2.2,
          14,
          5.0,
          17,
          8.0,
        ],
        "line-offset": routeOffsetExpr,
        "line-opacity": initialData?.activeFilteredLine
          ? ["case", ["==", ["get", "lineId"], initialData.activeFilteredLine], 1.0, 0.2]
          : 1.0,
      },
    });
  }

  // --- LAYER 3: Impacted segments wide glow casing ---
  if (!map.getLayer("transit-impacts-casing")) {
    map.addLayer({
      id: "transit-impacts-casing",
      type: "line",
      source: "transit-impacts",
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": ["get", "impactColor"],
        "line-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          9,
          6.0,
          14,
          11.0,
          17,
          16.0,
        ],
        "line-opacity": 0.35,
        "line-offset": routeOffsetExpr,
      },
    });
  }

  // Hover keylines sit below severity rail
  for (const [id, color, widths] of [
    ["transit-impacts-hover-edge", "#f8fafc", [9.2, 12.5, 15.5]],
    ["transit-impacts-hover-core", "#0f172a", [8.0, 11.0, 14.0]],
  ] as const) {
    if (map.getLayer(id)) continue;
    map.addLayer({
      id,
      type: "line",
      source: "transit-impacts",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": color,
        "line-width": ["interpolate", ["linear"], ["zoom"], 9, widths[0], 14, widths[1], 17, widths[2]],
        "line-offset": routeOffsetExpr,
        "line-opacity": IMPACT_HOVER_AMOUNT,
        "line-opacity-transition": { duration: 0, delay: 0 },
      },
    });
  }

  // --- LAYER 4: Impacted segments main overlay line ---
  if (!map.getLayer("transit-impacts-line")) {
    map.addLayer({
      id: "transit-impacts-line",
      type: "line",
      source: "transit-impacts",
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": ["get", "impactColor"],
        "line-width": ["interpolate", ["linear"], ["zoom"], ...GEOGRAPHIC_IMPACT_LINE_WIDTHS.flat()],
        "line-dasharray": [
          "case",
          ["get", "isDashed"],
          ["literal", [2.5, 1.8]],
          ["literal", [1, 0]],
        ],
        "line-offset": routeOffsetExpr,
      },
    });
  }

  // --- LAYER 5: Commute route preview ---
  // Drawn as a route planner draws a transit trip: each stretch a wide opaque band in its own
  // line's colour (Stouffville brown, then Line 1 yellow), in a dark casing, so the route stands
  // out from the base lines and street grid and each part shows where it starts and ends. It
  // covers the alert layers, so another line's alert on shared track (Lakeshore East under a
  // Stouffville route) never reads as the route's; the route's own alerts are drawn again on top
  // of it (LAYER 5b).
  if (!map.getLayer("transit-commute-glow")) {
    map.addLayer({
      id: "transit-commute-glow",
      type: "line",
      source: "transit-commute-links",
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": routeColorExpr,
        "line-width": ["interpolate", ["linear"], ["zoom"], ...GEOGRAPHIC_COMMUTE_GLOW_WIDTHS.flat()],
        "line-blur": ["interpolate", ["linear"], ["zoom"], 9, 6, 14, 9, 17, 12],
        "line-opacity": dark ? 0.38 : 0.28,
        "line-offset": routeOffsetExpr,
      },
    });
  }

  if (!map.getLayer("transit-commute-casing")) {
    map.addLayer({
      id: "transit-commute-casing",
      type: "line",
      source: "transit-commute-links",
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": dark ? "#020617" : "#1e293b",
        "line-width": ["interpolate", ["linear"], ["zoom"], ...GEOGRAPHIC_COMMUTE_CASING_WIDTHS.flat()],
        "line-offset": routeOffsetExpr,
      },
    });
  }

  if (!map.getLayer("transit-commute-line")) {
    map.addLayer({
      id: "transit-commute-line",
      type: "line",
      source: "transit-commute-links",
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": routeColorExpr,
        "line-width": ["interpolate", ["linear"], ["zoom"], ...GEOGRAPHIC_COMMUTE_LINE_WIDTHS.flat()],
        "line-offset": routeOffsetExpr,
      },
    });
  }

  // A cross-network commute's walk between networks: blue round dots (as route planners draw
  // walking), over its band.
  if (!map.getLayer("transit-commute-walk")) {
    map.addLayer({
      id: "transit-commute-walk",
      type: "line",
      source: "transit-commute-walk",
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": dark ? "#60a5fa" : "#2563eb",
        "line-width": ["interpolate", ["linear"], ["zoom"], 9, 4, 14, 6, 17, 8],
        "line-dasharray": [0, 1.8],
        "line-opacity": 0.95,
      },
    });
  }

  // --- LAYER 5b: The route's own alerts, over its band ---
  // Copies of the alert lines on the route's segments only, each in a dark keyline so a GO delay's
  // sky blue or an upcoming closure's blue still reads inside the blue band (white while hovered).
  // Presses and hover still come from transit-impacts-line under the band.
  const routeImpactFilter = commuteRouteImpactFilter(initialOverlay?.commuteLinks);
  if (!map.getLayer("transit-commute-impacts-keyline")) {
    map.addLayer({
      id: "transit-commute-impacts-keyline",
      type: "line",
      source: "transit-impacts",
      filter: routeImpactFilter,
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": ["interpolate", ["linear"], IMPACT_HOVER_AMOUNT, 0, ["to-color", dark ? "#020617" : "#0f172a"], 1, ["to-color", "#f8fafc"]],
        "line-color-transition": { duration: 0, delay: 0 },
        "line-width": ["interpolate", ["linear"], ["zoom"], ...GEOGRAPHIC_COMMUTE_IMPACT_KEYLINE_WIDTHS.flat()],
        "line-offset": routeOffsetExpr,
      },
    });
  }

  if (!map.getLayer("transit-commute-impacts-line")) {
    map.addLayer({
      id: "transit-commute-impacts-line",
      type: "line",
      source: "transit-impacts",
      filter: routeImpactFilter,
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": ["get", "impactColor"],
        "line-width": ["interpolate", ["linear"], ["zoom"], ...GEOGRAPHIC_IMPACT_LINE_WIDTHS.flat()],
        "line-dasharray": [
          "case",
          ["get", "isDashed"],
          ["literal", [2.5, 1.8]],
          ["literal", [1, 0]],
        ],
        "line-offset": routeOffsetExpr,
      },
    });
  }

  // --- LAYER 6: Selection glow and band for the selected impact (above the commute route) ---
  const selectedImpactId = initialData?.selection?.id ?? initialData?.selectionId;
  if (!map.getLayer("transit-impacts-selection-glow")) {
    map.addLayer({
      id: "transit-impacts-selection-glow",
      type: "line",
      source: "transit-impacts",
      filter: selectedImpactId
        ? ["in", selectedImpactId, ["get", "allCardIds"]]
        : ["==", ["get", "impactCardId"], ""],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#0ea5e9",
        "line-width": geographicSelectionWidthExpression(GEOGRAPHIC_SELECTION_GLOW_WIDTHS),
        "line-blur": geographicSelectionWidthExpression(GEOGRAPHIC_SELECTION_GLOW_WIDTHS, 0.45),
        "line-opacity": GEOGRAPHIC_SELECTION_GLOW_OPACITY,
        // The flash is written every frame. MapLibre's default 300 ms transition would
        // blur it, and fade the band out from its resting opacity as the flash starts.
        "line-opacity-transition": { duration: 0, delay: 0 },
        "line-offset": routeOffsetExpr,
      },
    });
  }
  if (!map.getLayer("transit-impacts-selection")) {
    const selId = selectedImpactId;
    map.addLayer({
      id: "transit-impacts-selection",
      type: "line",
      source: "transit-impacts",
      filter: selId
        ? ["in", selId, ["get", "allCardIds"]]
        : ["==", ["get", "impactCardId"], ""],
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": "#38bdf8",
        "line-width": geographicSelectionWidthExpression(GEOGRAPHIC_SELECTION_BAND_WIDTHS),
        "line-opacity": 0.9,
        "line-opacity-transition": { duration: 0, delay: 0 },
        "line-offset": routeOffsetExpr,
      },
    });
  }

  // --- LAYER 6a: The raised alert (see updateGeographicImpactFeatureState) ---
  // A dark base, so a raised planned closure's dash gaps do not show the
  // alert drawn under it, then the alert's own colour: solid kinds in one
  // layer, planned closures dashed in another. Paint never changes, so a
  // raised alert switches with no fade or re-tiling.
  const raisedKind: ExpressionSpecification = ["coalesce", ["feature-state", "raised"], ""];
  const solidKinds = ["suspension", "delay", "reduced-speed-zone"] as const;
  const raisedLines: Array<{ id: string; color: ExpressionSpecification | string; shown: ExpressionSpecification; dashed?: boolean }> = [
    { id: "transit-impacts-raised-base", color: "#0f172a", shown: ["!=", raisedKind, ""] },
    {
      id: "transit-impacts-raised",
      color: ["match", raisedKind, ...solidKinds.flatMap((kind) => [kind, getImpactColor(kind, network)]), "#000000"] as unknown as ExpressionSpecification,
      shown: ["in", raisedKind, ["literal", [...solidKinds]]],
    },
    {
      id: "transit-impacts-raised-planned",
      color: getImpactColor("planned-closure", network),
      shown: ["==", raisedKind, "planned-closure"],
      dashed: true,
    },
  ];
  for (const { id, color, shown, dashed } of raisedLines) {
    if (map.getLayer(id)) continue;
    map.addLayer({
      id,
      type: "line",
      source: "transit-impacts",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": color,
        "line-width": ["interpolate", ["linear"], ["zoom"], ...GEOGRAPHIC_IMPACT_LINE_WIDTHS.flat()],
        "line-offset": routeOffsetExpr,
        "line-opacity": ["case", shown, 1, 0],
        "line-opacity-transition": { duration: 0, delay: 0 },
        ...(dashed ? { "line-dasharray": RAISED_DASH } : {}),
      },
    });
  }

  // --- LAYER 6b: Impact Direction Arrow Contrast Casing ---
  if (!map.getLayer("transit-impact-arrows-casing")) {
    map.addLayer({
      id: "transit-impact-arrows-casing",
      type: "symbol",
      source: "transit-impact-arrows",
      minzoom: 10.5,
      layout: {
        "icon-image": ["coalesce", ["get", "iconImage"], "direction-arrow"],
        "icon-size": ["interpolate", ["linear"], ["zoom"], 10.5, 0.82, 14, 1.08, 17, 1.32],
        "icon-rotate": ["get", "bearing"],
        "icon-rotation-alignment": "map",
        "icon-pitch-alignment": "map",
        "icon-keep-upright": false,
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
      paint: {
        "icon-color": highContrast ? "#0f172a" : ["coalesce", ["get", "casingColor"], "#0f172a"],
        "icon-opacity": arrowShownOpacity(initialData?.activeFilteredLine
          ? ["case", ["==", ["get", "lineId"], initialData.activeFilteredLine], 0.98, 0.2]
          : 0.98),
        "icon-opacity-transition": { duration: 0, delay: 0 },
      },
    });
  }

  // --- LAYER 6c: Impact Direction Arrows ---
  if (!map.getLayer("transit-impact-arrows")) {
    map.addLayer({
      id: "transit-impact-arrows",
      type: "symbol",
      source: "transit-impact-arrows",
      minzoom: 10.5,
      layout: {
        "icon-image": ["coalesce", ["get", "iconImage"], "direction-arrow"],
        "icon-size": [
          "interpolate",
          ["linear"],
          ["zoom"],
          10.5,
          0.7,
          14,
          0.8,
          17,
          1.05,
        ],
        "icon-rotate": ["get", "bearing"],
        "icon-rotation-alignment": "map",
        "icon-pitch-alignment": "map",
        "icon-keep-upright": false,
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
      paint: {
        "icon-color": highContrast ? "#ffffff" : ["coalesce", ["get", "coreColor"], "#ffffff"],
        "icon-opacity": arrowShownOpacity(initialData?.activeFilteredLine
          ? [
              "case",
              ["==", ["get", "lineId"], initialData.activeFilteredLine],
              ["case", ["get", "isSelected"], 1.0, 0.85],
              0.2,
            ]
          : ["case", ["get", "isSelected"], 1.0, 0.85]),
        "icon-opacity-transition": { duration: 0, delay: 0 },
      },
    });
  }

  // --- LAYER 6d: Subtle stop dots for cross-network commute stops under the active network's markers ---
  if (!map.getLayer("transit-commute-stops")) {
    map.addLayer({
      id: "transit-commute-stops",
      type: "circle",
      source: "transit-commute-stations",
      paint: {
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["zoom"],
          9,
          2.5,
          12,
          4.0,
          15,
          6.5,
        ],
        "circle-color": "#ffffff",
        "circle-stroke-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          9,
          1.2,
          14,
          2.2,
          17,
          3.0,
        ],
        "circle-stroke-color": "#0f172a",
        "circle-opacity": 1.0,
        "circle-stroke-opacity": 0.95,
      },
    });
  }

  // --- LAYER 7: Station outer circle ring ---
  if (!map.getLayer("transit-stations-outer")) {
    map.addLayer({
      id: "transit-stations-outer",
      type: "circle",
      source: "transit-stations",
      paint: {
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["zoom"],
          9,
          network === "regional" ? 3.0 : 2.5,
          12,
          network === "regional" ? 4.5 : 4.0,
          15,
          network === "regional" ? 7.5 : 6.5,
        ],
        "circle-color": dark ? "#0f172a" : "#ffffff",
        "circle-stroke-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          9,
          1.2,
          14,
          2.5,
          17,
          3.5,
        ],
        "circle-stroke-color": stationStrokeColorExpr,
        "circle-opacity": initialData?.activeFilteredLine
          ? ["case", ["in", initialData.activeFilteredLine, ["get", "lineIds"]], 1.0, 0.25]
          : 1.0,
        "circle-stroke-opacity": initialData?.activeFilteredLine
          ? ["case", ["in", initialData.activeFilteredLine, ["get", "lineIds"]], 1.0, 0.25]
          : 1.0,
      },
    });
  }

  // --- LAYER 8: Station inner dot ---
  if (!map.getLayer("transit-stations-inner")) {
    map.addLayer({
      id: "transit-stations-inner",
      type: "circle",
      source: "transit-stations",
      paint: {
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["zoom"],
          9,
          1.2,
          14,
          2.8,
          17,
          4.2,
        ],
        "circle-color": dark ? "#ffffff" : "#0f172a",
        "circle-opacity": initialData?.activeFilteredLine
          ? ["case", ["in", initialData.activeFilteredLine, ["get", "lineIds"]], 1.0, 0.25]
          : 1.0,
      },
    });
  }

  // --- LAYER 8a: A cross-network commute's transfer stations ---
  // White in a dark ring, larger than a station dot, as route planners mark where to change.
  if (!map.getLayer("transit-commute-transfers")) {
    map.addLayer({
      id: "transit-commute-transfers",
      type: "circle",
      source: "transit-commute-stations",
      filter: [
        "all",
        ["==", ["get", "isTransfer"], true],
        ["!=", ["get", "isOrigin"], true],
        ["!=", ["get", "isDestination"], true],
      ],
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 5, 12, 6.5, 15, 9],
        "circle-color": "#ffffff",
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 9, 2.5, 14, 3, 17, 3.5],
        "circle-stroke-color": "#0f172a",
      },
    });
  }

  // --- LAYER 8b: Station hover ring (under the station marker, as on the System Map) ---
  if (!map.getLayer("transit-station-hover")) {
    map.addLayer({
      id: "transit-station-hover",
      type: "circle",
      source: "transit-stations",
      // Drawn for every station but the selected one; the eased hover state
      // fades the ring in and grows its stroke, as on the System Map.
      filter: ["!=", ["get", "stationId"], initialData?.selectedStationId ?? ""],
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 6.5, 12, 8.5, 15, 12.5, 17, 15],
        "circle-color": GEOGRAPHIC_STATION_HOVER_FILL,
        "circle-opacity": STATION_HOVER_AMOUNT,
        "circle-stroke-width": ["*", 2.5, STATION_HOVER_AMOUNT],
        "circle-stroke-color": GEOGRAPHIC_STATION_HOVER_ACCENT,
        "circle-stroke-opacity": ["*", 0.95, STATION_HOVER_AMOUNT],
      },
    }, "transit-stations-outer");
  }

  // --- LAYER 8c: Station pointer target, a little larger than the marker ---
  if (!map.getLayer("transit-stations-hit")) {
    map.addLayer({
      id: "transit-stations-hit",
      type: "circle",
      source: "transit-stations",
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 7, 12, 9, 15, 12, 17, 14],
        "circle-color": "#000000",
        "circle-opacity": 0,
        "circle-stroke-width": 0,
      },
    });
  }

  // --- LAYER 9: Station node impact selection halo ---
  if (!map.getLayer("transit-station-impacts-selection")) {
    const selId = initialData?.selection?.id ?? initialData?.selectionId;
    map.addLayer({
      id: "transit-station-impacts-selection",
      type: "circle",
      source: "transit-impact-stations",
      filter: selId
        ? ["in", selId, ["get", "allCardIds"]]
        : ["==", ["get", "cardId"], ""],
      paint: {
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["zoom"],
          9,
          9.0,
          14,
          15.0,
          17,
          22.0,
        ],
        "circle-color": "transparent",
        "circle-stroke-width": 4,
        "circle-stroke-color": "#38bdf8",
        "circle-stroke-opacity": 0.95,
        "circle-stroke-opacity-transition": { duration: 0, delay: 0 },
      },
    });
  }

  // --- LAYER 10: Station node impact indicator rings ---
  if (!map.getLayer("transit-station-impacts")) {
    map.addLayer({
      id: "transit-station-impacts",
      type: "circle",
      source: "transit-impact-stations",
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], ...GEOGRAPHIC_IMPACT_STATION_RADII.flat()],
        "circle-color": "transparent",
        "circle-stroke-width": 3,
        "circle-stroke-color": ["get", "impactColor"],
        "circle-stroke-opacity": 0.95,
      },
    });
  }

  if (!map.getLayer("transit-station-impacts-raised")) {
    const raisedStationKind: ExpressionSpecification = ["coalesce", ["feature-state", "raised"], ""];
    const kinds = ["suspension", "delay", "reduced-speed-zone", "planned-closure"] as const;
    map.addLayer({
      id: "transit-station-impacts-raised",
      type: "circle",
      source: "transit-impact-stations",
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], ...GEOGRAPHIC_IMPACT_STATION_RADII.flat()],
        "circle-color": "transparent",
        "circle-stroke-width": 3,
        "circle-stroke-color": ["match", raisedStationKind, ...kinds.flatMap((kind) => [kind, getImpactColor(kind, network)]), "#000000"] as unknown as ExpressionSpecification,
        "circle-stroke-opacity": ["case", ["!=", raisedStationKind, ""], 0.95, 0],
        "circle-stroke-opacity-transition": { duration: 0, delay: 0 },
      },
    });
  }

  if (!map.getLayer("transit-station-impacts-hover")) {
    map.addLayer({
      id: "transit-station-impacts-hover",
      type: "circle",
      source: "transit-impact-stations",
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 9, 14, 16, 17, 23],
        "circle-color": "transparent",
        "circle-stroke-width": 2.5,
        "circle-stroke-color": "#f8fafc",
        "circle-stroke-opacity": ["*", 0.95, IMPACT_HOVER_AMOUNT],
        "circle-stroke-opacity-transition": { duration: 0, delay: 0 },
      },
    });
  }

  // --- LAYER 11: Selected station indicator ring ---
  if (!map.getLayer("transit-station-selection")) {
    map.addLayer({
      id: "transit-station-selection",
      type: "circle",
      source: "transit-stations",
      filter: ["==", ["get", "stationId"], initialData?.selectedStationId ?? ""],
      paint: {
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["zoom"],
          9,
          7.0,
          14,
          14.0,
          17,
          20.0,
        ],
        "circle-color": "transparent",
        "circle-stroke-width": 3.5,
        "circle-stroke-color": "#38bdf8",
        "circle-stroke-opacity": 0.95,
      },
    });
  }

  if (!map.getLayer("transit-planned-station-selection")) {
    const plannedStationIds = initialData?.plannedClosures && (initialData.selection?.kind === "planned-closure" || initialData.selectionId)
      ? (initialData.plannedClosures.find((c) => c.id === (initialData.selection?.id ?? initialData.selectionId))?.previewStationIds ?? [])
      : [];
    map.addLayer({
      id: "transit-planned-station-selection",
      type: "circle",
      source: "transit-stations",
      filter: plannedStationIds.length > 0
        ? ["in", ["get", "stationId"], ["literal", plannedStationIds]]
        : ["==", ["get", "stationId"], ""],
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 10, 14, 17, 17, 24],
        "circle-color": "transparent",
        "circle-stroke-width": 4,
        "circle-stroke-color": "#3b82f6",
        "circle-stroke-opacity": 0.95,
      },
    });
  }

  // The System Map's train glyph, drawn at a few sizes and turned to the
  // heading. GO/UP opens near zoom 9 (the whole region), so its trains show
  // from there; TTC's appear once the city is zoomed in.
  // Deferred until Estimated Train Markers are enabled to skip 15-24 high-DPI
  // canvas draws on initial mount.
  const trainZoom = estimatedTrainMarkerZoomRange(network);
  if (initialData?.estimatedTrainsEnabled || (initialOverlay?.trainMarkers?.features?.length ?? 0) > 0) {
    registerTrainMarkerImages(map, [...new Set(links.features.map((link) => link.properties.lineId))]);
  }

  // --- LAYER 11b: Selected train ring ---
  if (!map.getLayer("transit-train-markers-halo")) {
    map.addLayer({
      id: "transit-train-markers-halo",
      type: "circle",
      source: "transit-train-markers",
      minzoom: trainZoom.minZoom,
      filter: ["==", ["get", "isSelected"], true],
      paint: {
        "circle-radius": [
          "interpolate", ["linear"], ["zoom"],
          ...trainZoom.lengths.flatMap(([zoom, length]) => [zoom, length * 0.62]),
        ],
        "circle-color": "rgba(0, 0, 0, 0)",
        "circle-stroke-width": 3,
        "circle-stroke-color": "#38bdf8",
        "circle-opacity": 1.0,
        "circle-stroke-opacity": initialData?.activeFilteredLine
          ? ["case", ["==", ["get", "lineId"], initialData.activeFilteredLine], 1.0, 0.2]
          : 1.0,
      },
    });
  }

  // --- LAYER 11d: Estimated Train Markers ---
  if (!map.getLayer("transit-train-markers-symbol")) {
    map.addLayer({
      id: "transit-train-markers-symbol",
      type: "symbol",
      source: "transit-train-markers",
      minzoom: trainZoom.minZoom,
      layout: {
        "icon-image": trainMarkerImageExpression(trainZoom.lengths),
        "icon-size": trainMarkerIconSizeExpression(trainZoom.lengths),
        // The glyph points east; bearing is clockwise from north.
        "icon-rotate": ["-", ["get", "bearing"], 90],
        "icon-rotation-alignment": "map",
        "icon-pitch-alignment": "map",
        "icon-keep-upright": false,
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
      paint: {
        "icon-opacity": initialData?.activeFilteredLine
          ? ["case", ["==", ["get", "lineId"], initialData.activeFilteredLine], 1.0, 0.2]
          : 1.0,
      },
    });
  }

  // --- LAYER 11e: Estimated Train Markers Text Label ---
  if (!map.getLayer("transit-train-markers-label")) {
    map.addLayer({
      id: "transit-train-markers-label",
      type: "symbol",
      source: "transit-train-markers",
      minzoom: 13.0,
      layout: {
        "text-field": ["get", "label"],
        "text-font": [MAP_LABEL_FONT_BOLD],
        "text-size": [
          "interpolate",
          ["linear"],
          ["zoom"],
          13,
          9.0,
          16,
          11.5,
        ],
        "text-offset": [0, 1.2],
        "text-anchor": "top",
        "text-optional": true,
      },
      paint: {
        "text-color": dark ? "#f8fafc" : "#0f172a",
        "text-halo-color": dark ? "rgba(15, 23, 42, 0.9)" : "rgba(255, 255, 255, 0.9)",
        "text-halo-width": 2,
        "text-opacity": initialData?.activeFilteredLine
          ? ["case", ["==", ["get", "lineId"], initialData.activeFilteredLine], 1.0, 0.2]
          : 1.0,
      },
    });
  }

  // --- LAYER 14: Station Names (progressive zoom reveal) ---
  if (!map.getLayer("transit-station-labels")) {
    const initialEndpointLabelFilter = stationLabelFilterForCommuteEndpoints(
      commuteEndpointStationIds(initialOverlay?.commuteStations),
    );
    map.addLayer({
      id: "transit-station-labels",
      type: "symbol",
      source: "transit-stations",
      minzoom: GEOGRAPHIC_STATION_LABEL_MIN_ZOOM[network],
      ...(initialEndpointLabelFilter ? { filter: initialEndpointLabelFilter } : {}),
      layout: {
        "text-field": ["get", "name"],
        "text-font": [MAP_LABEL_FONT_REGULAR],
        "text-size": GEOGRAPHIC_STATION_LABEL_SIZE,
        // Beside the station, clear of its lines; the next placement when an
        // alert badge or another name takes the best one.
        "text-variable-anchor-offset": ["coalesce", ["get", "labelPlacements"], ["literal", ["top", [0, 1.2]]]],
        "text-justify": "auto",
        "text-optional": true,
      },
      paint: {
        "text-color": dark ? "#f8fafc" : "#0f172a",
        // A hovered name glows where it is placed (feature state, set by
        // updateGeographicStationHover).
        "text-halo-color": [
          "interpolate",
          ["linear"],
          STATION_HOVER_AMOUNT,
          0,
          dark ? ["rgba", 15, 23, 42, 0.9] : ["rgba", 255, 255, 255, 0.9],
          1,
          dark ? ["rgba", 56, 189, 248, 0.6] : ["rgba", 56, 189, 248, 0.45],
        ],
        "text-halo-width": ["interpolate", ["linear"], STATION_HOVER_AMOUNT, 0, 2, 1, 3],
        "text-halo-blur": ["interpolate", ["linear"], STATION_HOVER_AMOUNT, 0, 0, 1, 2],
      },
    // Under the train markers (as on the System Map), so a train at a
    // station is never hidden behind its name.
    }, map.getLayer("transit-train-markers-halo") ? "transit-train-markers-halo" : undefined);
  }

  // A hovered station's name when its own name is not drawn (it lost a
  // collision): always drawn, at its best placement, so hovering the dot
  // still says which station a press selects.
  if (!map.getLayer("transit-station-labels-hover")) {
    map.addLayer({
      id: "transit-station-labels-hover",
      type: "symbol",
      source: "transit-stations",
      filter: ["==", ["get", "stationId"], ""],
      layout: {
        "text-field": ["get", "name"],
        "text-font": [MAP_LABEL_FONT_REGULAR],
        "text-size": GEOGRAPHIC_STATION_LABEL_SIZE,
        "text-offset": GEOGRAPHIC_STATION_LABEL_OFFSET,
        "text-anchor": GEOGRAPHIC_STATION_LABEL_ANCHOR,
        "text-justify": "auto",
        "text-allow-overlap": true,
        "text-ignore-placement": true,
      },
      paint: {
        "text-color": dark ? "#f8fafc" : "#0f172a",
        "text-halo-color": GEOGRAPHIC_STATION_LABEL_HOVER_HALO[dark ? "dark" : "light"],
        "text-opacity": STATION_HOVER_AMOUNT,
        "text-halo-width": 3,
        "text-halo-blur": 2,
      },
    }, map.getLayer("transit-train-markers-halo") ? "transit-train-markers-halo" : undefined);
  }

  // Line breadcrumbs: each line's badge at even distances along it, so a long
  // line (or two side by side, as KI and UP) can be followed. The points are
  // placed ahead of time, one set per zoom level (map-line-badges.ts), and
  // always drawn, so collisions never thin them unevenly; they sit under the
  // station markers and names.
  if (!map.getLayer("transit-line-breadcrumbs")) {
    map.addLayer({
      id: "transit-line-breadcrumbs",
      type: "symbol",
      source: "transit-line-breadcrumbs",
      minzoom: GEOGRAPHIC_LINE_BREADCRUMB_MIN_ZOOM,
      filter: lineBreadcrumbLevelFilter(),
      layout: {
        "icon-image": lineBreadcrumbSpriteExpression(network),
        "icon-size": 0.72,
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
      paint: {
        "icon-opacity": lineBreadcrumbOpacityExpression(initialData?.activeFilteredLine ?? null),
      },
    }, map.getLayer("transit-stations-outer") ? "transit-stations-outer" : undefined);
  }

  // Decorative route identifiers
  if (!map.getLayer("transit-line-badges")) {
    map.addLayer({
      id: "transit-line-badges",
      type: "symbol",
      source: "transit-line-badges",
      maxzoom: GEOGRAPHIC_LINE_BADGE_HIDDEN_ZOOM,
      layout: {
        "icon-image": ["get", "spriteId"],
        "icon-size": 1,
        "icon-offset": ["get", "offset"],
        "icon-allow-overlap": false,
        "icon-ignore-placement": false,
        "icon-padding": 3,
      },
      paint: {
        "icon-opacity": lineBadgeOpacityExpression(initialData?.activeFilteredLine ?? null),
      },
    });
  }

  // --- LAYER 15: Disruption Overlap Badges ---
  if (!map.getLayer("transit-impact-badges")) {
    map.addLayer({
      id: "transit-impact-badges",
      type: "symbol",
      source: "transit-impact-badges",
      layout: {
        "icon-image": ["get", "badgeImageKey"],
        "icon-size": ["interpolate", ["linear"], ["zoom"], ...GEOGRAPHIC_IMPACT_BADGE_SCALES[network].flat()] as unknown as ExpressionSpecification,
        "icon-allow-overlap": true,
        // Badges always draw, and station names keep clear of them.
        "icon-ignore-placement": false,
      },
      paint: {
        // Hidden while its chooser is open, as on the System Map; it keeps its
        // place so station names do not move in under the chooser.
        "icon-opacity": ["case", ["boolean", ["get", "chooserOpen"], false], 0, 1],
      },
    });
  }
  if (map.getLayer("transit-impact-badges")) map.moveLayer("transit-impact-badges");

  // --- LAYER 16: Commute start/end markers and labels at the very top of the stack ---
  // Drawn above line badges, vehicles, station labels, and alert overlap badges so start
  // and end stations stay legible in dense downtown clutter (badges underneath remain
  // clickable because hit-testing queries transit-impact-badges directly).
  const isCommuteEndpointFilter: ExpressionSpecification = [
    "any",
    ["==", ["get", "isOrigin"], true],
    ["==", ["get", "isDestination"], true],
  ];

  if (!map.getLayer("transit-commute-stations")) {
    map.addLayer({
      id: "transit-commute-stations",
      type: "circle",
      source: "transit-commute-stations",
      filter: isCommuteEndpointFilter,
      paint: {
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["zoom"],
          9,
          9.0,
          14,
          13.0,
          17,
          17.0,
        ],
        "circle-color": highContrast ? "rgba(34, 197, 94, 0.45)" : "rgba(34, 197, 94, 0.30)",
        "circle-stroke-width": 2,
        "circle-stroke-color": highContrast ? "#16a34a" : "#22c55e",
        "circle-opacity": 1.0,
        "circle-stroke-opacity": 0.95,
      },
    });
  }

  if (!map.getLayer("transit-commute-endpoints")) {
    map.addLayer({
      id: "transit-commute-endpoints",
      type: "symbol",
      source: "transit-commute-stations",
      filter: isCommuteEndpointFilter,
      layout: {
        "icon-image": [
          "case",
          ["==", ["get", "isDestination"], true],
          "commute-endpoint-destination",
          "commute-endpoint-origin",
        ],
        "icon-anchor": [
          "case",
          ["==", ["get", "isDestination"], true],
          "bottom",
          "center",
        ],
        "icon-offset": [
          "case",
          ["==", ["get", "isDestination"], true],
          ["literal", [0, 3.5]],
          ["literal", [0, 0]],
        ],
        "icon-size": [
          "interpolate",
          ["linear"],
          ["zoom"],
          9,
          0.85,
          14,
          1.0,
          17,
          1.15,
        ],
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
        "symbol-sort-key": ["case", ["==", ["get", "isDestination"], true], 2, 1],
      },
      paint: {
        "icon-opacity": 1.0,
      },
    });
  }

  if (!map.getLayer("transit-commute-endpoint-labels")) {
    map.addLayer({
      id: "transit-commute-endpoint-labels",
      type: "symbol",
      source: "transit-commute-stations",
      filter: isCommuteEndpointFilter,
      layout: {
        "text-field": ["get", "name"],
        "text-font": [MAP_LABEL_FONT_BOLD],
        "text-size": [
          "interpolate",
          ["linear"],
          ["zoom"],
          9,
          13,
          14,
          15,
          17,
          17,
        ],
        "text-variable-anchor": ["left", "right", "top", "bottom"],
        "text-radial-offset": [
          "case",
          ["==", ["get", "isDestination"], true],
          1.5,
          1.15,
        ],
        "text-justify": "auto",
        "text-allow-overlap": true,
        // Reserves space so regular station labels underneath yield instead of double-drawing,
        // while alert badges (icon-allow-overlap: true) still always draw.
        "text-ignore-placement": false,
      },
      paint: {
        "text-color": dark ? "#f8fafc" : "#0f172a",
        "text-halo-color": dark ? "rgba(15, 23, 42, 0.96)" : "rgba(255, 255, 255, 0.96)",
        "text-halo-width": 2.5,
        "text-halo-blur": 0.5,
        "text-opacity": 1.0,
      },
    });
  }

  for (const id of ["transit-commute-stations", "transit-commute-endpoints", "transit-commute-endpoint-labels"]) {
    if (map.getLayer(id)) map.moveLayer(id);
  }

  if (initialData?.overlayData) {
    applyGeographicDynamicState(map, {
      overlayData: initialData.overlayData,
      activeFilteredLine: initialData.activeFilteredLine,
      selectedStationId: initialData.selectedStationId,
      selection: initialData.selection ?? (initialData.selectionId ? { kind: "selection", id: initialData.selectionId } : null),
      plannedClosures: initialData.plannedClosures,
    });
  }
  // Streetcars, once their catalog has loaded (the map loads it on the TTC network).
  const streetcars = network === "ttc" ? cachedStreetcarCatalog() : null;
  if (streetcars) {
    if (initialData?.streetcarRoutes !== false) {
      installStreetcarLayers(map, streetcars, { dark, activeFilteredLine: initialData?.activeFilteredLine ?? null });
    }
    // Live cars (S4) start empty; the map sets their data after every install.
    installStreetcarVehicleLayers(map, {
      dark,
      activeFilteredLine: initialData?.activeFilteredLine ?? null,
      color: streetcars.routes.find((route) => route.drawn)?.color,
    });
  }
  // Station floor plans (S7), once the map has neared plan zoom on TTC.
  if (network === "ttc" && areStationPlansRequested()) installStationPlanLayers(map, { dark });
  installTransitOpacity(map);
}
