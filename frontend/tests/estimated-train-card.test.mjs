import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { estimatedTrainCardModel, trainBadgeLineId } from "../src/app/estimated-train-card.ts";

const NOW = Date.parse("2026-12-21T05:30:00Z");
const MARKER = {
  id: "line-1:194406707:422:northbound:davisville",
  lineId: "line-1",
  direction: "Northbound",
  travelDirection: "reverse",
  segmentId: "line-1-davisville-st-clair",
  fromStationId: "st-clair",
  toStationId: "davisville",
  nextStationId: "davisville",
  progress: 0.5,
  segmentTravelSeconds: 133,
  predictedAt: "2026-12-21T05:32:10Z",
  vehicleId: "422",
  tripId: "194406707",
  updatedAt: "2026-12-21T05:29:40Z",
};
const names = { davisville: "Davisville", "barrie-south": "Barrie South" };
const stationName = (id) => names[id];

describe("an estimated train's card", () => {
  it("names the line, direction, vehicle, next station and when it is due, as an estimate", () => {
    const model = estimatedTrainCardModel(MARKER, { regional: false, stationName, now: NOW });
    assert.equal(model.title, "Estimated Train");
    assert.equal(model.vehicleLabel, "Vehicle 422");
    assert.equal(model.badgeLineId, "line-1");
    assert.equal(model.lineName, "Line 1 Yonge-University");
    assert.equal(model.heading, "Northbound");
    assert.deepEqual(model.next, { stationId: "davisville", stationName: "Davisville", label: "Next Station", timing: "Due in 2 min" });
    assert.equal(model.status, "Estimated · Updated 20 s ago");
    // Never a GPS or crowding claim.
    assert.match(model.source, /Not GPS/);
    assert.doesNotMatch(JSON.stringify(model), /Live|Seats|Busy/);
  });

  it("reads a passed prediction as arriving, and a stopped train as at its station", () => {
    assert.equal(estimatedTrainCardModel({ ...MARKER, predictedAt: "2026-12-21T05:29:50Z" }, { regional: false, stationName, now: NOW }).next.timing, "Arriving");
    const stopped = estimatedTrainCardModel({ ...MARKER, moving: false, progress: 0.98 }, { regional: false, stationName, now: NOW });
    assert.equal(stopped.next.label, "At Station");
    assert.equal(stopped.next.timing, null);
  });

  it("uses GO/UP's badges and names, says the placement is not exact, and leaves out a vehicle it does not know", () => {
    const model = estimatedTrainCardModel(
      { ...MARKER, lineId: "regional-br", nextStationId: "barrie-south", vehicleId: null, updatedAt: null, feedCreatedAt: "2026-12-21T05:27:00Z" },
      { regional: true, stationName, now: NOW },
    );
    assert.equal(model.badgeLineId, "go-br");
    assert.equal(model.lineName, "Barrie");
    assert.equal(model.vehicleLabel, null);
    assert.equal(model.status, "Estimated · Updated 3 min ago");
    assert.match(model.source, /Not an exact location/);
    assert.equal(trainBadgeLineId("regional-up"), "up-express");
  });
});
