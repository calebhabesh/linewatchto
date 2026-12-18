/**
 * Draws the Map View's surface selection (plan 14, U4; plan 21, H7c): the
 * open stop and what an open panel shows on the map. A selected route gets an
 * outline under its line and selected stops the selected pill, at every zoom.
 * A layer whose switch is off draws only the selection, from its sources
 * holding only the selected features; the switch is unchanged, and clearing
 * the selection removes them.
 */
import type { Map as MapLibreMap } from "maplibre-gl";
import type { NetworkId } from "../app/regional-data.ts";
import type { SelectionAttentionFrame } from "../app/geographic-selection-attention.ts";
import type { BusCatalog, BusStopCatalog } from "../app/geographic-bus-catalog.ts";
import type { GoBusCatalog, GoBusStopCatalog } from "../app/go-bus-catalog.ts";
import type { NightCatalog, NightStopCatalog } from "../app/night-route-catalog.ts";
import { isStreetcarCorridorFeature, type StreetcarCatalog } from "../app/geographic-surface-catalog.ts";
import {
  assignSelectedTtcStops,
  branchCorridors,
  routeCorridors,
  selectedBranchRoute,
  selectedRoutesInLayer,
  type SurfaceMapSelection,
  type SurfaceSelectionLayer,
} from "../app/surface-map-selection.ts";
import { installTransitOpacity } from "./geographic-network-transition.ts";
import {
  STREETCAR_SELECTION_TARGET,
  installStreetcarSelectionSources,
  removeStreetcarLayers,
  updateStreetcarStopSelection,
} from "./geographic-streetcar-layers.ts";
import {
  BUS_SELECTION_TARGET,
  installBusSelectionSources,
  removeBusLayers,
  updateBusStopSelection,
} from "./geographic-bus-layers.ts";
import {
  GO_BUS_SELECTION_TARGET,
  installGoBusSelectionSources,
  removeGoBusLayers,
  updateGoBusStopSelection,
} from "./geographic-go-bus-layers.ts";
import {
  NIGHT_SELECTION_TARGETS,
  NIGHT_STOP_SELECTION_TARGET,
  installNightSelectionSources,
  installNightStopSelectionSource,
  removeNightLayers,
  removeNightStopSelection,
} from "./geographic-night-layers.ts";
import {
  BRANCH_SELECTION_SOURCE,
  applySurfaceSelectionAttentionFrame,
  applySurfaceSelectionLayers,
  applySurfaceStretchLayers,
  drawnSurfaceSelectionLayers,
  setBranchSelectionSource,
  surfaceSelectionLayerIds,
  type SurfaceSelectionTarget,
} from "./geographic-surface-selection-layers.ts";
import { stopCodeSetOf, streetcarStopCodeSet } from "./geographic-surface-layer-sync.ts";

/** Every layer that can draw a surface selection (plan 14, U4). */
export const SURFACE_SELECTION_PREFIXES = [
  STREETCAR_SELECTION_TARGET, BUS_SELECTION_TARGET, ...NIGHT_SELECTION_TARGETS, NIGHT_STOP_SELECTION_TARGET, GO_BUS_SELECTION_TARGET,
].map((target) => target.prefix);

/** The surface catalogs and stop files loaded so far; null while one is not. */
export type SurfaceSelectionFiles = {
  streetcars: StreetcarCatalog | null;
  busCorridors: BusCatalog | null;
  busStops: BusStopCatalog | null;
  nightCorridors: NightCatalog | null;
  nightStops: NightStopCatalog | null;
  goCorridors: GoBusCatalog | null;
  goStops: GoBusStopCatalog | null;
};

export type SurfaceSelectionDraw = {
  selection: SurfaceMapSelection | null;
  /** The network whose transit layers the map has installed. */
  network: NetworkId | undefined;
  dark: boolean;
  /** Which surface layers their switches have installed in full. */
  shown: { streetcarRoutes: boolean; buses: boolean; goBuses: boolean };
  files: SurfaceSelectionFiles;
  /** The selection's attention now: layers just added start at it, since a still selection gets no later frame. */
  attentionFrame: () => SelectionAttentionFrame;
};

type Corridors = ReadonlyArray<{ geometry: { coordinates: [number, number][] }; properties: { routes: readonly string[] } }>;

