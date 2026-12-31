import { tripFewTrains } from "../src/app/commute-next-trip.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { commuteStatusText, sortSavedCommutes, summarizeSavedCommuteStatuses } from "../src/app/commute-data.ts";
import {
  commuteLegStatus,
  commuteOverallTone,
  commuteStatusPills,
  defaultCommuteLegId,
  groupLegImpacts,
  impactDirectionScope,
  plannedWorkLabel,
  upcomingWorkOnTrips,
} from "../src/app/commute-leg-status.ts";

function match(overrides = {}) {
  return {
    id: "alert-1",
    kind: "delay",
    status: "current",
    severity: "minor",
    title: "Delay",
    lineId: "line-1",
    lineNumber: "1",
    location: null,
    displayDirection: null,
    source: "ttc",
    matchedSegmentIds: [],
    matchedStationIds: [],
    ...overrides,
  };
}

function leg(id, toStationName, matchedImpacts = [], overrides = {}) {
  const counted = matchedImpacts.filter((impact) => !impact.ignoredByRule);
  return {
    id,
    routeLabel: "",
    fromStationId: "a",
    fromStationName: id === "outbound" ? "Finch" : "Union",
    toStationId: "b",
    toStationName,
    path: { status: "available" },
    impact: {
      status: counted.length === 0 ? "clear" : counted.some((impact) => impact.status === "current") ? "affected" : "planned",
      severity: "clear",
      statusLabel: "",
      detail: "",
      matchedImpacts,
    },
    ...overrides,
  };
}

const toUnion = (impacts, overrides) => leg("outbound", "Union", impacts, overrides);
const toFinch = (impacts, overrides) => leg("return", "Finch", impacts, overrides);
const pillTexts = (legs) => commuteStatusPills(legs.map(commuteLegStatus)).map((pill) => pill.text);

