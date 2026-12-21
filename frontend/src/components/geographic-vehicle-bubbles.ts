/**
 * The live vehicle bubble layers (owner decision, 2026-12-20), shared by live
 * streetcars, TTC buses and GO buses on the Map View. Each feed gets five
 * layers over its own source, bottom to top:
 *
 * - halo: the selection ring of the open card's vehicle;
 * - body: a light disc whose point turns to the reported heading (round
 *   without one). It takes presses;
 * - icon: the mode icon, upright, in the route's colour; a coloured dot at
 *   city zoom;
 * - badge: the route number at the disc's top corner, on the side away from
 *   the point, from the area zoom;
 * - pill: three figures under the disc, one filled per TTC occupancy level,
 *   at street zoom, and from the route's own zoom while its panel is open.
 *
 * Every image is drawn when the map first asks for it
 * (`addMissingVehicleBubbleImage`), so only the colours and route numbers in
 * view are drawn. The art is the same in both themes. Layer ids start with
 * `transit-`, so a network switch removes them with the other transit layers.
 * New reports glide in (geographic-vehicle-glide.ts); a correction fades
 * through `glideFade`.
 */

import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import {
  parseVehicleBubbleImageId,
  VEHICLE_BUBBLE_IMAGE_PREFIX,
  type VehicleBubbleImage,
  type VehicleBubbleProperties,
} from "../app/vehicle-bubbles.ts";
import { setTransitPaintProperty } from "./geographic-network-transition.ts";
import { disposeVehicleGlide, vehicleGlideFor } from "./geographic-vehicle-glide.ts";

const PIXEL_RATIO = 2;
const BODY_FILL = "#f8fafc";
const BODY_EDGE = "#090d16";
const FIGURE_FILLED = "#0f172a";
const FIGURE_EMPTY = "#94a3b8";
/** The disc's radius and the point's reach from its centre, in CSS px at icon-size 1. */
const DISC_RADIUS = 15;
/** Where the badge and the pill sit from the disc's centre, in CSS px at icon-size 1. */
export const VEHICLE_BADGE_OFFSET: readonly [number, number] = [18, -17.5];
export const VEHICLE_PILL_OFFSET = 20;
export const VEHICLE_PILL_LOW_OFFSET = 30;
/** Mode icons and badges from this zoom; a coloured dot below it. */
export const VEHICLE_DETAIL_MIN_ZOOM = 13;
/** Occupancy pills from this zoom, and from the focused zoom while a route's panel is open. */
export const VEHICLE_PILL_MIN_ZOOM = 15;
export const VEHICLE_FOCUSED_PILL_MIN_ZOOM = 12;

/**
 * Icon size by zoom, ordinary and focused: a bubble is 30 px across at street
 * zoom, and while its route's panel is open it stays larger at the route's
 * own zoom, where only that route's vehicles are drawn.
 */
const SIZE_STOPS: ReadonlyArray<readonly [zoom: number, ordinary: number, focused: number]> = [
  [10, 0.45, 0.7],
  [12, 0.55, 0.82],
  [13, 0.72, 0.88],
  [15, 0.9, 1],
  [16, 1, 1],
];

function sizeRamp(scale = 1): unknown[] {
  return [
    "interpolate", ["linear"], ["zoom"],
    ...SIZE_STOPS.flatMap(([zoom, ordinary, focused]) => [
      zoom, ["case", ["get", "focused"], focused * scale, ordinary * scale],
    ]),
  ];
}

export type VehicleBubbleLayerIds = {
  source: string;
  halo: string;
  body: string;
  icon: string;
  badge: string;
  pill: string;
  /** The layers' minzoom: a route's vehicles show from here while its panel is open. */
  focusMinZoom: number;
  /** Every other vehicle shows from here. */
  minZoom: number;
};

