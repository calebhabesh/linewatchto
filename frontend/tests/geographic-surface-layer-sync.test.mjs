import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  stopCodeSetOf,
  streetcarStopCodeSet,
  syncGoBusLayers,
  syncTtcBusLayers,
} from "../src/components/geographic-surface-layer-sync.ts";
import { BUS_LINE_LAYER, BUS_STOP_LAYER } from "../src/components/geographic-bus-layers.ts";
import { GO_BUS_LINE_LAYER, GO_BUS_STOP_LAYER } from "../src/components/geographic-go-bus-layers.ts";
import { NIGHT_BUS_LINE_LAYER } from "../src/components/geographic-night-layers.ts";
import { createFakeMap } from "./helpers/fake-maplibre-map.mjs";

// Plan 21, H7b: installing and removing the Map View's TTC bus, night and GO
// bus layers as their files load and their switches change, over a fake map.

globalThis.window = globalThis;

const asset = (name) => JSON.parse(readFileSync(new URL(`../public/assets/linewatch/geographic/${name}`, import.meta.url), "utf8"));
const busCorridors = asset("ttc-surface-bus.json");
const busStops = asset("ttc-surface-bus-stops.json");
const night = asset("ttc-surface-night.json");
const streetcars = asset("ttc-surface-streetcar.json");
const goCorridors = asset("go-surface-bus.json");
const goStops = asset("go-surface-bus-stops.json");

const style = { dark: true, activeFilteredLine: null, selectedStopCodes: [] };
const ttc = (overrides) => ({ ...style, shown: true, night: null, corridors: null, stops: null, streetcars: null, ...overrides });
const go = (overrides) => ({ ...style, shown: true, corridors: null, stops: null, ...overrides });
const has = (fake, id) => fake.layerIds().includes(id);

describe("TTC bus layers", () => {
  it("install what has loaded: night routes first, under the corridors, then the stops", () => {
    const fake = createFakeMap();
    assert.equal(syncTtcBusLayers(fake.map, ttc({})), "shown");
    assert.deepEqual(fake.layerIds(), [], "nothing loaded draws nothing");

    syncTtcBusLayers(fake.map, ttc({ night }));
    assert.ok(has(fake, NIGHT_BUS_LINE_LAYER));
    assert.ok(!has(fake, BUS_LINE_LAYER));

    syncTtcBusLayers(fake.map, ttc({ night, corridors: busCorridors }));
    assert.ok(has(fake, BUS_LINE_LAYER));
    assert.ok(fake.layerIds().indexOf(NIGHT_BUS_LINE_LAYER) < fake.layerIds().indexOf(BUS_LINE_LAYER));
    assert.ok(!has(fake, BUS_STOP_LAYER));

    syncTtcBusLayers(fake.map, ttc({ night, corridors: busCorridors, stops: busStops }));
    assert.ok(has(fake, BUS_STOP_LAYER));
  });

  it("are not installed twice, and fade with the network once installed", () => {
    const fake = createFakeMap();
    const options = ttc({ night, corridors: busCorridors, stops: busStops });
    syncTtcBusLayers(fake.map, options);
    const layers = fake.layerIds();
    const opacityWrites = fake.paint.length;
    assert.ok(fake.paint.some((write) => write.layer === BUS_LINE_LAYER && write.property === "line-opacity"));
    syncTtcBusLayers(fake.map, options);
    assert.deepEqual(fake.layerIds(), layers);
    assert.equal(fake.paint.length, opacityWrites, "nothing new installed, no opacity rewritten");
  });

  it("are removed, sources and all, when hidden", () => {
    const fake = createFakeMap();
    syncTtcBusLayers(fake.map, ttc({ night, corridors: busCorridors, stops: busStops }));
    assert.ok(fake.layerIds().length > 0);
    assert.equal(syncTtcBusLayers(fake.map, ttc({ shown: false, night, corridors: busCorridors, stops: busStops })), "hidden");
    assert.deepEqual(fake.layerIds(), []);
    assert.deepEqual(Object.keys(fake.sources), []);
  });

  it("leave shared poles to the streetcar layer while streetcar routes show", () => {
    const shared = [...streetcarStopCodeSet(streetcars)].find((code) => stopCodeSetOf(busStops).has(code));
    assert.ok(shared, "the fixtures share a pole");
    const drawnStops = (fake) => new Set(
      fake.sources[fake.map.getLayer(BUS_STOP_LAYER).source].data.features.map((feature) => feature.properties.stopCode),
    );
    const withStreetcars = createFakeMap();
    syncTtcBusLayers(withStreetcars.map, ttc({ corridors: busCorridors, stops: busStops, streetcars }));
    const without = createFakeMap();
    syncTtcBusLayers(without.map, ttc({ corridors: busCorridors, stops: busStops }));
    assert.equal(drawnStops(without).has(shared), true);
    assert.equal(drawnStops(withStreetcars).has(shared), false);
    assert.equal(drawnStops(without).size, busStops.features.length);
  });
});

describe("GO bus layers", () => {
  it("install the corridors, then the stops with the selected ones", () => {
    const fake = createFakeMap();
    assert.equal(syncGoBusLayers(fake.map, go({})), "shown");
    assert.deepEqual(fake.layerIds(), []);
    syncGoBusLayers(fake.map, go({ stops: goStops }));
    assert.deepEqual(fake.layerIds(), [], "stops wait for the corridors");
    syncGoBusLayers(fake.map, go({ corridors: goCorridors }));
    assert.ok(has(fake, GO_BUS_LINE_LAYER));
    assert.ok(!has(fake, GO_BUS_STOP_LAYER));
    const selected = goStops.features[0].properties.stopCode;
    syncGoBusLayers(fake.map, go({ corridors: goCorridors, stops: goStops, selectedStopCodes: [selected] }));
    assert.ok(has(fake, GO_BUS_STOP_LAYER));
    assert.ok(JSON.stringify(fake.map.getLayer(GO_BUS_STOP_LAYER).filter).includes(`"${selected}"`));
  });

  it("are removed when hidden", () => {
    const fake = createFakeMap();
    syncGoBusLayers(fake.map, go({ corridors: goCorridors, stops: goStops }));
    assert.equal(syncGoBusLayers(fake.map, go({ shown: false, corridors: goCorridors, stops: goStops })), "hidden");
    assert.deepEqual(fake.layerIds(), []);
    assert.deepEqual(Object.keys(fake.sources), []);
  });
});
