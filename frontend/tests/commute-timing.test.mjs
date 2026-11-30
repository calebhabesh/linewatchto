import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  commuteRouteCaption,
  commuteTimingBasisNote,
  commuteTimingParts,
} from "../src/app/commute-timing.ts";

function path(overrides = {}) {
  return {
    status: "available",
    stationIds: ["dupont", "spadina", "st-george", "bathurst"],
    segmentIds: [],
    segmentHops: [],
    lineIds: ["line-1", "line-2"],
    transferStationIds: ["spadina"],
    estimatedTravelSeconds: 466,
    weightSource: "gtfs-scheduled-median",
    summary: "",
    viaStationId: null,
    timing: {
      rideSeconds: 330,
      waitSeconds: 96,
      walkSeconds: 40,
      basis: "trip-times",
      waitsIncluded: true,
      serviceIntervalSeconds: 150,
    },
    transfers: [],
    ...overrides,
  };
}

describe("My Commutes timing", () => {
  it("splits a TTC time into ride, wait and walk that add up to its typical time", () => {
    // 330 + 96 + 40 s is 7.8 min, shown as 8: rounding each part alone would make 6 + 2 + 1 = 9.
    assert.deepEqual(commuteTimingParts("ttc", path()), [
      { label: "Ride", value: "5 min" },
      { label: "Wait", value: "2 min" },
      { label: "Walk", value: "1 min" },
    ]);
    // GO to TTC at Union: 1 hr 30 min typical is 1 hr 21 min + 2 min + 7 min.
    assert.deepEqual(commuteTimingParts("cross", path({
      timing: { rideSeconds: 4865, waitSeconds: 86, walkSeconds: 420, basis: "trip-times", waitsIncluded: true },
    }))?.map((part) => part.value), ["1 hr 21 min", "2 min", "7 min"]);
  });

  it("shows a part with no whole minute as under a minute and leaves out parts a route lacks", () => {
    assert.deepEqual(commuteTimingParts("ttc", path({
      timing: { rideSeconds: 600, waitSeconds: 75, walkSeconds: 26, basis: "trip-times", waitsIncluded: true },
    }))?.map((part) => part.value), ["10 min", "1 min", "1 min"]);
    assert.deepEqual(commuteTimingParts("ttc", path({
      timing: { rideSeconds: 600, waitSeconds: 10, walkSeconds: 10, basis: "trip-times", waitsIncluded: true },
    }))?.map((part) => part.value), ["10 min", "<1 min", "<1 min"]);
    // A direct GO train starts at its departure: nothing but the ride to break down.
    assert.equal(commuteTimingParts("regional", path({
      timing: { rideSeconds: 2040, waitSeconds: 0, walkSeconds: 0, basis: "timetable", waitsIncluded: true },
    })), null);
    // Older backends send no timing.
    assert.equal(commuteTimingParts("ttc", path({ timing: undefined })), null);
    assert.equal(commuteTimingBasisNote("ttc", path({ timing: null })), null);
  });

  it("says what timed the leg in each basis", () => {
    const basis = (networkId, value) => commuteTimingBasisNote(networkId, path({
      timing: { rideSeconds: 600, waitSeconds: 0, walkSeconds: 0, basis: value, waitsIncluded: networkId !== "ttc" || value !== "static" },
    }));
    assert.match(basis("ttc", "trip-times"), /trip times, including the average wait/);
    assert.match(basis("ttc", "all-day"), /No TTC trains are scheduled during this leg's trip times/);
    assert.match(basis("ttc", "static"), /without waits/);
    assert.match(basis("regional", "timetable"), /starting when your first train leaves/);
    assert.match(basis("regional", "any-day"), /No GO or UP trains run on this leg's days/);
    assert.match(basis("regional", "all-day"), /other hours on the same days/);
  });

  it("captions the route by its via station and regional timing source", () => {
    assert.equal(commuteRouteCaption("ttc", path()), "Default Scheduled Route");
    assert.equal(commuteRouteCaption("ttc", path({ viaStationId: "spadina" }), "Spadina"), "Scheduled Route via Spadina");
    assert.equal(commuteRouteCaption("regional", path({ weightSource: "regional-gtfs-timetable" })), "Default Scheduled Route");
    assert.equal(commuteRouteCaption("regional", path({ weightSource: "regional-gtfs-scheduled-median" })), "Default Scheduled Route");
    assert.equal(commuteRouteCaption("regional", path({ weightSource: "regional-topology-estimate" })), "Topology Planning Estimate");
  });
});