/** The body keeps the feed's main layer id, so presses and order checks keep their names. */
export function vehicleBubbleLayerIds(
  source: string,
  body: string,
  zooms: { minZoom: number; focusMinZoom: number },
): VehicleBubbleLayerIds {
  return {
    source,
    halo: `${body}-halo`,
    body,
    icon: `${body}-icon`,
    badge: `${body}-badge`,
    pill: `${body}-pill`,
    focusMinZoom: Math.min(zooms.focusMinZoom, zooms.minZoom),
    minZoom: zooms.minZoom,
  };
}

function layerList(ids: VehicleBubbleLayerIds): string[] {
  return [ids.halo, ids.body, ids.icon, ids.badge, ids.pill];
}

function dim(activeFilteredLine: string | null): number {
  return activeFilteredLine ? 0.25 : 1;
}

/** A correction's fade out and in while it glides; 1 at rest. */
const GLIDE_FADE = ["coalesce", ["get", "glideFade"], 1];

/**
 * Stale reports are faded; every part dims while a subway or rail line is
 * filtered. Below the feed's own zoom only a focused route's vehicles show.
 */
export function vehicleBubbleOpacity(ids: Pick<VehicleBubbleLayerIds, "minZoom">, activeFilteredLine: string | null): unknown[] {
  const factor = dim(activeFilteredLine);
  const shown = ["*", ["case", ["==", ["get", "state"], "stale"], 0.6 * factor, factor], GLIDE_FADE];
  return ["step", ["zoom"], ["case", ["get", "focused"], shown, 0], ids.minZoom, shown];
}

/** Pills at street zoom, and from the route's zoom while its panel is open. */
export function vehiclePillOpacity(activeFilteredLine: string | null): unknown[] {
  const factor = dim(activeFilteredLine);
  return [
    "step", ["zoom"],
    0,
    VEHICLE_FOCUSED_PILL_MIN_ZOOM, ["case", ["get", "focused"], ["*", factor, GLIDE_FADE], 0],
    VEHICLE_PILL_MIN_ZOOM, ["*", factor, GLIDE_FADE],
  ];
}

const SORT_KEY = ["case", ["get", "selected"], 2, ["==", ["get", "state"], "live"], 1, 0];
const ICON_IMAGE = ["concat", `${VEHICLE_BUBBLE_IMAGE_PREFIX}icon:`, ["get", "mode"], ":", ["get", "color"]];
const DOT_IMAGE = ["concat", `${VEHICLE_BUBBLE_IMAGE_PREFIX}dot:`, ["get", "color"]];

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