describe("commute direction status", () => {
  it("puts a one-way suspension on the direction it reaches and leaves the other clear", () => {
    const legs = [toUnion([match({ id: "s1", kind: "suspension", severity: "suspended" })]), toFinch([])];
    const [outbound, back] = legs.map(commuteLegStatus);
    assert.deepEqual(
      { tone: outbound.tone, label: outbound.label, count: outbound.affectingCount },
      { tone: "danger", label: "Suspended", count: 1 },
    );
    assert.deepEqual({ tone: back.tone, label: back.label }, { tone: "clear", label: "Clear" });
    assert.deepEqual(pillTexts(legs), ["Suspended to Union"]);
    assert.equal(commuteOverallTone([outbound, back]), "danger");
  });

  it("says Both Ways when each direction is in the same state, and names each when they differ", () => {
    assert.deepEqual(
      pillTexts([toUnion([match({ kind: "reduced-speed-zone" })]), toFinch([match({ id: "d2" })])]),
      ["Affected Both Ways"],
    );
    assert.deepEqual(
      pillTexts([toUnion([match({ id: "s1", kind: "suspension" })]), toFinch([match({ id: "d2" })])]),
      ["Suspended to Union", "Affected to Finch"],
    );
    assert.deepEqual(pillTexts([toUnion([]), toFinch([])]), ["Clear Both Ways"]);
  });

  it("names what blocks service: suspension, a closure in effect, then limited service", () => {
    const label = (impacts) => commuteLegStatus(toUnion(impacts)).label;
    assert.equal(label([match({ kind: "planned-closure", severity: "major" })]), "Closure in Effect");
    assert.equal(label([match({ serviceEffect: "limited-service" })]), "Limited Service");
    assert.equal(
      label([match({ serviceEffect: "limited-service" }), match({ id: "s1", kind: "suspension" })]),
      "Suspended",
    );
    // Upcoming limited service is planned work, not a current block.
    const upcoming = commuteLegStatus(toUnion([match({ serviceEffect: "limited-service", status: "planned", severity: "planned" })]));
    assert.deepEqual({ tone: upcoming.tone, label: upcoming.label }, { tone: "planned", label: "Planned Work" });
  });

  it("keeps a direction clear when its only planned work misses its trip times, and says so", () => {
    const outsideWork = match({ kind: "planned-closure", status: "planned", severity: "planned", outsideTripTimes: true });
    const status = commuteLegStatus(toUnion([outsideWork]));
    assert.deepEqual(
      { tone: status.tone, label: status.label, count: status.affectingCount, outside: status.outsideCount },
      { tone: "clear", label: "Clear", count: 0, outside: 1 },
    );
    assert.deepEqual(pillTexts([toUnion([outsideWork]), toFinch([])]), ["Clear for Your Trips"]);
    assert.deepEqual(pillTexts([toUnion([outsideWork])]), ["Clear for Your Trips"]);
    // Only planned work that meets the trip times sets a state.
    const meeting = commuteLegStatus(toUnion([{ ...outsideWork, outsideTripTimes: false }]));
    assert.deepEqual({ tone: meeting.tone, count: meeting.affectingCount }, { tone: "planned", count: 1 });
  });

  it("leads with what reaches the trips over planned work outside them", () => {
    const status = commuteLegStatus(toUnion([
      match({ id: "p1", kind: "planned-closure", status: "planned", severity: "planned", outsideTripTimes: true }),
      match({ id: "r1", kind: "reduced-speed-zone" }),
    ]));
    assert.deepEqual({ tone: status.tone, count: status.affectingCount }, { tone: "warning", count: 1 });
  });

  it("reads clear by filters only when current alerts are all filtered out", () => {
    const legs = [toUnion([match({ ignoredByRule: true })]), toFinch([])];
    assert.equal(commuteLegStatus(legs[0]).tone, "filtered");
    assert.deepEqual(pillTexts(legs), ["Clear by Filters"]);
    assert.equal(commuteOverallTone(legs.map(commuteLegStatus)), "filtered");
  });

  it("never calls an unknown direction clear", () => {
    const unknown = toFinch([], { impact: { status: "unavailable", severity: "unavailable", statusLabel: "", detail: "", matchedImpacts: [] } });
    assert.equal(commuteLegStatus(unknown).label, "Status Unknown");
    assert.equal(commuteLegStatus({ ...unknown, path: { status: "unavailable" } }).label, "Route Unavailable");
    assert.deepEqual(pillTexts([toUnion([]), unknown]), ["Status Unknown to Finch"]);
    assert.equal(commuteOverallTone([toUnion([]), unknown].map(commuteLegStatus)), "unavailable");
  });

  it("names a one-way commute's state alone", () => {
    assert.deepEqual(pillTexts([toUnion([match()])]), ["Affected"]);
    assert.deepEqual(pillTexts([toUnion([])]), ["Clear"]);
  });
});

