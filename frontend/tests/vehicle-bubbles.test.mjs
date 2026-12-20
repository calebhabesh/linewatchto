import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";

import {
  VEHICLE_OCCUPANCY_LABELS,
  parseVehicleBubbleImageId,
  vehicleBadgeImageId,
  vehicleBubbleProperties,
  vehicleBubblesSignature,
  vehicleHeadingNote,
  vehicleOccupancy,
} from "../src/app/vehicle-bubbles.ts";
import {
  addMissingVehicleBubbleImage,
  installVehicleBubbleLayers,
  removeVehicleBubbleLayers,
  vehicleBubbleKeyAtPoint,
  vehicleBubbleLayerIds,
} from "../src/components/geographic-vehicle-bubbles.ts";

const RED = { fill: "#ED1C24", text: "#FFFFFF", edge: null };

function bubble(overrides = {}) {
  return vehicleBubbleProperties({ key: "4508", route: "504", state: "live", bearing: 0, mode: "streetcar", colors: RED, ...overrides });
}

function feature(properties, coordinates = [-79.4, 43.64]) {
  return { type: "Feature", geometry: { type: "Point", coordinates }, properties };
}

function createMockMap(zoom = 14) {
  const sources = {};
  const layers = [];
  const images = new Map();
  return {
    sources,
    layers,
    images,
    getZoom: () => zoom,
    getSource: (id) => sources[id],
    addSource: (id, config) => {
      sources[id] = { ...config, setData: (data) => { sources[id].data = data; } };
    },
    removeSource: (id) => { delete sources[id]; },
    getLayer: (id) => layers.find((layer) => layer.id === id),
    addLayer: (layer) => layers.push(layer),
    removeLayer: (id) => layers.splice(layers.findIndex((layer) => layer.id === id), 1),
    hasImage: (id) => images.has(id),
    addImage: (id, image) => images.set(id, image),
    setPaintProperty: () => {},
  };
}

describe("vehicle bubble properties", () => {
  it("point the badge away from an eastward point and drop the pill under a southward one", () => {
    assert.equal(bubble({ bearing: 0 }).badgeLeft, false);
    assert.equal(bubble({ bearing: 90 }).badgeLeft, true);
    assert.equal(bubble({ bearing: 270 }).badgeLeft, false);
    assert.equal(bubble({ bearing: 180 }).pillLow, true);
    assert.equal(bubble({ bearing: 90 }).pillLow, false);
    // No heading: a round bubble, badge right, pill close.
    const round = bubble({ bearing: null });
    assert.deepEqual([round.bearing, round.badgeLeft, round.pillLow], [-1, false, false]);
    assert.equal(bubble({ bearing: -90 }).bearing, 270);
  });

  it("fill one, two or three figures for the TTC's levels, only on a live report", () => {
    assert.equal(bubble({ occupancy: "not-busy" }).occupancy, 1);
    assert.equal(bubble({ occupancy: "few-seats" }).occupancy, 2);
    assert.equal(bubble({ occupancy: "full" }).occupancy, 3);
    assert.equal("occupancy" in bubble({ occupancy: null }), false);
    assert.equal("occupancy" in bubble({ occupancy: "full", state: "stale" }), false);
    assert.equal(vehicleOccupancy("crushed"), null);
    assert.deepEqual(Object.values(VEHICLE_OCCUPANCY_LABELS), ["Not Busy", "Few Seats", "Full"]);
  });

  it("draw a night route's icon in its edge blue, and a stale report grey", () => {
    const night = bubble({ route: "304", colors: { fill: "#FFFFFF", text: "#0054A6", edge: "#0054A6" } });
    assert.equal(night.color, "#0054A6");
    assert.equal(night.badge, "vehicle-bubble:badge:#FFFFFF:#0054A6:#0054A6:304");
    const stale = bubble({ state: "stale" });
    assert.equal(stale.color, "#94a3b8");
    assert.equal(stale.badge, "vehicle-bubble:badge:#94a3b8:#FFFFFF:-:504");
  });

  it("redraw for a new place, heading or look, never for an age tick alone", () => {
    const base = { type: "FeatureCollection", features: [feature(bubble())] };
    const same = { type: "FeatureCollection", features: [feature(bubble())] };
    const moved = { type: "FeatureCollection", features: [feature(bubble(), [-79.39, 43.64])] };
    const turned = { type: "FeatureCollection", features: [feature(bubble({ bearing: 45 }))] };
    const busier = { type: "FeatureCollection", features: [feature(bubble({ occupancy: "full" }))] };
    const focused = { type: "FeatureCollection", features: [feature(bubble({ focused: true }))] };
    const signature = vehicleBubblesSignature(base);
    assert.equal(vehicleBubblesSignature(same), signature);
    for (const changed of [moved, turned, busier, focused]) assert.notEqual(vehicleBubblesSignature(changed), signature);
  });
});