/** Adds a feed's source and bubble layers (again after a style change). Idempotent. */
export function installVehicleBubbleLayers(
  map: MapLibreMap,
  ids: VehicleBubbleLayerIds,
  options: {
    before: string | undefined;
    activeFilteredLine: string | null;
    data?: GeoJSON.FeatureCollection;
  },
): void {
  const source = map.getSource(ids.source) as GeoJSONSource | undefined;
  if (source) {
    if (options.data) source.setData(options.data);
  } else {
    map.addSource(ids.source, { type: "geojson", data: options.data ?? EMPTY });
  }
  // A new source (or a style reload) draws its vehicles where they are.
  if (options.data || !source) vehicleGlideFor(map, ids.source).reset(options.data ?? EMPTY);
  const { before } = options;
  const minzoom = ids.focusMinZoom;
  const opacity = vehicleBubbleOpacity(ids, options.activeFilteredLine);
  const upright = {
    "icon-rotation-alignment": "viewport",
    "icon-pitch-alignment": "viewport",
    "icon-allow-overlap": true,
    // Vehicles never push stop pills, badges or names out of placement.
    "icon-ignore-placement": true,
    "symbol-sort-key": SORT_KEY,
  };

  if (!map.getLayer(ids.halo)) {
    map.addLayer({
      id: ids.halo,
      type: "circle",
      source: ids.source,
      minzoom,
      filter: ["==", ["get", "selected"], true],
      paint: {
        "circle-radius": sizeRamp(DISC_RADIUS + 6) as never,
        "circle-color": "rgba(0, 0, 0, 0)",
        "circle-stroke-width": 3,
        "circle-stroke-color": "#38bdf8",
        "circle-stroke-opacity": opacity as never,
        "circle-pitch-alignment": "viewport",
      },
    }, before);
  }
  if (!map.getLayer(ids.body)) {
    map.addLayer({
      id: ids.body,
      type: "symbol",
      source: ids.source,
      minzoom,
      layout: {
        "icon-image": [
          "case", [">=", ["get", "bearing"], 0],
          `${VEHICLE_BUBBLE_IMAGE_PREFIX}body:point`,
          `${VEHICLE_BUBBLE_IMAGE_PREFIX}body:round`,
        ],
        "icon-size": sizeRamp() as never,
        // The point is drawn north; bearing is clockwise from north.
        "icon-rotate": ["case", [">=", ["get", "bearing"], 0], ["get", "bearing"], 0],
        ...upright,
        "icon-rotation-alignment": "map",
      } as never,
      paint: { "icon-opacity": opacity as never },
    }, before);
  }
  if (!map.getLayer(ids.icon)) {
    map.addLayer({
      id: ids.icon,
      type: "symbol",
      source: ids.source,
      minzoom,
      layout: {
        "icon-image": [
          "step", ["zoom"],
          ["case", ["get", "focused"], ICON_IMAGE, DOT_IMAGE],
          VEHICLE_DETAIL_MIN_ZOOM, ICON_IMAGE,
        ],
        "icon-size": sizeRamp() as never,
        ...upright,
      } as never,
      paint: { "icon-opacity": opacity as never },
    }, before);
  }
  if (!map.getLayer(ids.badge)) {
    const [x, y] = VEHICLE_BADGE_OFFSET;
    map.addLayer({
      id: ids.badge,
      type: "symbol",
      source: ids.source,
      minzoom: Math.max(minzoom, VEHICLE_DETAIL_MIN_ZOOM),
      layout: {
        "icon-image": ["get", "badge"],
        "icon-size": sizeRamp() as never,
        "icon-offset": ["case", ["get", "badgeLeft"], ["literal", [-x, y]], ["literal", [x, y]]],
        ...upright,
      } as never,
      paint: { "icon-opacity": opacity as never },
    }, before);
  }
  if (!map.getLayer(ids.pill)) {
    map.addLayer({
      id: ids.pill,
      type: "symbol",
      source: ids.source,
      minzoom,
      filter: ["has", "occupancy"],
      layout: {
        "icon-image": ["concat", `${VEHICLE_BUBBLE_IMAGE_PREFIX}pill:`, ["to-string", ["get", "occupancy"]]],
        "icon-size": sizeRamp() as never,
        "icon-offset": [
          "case", ["get", "pillLow"],
          ["literal", [0, VEHICLE_PILL_LOW_OFFSET]],
          ["literal", [0, VEHICLE_PILL_OFFSET]],
        ],
        ...upright,
      } as never,
      paint: { "icon-opacity": vehiclePillOpacity(options.activeFilteredLine) as never },
    }, before);
  }
}

/** Draws a feed's vehicles, each one that moved gliding from where it is drawn. */
export function setVehicleBubbleData(map: MapLibreMap, ids: VehicleBubbleLayerIds, data: GeoJSON.FeatureCollection): void {
  if (!map.getSource(ids.source)) return;
  vehicleGlideFor(map, ids.source).set(data);
}

/** Vehicles dim with the other surface layers while a line is filtered. */
export function updateVehicleBubbleFilter(map: MapLibreMap, ids: VehicleBubbleLayerIds, activeFilteredLine: string | null): void {
  const opacity = vehicleBubbleOpacity(ids, activeFilteredLine);
  for (const layer of [ids.body, ids.icon, ids.badge]) {
    if (map.getLayer(layer)) setTransitPaintProperty(map, layer, "icon-opacity", opacity as never);
  }
  if (map.getLayer(ids.halo)) setTransitPaintProperty(map, ids.halo, "circle-stroke-opacity", opacity as never);
  if (map.getLayer(ids.pill)) {
    setTransitPaintProperty(map, ids.pill, "icon-opacity", vehiclePillOpacity(activeFilteredLine) as never);
  }
}