describe("what is on right now, apart from the trips", () => {
  const live = (tripReach, overrides = {}) => match({ id: "s1", kind: "suspension", severity: "suspended", tripReach, ...overrides });

  it("counts an incident only when it reaches the trip, and shows it apart otherwise", () => {
    const reaching = commuteLegStatus(toFinch([live("trip")]));
    assert.deepEqual([reaching.tone, reaching.affectingCount, reaching.liveCount], ["danger", 1, 0]);
    const tomorrow = commuteLegStatus(toUnion([live("now")]));
    assert.deepEqual(
      [tomorrow.tone, tomorrow.label, tomorrow.affectingCount, tomorrow.liveCount],
      ["live", "Suspension Outside Trip Times", 0, 1],
    );
    // A response from before tripReach counts what is in effect, as it did.
    assert.equal(commuteLegStatus(toUnion([live(undefined)])).tone, "danger");
  });

  it("says a trip may be affected when it starts soon or the alert has outlasted most", () => {
    for (const reach of ["soon", "lasting"]) {
      const status = commuteLegStatus(toFinch([live(reach)]));
      assert.deepEqual([status.tone, status.label, status.affectingCount], ["maybe", "May Be Affected", 0]);
      // The tab's dot is amber only for these.
      assert.equal(status.mayAffect, true);
    }
    assert.equal(commuteLegStatus(toFinch([live("now")])).mayAffect, false);
    assert.equal(commuteLegStatus(toFinch([live("later")])).mayAffect, false);
    // What does reach the trip still leads.
    assert.equal(commuteLegStatus(toFinch([live("soon"), match({ id: "r1", kind: "reduced-speed-zone", tripReach: "trip" })])).tone, "warning");
  });

  it("stays clear for work in effect that is known to be over before the trip", () => {
    const nightly = live("now", { kind: "planned-closure", severity: "major", outsideTripTimes: true });
    const status = commuteLegStatus(toUnion([nightly]));
    assert.deepEqual([status.tone, status.label, status.liveCount], ["clear", "Clear", 1]);
    assert.deepEqual(pillTexts([toUnion([nightly]), toFinch([nightly])]), ["Clear for Your Trips"]);
  });

  it("treats work in effect that is back for a later trip as planned work for that trip, and as on now", () => {
    const series = live("later", { kind: "suspension" });
    const { affecting, live: now } = groupLegImpacts([series]);
    assert.deepEqual(now, [series]);
    assert.deepEqual(affecting.map(({ id, kind, status }) => [id, kind, status]), [["s1", "planned-closure", "planned"]]);
    const status = commuteLegStatus(toUnion([series]));
    assert.deepEqual([status.tone, status.affectingCount, status.liveCount], ["planned", 1, 1]);
  });

  it("leaves filtered types out of it", () => {
    const { live: now, ignored } = groupLegImpacts([live("now", { ignoredByRule: true })]);
    assert.deepEqual([now.length, ignored.length], [0, 1]);
    // A filtered alert that does not reach the trip hides nothing from it.
    assert.equal(commuteLegStatus(toUnion([live("now", { ignoredByRule: true })])).tone, "clear");
    assert.equal(commuteLegStatus(toUnion([live("trip", { ignoredByRule: true })])).tone, "filtered");
  });

  it("names it in the Compact row only when nothing reaches a trip", () => {
    assert.deepEqual(pillTexts([toUnion([live("now")]), toFinch([live("trip")])]), ["Suspended to Finch"]);
    assert.deepEqual(pillTexts([toUnion([live("now")]), toFinch([live("soon")])]), ["May Be Affected to Finch"]);
    assert.deepEqual(pillTexts([toUnion([live("now")]), toFinch([live("now")])]), ["Suspension Outside Trip Times"]);
    assert.deepEqual(pillTexts([toUnion([live("now")]), toFinch([])]), ["Suspension to Union, Outside Trip Times"]);
    assert.deepEqual(
      pillTexts([toUnion([live("now"), match({ id: "d1", tripReach: "now" })])]),
      ["2 Alerts Outside Trip Times"],
    );
  });
});

describe("impact direction scope", () => {
  const suspension = match({ id: "s1", kind: "suspension" });

  it("marks an alert on only the selected direction, and one on both", () => {
    const oneWay = [toUnion([suspension]), toFinch([match({ id: "d2" })])];
    assert.equal(impactDirectionScope(suspension, "outbound", oneWay), "this-direction");
    const bothWays = [toUnion([suspension]), toFinch([{ ...suspension, outsideTripTimes: true }])];
    assert.equal(impactDirectionScope(suspension, "outbound", bothWays), "both-directions");
  });

  it("matches the other direction by alert kind as well as id", () => {
    const legs = [toUnion([suspension]), toFinch([match({ id: "s1", kind: "delay" })])];
    assert.equal(impactDirectionScope(suspension, "outbound", legs), "this-direction");
  });

  it("claims nothing for a one-way commute or against a direction it cannot see", () => {
    assert.equal(impactDirectionScope(suspension, "outbound", [toUnion([suspension])]), null);
    const unknownBack = toFinch([], { impact: { status: "unavailable", severity: "unavailable", statusLabel: "", detail: "", matchedImpacts: [] } });
    assert.equal(impactDirectionScope(suspension, "outbound", [toUnion([suspension]), unknownBack]), null);
    const noRouteBack = toFinch([], { path: { status: "unavailable" } });
    assert.equal(impactDirectionScope(suspension, "outbound", [toUnion([suspension]), noRouteBack]), null);
  });
});