/** Draws the selection on every surface layer; returns the selection layers drawn. */
export function syncSurfaceSelectionLayers(map: MapLibreMap, draw: SurfaceSelectionDraw): string[] {
  const { selection, network, dark, shown, files } = draw;
  const stopCodes = selection?.stopCodes ?? [];
  // One selected branch draws from its own source: a layer's source holds the
  // whole route, and with the layer on it must keep doing so.
  const branch = selectedBranchRoute(selection);
  const branchLayer = branch?.layer ?? null;
  const wholeRoutesIn = (layer: SurfaceSelectionLayer) => (branchLayer === layer ? [] : selectedRoutesInLayer(selection, layer));
  const drawnRoutesIn = (layer: SurfaceSelectionLayer) => (branchLayer === layer ? [branch!.route] : selectedRoutesInLayer(selection, layer));
  const targetIn = (layer: SurfaceSelectionLayer, target: SurfaceSelectionTarget): SurfaceSelectionTarget => (
    branchLayer === layer ? { ...target, corridorSource: BRANCH_SELECTION_SOURCE } : target
  );
  if (branch?.branch) {
    const features: Corridors | undefined =
      branch.layer === "streetcar" ? files.streetcars?.features.filter(isStreetcarCorridorFeature)
        : branch.layer === "bus" ? files.busCorridors?.features
          : branch.layer === "night" ? files.nightCorridors?.features
            : files.goCorridors?.features;
    setBranchSelectionSource(map, features ? branchCorridors(features, branch.route, branch.branch.path) : []);
  }
  if (network === "ttc") {
    const streetcars = files.streetcars;
    const busStopFile = files.busStops;
    const nightStopFile = files.nightStops;
    const assigned = assignSelectedTtcStops(stopCodes, {
      streetcar: streetcars ? streetcarStopCodeSet(streetcars) : null,
      bus: busStopFile ? stopCodeSetOf(busStopFile) : null,
      night: nightStopFile ? stopCodeSetOf(nightStopFile) : null,
    });

    const streetcarRoutes = wholeRoutesIn("streetcar");
    const streetcarsOn = shown.streetcarRoutes;
    if (!streetcarsOn) {
      if (streetcars && (streetcarRoutes.length > 0 || assigned.streetcar.length > 0)) {
        installStreetcarSelectionSources(map, streetcars, { routes: streetcarRoutes, stopCodes: assigned.streetcar });
      } else {
        removeStreetcarLayers(map);
      }
    } else {
      updateStreetcarStopSelection(map, stopCodes);
    }
    applySurfaceSelectionLayers(map, targetIn("streetcar", STREETCAR_SELECTION_TARGET), {
      routes: drawnRoutesIn("streetcar"), stopCodes: assigned.streetcar, routeLine: !streetcarsOn, dark,
    });

    const busRoutes = wholeRoutesIn("bus");
    const busesOn = shown.buses;
    if (!busesOn) {
      const corridors = files.busCorridors;
      if ((busRoutes.length > 0 && corridors) || assigned.bus.length > 0) {
        const codes = new Set(assigned.bus);
        installBusSelectionSources(map, {
          corridors: corridors ? routeCorridors(corridors.features, busRoutes) : [],
          stops: busStopFile ? busStopFile.features.filter((feature) => codes.has(feature.properties.stopCode)) : [],
        });
      } else {
        removeBusLayers(map);
      }
    } else {
      updateBusStopSelection(map, stopCodes);
    }
    applySurfaceSelectionLayers(map, targetIn("bus", BUS_SELECTION_TARGET), {
      routes: drawnRoutesIn("bus"), stopCodes: assigned.bus, routeLine: !busesOn, dark,
    });

    const selectedNightRoutes = wholeRoutesIn("night");
    const nightRoutes = files.nightCorridors;
    if (!busesOn) {
      if (selectedNightRoutes.length > 0 && nightRoutes) installNightSelectionSources(map, nightRoutes, selectedNightRoutes);
      else removeNightLayers(map);
    }
    // A night branch draws once, in its own kind's line.
    const nightBranchKind = branchLayer === "night"
      ? nightRoutes?.routes.find((route) => route.route === branch!.route)?.kind ?? "bus"
      : null;
    for (const target of NIGHT_SELECTION_TARGETS) {
      const isBranchKind = nightBranchKind !== null && target.prefix === `transit-night-${nightBranchKind}`;
      applySurfaceSelectionLayers(map, isBranchKind ? targetIn("night", target) : target, {
        routes: isBranchKind ? [branch!.route] : selectedNightRoutes, stopCodes: [], routeLine: !busesOn, dark,
      });
    }
    // Night-only poles have no layer of their own: only a selected one draws.
    if (assigned.night.length > 0 && nightStopFile) {
      const codes = new Set(assigned.night);
      installNightStopSelectionSource(map, nightStopFile.features.filter((feature) => codes.has(feature.properties.stopCode)));
      applySurfaceSelectionLayers(map, NIGHT_STOP_SELECTION_TARGET, {
        routes: [], stopCodes: assigned.night, routeLine: false, dark,
      });
    } else {
      removeNightStopSelection(map);
    }
  } else if (network === "regional") {
    const goRoutes = wholeRoutesIn("go-bus");
    const goStopFile = files.goStops;
    const goStopCodes = goStopFile ? stopCodes.filter((code) => stopCodeSetOf(goStopFile).has(code)) : [];
    const goBusesOn = shown.goBuses;
    if (!goBusesOn) {
      const corridors = files.goCorridors;
      if ((goRoutes.length > 0 && corridors) || goStopCodes.length > 0) {
        const codes = new Set(goStopCodes);
        installGoBusSelectionSources(map, {
          corridors: corridors ? routeCorridors(corridors.features, goRoutes) : [],
          stops: goStopFile ? goStopFile.features.filter((feature) => codes.has(feature.properties.stopCode)) : [],
        });
      } else {
        removeGoBusLayers(map);
      }
    } else {
      updateGoBusStopSelection(map, stopCodes);
    }
    applySurfaceSelectionLayers(map, targetIn("go-bus", GO_BUS_SELECTION_TARGET), {
      routes: drawnRoutesIn("go-bus"), stopCodes: goStopCodes, routeLine: !goBusesOn, dark,
    });
  }
  // A notice's named stretch, under every selected stop.
  const stretchBefore = SURFACE_SELECTION_PREFIXES.map((prefix) => surfaceSelectionLayerIds(prefix).stopRing).find((id) => map.getLayer(id));
  applySurfaceStretchLayers(map, network === "ttc" ? selection?.stretches ?? [] : [], stretchBefore);
  if (!branch) setBranchSelectionSource(map, null);
  if (selection) {
    installTransitOpacity(map);
    applySurfaceSelectionAttentionFrame(map, SURFACE_SELECTION_PREFIXES, draw.attentionFrame());
  }
  return drawnSurfaceSelectionLayers(map, SURFACE_SELECTION_PREFIXES);
}
