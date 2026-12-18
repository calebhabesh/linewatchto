import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { SURFACE_SELECTION_PREFIXES, syncSurfaceSelectionLayers } from "../src/components/geographic-surface-selection-sync.ts";
import { surfaceSelectionLayerIds } from "../src/components/geographic-surface-selection-layers.ts";
import { installBusLayers } from "../src/components/geographic-bus-layers.ts";
import { createFakeMap } from "./helpers/fake-maplibre-map.mjs";

// Plan 21, H7c: what the Map View draws for a surface selection, over a fake
// map, with each layer's switch on or off. The layers themselves are tested in
// surface-map-selection.test.mjs.

globalThis.window = globalThis;

const asset = (name) => JSON.parse(readFileSync(new URL(`../public/assets/linewatch/geographic/${name}`, import.meta.url), "utf8"));
const files = {
  streetcars: asset("ttc-surface-streetcar.json"),
  busCorridors: asset("ttc-surface-bus.json"),
  busStops: asset("ttc-surface-bus-stops.json"),
  nightCorridors: asset("ttc-surface-night.json"),
  nightStops: asset("ttc-surface-night-stops.json"),
  goCorridors: asset("go-surface-bus.json"),
  goStops: asset("go-surface-bus-stops.json"),
};
const BUS = surfaceSelectionLayerIds("transit-bus");
const STREETCAR = surfaceSelectionLayerIds("transit-streetcar");
const GO = surfaceSelectionLayerIds("transit-go-bus");
const AT_REST = { opacity: 0.4, widthMultiplier: 1, state: "breathe", active: true };

const busRoute = { routes: [{ route: "29", layer: "bus" }], stopCodes: [] };
const goRoute = { routes: [{ route: "96", layer: "go-bus" }], stopCodes: [] };

function draw(fake, overrides) {
  let framesAsked = 0;
  const drawn = syncSurfaceSelectionLayers(fake.map, {
    selection: null,
    network: "ttc",
    dark: true,
    shown: { streetcarRoutes: true, buses: false, goBuses: false },
    files,
    attentionFrame: () => {
      framesAsked += 1;
      return AT_REST;
    },
    ...overrides,
  });
  return { drawn, framesAsked };
}

describe("the Map View's surface selection", () => {
  it("draws a route whose layer is off from sources holding only it, and takes it all off when cleared", () => {
    const fake = createFakeMap();
    const { drawn, framesAsked } = draw(fake, { selection: busRoute });
    assert.ok(drawn.includes(BUS.line) && drawn.includes(BUS.outline), drawn.join(" "));
    const corridors = fake.sources["transit-bus-corridors"].data.features;
    assert.ok(corridors.length > 0 && corridors.every((feature) => feature.properties.routes.includes("29")), "only route 29");
    assert.equal(framesAsked, 1, "layers just added start at the selection's frame");
    const band = fake.paint.findLast((write) => write.layer === BUS.outline && write.property === "line-opacity");
    assert.equal(band.value[2], AT_REST.opacity);

    const cleared = draw(fake, { selection: null });
    assert.deepEqual(cleared.drawn, []);
    assert.equal(cleared.framesAsked, 0, "nothing selected, nothing to animate");
    assert.ok(!fake.layerIds().some((id) => id.startsWith("transit-bus")), fake.layerIds().join(" "));
    assert.equal(fake.sources["transit-bus-corridors"], undefined);
  });

  it("outlines a route over its layer's own line while the switch is on, adding no sources", () => {
    const fake = createFakeMap();
    installBusLayers(fake.map, files.busCorridors, { dark: true, activeFilteredLine: null });
    const sources = Object.keys(fake.sources);
    const corridors = fake.sources["transit-bus-corridors"].data;
    const { drawn } = draw(fake, { selection: busRoute, shown: { streetcarRoutes: true, buses: true, goBuses: false } });
    assert.ok(drawn.includes(BUS.outline), drawn.join(" "));
    assert.ok(!drawn.includes(BUS.line), "the layer's own line draws the route");
    assert.deepEqual(Object.keys(fake.sources), sources, "no sources added");
    assert.equal(fake.sources["transit-bus-corridors"].data, corridors, "and the layer keeps every route");
  });

  it("draws a streetcar stop with Streetcar Routes off, and a bus stop on the bus layer", () => {
    const fake = createFakeMap();
    const streetcarStop = files.streetcars.features.find((feature) => feature.properties.stopCode)?.properties.stopCode;
    const busOnly = files.busStops.features.map((feature) => feature.properties.stopCode)
      .find((code) => !files.streetcars.features.some((feature) => feature.properties.stopCode === code));
    assert.ok(streetcarStop && busOnly);
    const { drawn } = draw(fake, {
      selection: { routes: [], stopCodes: [streetcarStop, busOnly] },
      shown: { streetcarRoutes: false, buses: false, goBuses: false },
    });
    assert.ok(drawn.includes(STREETCAR.stops), drawn.join(" "));
    assert.ok(drawn.includes(BUS.stops), drawn.join(" "));
    assert.deepEqual(fake.sources["transit-streetcar-stops"].data.features.map((feature) => feature.properties.stopCode), [streetcarStop]);
    assert.deepEqual(fake.sources["transit-bus-stops"].data.features.map((feature) => feature.properties.stopCode), [busOnly]);
    assert.ok(fake.layerIds().includes(STREETCAR.stopRing) && fake.layerIds().includes(BUS.stopRing));
  });

  it("keeps each network to its own layers: GO/UP draws a GO bus route and no TTC selection", () => {
    const fake = createFakeMap();
    const { drawn } = draw(fake, { network: "regional", selection: { routes: [...goRoute.routes, ...busRoute.routes], stopCodes: [] } });
    assert.ok(drawn.includes(GO.outline), drawn.join(" "));
    assert.ok(drawn.every((layer) => layer.startsWith("transit-go-bus-")), drawn.join(" "));
    assert.ok(!fake.layerIds().some((id) => id.startsWith("transit-bus")), "no TTC bus layers on GO/UP");

    const ttc = createFakeMap();
    const onTtc = draw(ttc, { selection: goRoute });
    assert.deepEqual(onTtc.drawn, [], "and TTC draws no GO bus route");
  });

  it("draws nothing for a network whose layers are not installed yet", () => {
    const fake = createFakeMap();
    assert.deepEqual(draw(fake, { network: undefined, selection: busRoute }).drawn, []);
    assert.deepEqual(fake.layerIds(), []);
  });

  it("names every layer that can draw a selection", () => {
    assert.deepEqual(SURFACE_SELECTION_PREFIXES, [
      "transit-streetcar", "transit-bus", "transit-night-streetcar", "transit-night-bus", "transit-night", "transit-go-bus",
    ]);
  });
});