describe("default commute direction by time of day", () => {
  // Thursday trip times in Toronto (EDT, UTC-4): out 6:30–9:30 AM, back 3–7 PM.
  const trip = (startsAt, endsAt, allDay = false) => ({ startsAt, endsAt, allDay, impactIds: [] });
  const legsAt = (outboundTrip, returnTrip) => [
    { id: "outbound", nextTrip: outboundTrip },
    { id: "return", nextTrip: returnTrip },
  ];
  const at = (iso) => Date.parse(iso);

  it("shows the return during its PM-rush trip times", () => {
    const legs = legsAt(trip("2026-06-05T10:30:00Z", "2026-06-05T13:30:00Z"), trip("2026-06-04T19:00:00Z", "2026-06-04T23:00:00Z"));
    assert.equal(defaultCommuteLegId(legs, at("2026-06-04T17:00:00-04:00")), "return");
  });

  it("shows the outbound during its AM-rush trip times", () => {
    const legs = legsAt(trip("2026-06-04T10:30:00Z", "2026-06-04T13:30:00Z"), trip("2026-06-04T19:00:00Z", "2026-06-04T23:00:00Z"));
    assert.equal(defaultCommuteLegId(legs, at("2026-06-04T07:15:00-04:00")), "outbound");
  });

  it("shows whichever trip comes next between and after them", () => {
    const midday = legsAt(trip("2026-06-05T10:30:00Z", "2026-06-05T13:30:00Z"), trip("2026-06-04T19:00:00Z", "2026-06-04T23:00:00Z"));
    assert.equal(defaultCommuteLegId(midday, at("2026-06-04T12:00:00-04:00")), "return");
    const evening = legsAt(trip("2026-06-05T10:30:00Z", "2026-06-05T13:30:00Z"), trip("2026-06-05T19:00:00Z", "2026-06-05T23:00:00Z"));
    assert.equal(defaultCommuteLegId(evening, at("2026-06-04T21:00:00-04:00")), "outbound");
  });

  it("stays on the trip of a rider who set off at the end of it, until the other one starts", () => {
    const home = { ...trip("2026-06-04T19:00:00Z", "2026-06-04T23:00:00Z"), lastArrivalAt: "2026-06-04T23:37:00Z" };
    const legs = legsAt(trip("2026-06-05T10:30:00Z", "2026-06-05T13:30:00Z"), home);
    assert.equal(defaultCommuteLegId(legs, at("2026-06-04T19:12:00-04:00")), "return");
    assert.equal(defaultCommuteLegId(legs, at("2026-06-04T19:37:00-04:00")), "outbound");
  });

  it("skips a trip already over in an older response", () => {
    // Fetched before 9:30 AM: the outbound's trip has ended since, so the return is next.
    const legs = legsAt(trip("2026-06-04T10:30:00Z", "2026-06-04T13:30:00Z"), trip("2026-06-04T19:00:00Z", "2026-06-04T23:00:00Z"));
    assert.equal(defaultCommuteLegId(legs, at("2026-06-04T10:00:00-04:00")), "return");
  });

  it("prefers the trip that started last when trip times overlap", () => {
    const legs = legsAt(trip("2026-06-04T10:00:00Z", "2026-06-05T02:00:00Z"), trip("2026-06-04T19:00:00Z", "2026-06-04T23:00:00Z"));
    assert.equal(defaultCommuteLegId(legs, at("2026-06-04T16:00:00-04:00")), "return");
  });

  it("keeps the first direction without timed trips", () => {
    assert.equal(defaultCommuteLegId(legsAt(null, null), at("2026-06-04T17:00:00-04:00")), "outbound");
    const wholeDay = legsAt(trip("2026-06-04T04:00:00Z", "2026-06-05T04:00:00Z", true), trip("2026-06-04T04:00:00Z", "2026-06-05T04:00:00Z", true));
    assert.equal(defaultCommuteLegId(wholeDay, at("2026-06-04T17:00:00-04:00")), "outbound");
    assert.equal(defaultCommuteLegId([{ id: "outbound", nextTrip: null }], at("2026-06-04T17:00:00-04:00")), "outbound");
  });
});