export function hasVehicleBubbleLayers(map: MapLibreMap, ids: VehicleBubbleLayerIds): boolean {
  return layerList(ids).every((layer) => Boolean(map.getLayer(layer)));
}

/** The layers and source go, so nothing is drawn or kept. */
export function removeVehicleBubbleLayers(map: MapLibreMap, ids: VehicleBubbleLayerIds): void {
  for (const layer of layerList(ids).reverse()) {
    if (map.getLayer(layer)) map.removeLayer(layer);
  }
  if (map.getSource(ids.source)) map.removeSource(ids.source);
  disposeVehicleGlide(map, ids.source);
}

/** The vehicle under a press, if any: its disc, badge or pill (a little forgiving: vehicles are small and move). */
export function vehicleBubbleKeyAtPoint(map: MapLibreMap, ids: VehicleBubbleLayerIds, point: { x: number; y: number }): string | null {
  if (!map.getLayer(ids.body)) return null;
  const layers = [ids.body, ids.badge, ids.pill].filter((layer) => map.getLayer(layer));
  const features = map.queryRenderedFeatures([[point.x - 8, point.y - 8], [point.x + 8, point.y + 8]], { layers });
  // Below the feed's own zoom only a focused route's vehicles are drawn.
  const focusedOnly = map.getZoom() < ids.minZoom;
  let best: { key: string; distance: number } | null = null;
  for (const feature of features) {
    const properties = feature.properties as Partial<VehicleBubbleProperties> | null;
    const key = properties?.key;
    if (typeof key !== "string" || feature.geometry.type !== "Point") continue;
    if (focusedOnly && properties?.focused !== true) continue;
    const projected = map.project(feature.geometry.coordinates as [number, number]);
    const distance = Math.hypot(projected.x - point.x, projected.y - point.y);
    if (!best || distance < best.distance) best = { key, distance };
  }
  return best?.key ?? null;
}

/** Draws a bubble image the map asked for. Returns whether the id was a bubble image. */
export function addMissingVehicleBubbleImage(map: MapLibreMap, id: string): boolean {
  if (!id.startsWith(VEHICLE_BUBBLE_IMAGE_PREFIX)) return false;
  if (map.hasImage(id)) return true;
  const image = parseVehicleBubbleImageId(id);
  if (!image) return true;
  try {
    const data = drawVehicleBubbleImage(image);
    if (data) map.addImage(id, data, { pixelRatio: PIXEL_RATIO });
  } catch {
    // Without the image that part is not drawn; the rest of the vehicle still is.
  }
  return true;
}

/** Canvas in CSS px, scaled to the image's pixel ratio, with the origin at its centre. */
function canvas2d(width: number, height: number): CanvasRenderingContext2D | null {
  if (typeof document === "undefined" || typeof Path2D === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * PIXEL_RATIO);
  canvas.height = Math.ceil(height * PIXEL_RATIO);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(PIXEL_RATIO, PIXEL_RATIO);
  ctx.translate(width / 2, height / 2);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  return ctx;
}

function imageData(ctx: CanvasRenderingContext2D): ImageData {
  return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
}

/** The disc, its point drawn north (tangents from the tip meet the circle). */
const BODY_POINT_PATH = "M 0 -21 L 10.5 -10.7 A 15 15 0 1 1 -10.5 -10.7 Z";
const BUS_ICON = {
  body: "M -5.5 4.5 V -5 Q -5.5 -7.5 -3 -7.5 H 3 Q 5.5 -7.5 5.5 -5 V 4.5 Z",
  details: "M -5.5 -1.5 H 5.5 M -3 7 V 4.5 M 3 7 V 4.5 M -2 -9.5 H 2",
  lights: [[-3, 2], [3, 2]] as const,
};
const STREETCAR_ICON = {
  body: "M -5 5 V -3.5 Q -5 -6 -2.5 -6 H 2.5 Q 5 -6 5 -3.5 V 5 Z",
  details: "M -5 -0.5 H 5 M -2.5 7.5 L -1.5 5 M 2.5 7.5 L 1.5 5 M -3 -10 L 0 -6 L 3 -10 M -4 -10 H 4",
  lights: [[-2.5, 2.5], [2.5, 2.5]] as const,
};

