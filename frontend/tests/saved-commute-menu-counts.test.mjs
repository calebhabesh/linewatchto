import assert from "node:assert/strict";
import { describe, it } from "node:test";

function impact(status) {
  return {
    status,
    severity: status === "clear" ? "clear" : status === "planned" ? "planned" : "minor",
    statusLabel: status === "clear" ? "Clear" : status === "planned" ? "Planned impact" : "Affected now",
    detail: "",
    matchedImpacts: status === "affected"
      ? [{
          id: "impact-1",
          kind: "delay",
          status: "current",
          severity: "minor",
          title: "Delay",
          lineId: "line-1",
          lineNumber: "1",
          location: "Station to Station",
          displayDirection: null,
          source: "Fixture",
          matchedSegmentIds: [],
          matchedStationIds: [],
        }]
      : status === "planned" ? [plannedClosure()] : [],
  };
}

function plannedClosure(overrides = {}) {
  return {
    id: "closure-1",
    kind: "planned-closure",
    status: "planned",
    severity: "planned",
    title: "Weekend closure",
    lineId: "line-1",
    lineNumber: "1",
    location: "Station to Station",
    displayDirection: null,
    source: "Fixture",
    matchedSegmentIds: [],
    matchedStationIds: [],
    ...overrides,
  };
}

/** Upcoming work on the route that misses the trip times: the backend still calls it planned. */
function outsideTripTimesImpact() {
  return { ...impact("planned"), matchedImpacts: [plannedClosure({ outsideTripTimes: true })] };
}

function ignoredCurrentImpact() {
  return {
    status: "clear",
    severity: "clear",
    statusLabel: "Clear",
    detail: "Only ignored route impacts match this commute.",
    matchedImpacts: [{
      id: "rsz-ignored",
      kind: "reduced-speed-zone",
      status: "current",
      severity: "minor",
      title: "Reduced Speed Zone",
      lineId: "line-1",
      lineNumber: "1",
      location: "Sheppard West to Wilson",
      displayDirection: "Southbound",
      source: "Fixture",
      matchedSegmentIds: ["line-1-sheppard-west-wilson"],
      matchedStationIds: [],
      ignoredByRule: true,
    }],
  };
}

function path() {
  return {
    status: "available",
    stationIds: ["origin", "destination"],
    segmentIds: ["segment-1"],
    segmentHops: [],
    lineIds: ["line-1"],
    transferStationIds: [],
    estimatedTravelSeconds: 300,
    weightSource: "topology-fallback",
    summary: "Fixture path",
  };
}

function leg(id, routeLabel, legImpact) {
  return {
    id,
    routeLabel,
    fromStationId: id === "outbound" ? "origin" : "destination",
    fromStationName: id === "outbound" ? "Origin" : "Destination",
    toStationId: id === "outbound" ? "destination" : "origin",
    toStationName: id === "outbound" ? "Destination" : "Origin",
    path: path(),
    impact: legImpact,
  };
}

function commute(id, outboundImpact, returnImpact = null) {
  return {
    id,
    label: id,
    originStationId: "origin",
    originStationName: "Origin",
    destinationStationId: "destination",
    destinationStationName: "Destination",
    routeLabel: "Origin -> Destination",
    watchReturnTrip: Boolean(returnImpact),
    outboundLeg: leg("outbound", "Origin -> Destination", outboundImpact),
    returnLeg: returnImpact ? leg("return", "Destination -> Origin", returnImpact) : null,
    path: path(),
    impact: outboundImpact,
    createdAt: "2026-06-05T14:30:00Z",
    updatedAt: "2026-06-05T14:30:00Z",
  };
}

describe("saved commute menu counts", () => {
  it("counts one affected-now route when either monitored commute leg is affected", async () => {
    const commuteData = await import("../src/app/commute-data.ts");

    assert.equal(typeof commuteData.summarizeSavedCommuteStatuses, "function");
    assert.deepEqual(
      commuteData.summarizeSavedCommuteStatuses([
        commute("clear-both-ways", impact("clear"), impact("clear")),
        commute("return-only-affected", impact("clear"), impact("affected")),
        commute("both-legs-affected", impact("affected"), impact("affected")),
        commute("planned-not-now", impact("planned"), null),
        commute("ignored-rsz", ignoredCurrentImpact(), null),
        // Work that misses both directions' trip times reaches no trip, so the commute is clear.
        commute("outside-trip-times", outsideTripTimesImpact(), outsideTripTimesImpact()),
      ]),
      {
        clear: 3,
        affectedNow: 2,
      }
    );
  });

  it("summarizes station statuses correctly into clear and affected counts", async () => {
    const savedStationsData = await import("../src/app/saved-stations.ts");

    assert.equal(typeof savedStationsData.summarizeSavedStationStatuses, "function");
    const summary = savedStationsData.summarizeSavedStationStatuses(
      [
        { networkId: "ttc", station: { id: "union", name: "Union", lineIds: ["line-1"], hasActiveImpact: false, accessStatus: "available" }, savedAt: "2026-01-01" },
        { networkId: "ttc", station: { id: "bloor", name: "Bloor", lineIds: ["line-1", "line-2"], hasActiveImpact: true, accessStatus: "available" }, savedAt: "2026-01-01" },
        { networkId: "ttc", station: { id: "dundas", name: "Dundas", lineIds: ["line-1"], hasActiveImpact: false, accessStatus: "outage", accessOutageCounts: { elevator: 1, escalator: 0 } }, savedAt: "2026-01-01" },
      ],
      {},
      {}
    );
    assert.deepEqual(summary, {
      clear: 1,
      affectedNow: 2,
    });
  });
});
