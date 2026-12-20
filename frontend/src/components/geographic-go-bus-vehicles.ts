/**
 * Live GO bus bubbles on the GO/UP Map View (plan 13, S9; bubbles 2026-12-20,
 * `geographic-vehicle-bubbles.ts`): the bus icon and route badge in the GO
 * route's colour, round (GO publishes no heading for buses) and without an
 * occupancy pill (nor occupancy). Stale buses are grey and faded. Under the GO
 * train markers and station markers. Never coloured by service data.
 *
 * Layer ids start with `transit-`, so a network switch removes them with the
 * other transit layers and the network fade covers them.
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import { GO_BUS_VEHICLE_FOCUS_MIN_ZOOM, GO_BUS_VEHICLE_MIN_ZOOM } from "../app/go-bus-positions.ts";
import {
  hasVehicleBubbleLayers,
  installVehicleBubbleLayers,
  removeVehicleBubbleLayers,
  setVehicleBubbleData,
  updateVehicleBubbleFilter,
  vehicleBubbleKeyAtPoint,
  vehicleBubbleLayerIds,
} from "./geographic-vehicle-bubbles.ts";

export const GO_BUS_VEHICLE_SOURCE = "transit-go-bus-vehicles";
export const GO_BUS_VEHICLE_LAYER = "transit-go-bus-vehicles";
const IDS = vehicleBubbleLayerIds(GO_BUS_VEHICLE_SOURCE, GO_BUS_VEHICLE_LAYER, {
  minZoom: GO_BUS_VEHICLE_MIN_ZOOM,
  focusMinZoom: GO_BUS_VEHICLE_FOCUS_MIN_ZOOM,
});
export const GO_BUS_VEHICLE_HALO_LAYER = IDS.halo;
/** The topmost of the GO bus layers. */
export const GO_BUS_VEHICLE_TOP_LAYER = IDS.pill;
const TRAIN_MARKERS_LAYER = "transit-train-markers-halo";
const STATIONS_LAYER = "transit-stations-outer";

/** Under the train markers when they are installed, else under the station markers. */
function beforeLayer(map: MapLibreMap): string | undefined {
  if (map.getLayer(TRAIN_MARKERS_LAYER)) return TRAIN_MARKERS_LAYER;
  return map.getLayer(STATIONS_LAYER) ? STATIONS_LAYER : undefined;
}

/** Adds the GO bus source and layers (again after a style change). Idempotent. */
export function installGoBusVehicleLayers(
  map: MapLibreMap,
  options: { activeFilteredLine: string | null; data?: GeoJSON.FeatureCollection; dark?: boolean },
): void {
  installVehicleBubbleLayers(map, IDS, {
    before: beforeLayer(map),
    activeFilteredLine: options.activeFilteredLine,
    data: options.data,
  });
}

export function setGoBusVehicleData(map: MapLibreMap, data: GeoJSON.FeatureCollection): void {
  setVehicleBubbleData(map, IDS, data);
}

/** GO buses dim while a line is filtered. */
export function updateGoBusVehicleFilter(map: MapLibreMap, activeFilteredLine: string | null): void {
  updateVehicleBubbleFilter(map, IDS, activeFilteredLine);
}

/** The GO bus under a press, if any. */
export function goBusVehicleKeyAtPoint(map: MapLibreMap, point: { x: number; y: number }): string | null {
  return vehicleBubbleKeyAtPoint(map, IDS, point);
}

export function hasGoBusVehicleLayers(map: MapLibreMap): boolean {
  return hasVehicleBubbleLayers(map, IDS);
}

/** GO Buses or Live GPS turned off: the layers and source go, so nothing is drawn or kept. */
export function removeGoBusVehicleLayers(map: MapLibreMap): void {
  removeVehicleBubbleLayers(map, IDS);
}
