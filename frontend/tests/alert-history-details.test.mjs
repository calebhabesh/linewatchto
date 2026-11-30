import assert from "node:assert/strict";
import { test } from "node:test";
import { affectedStationLabel, historyDescription, historyCause, historyCategory, historyChangedFields, historyEventsNewestFirst } from "../src/components/alert-history-details.ts";

test("affected station label follows the location span", () => {
  assert.equal(affectedStationLabel("Don Valley"), "Affected Station");
  assert.equal(affectedStationLabel("Union to Pickering"), "Affected Stations");
  assert.equal(affectedStationLabel("King ↔ Union"), "Affected Stations");
});

test("regional body preserves the reported location and TTC duplicate prose is suppressed", () => {
  assert.equal(historyDescription({ title: "Barrie - Equipment Issue", description: "Equipment issue south of Rutherford GO." }), "Equipment issue south of Rutherford GO.");
  assert.equal(historyDescription({ title: "Delay at Warden", description: " DELAY  at Warden " }), "");
  assert.equal(historyDescription({ title: "Delay", description: null }), "");
});

test("title category is source-labeled and requires a matching corridor prefix", () => {
  const incident = { source: "Metrolinx Open API", lineName: "Barrie", title: "Barrie - Equipment Issue" };
  assert.equal(historyCategory(incident), "Equipment Issue");
  assert.equal(historyCategory({ ...incident, title: "Barrie – Track conditions" }), "Track conditions");
  assert.equal(historyCategory({ ...incident, title: "All Corridors - Inclement weather delays" }), "Inclement weather delays");
  assert.equal(historyCategory({ ...incident, title: "Union - Aurora" }), null);
  assert.equal(historyCategory({ ...incident, source: "TTC Live Alerts" }), null);
  assert.equal(historyCause("UNKNOWN_CAUSE"), null);
  assert.equal(historyCause("Unknown Cause"), null);
  assert.equal(historyCause("Equipment failure"), "Equipment failure");
});

test("snapshot changes include removed fields without treating clearance as a narrative update", () => {
  const previous = { id: 1, happenedAt: "2026-09-01T17:24:00Z", title: "Barrie - Equipment Issue", description: "Repair crews responding.", location: "Union to Allandale Waterfront", cause: "Unknown Cause" };
  assert.deepEqual(historyChangedFields({ ...previous, state: "cleared" }, previous), []);
  assert.deepEqual(historyChangedFields({ ...previous, description: "Buses requested.", location: "" }, previous), ["Description", "Affected Stations"]);
  assert.deepEqual(historyChangedFields(previous), []);
  const updated = { ...previous, id: 2 };
  const events = [previous, updated];
  assert.deepEqual(historyEventsNewestFirst(events).map(e => e.id), [2, 1]);
  assert.deepEqual(events.map(e => e.id), [1, 2]);
});

test("notice cards read Posted, Updated and No Longer Listed, never Cleared or Opened", async () => {
  const { historyStatusLabel } = await import("../src/components/alert-history-details.ts");
  assert.equal(historyStatusLabel({ kind: "notice", beforeHistory: false }, "opened"), "Posted");
  assert.equal(historyStatusLabel({ kind: "notice", beforeHistory: true }, "opened"), "Listed");
  assert.equal(historyStatusLabel({ kind: "notice" }, "updated"), "Updated");
  assert.equal(historyStatusLabel({ kind: "notice" }, "cleared"), "No Longer Listed");
  assert.equal(historyStatusLabel({ kind: "alert" }, "opened"), "Opened");
  assert.equal(historyStatusLabel({}, "cleared"), "Cleared");
});

test("notice cards summarize routes, stops, timing and a listing before history began", async () => {
  const { noticeHistoryRoutes, noticeStopsSummary, noticeHistoryPlace, noticeHistoryFacts, noticeTimingLabel } =
    await import("../src/components/alert-history-details.ts");
  assert.deepEqual(noticeHistoryRoutes({ routeIds: ["gt", "KI", "504", ""] }), ["KI", "504"]);
  assert.deepEqual(noticeHistoryRoutes({ routeIds: null }), []);

  assert.equal(noticeStopsSummary([]), null);
  assert.deepEqual(noticeStopsSummary([{ stopId: "1", stopName: "King St West at Spadina Ave" }]), { label: "Stop", value: "King St West at Spadina Ave" });
  assert.deepEqual(
    noticeStopsSummary([
      { stopId: "1", stopName: "A" }, { stopId: "2", stopName: "B" }, { stopId: "3", stopName: "A" }, { stopId: "4", stopName: null }, { stopId: null, stopName: "C" },
    ]),
    { label: "Stops", value: "A, B and 2 more" },
  );

  // A notice's location line joins its stops, so the stops summary takes its place.
  assert.deepEqual(noticeHistoryPlace({ stops: [{ stopId: "1", stopName: "A" }, { stopId: "2", stopName: "B" }], location: "A to B" }), { label: "Stops", value: "A, B" });
  assert.deepEqual(noticeHistoryPlace({ stops: [], location: "Highway 407 Bus Terminal" }), { label: "Location", value: "Highway 407 Bus Terminal" });
  assert.equal(noticeHistoryPlace({ stops: null, location: " " }), null);

  assert.equal(noticeTimingLabel("live"), "Live");
  assert.equal(noticeTimingLabel("PLANNED"), "Planned");
  assert.equal(noticeTimingLabel(null), null);
  assert.deepEqual(noticeHistoryFacts({ timing: "planned", beforeHistory: true }), [
    { label: "Timing", value: "Planned" },
    { label: "First Seen", value: "Listed before history began" },
  ]);
  assert.deepEqual(noticeHistoryFacts({ timing: null, beforeHistory: false }), []);
});