describe("commute-wide status from direction states", () => {
  const commute = (id, createdAt, outboundImpacts, returnImpacts = null) => ({
    id,
    label: id,
    originStationId: "a",
    originStationName: "Finch",
    destinationStationId: "b",
    destinationStationName: "Union",
    routeLabel: "Finch -> Union",
    watchReturnTrip: returnImpacts !== null,
    outboundLeg: toUnion(outboundImpacts),
    returnLeg: returnImpacts === null ? null : toFinch(returnImpacts),
    path: { status: "available" },
    impact: toUnion(outboundImpacts).impact,
    createdAt,
    updatedAt: createdAt,
  });
  const outsideWork = match({ id: "p1", kind: "planned-closure", status: "planned", severity: "planned", outsideTripTimes: true });

  it("sorts Most Affected by what reaches the trips, never by work outside them", () => {
    const commutes = [
      commute("outside-only-newest", "2026-06-05T00:00:00Z", [outsideWork], [outsideWork]),
      commute("delay", "2026-06-02T00:00:00Z", [], [match({ id: "d1" })]),
      commute("suspended-oldest", "2026-06-01T00:00:00Z", [match({ id: "s1", kind: "suspension", severity: "suspended" })], []),
      commute("planned-reaching", "2026-06-03T00:00:00Z", [{ ...outsideWork, outsideTripTimes: false }], []),
      commute("clear", "2026-06-04T00:00:00Z", [], []),
    ];
    assert.deepEqual(
      sortSavedCommutes(commutes).map((entry) => entry.id),
      ["suspended-oldest", "delay", "planned-reaching", "outside-only-newest", "clear"],
    );
  });

  it("counts a commute with only work outside its trip times as clear", () => {
    assert.deepEqual(
      summarizeSavedCommuteStatuses([
        commute("outside-only", "2026-06-01T00:00:00Z", [outsideWork], [outsideWork]),
        commute("one-way-delay", "2026-06-01T00:00:00Z", [], [match({ id: "d1" })]),
        commute("planned-reaching", "2026-06-01T00:00:00Z", [{ ...outsideWork, outsideTripTimes: false }], []),
      ]),
      { clear: 1, affectedNow: 1 },
    );
  });

  it("counts an alert on now with no trip near as neither clear nor affected, and sorts it just above clear", () => {
    const onNow = match({ id: "s1", kind: "suspension", severity: "suspended", tripReach: "now" });
    const commutes = [
      commute("clear-newest", "2026-06-05T00:00:00Z", []),
      commute("on-now", "2026-06-01T00:00:00Z", [onNow]),
      commute("may-affect", "2026-06-01T00:00:00Z", [{ ...onNow, tripReach: "soon" }]),
      commute("planned", "2026-06-01T00:00:00Z", [{ ...outsideWork, outsideTripTimes: false }]),
    ];
    assert.deepEqual(summarizeSavedCommuteStatuses(commutes), { clear: 1, affectedNow: 0 });
    assert.deepEqual(sortSavedCommutes(commutes).map((entry) => entry.id), ["may-affect", "planned", "on-now", "clear-newest"]);
  });

  it("gives search the Compact row's status text", () => {
    assert.equal(commuteStatusText(commute("c", "2026-06-01T00:00:00Z", [outsideWork], [match({ id: "d1" })])), "Affected to Finch");
    assert.equal(commuteStatusText(commute("c", "2026-06-01T00:00:00Z", [outsideWork], [])), "Clear for Your Trips");
  });
});

