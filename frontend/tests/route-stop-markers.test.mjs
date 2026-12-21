import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { routeStopMarkers } from "../src/app/route-stop-markers.ts";

const POINTS = Object.fromEntries(["1", "2", "3", "4", "5", "6"].map((code, at) => [code, { name: `Stop ${code}`, lon: -79.4 + at / 100, lat: 43.7 }]));
const point = (code) => POINTS[code] ?? null;
const PATTERNS = [
  { direction: 0, headsign: "South - 52A Lawrence West towards Lawrence Station", trips: 40, stops: ["1", "2", "3"] },
  { direction: 1, headsign: "North - 52A Lawrence West towards Royal York", trips: 38, stops: ["3", "2", "1"] },
  { direction: 0, headsign: "South - 52B Lawrence West towards Lawrence Station via Culford", trips: 12, stops: ["4", "5", "3"] },
];

describe("an open route's stops on the Map View", () => {
  it("draws every stop of the whole route once, marking where lists start and end", () => {
    const markers = routeStopMarkers(PATTERNS, "52", null, point);
    assert.deepEqual(markers.map((marker) => marker.code), ["1", "2", "3", "4", "5"]);
    assert.deepEqual(markers.filter((marker) => marker.terminal).map((marker) => marker.code), ["1", "3", "4"]);
    assert.deepEqual(markers[0], { code: "1", name: "Stop 1", lon: -79.4, lat: 43.7, terminal: true });
  });

  it("draws only the shown branch's stops", () => {
    const markers = routeStopMarkers(PATTERNS, "52", "52B", point);
    assert.deepEqual(markers.map((marker) => marker.code), ["4", "5", "3"]);
  });

  it("leaves out stops the index lacks and routes with no list", () => {
    assert.deepEqual(routeStopMarkers([{ direction: 0, headsign: "x", trips: 1, stops: ["1", "99"] }], "7", null, point).map((marker) => marker.code), ["1"]);
    assert.deepEqual(routeStopMarkers(undefined, "7", null, point), []);
    assert.deepEqual(routeStopMarkers(PATTERNS, "52", "52Z", point), []);
  });
});