describe("vehicle bubble images", () => {
  it("read back every image a bubble names, and nothing else", () => {
    const properties = bubble({ occupancy: "few-seats" });
    assert.deepEqual(parseVehicleBubbleImageId(properties.badge), { kind: "badge", route: "504", colors: RED });
    assert.deepEqual(parseVehicleBubbleImageId("vehicle-bubble:body:point"), { kind: "body", heading: true });
    assert.deepEqual(parseVehicleBubbleImageId("vehicle-bubble:icon:bus:#ED1C24"), { kind: "icon", mode: "bus", color: "#ED1C24" });
    assert.deepEqual(parseVehicleBubbleImageId("vehicle-bubble:dot:#94a3b8"), { kind: "dot", color: "#94a3b8" });
    assert.deepEqual(parseVehicleBubbleImageId("vehicle-bubble:pill:2"), { kind: "pill", figures: 2 });
    for (const id of ["vehicle-bubble:pill:4", "vehicle-bubble:icon:train:#ED1C24", "vehicle-bubble:badge:red:#FFFFFF:-:504", "bus-badge:32"]) {
      assert.equal(parseVehicleBubbleImageId(id), null, id);
    }
    assert.equal(vehicleBadgeImageId("41", { fill: "#00853e", text: "#FFFFFF", edge: null }), "vehicle-bubble:badge:#00853e:#FFFFFF:-:41");
  });

  it("claim only bubble ids from the missing-image resolver, without a canvas to draw on", () => {
    const map = createMockMap();
    assert.equal(addMissingVehicleBubbleImage(map, "vehicle-bubble:pill:2"), true);
    assert.equal(addMissingVehicleBubbleImage(map, "vehicle-bubble:nonsense"), true);
    assert.equal(addMissingVehicleBubbleImage(map, "bus-badge:32"), false);
    assert.equal(map.images.size, 0);
  });
});

describe("vehicle bubble layers", () => {
  const ids = vehicleBubbleLayerIds("transit-test-vehicles", "transit-test-vehicles", { minZoom: 13, focusMinZoom: 9 });

  it("are valid MapLibre layers, from the focused zoom", () => {
    const map = createMockMap();
    installVehicleBubbleLayers(map, ids, { before: undefined, activeFilteredLine: "line-1" });
    const style = {
      version: 8,
      sources: { [ids.source]: { type: "geojson", data: { type: "FeatureCollection", features: [] } } },
      layers: map.layers,
    };
    assert.deepEqual(validateStyleMin(style).map((error) => error.message), []);
    assert.deepEqual(map.layers.map((layer) => layer.minzoom), [9, 9, 9, 13, 9]);
    const pill = map.layers.find((layer) => layer.id === ids.pill);
    assert.deepEqual(pill.filter, ["has", "occupancy"]);
    removeVehicleBubbleLayers(map, ids);
    assert.deepEqual([map.layers.length, map.sources[ids.source]], [0, undefined]);
  });

  it("take a press on a drawn vehicle, not on one hidden below the vehicles' own zoom", () => {
    const rendered = [
      feature({ key: "hidden", focused: false }, [0, 0]),
      feature({ key: "near", focused: true }, [1, 0]),
    ];
    const press = (zoom) => {
      const map = createMockMap(zoom);
      installVehicleBubbleLayers(map, ids, { before: undefined, activeFilteredLine: null });
      map.queryRenderedFeatures = () => rendered;
      map.project = ([x, y]) => ({ x: x * 4, y });
      return vehicleBubbleKeyAtPoint(map, ids, { x: 0, y: 0 });
    };
    assert.equal(press(14), "hidden");
    assert.equal(press(11), "near");
  });
});

describe("vehicle card heading", () => {
  it("names the heading the trip's sign gives before where it goes", () => {
    assert.equal(vehicleHeadingNote("East", "To Broadview Station"), "Eastbound to Broadview Station");
    assert.equal(vehicleHeadingNote("", "To Broadview Station"), "To Broadview Station");
    assert.equal(vehicleHeadingNote("North", ""), "Northbound");
    assert.equal(vehicleHeadingNote("West", "Short Turn"), "Westbound · Short Turn");
  });
});
