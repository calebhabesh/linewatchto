/**
 * An open route's stops on the Map View (2026-12-21): a white dot with a dark
 * edge at each stop the shown route visits, from zoom 11, with its number in
 * a pill from zoom 15. They sit over the route's selected band and under live
 * vehicles, train markers and the selected stop, and they open the stop when
 * pressed. They draw whatever the layer switches say, like the route itself.
 */
import type { Map as MapLibreMap } from "maplibre-gl";
import type { RouteStopMarker } from "../app/route-stop-markers.ts";
import { MAP_LABEL_FONT_BOLD } from "../app/geographic-config.ts";
import { SURFACE_SELECTION_PREFIXES } from "./geographic-surface-selection-sync.ts";
import { surfaceSelectionLayerIds } from "./geographic-surface-selection-layers.ts";

export const ROUTE_STOP_SOURCE = "transit-route-stops";
export const ROUTE_STOP_DOT_LAYER = "transit-route-stop-dots";
export const ROUTE_STOP_LABEL_LAYER = "transit-route-stop-labels";
const ROUTE_STOP_LAYERS = [ROUTE_STOP_LABEL_LAYER, ROUTE_STOP_DOT_LAYER];
const PILL_IMAGE = "transit-route-stop-pill";
const PIXEL_RATIO = 2;
export const ROUTE_STOP_MIN_ZOOM = 11;
const ROUTE_STOP_LABEL_MIN_ZOOM = 15;
const FILL = "#ffffff";
const EDGE = "#0f172a";

/** Layers the stops go under, whichever is lowest: the selected stop, then live vehicles and trains. */
const ABOVE = [
  "transit-go-bus-vehicles-halo",
  "transit-bus-vehicles-halo",
  "transit-streetcar-vehicles-halo",
  "transit-train-markers-halo",
  "transit-stations-outer",
];

function lowestOf(map: MapLibreMap, ids: readonly string[]): string | undefined {
  const wanted = new Set(ids.filter((id) => map.getLayer(id)));
  if (wanted.size === 0) return undefined;
  return map.getStyle().layers.find((layer) => wanted.has(layer.id))?.id;
}

function drawPill(): ImageData | null {
  if (typeof document === "undefined") return null;
  const scale = PIXEL_RATIO;
  const size = 20 * scale;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.beginPath();
  ctx.roundRect(scale, scale, size - 2 * scale, size - 2 * scale, 5 * scale);
  ctx.fillStyle = FILL;
  ctx.fill();
  ctx.lineWidth = 1.5 * scale;
  ctx.strokeStyle = EDGE;
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}

function registerPill(map: MapLibreMap) {
  if (map.hasImage(PILL_IMAGE)) return;
  const scale = PIXEL_RATIO;
  try {
    const image = drawPill();
    if (image) {
      map.addImage(PILL_IMAGE, image, {
        pixelRatio: scale,
        stretchX: [[7 * scale, 13 * scale]],
        stretchY: [[7 * scale, 13 * scale]],
        content: [5 * scale, 4 * scale, 15 * scale, 16 * scale],
      });
    }
  } catch {
    // Without the pill the number still shows.
  }
}

function collection(stops: readonly RouteStopMarker[], skip: ReadonlySet<string>): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: stops.filter((stop) => !skip.has(stop.code)).map((stop) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [stop.lon, stop.lat] },
      properties: { stopCode: stop.code, name: stop.name, terminal: stop.terminal },
    })),
  };
}

/**
 * Draws an open route's stops, or removes them (null). Stops drawn selected
 * (`selectedStopCodes`) are left to the selection. Idempotent; again after a
 * style change.
 */
export function applyRouteStopLayers(
  map: MapLibreMap,
  stops: readonly RouteStopMarker[] | null,
  options: { selectedStopCodes: readonly string[] },
): void {
  if (!stops || stops.length === 0) {
    for (const id of ROUTE_STOP_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(ROUTE_STOP_SOURCE)) map.removeSource(ROUTE_STOP_SOURCE);
    return;
  }
  const data = collection(stops, new Set(options.selectedStopCodes));
  const source = map.getSource(ROUTE_STOP_SOURCE) as { setData?: (value: unknown) => void } | undefined;
  if (source?.setData) source.setData(data);
  else map.addSource(ROUTE_STOP_SOURCE, { type: "geojson", data });
  if (map.getLayer(ROUTE_STOP_DOT_LAYER)) return;
  registerPill(map);
  const selectedStops = SURFACE_SELECTION_PREFIXES.map((prefix) => surfaceSelectionLayerIds(prefix).stopRing);
  const before = lowestOf(map, [...selectedStops, ...ABOVE]);
  map.addLayer({
    id: ROUTE_STOP_DOT_LAYER,
    type: "circle",
    source: ROUTE_STOP_SOURCE,
    minzoom: ROUTE_STOP_MIN_ZOOM,
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"],
        11, ["case", ["get", "terminal"], 3.4, 2.6],
        14, ["case", ["get", "terminal"], 4.6, 3.6],
        17, ["case", ["get", "terminal"], 6.2, 5]],
      "circle-color": FILL,
      "circle-stroke-color": EDGE,
      "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 11, 1.25, 16, 2],
      "circle-pitch-alignment": "map",
    },
  }, before);
  map.addLayer({
    id: ROUTE_STOP_LABEL_LAYER,
    type: "symbol",
    source: ROUTE_STOP_SOURCE,
    minzoom: ROUTE_STOP_LABEL_MIN_ZOOM,
    layout: {
      "text-field": ["get", "stopCode"],
      "text-font": [MAP_LABEL_FONT_BOLD],
      "text-size": ["interpolate", ["linear"], ["zoom"], 15, 9.5, 18, 10.5],
      "text-anchor": "bottom",
      "text-offset": [0, -0.85],
      "icon-anchor": "bottom",
      "icon-image": PILL_IMAGE,
      "icon-text-fit": "both",
      "icon-text-fit-padding": [0.5, 2.5, 0.5, 2.5],
      "icon-allow-overlap": false,
      "text-allow-overlap": false,
      "icon-padding": 2,
    },
    paint: { "text-color": EDGE },
  }, before);
}

/** The route stop under a point, for presses. */
export function routeStopCodeAtPoint(map: MapLibreMap, point: { x: number; y: number }): string | null {
  const layers = ROUTE_STOP_LAYERS.filter((id) => map.getLayer(id));
  if (layers.length === 0) return null;
  const features = map.queryRenderedFeatures([[point.x - 5, point.y - 5], [point.x + 5, point.y + 5]], { layers });
  const code = features[0]?.properties?.stopCode;
  return typeof code === "string" && code ? code : null;
}

export const ROUTE_STOP_PRESS_LAYERS = ROUTE_STOP_LAYERS;
