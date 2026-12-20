/**
 * Live streetcar bubbles on the TTC Map View (plan 13, S4; bubbles 2026-12-20,
 * `geographic-vehicle-bubbles.ts`): real GPS reports, the disc's point along
 * the reported heading, the route number and, where the TTC reports it, how
 * busy the car is. Stale cars are grey and faded. Above the streetcar lines
 * and stop labels, under station markers and names.
 *
 * Layer ids start with `transit-`, so a network switch removes them with the
 * other transit layers and the network fade covers them.
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import {
  hasVehicleBubbleLayers,
  installVehicleBubbleLayers,
  setVehicleBubbleData,
  updateVehicleBubbleFilter,
  vehicleBubbleKeyAtPoint,
  vehicleBubbleLayerIds,
} from "./geographic-vehicle-bubbles.ts";

export const STREETCAR_VEHICLE_SOURCE = "transit-streetcar-vehicles";
export const STREETCAR_VEHICLE_LAYER = "transit-streetcar-vehicles";
/** The TTC default view is 11.2, so cars show from the first city view. */
export const STREETCAR_VEHICLE_MIN_ZOOM = 11;
/** A streetcar route's cars, while its panel is open, show at the zoom a long route frames at on a phone. */
export const STREETCAR_VEHICLE_FOCUS_MIN_ZOOM = 9;
const IDS = vehicleBubbleLayerIds(STREETCAR_VEHICLE_SOURCE, STREETCAR_VEHICLE_LAYER, {
  minZoom: STREETCAR_VEHICLE_MIN_ZOOM,
  focusMinZoom: STREETCAR_VEHICLE_FOCUS_MIN_ZOOM,
});
export const STREETCAR_VEHICLE_HALO_LAYER = IDS.halo;
/** The topmost of the car layers: the bus layers go under it. */
export const STREETCAR_VEHICLE_TOP_LAYER = IDS.pill;

const BEFORE = "transit-stations-outer";

/** Adds the car source and layers (again after a style change). Idempotent. */
export function installStreetcarVehicleLayers(
  map: MapLibreMap,
  options: { activeFilteredLine: string | null; data?: GeoJSON.FeatureCollection; dark?: boolean },
): void {
  installVehicleBubbleLayers(map, IDS, {
    before: map.getLayer(BEFORE) ? BEFORE : undefined,
    activeFilteredLine: options.activeFilteredLine,
    data: options.data,
  });
}

export function setStreetcarVehicleData(map: MapLibreMap, data: GeoJSON.FeatureCollection): void {
  setVehicleBubbleData(map, IDS, data);
}

/** Cars dim with the streetcar lines while a subway line is filtered. */
export function updateStreetcarVehicleFilter(map: MapLibreMap, activeFilteredLine: string | null): void {
  updateVehicleBubbleFilter(map, IDS, activeFilteredLine);
}

/** The car under a press, if any. */
export function streetcarVehicleKeyAtPoint(map: MapLibreMap, point: { x: number; y: number }): string | null {
  return vehicleBubbleKeyAtPoint(map, IDS, point);
}

export function hasStreetcarVehicleLayers(map: MapLibreMap): boolean {
  return hasVehicleBubbleLayers(map, IDS);
}
