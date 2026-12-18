import type { Map as MapLibreMap } from "maplibre-gl";
import type { NetworkId } from "../app/regional-data.ts";
import type { BusCatalog, BusStopCatalog } from "../app/geographic-bus-catalog.ts";
import type { GoBusCatalog, GoBusStopCatalog } from "../app/go-bus-catalog.ts";
import type { NightCatalog } from "../app/night-route-catalog.ts";
import type { StreetcarCatalog } from "../app/geographic-surface-catalog.ts";
import { installTransitOpacity } from "./geographic-network-transition.ts";
import { hasBusLayers, hasBusStopLayers, installBusLayers, installBusStopLayers, removeBusLayers } from "./geographic-bus-layers.ts";
import { hasGoBusLayers, hasGoBusStopLayers, installGoBusLayers, installGoBusStopLayers, removeGoBusLayers } from "./geographic-go-bus-layers.ts";
import { hasNightLayers, installNightLayers, removeNightLayers } from "./geographic-night-layers.ts";

/**
 * The Map View's surface layers (plan 21, H7b): what the map reads to install
 * them. Every read is of the map's current state, never a React render's.
 */
export type GeographicLayerHost = {
  map: () => MapLibreMap | null;
  /** Between a setStyle and its style.load nothing is installed: the new style re-installs. */
  styleLoading: () => boolean;
  /** The map has loaded once and is usable. */
  ready: () => boolean;
  /** The network whose transit layers are drawn; during a network switch, the old one. */
  appliedNetwork: () => NetworkId | null;
  dark: () => boolean;
  activeFilteredLine: () => string | null;
};

/** Pole numbers the streetcar layer draws; a shared pole shows its streetcar label only. */
const streetcarStopCodeSets = new WeakMap<object, Set<string>>();
export function streetcarStopCodeSet(catalog: StreetcarCatalog | null): Set<string> {
  if (!catalog) return new Set();
  let codes = streetcarStopCodeSets.get(catalog);
  if (!codes) {
    codes = new Set(catalog.features.flatMap((feature) => (
      feature.properties.featureType === "streetcar-stop" && "stopCode" in feature.properties && feature.properties.stopCode
        ? [feature.properties.stopCode]
        : []
    )));
    streetcarStopCodeSets.set(catalog, codes);
  }
  return codes;
}

/** Pole numbers in a stop file, built once per file. */
const stopCodeSets = new WeakMap<object, Set<string>>();
export function stopCodeSetOf(stops: { features: ReadonlyArray<{ properties: { stopCode: string } }> }): Set<string> {
  let codes = stopCodeSets.get(stops);
  if (!codes) {
    codes = new Set(stops.features.map((feature) => feature.properties.stopCode));
    stopCodeSets.set(stops, codes);
  }
  return codes;
}

type SurfaceLayerStyle = { dark: boolean; activeFilteredLine: string | null };

/**
 * TTC buses (S5), with the night network (S10) under the daytime lines: shown,
 * installs whatever has loaded and is not drawn yet (night routes, corridors,
 * then stops, which need the corridors). Hidden, removes them all and returns
 * "hidden": a selected bus or night route or stop then draws on its own.
 * `streetcars` is the streetcar catalog while its routes show (their poles
 * keep the streetcar label), else null.
 */
export function syncTtcBusLayers(
  map: MapLibreMap,
  options: SurfaceLayerStyle & {
    shown: boolean;
    selectedStopCodes: readonly string[];
    night: NightCatalog | null;
    corridors: BusCatalog | null;
    stops: BusStopCatalog | null;
    streetcars: StreetcarCatalog | null;
  },
): "shown" | "hidden" {
  if (!options.shown) {
    removeNightLayers(map);
    removeBusLayers(map);
    return "hidden";
  }
  const style = { dark: options.dark, activeFilteredLine: options.activeFilteredLine };
  let installed = false;
  if (options.night && !hasNightLayers(map)) {
    installNightLayers(map, options.night, style);
    installed = true;
  }
  if (!options.corridors) {
    if (installed) installTransitOpacity(map);
    return "shown";
  }
  if (!hasBusLayers(map)) {
    installBusLayers(map, options.corridors, style);
    installed = true;
  }
  if (options.stops && !hasBusStopLayers(map)) {
    installBusStopLayers(map, options.stops, {
      activeFilteredLine: options.activeFilteredLine,
      selectedStopCodes: options.selectedStopCodes,
      streetcarStopCodes: streetcarStopCodeSet(options.streetcars),
    });
    installed = true;
  }
  if (installed) installTransitOpacity(map);
  return "shown";
}

/**
 * GO buses (S6), wayfinding only: shown, installs the corridors and then the
 * stops once loaded; hidden, removes both and returns "hidden" (a selected GO
 * bus route or stop then draws on its own). Nothing here reads or affects
 * GO/UP rail status.
 */
export function syncGoBusLayers(
  map: MapLibreMap,
  options: SurfaceLayerStyle & {
    shown: boolean;
    selectedStopCodes: readonly string[];
    corridors: GoBusCatalog | null;
    stops: GoBusStopCatalog | null;
  },
): "shown" | "hidden" {
  if (!options.shown) {
    removeGoBusLayers(map);
    return "hidden";
  }
  if (!options.corridors) return "shown";
  let installed = false;
  if (!hasGoBusLayers(map)) {
    installGoBusLayers(map, options.corridors, { dark: options.dark, activeFilteredLine: options.activeFilteredLine });
    installed = true;
  }
  if (options.stops && !hasGoBusStopLayers(map)) {
    installGoBusStopLayers(map, options.stops, {
      activeFilteredLine: options.activeFilteredLine,
      selectedStopCodes: options.selectedStopCodes,
    });
    installed = true;
  }
  if (installed) installTransitOpacity(map);
  return "shown";
}
