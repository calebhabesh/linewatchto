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
  // A GO/UP advisory closed nothing; one read as a delay did.
  assert.equal(historyStatusLabel({ kind: "alert", eventType: "advisory" }, "cleared"), "No Longer Listed");
  assert.equal(historyStatusLabel({ kind: "alert", eventType: "delay" }, "cleared"), "Cleared");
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

const closure = (startedAt, endedAt, durationMinutes, eventType = "suspension") => ({ alertId: startedAt, eventType, startedAt, endedAt, durationMinutes });

test("a planned advisory distinguishes upcoming, in progress, in effect, and ended", async () => {
  const { historyStatusLabel } = await import("../src/components/alert-history-details.ts");
  const ran = closure("2026-12-02T04:59:00Z", "2026-12-02T08:11:00Z", 192);
  const running = closure("2026-12-03T04:59:00Z", null, null);
  const advisory = (closures, extra = {}) => ({ plannedAdvisory: true, status: "active", closures, ...extra });
  assert.equal(historyStatusLabel(advisory([]), "opened"), "Scheduled");
  assert.equal(historyStatusLabel(advisory([ran]), "updated"), "In Progress");
  assert.equal(historyStatusLabel(advisory([running, ran]), "opened"), "In Effect");
  assert.equal(historyStatusLabel(advisory([ran], { status: "cleared" }), "cleared"), "Ended");
  assert.equal(historyStatusLabel(advisory([], { status: "cleared" }), "cleared"), "No Longer Listed");

  const futureSchedule = {
    windowPrecision: "exact",
    nightly: false,
    serviceEffect: "suspension",
    windows: [{ startsAt: "2026-12-05T04:59:00Z", endsAt: "2026-12-07T11:00:00Z" }],
  };
  const beforeStart = Date.parse("2026-12-04T01:35:00Z");
  assert.equal(historyStatusLabel(advisory([], { plannedSchedule: futureSchedule }), "opened", beforeStart), "Upcoming");

  const goWeekend = {
    windowPrecision: "service-days",
    nightly: false,
    serviceEffect: "suspension",
    windows: [{ startsAt: "2026-12-05T00:00:00-05:00", endsAt: "2026-12-07T00:00:00-05:00" }],
  };
  assert.equal(historyStatusLabel(advisory([], { plannedSchedule: goWeekend }), "opened", Date.parse("2026-12-04T15:00:00-05:00")), "Upcoming");
  assert.equal(historyStatusLabel(advisory([], { plannedSchedule: goWeekend }), "opened", Date.parse("2026-12-05T15:00:00-05:00")), "In Effect");
  assert.equal(historyStatusLabel(advisory([], { status: "cleared", clearedAt: "2026-12-07T00:05:00-05:00", plannedSchedule: goWeekend }), "cleared", Date.parse("2026-12-07T10:00:00-05:00")), "Ended");
});

test("a planned advisory's length is its closures', never its listing", async () => {
  const { closureSummary, closureLength } = await import("../src/components/alert-history-details.ts");
  const first = closure("2026-12-01T06:30:00Z", "2026-12-01T08:30:00Z", 119);
  const second = closure("2026-12-03T04:59:00Z", "2026-12-03T08:11:00Z", 192);
  const running = closure("2026-12-04T04:59:00Z", null, null);
  assert.equal(closureSummary([]), null);
  assert.equal(closureSummary(null), null);
  assert.equal(closureSummary([running]), null);
  assert.deepEqual(closureSummary([first]), { label: "1 Closure", value: "1 hr 59 min" });
  assert.deepEqual(closureSummary([running, second, first]), { label: "2 Closures", value: "5 hr 11 min" });
  assert.deepEqual(closureSummary([{ ...first, eventType: "limited-service" }]), { label: "Limited Service", value: "1 hr 59 min" });
  assert.equal(closureLength([second, first], { state: "closure-ended", happenedAt: second.endedAt }), "3 hr 12 min");
  assert.equal(closureLength([second, first], { state: "closure-started", happenedAt: second.startedAt }), null);
  assert.equal(closureLength(null, { state: "cleared", happenedAt: second.endedAt }), null);
});

test("an advisory's rows read against the advisory, and its closures against themselves", async () => {
  const { historyDescribedEvent, historyEventTone, historyPreviousEvent } = await import("../src/components/alert-history-details.ts");
  const event = (id, state, title) => ({ id, state, title, description: `${title} body`, happenedAt: `2026-12-0${id}T00:00:00Z` });
  const events = [
    event(6, "closure-ended", "Night"), event(5, "closure-updated", "Night"), event(4, "closure-started", "Night"),
    event(3, "updated", "Advisory"), event(2, "closure-ended", "Night"), event(1, "opened", "On TTC.ca"),
  ];
  assert.deepEqual(events.map((_, index) => historyPreviousEvent(events, index, true)?.id), [undefined, 4, undefined, 1, undefined, undefined]);
  assert.deepEqual(events.map((_, index) => historyPreviousEvent(events, index)?.id), [5, 4, 3, 2, 1, undefined]);
  assert.deepEqual(events.map((row) => historyEventTone(row, true)), ["cleared", "updated", "opened", "updated", "cleared", "updated"]);
  assert.equal(historyEventTone({ state: "opened" }), "opened");

  const incident = { plannedAdvisory: true, title: "Advisory", events };
  assert.equal(historyDescribedEvent(incident, events[0]).id, 3);
  assert.equal(historyDescribedEvent({ ...incident, title: "Reworded" }, events[0]), null);
  assert.equal(historyDescribedEvent({ ...incident, plannedAdvisory: null }, events[0]).id, 6);
});