describe("upcoming planned work on a direction's trips", () => {
  // Mon Nov 30 2026, 10:00 AM in Toronto.
  const now = Date.parse("2026-11-30T15:00:00Z");
  const planned = (id, overrides = {}) => match({ id, kind: "planned-closure", status: "planned", severity: "planned", ...overrides });
  const trip = (impactId, startsAt, endsAt) => ({ impactId, startsAt, endsAt, allDay: false });

  it("lists work reaching the trips soonest first trip first, once each, with how soon it is", () => {
    const later = planned("later");
    const soon = planned("soon");
    const work = upcomingWorkOnTrips(toUnion([later, soon, soon], {
      firstAffectedTrips: [
        trip("later", "2026-12-14T11:30:00Z", "2026-12-14T14:30:00Z"),
        trip("soon", "2026-12-03T11:30:00Z", "2026-12-03T14:30:00Z"),
      ],
    }), now);
    assert.deepEqual(work.map((entry) => [entry.impact.id, entry.text.when]), [["soon", "In 3 Days"], ["later", "In 14 Days"]]);
  });

  it("leaves out what is in effect, outside the trip times, filtered, past, or of unknown impacts", () => {
    const trips = [
      trip("now", "2026-12-01T11:30:00Z", "2026-12-01T14:30:00Z"),
      trip("outside", "2026-12-01T11:30:00Z", "2026-12-01T14:30:00Z"),
      trip("ignored", "2026-12-01T11:30:00Z", "2026-12-01T14:30:00Z"),
      trip("over", "2026-11-30T11:30:00Z", "2026-11-30T14:30:00Z"),
    ];
    const impacts = [
      match({ id: "now", kind: "planned-closure", severity: "major" }),
      planned("outside", { outsideTripTimes: true }),
      planned("ignored", { ignoredByRule: true }),
      planned("over"),
    ];
    assert.deepEqual(upcomingWorkOnTrips(toUnion(impacts, { firstAffectedTrips: trips }), now), []);
    const unknown = toUnion([planned("soon")], { firstAffectedTrips: [trip("soon", "2026-12-01T11:30:00Z", "2026-12-01T14:30:00Z")] });
    unknown.impact.status = "unavailable";
    assert.deepEqual(upcomingWorkOnTrips(unknown, now), []);
  });

  it("names how soon in the Planned Work state, and stays plain without a known trip", () => {
    assert.equal(plannedWorkLabel({ days: 0 }), "Planned Work Today");
    assert.equal(plannedWorkLabel({ days: 1 }), "Planned Work Tomorrow");
    assert.equal(plannedWorkLabel({ days: 3 }), "Planned Work in 3 Days");
    assert.equal(plannedWorkLabel(undefined), "Planned Work");
  });

  it("gives the tab the day the work first reaches a trip, and none without a known trip", () => {
    const withTrip = (startsAt, endsAt) => toUnion([planned("soon")], { firstAffectedTrips: [trip("soon", startsAt, endsAt)] });
    const realNow = Date.now;
    Date.now = () => now;
    try {
      assert.equal(commuteLegStatus(withTrip("2026-12-03T11:30:00Z", "2026-12-03T14:30:00Z")).plannedDay, "Thu,\u00a0Dec\u00a03");
      assert.equal(commuteLegStatus(withTrip("2026-11-30T21:00:00Z", "2026-11-30T23:00:00Z")).plannedDay, "Today");
      assert.equal(commuteLegStatus(withTrip("2026-12-14T11:30:00Z", "2026-12-14T14:30:00Z")).plannedDay, "Mon,\u00a0Dec\u00a014");
      assert.equal(commuteLegStatus(toUnion([planned("soon")])).plannedDay, null);
      // Its tab looks clear unless the work reaches the next trip.
      assert.equal(commuteLegStatus(withTrip("2026-12-03T11:30:00Z", "2026-12-03T14:30:00Z")).plannedNext, false);
      const tonight = withTrip("2026-11-30T21:00:00Z", "2026-11-30T23:00:00Z");
      tonight.nextTrip = { startsAt: "2026-11-30T21:00:00Z", endsAt: "2026-11-30T23:00:00Z", allDay: false, impactIds: ["soon"] };
      assert.equal(commuteLegStatus(tonight).plannedNext, true);
    } finally {
      Date.now = realNow;
    }
  });
});

