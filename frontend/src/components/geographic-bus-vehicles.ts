/**
 * Live TTC bus bubbles on the Map View (plan 13, S8; bubbles 2026-12-20,
 * `geographic-vehicle-bubbles.ts`): real GPS reports with the bus icon in the
 * route family's colour (regular red, night blue, community grey, express
 * green), the route number and, where the TTC reports it, how busy the bus
 * is. Stale buses are grey and faded. Under live streetcars and station
 * markers.
 *
 * Buses show from `BUS_VEHICLE_MIN_ZOOM`; while a route's panel is open, that
 * route's buses (the only ones read then) show from
 * `BUS_VEHICLE_FOCUS_MIN_ZOOM`, the zoom a long route frames at.
 *
 * Layer ids start with `transit-`, so a network switch removes them with the
 * other transit layers and the network fade covers them.
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import { BUS_VEHICLE_FOCUS_MIN_ZOOM, BUS_VEHICLE_MIN_ZOOM } from "../app/bus-positions.ts";
import { STREETCAR_VEHICLE_HALO_LAYER } from "./geographic-streetcar-vehicles.ts";
import {
  hasVehicleBubbleLayers,
  installVehicleBubbleLayers,
  removeVehicleBubbleLayers,
  setVehicleBubbleData,
  updateVehicleBubbleFilter,
  vehicleBubbleKeyAtPoint,
  vehicleBubbleLayerIds,
} from "./geographic-vehicle-bubbles.ts";

export const BUS_VEHICLE_SOURCE = "transit-bus-vehicles";
export const BUS_VEHICLE_LAYER = "transit-bus-vehicles";
const IDS = vehicleBubbleLayerIds(BUS_VEHICLE_SOURCE, BUS_VEHICLE_LAYER, {
  minZoom: BUS_VEHICLE_MIN_ZOOM,
  focusMinZoom: BUS_VEHICLE_FOCUS_MIN_ZOOM,
});
export const BUS_VEHICLE_HALO_LAYER = IDS.halo;
/** The topmost of the bus layers. */
export const BUS_VEHICLE_TOP_LAYER = IDS.pill;
const STATIONS_LAYER = "transit-stations-outer";

/** Under live streetcars when they are installed, else under the station markers. */
function beforeLayer(map: MapLibreMap): string | undefined {
  if (map.getLayer(STREETCAR_VEHICLE_HALO_LAYER)) return STREETCAR_VEHICLE_HALO_LAYER;
  return map.getLayer(STATIONS_LAYER) ? STATIONS_LAYER : undefined;
}

/** Adds the bus source and layers (again after a style change). Idempotent. */
export function installBusVehicleLayers(
  map: MapLibreMap,
  options: { activeFilteredLine: string | null; data?: GeoJSON.FeatureCollection; dark?: boolean },
): void {
  installVehicleBubbleLayers(map, IDS, {
    before: beforeLayer(map),
    activeFilteredLine: options.activeFilteredLine,
    data: options.data,
  });
}

export function setBusVehicleData(map: MapLibreMap, data: GeoJSON.FeatureCollection): void {
  setVehicleBubbleData(map, IDS, data);
}

/** Buses dim while a subway line is filtered. */
export function updateBusVehicleFilter(map: MapLibreMap, activeFilteredLine: string | null): void {
  updateVehicleBubbleFilter(map, IDS, activeFilteredLine);
}

/** The bus under a press, if any. */
export function busVehicleKeyAtPoint(map: MapLibreMap, point: { x: number; y: number }): string | null {
  return vehicleBubbleKeyAtPoint(map, IDS, point);
}

export function hasBusVehicleLayers(map: MapLibreMap): boolean {
  return hasVehicleBubbleLayers(map, IDS);
}

/** Bus Routes or Live GPS turned off: the layers and source go, so nothing is drawn or kept. */
export function removeBusVehicleLayers(map: MapLibreMap): void {
  removeVehicleBubbleLayers(map, IDS);
}