/** The image for a parsed id, or null where there is no canvas. */
export function drawVehicleBubbleImage(image: VehicleBubbleImage): ImageData | null {
  switch (image.kind) {
    case "body": {
      const ctx = canvas2d(48, 48);
      if (!ctx) return null;
      const shape = image.heading ? new Path2D(BODY_POINT_PATH) : null;
      const trace = () => {
        if (shape) return;
        ctx.beginPath();
        ctx.arc(0, 0, DISC_RADIUS, 0, Math.PI * 2);
      };
      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
      ctx.shadowBlur = 3 * PIXEL_RATIO;
      ctx.shadowOffsetY = 1 * PIXEL_RATIO;
      ctx.fillStyle = BODY_FILL;
      trace();
      if (shape) ctx.fill(shape); else ctx.fill();
      ctx.restore();
      ctx.strokeStyle = BODY_EDGE;
      ctx.lineWidth = 2;
      trace();
      if (shape) ctx.stroke(shape); else ctx.stroke();
      return imageData(ctx);
    }
    case "icon": {
      const ctx = canvas2d(24, 24);
      if (!ctx) return null;
      const icon = image.mode === "bus" ? BUS_ICON : STREETCAR_ICON;
      ctx.translate(0, 1);
      ctx.strokeStyle = image.color;
      ctx.lineWidth = 2;
      ctx.stroke(new Path2D(icon.body));
      ctx.stroke(new Path2D(icon.details));
      ctx.fillStyle = image.color;
      for (const [x, y] of icon.lights) {
        ctx.beginPath();
        ctx.arc(x, y, 1, 0, Math.PI * 2);
        ctx.fill();
      }
      return imageData(ctx);
    }
    case "dot": {
      const ctx = canvas2d(24, 24);
      if (!ctx) return null;
      ctx.beginPath();
      ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
      ctx.fillStyle = image.color;
      ctx.fill();
      return imageData(ctx);
    }
    case "badge": {
      const font = "800 10px Arial, Helvetica, sans-serif";
      const probe = canvas2d(1, 1);
      if (!probe) return null;
      probe.font = font;
      const width = Math.max(18, Math.ceil(probe.measureText(image.route).width) + 9);
      const height = 15;
      const ctx = canvas2d(width + 2, height + 2);
      if (!ctx) return null;
      ctx.beginPath();
      ctx.roundRect(-width / 2, -height / 2, width, height, 4);
      ctx.fillStyle = image.colors.fill;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = image.colors.edge ?? BODY_EDGE;
      ctx.stroke();
      ctx.font = font;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = image.colors.text;
      ctx.fillText(image.route, 0, 0.5);
      return imageData(ctx);
    }
    case "pill": {
      const ctx = canvas2d(36, 17);
      if (!ctx) return null;
      ctx.beginPath();
      ctx.roundRect(-16.5, -7, 33, 14, 7);
      ctx.fillStyle = BODY_FILL;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = BODY_EDGE;
      ctx.stroke();
      const figure = new Path2D("M -3.5 4.75 V 1.75 Q -3.5 -0.25 -1.5 -0.25 H 1.5 Q 3.5 -0.25 3.5 1.75 V 4.75 Z");
      [-9, 0, 9].forEach((x, index) => {
        ctx.save();
        ctx.translate(x, 0);
        ctx.fillStyle = index < image.figures ? FIGURE_FILLED : FIGURE_EMPTY;
        ctx.beginPath();
        ctx.arc(0, -2.75, 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fill(figure);
        ctx.restore();
      });
      return imageData(ctx);
    }
    default:
      return null;
  }
}
