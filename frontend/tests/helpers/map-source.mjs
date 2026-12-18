import { readFileSync } from "node:fs";

// Each System Map: the engine (plan 10 phase 4: components/system-map/),
// the map's definition and its network's content adapter (app/*-map-content.ts).
// Source checks about what a map draws read all of them, so moving code
// between these files does not hide it from a check.
const SHARED_MAP_SOURCE_FILES = [
  "../../src/components/system-map/SystemMap.tsx",
  "../../src/components/system-map/system-map-definition.ts",
  "../../src/components/system-map/system-map-registry.tsx",
  "../../src/app/map-manifests.ts",
  "../../src/app/map-content.ts",
  // The overlay rules every content adapter applies (plan 11 phase 2).
  "../../src/app/map-content-rules.ts",
  // The builders every adapter composes with (plan 11 phase 3).
  "../../src/app/map-corridors.ts",
  "../../src/app/map-badge-artwork.ts",
  "../../src/app/train-marker-placement.ts",
  "../../src/components/map-overlays/useRetainedMapItems.ts",
];

export const TTC_MAP_SOURCE_FILES = [
  "../../src/components/system-map/ttc-system-map.ts",
  "../../src/app/ttc-map-content.ts",
  ...SHARED_MAP_SOURCE_FILES,
];

export const REGIONAL_MAP_SOURCE_FILES = [
  "../../src/components/system-map/regional-system-map.ts",
  "../../src/app/regional-map-content.ts",
  ...SHARED_MAP_SOURCE_FILES,
];

/** The engine alone: what every System Map does. */
export function readSystemMapSource() {
  return readFileSync(new URL("../../src/components/system-map/SystemMap.tsx", import.meta.url), "utf8");
}

const read = (files) => files.map((path) => readFileSync(new URL(path, import.meta.url), "utf8")).join("\n");

export function readTtcMapSource() {
  return read(TTC_MAP_SOURCE_FILES);
}

export function readRegionalMapSource() {
  return read(REGIONAL_MAP_SOURCE_FILES);
}

// The Map View (GeographicNetworkMap) and the modules split out of it
// (plan 21, H7). Source checks about what the Map View draws or wires up read
// all of them, so moving code between these files does not hide it from a
// check. Add new Map View modules here.
export const GEOGRAPHIC_MAP_SOURCE_FILES = [
  "../../src/components/GeographicNetworkMap.tsx",
  "../../src/components/geographic-map-press.ts",
  "../../src/components/geographic-map-listeners.ts",
  "../../src/components/useGeographicSurfaceLayers.ts",
  "../../src/components/geographic-surface-layer-sync.ts",
  "../../src/components/useGeographicSurfaceVehicles.ts",
  "../../src/components/geographic-vehicle-polling.ts",
  "../../src/components/geographic-selection-framing.ts",
  "../../src/components/geographic-surface-selection-sync.ts",
  "../../src/components/geographic-selection-attention-loops.ts",
  "../../src/components/useGeographicSelection.ts",
];

export function readGeographicMapSource() {
  return read(GEOGRAPHIC_MAP_SOURCE_FILES);
}