describe("a next trip on a day with no scheduled trains", () => {
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;
  const start = Date.now() + DAY;
  const day = (offset) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(Date.now() + offset * DAY);
  const nextTrip = (impactIds = []) => ({
    startsAt: new Date(start).toISOString(), endsAt: new Date(start + HOUR).toISOString(),
    allDay: false, impactIds, noTrains: { date: day(1), nextServiceDate: day(2) },
  });
  const commute = (outboundLeg, returnLeg) => ({ id: "c", label: "Work", createdAt: "2026-12-01T00:00:00Z", outboundLeg, returnLeg, watchReturnTrip: Boolean(returnLeg) });

  it("is neither clear nor affected, and names the day", () => {
    const status = commuteLegStatus(toUnion([], { nextTrip: nextTrip() }));
    assert.equal(status.tone, "unscheduled");
    assert.equal(status.label, "No Scheduled Service Tomorrow");
    assert.equal(status.affectingCount, 0);
    assert.deepEqual(summarizeSavedCommuteStatuses([commute(toUnion([], { nextTrip: nextTrip() }))]), { clear: 0, affectedNow: 0 });
  });

  it("names the direction only when the two differ", () => {
    const off = { nextTrip: nextTrip() };
    assert.deepEqual(pillTexts([toUnion([], off), toFinch([], off)]), ["No Scheduled Service Tomorrow"]);
    assert.deepEqual(pillTexts([toUnion([], off), toFinch([])]), ["No Scheduled Service Tomorrow to Union"]);
    assert.deepEqual(pillTexts([toUnion([], off), toFinch([match({ kind: "suspension" })])]), ["Suspended to Finch"]);
  });

  it("never hides an alert, nor an unknown status", () => {
    const off = { nextTrip: nextTrip() };
    assert.equal(commuteLegStatus(toUnion([match({ kind: "suspension" })], off)).tone, "danger");
    const planned = commuteLegStatus(toUnion([match({ kind: "planned-closure", status: "planned" })], off));
    assert.equal(planned.tone, "planned");
    assert.equal(planned.noTrains, true);
    const unknown = toUnion([], off);
    unknown.impact.status = "unavailable";
    assert.equal(commuteLegStatus(unknown).tone, "unavailable");
  });

  it("is dropped once the trip is over", () => {
    const past = { ...nextTrip(), startsAt: new Date(Date.now() - 2 * HOUR).toISOString(), endsAt: new Date(Date.now() - HOUR).toISOString() };
    assert.equal(commuteLegStatus(toUnion([], { nextTrip: past })).tone, "clear");
  });
});

describe("a next trip on a day with few trains", () => {
  const now = Date.parse("2027-01-12T17:00:00Z");
  const trip = (startsAt, endsAt, trains = 1) => ({
    startsAt, endsAt, fewTrains: { date: "2027-01-13", trains, fromStationId: "union", toStationId: "st-catharines" },
  });

  it("counts the day's direct trains and names the ride", () => {
    assert.deepEqual(tripFewTrains(trip("2027-01-13T21:00:00Z", "2027-01-13T23:00:00Z"), now),
      { label: "1 Direct Train Tomorrow", detail: "Scheduled from Union to St. Catharines" });
    assert.equal(tripFewTrains(trip("2027-01-12T16:00:00Z", "2027-01-12T23:00:00Z", 4), now).label, "4 Direct Trains Today");
    assert.equal(tripFewTrains(trip("2027-01-18T21:00:00Z", "2027-01-18T23:00:00Z", 4), now).label, "4 Direct Trains Mon, Jan 18");
  });

  it("says nothing of a trip already over or an older response", () => {
    assert.equal(tripFewTrains(trip("2027-01-12T12:00:00Z", "2027-01-12T14:00:00Z"), now), null);
    assert.equal(tripFewTrains({ startsAt: "2027-01-13T21:00:00Z", endsAt: "2027-01-13T23:00:00Z" }, now), null);
    assert.equal(tripFewTrains(null, now), null);
  });
});
