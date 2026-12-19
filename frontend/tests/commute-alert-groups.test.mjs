import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { commuteAlertGroups, commuteAlertRowPlace, commuteAlertTarget, matchedImpactTitle } from "../src/app/commute-alert-groups.ts";
import { impactCommutes } from "../src/app/commute-data.ts";
import { commuteLegStatus } from "../src/app/commute-leg-status.ts";
import { commuteTagLabel } from "../src/app/upcoming-advisory-preview.ts";

// Wed Dec 2 2026, 1:40 PM in Toronto; the trip home is 3 to 7 PM.
const now = Date.parse("2026-12-02T18:40:00Z");
const tripHome = { startsAt: "2026-12-02T20:00:00Z", endsAt: "2026-12-03T00:00:00Z", allDay: false, impactIds: [] };
const duringTrip = now + 2 * 60 * 60_000;
const alert = (id, overrides = {}) => ({ id, kind: "suspension", status: "current", startedAt: "2026-12-02T18:25:00Z", tripReach: "now", ...overrides });
const planned = (id, overrides = {}) => ({ id, kind: "planned-closure", status: "planned", ...overrides });
const zone = (id) => alert(id, { kind: "reduced-speed-zone", tripReach: "trip" });
const first = (impactId, day) => ({ impactId, startsAt: `2026-12-${day}T20:00:00Z`, endsAt: `2026-12-${day}T23:00:00Z`, allDay: false });
const leg = (matchedImpacts, overrides = {}) => ({ impact: { status: "affected", matchedImpacts }, nextTrip: tripHome, ...overrides });
const plain = (text) => text.replace(/\u00a0/g, " ");
const boxes = (value, at = now) => commuteAlertGroups(value, at).groups
  .map(({ tone, standing, when, shown, moreLabel }) => [tone, plain(standing), when, shown.map((row) => row.title), moreLabel]);

describe("My Commutes alert boxes", () => {
  it("heads what is in effect for the trip with that, and how many", () => {
    const impacts = [zone("r1"), zone("r2"), alert("s1", { tripReach: "trip" }), zone("r3")];
    // The suspension leads; the slow zones fold under it.
    assert.deepEqual(boxes(leg(impacts), duringTrip), [
      ["danger", "Affecting This Trip", "4 Alerts", ["Suspended"], "3 Reduced Speed Zones"],
    ]);
    // Before the trip, it is the next one; whole-day trip times have no one trip.
    assert.equal(boxes(leg(impacts))[0][1], "Affecting Your Next Trip");
    assert.equal(boxes(leg(impacts, { nextTrip: { ...tripHome, allDay: true } }))[0][1], "Affecting Your Trips");
    assert.equal(boxes(leg(impacts, { nextTrip: null }))[0][1], "Affecting Your Trips");
  });

  it("is red only when service is blocked, and shows up to two rows", () => {
    const delay = (id) => alert(id, { kind: "delay", tripReach: "trip" });
    assert.deepEqual(boxes(leg([delay("d1")]), duringTrip), [["warning", "Affecting This Trip", null, ["Delays"], ""]]);
    assert.deepEqual(boxes(leg([delay("d1"), zone("r1")]), duringTrip)[0].slice(3), [["Delays", "Reduced Speed Zone"], ""]);
    assert.deepEqual(boxes(leg([zone("r1"), zone("r2"), zone("r3")]), duringTrip)[0].slice(3), [
      ["Reduced Speed Zone", "Reduced Speed Zone"], "1 More Reduced Speed Zone",
    ]);
    assert.deepEqual(boxes(leg([delay("d1"), delay("d2"), delay("d3"), zone("r1")]), duringTrip)[0].slice(3), [
      ["Delays", "Delays"], "2 More Alerts",
    ]);
    assert.equal(boxes(leg([delay("d1"), alert("l1", { kind: "delay", serviceEffect: "limited-service", tripReach: "trip" })]), duringTrip)[0][0], "danger");
    // A response from before tripReach counts what is in effect, as it did.
    assert.equal(boxes(leg([alert("s1", { tripReach: undefined })]), duringTrip)[0][1], "Affecting This Trip");
  });

  it("says a trip may be affected, and how soon it is or that the alert has outlasted most", () => {
    assert.deepEqual(boxes(leg([alert("s1", { tripReach: "soon" })])), [
      ["maybe", "May Affect Your Trip", "Trip in 1 hr 20 min", ["Suspended Now"], ""],
    ]);
    assert.deepEqual(
      boxes(leg([alert("s1", { tripReach: "soon" })], { nextTrip: { ...tripHome, allDay: true } }))[0].slice(1, 3),
      ["May Affect Your Trips", "Trips Start in 1 hr 20 min"],
    );
    // A trip that has started since the last read counts down to nothing.
    assert.equal(boxes(leg([alert("s1", { tripReach: "soon" })]), duringTrip)[0][2], null);
    const [lasting] = commuteAlertGroups(leg([alert("s1", { tripReach: "lasting" })]), now).groups;
    assert.deepEqual([lasting.standing, lasting.when, lasting.shown[0].note], ["May Affect Your Next Trip", null, "On Longer Than Usual"]);
  });

  it("says an alert naming no place may affect the trip, never that it blocks or slows it", () => {
    // A GO/UP closure or delay reading "Exact location not given" is on the route's line, not known to be on its stretch.
    const unplaced = (id, overrides = {}) => alert(id, { tripReach: "trip", locationUnknown: true, ...overrides });
    assert.deepEqual(boxes(leg([unplaced("s1")]), duringTrip), [["maybe", "May Affect Your Trip", null, ["Suspended Now"], ""]]);
    assert.deepEqual(boxes(leg([unplaced("d1", { kind: "delay" })]))[0].slice(0, 3), ["maybe", "May Affect Your Trip", "Trip in 1 hr 20 min"]);
    const status = (impacts) => commuteLegStatus({ id: "outbound", toStationName: "Union", path: { status: "available" }, ...leg(impacts) });
    assert.deepEqual([status([unplaced("s1")]).tone, status([unplaced("s1")]).label], ["maybe", "May Be Affected"]);
    // A placed suspension still blocks the trip beside it.
    assert.equal(status([unplaced("d1", { kind: "delay" }), alert("s2", { tripReach: "trip" })]).tone, "danger");
    // With no trip near, it is on now outside the trip times, as any alert is.
    assert.deepEqual(boxes(leg([unplaced("s1", { tripReach: "now" })]))[0].slice(0, 2), ["quiet", "Outside Your Trip Times"]);
    assert.equal(impactCommutes([{ id: "c1", label: "Home", outboundLeg: { ...leg([unplaced("s1")]), id: "outbound" } }]).get("s1")?.[0]?.mayAffect, true);
  });

  it("puts what is on now with no trip near in its own grey box", () => {
    assert.deepEqual(boxes(leg([alert("d1", { kind: "delay" }), alert("s1")])), [
      ["quiet", "Outside Your Trip Times", null, ["Suspended Now", "Delays Now"], ""],
    ]);
  });

  it("gives planned work a red box per trip it first reaches, soonest first, and folds the later ones", () => {
    const work = leg([planned("b"), planned("a"), planned("c", { serviceEffect: "limited-service" }), planned("d"), planned("e")], {
      firstAffectedTrips: [first("a", "05"), first("b", "08"), first("c", "05"), first("d", "14"), first("e", "16")],
    });
    assert.deepEqual(boxes(work), [
      ["danger", "Affects Your Trip on Sat, Dec 5", "In 3 Days", ["Planned Closure", "Planned Limited Service"], ""],
      ["danger", "Affects Your Trip on Tue, Dec 8", "In 6 Days", ["Planned Closure"], ""],
    ]);
    assert.deepEqual(commuteAlertGroups(work, now).laterTrips.map((group) => plain(group.standing)), ["Affects Your Trip on Mon, Dec 14", "Affects Your Trip on Wed, Dec 16"]);
  });

  it("claims no trip for planned work that names none, or when the direction's impacts are unknown", () => {
    assert.deepEqual(boxes(leg([planned("a")])), [["danger", "Planned on Your Route", null, ["Planned Closure"], ""]]);
    const unknown = leg([planned("a")], { firstAffectedTrips: [first("a", "05")] });
    unknown.impact.status = "unavailable";
    assert.equal(boxes(unknown)[0][1], "Planned on Your Route");
  });

  it("shows work on now that is back for a later trip once, under that trip", () => {
    const { groups, folds } = commuteAlertGroups(leg([alert("n1", { kind: "planned-closure", tripReach: "later" })], {
      firstAffectedTrips: [first("n1", "04")],
    }), now);
    assert.deepEqual(groups.map((group) => [group.tone, plain(group.standing), group.shown.map((row) => [row.title, row.note])]), [
      ["danger", "Affects Your Trip on Fri, Dec 4", [["Planned Closure", "On Now, Over Before Your Next Trip"]]],
    ]);
    assert.deepEqual(folds, []);
  });

  it("folds what misses the trips, and what the route's filters turn off, into a line each", () => {
    const { groups, folds } = commuteAlertGroups(leg([
      planned("o1", { outsideTripTimes: true }), planned("o2", { outsideTripTimes: true }), alert("i1", { ignoredByRule: true, tripReach: "trip" }),
    ]), now);
    assert.deepEqual(groups, []);
    assert.deepEqual(folds.map((fold) => [fold.label, fold.shortLabel, fold.rows.length]), [
      ["2 Upcoming Outside Your Trip Times", "2 Outside Trip Times", 2],
      ["1 Ignored by Route Filters", "1 Ignored by Route Filters", 1],
    ]);
  });

  it("keeps every match in exactly one place", () => {
    const impacts = [
      alert("trip", { tripReach: "trip" }), zone("zone"), alert("soon", { tripReach: "soon" }), alert("lasting", { tripReach: "lasting" }),
      alert("now"), alert("later", { tripReach: "later" }), alert("over", { outsideTripTimes: true }), planned("dated"), planned("undated"),
      planned("d2"), planned("d3"), planned("outside", { outsideTripTimes: true }), planned("ignored", { ignoredByRule: true }),
    ];
    const { groups, laterTrips, folds } = commuteAlertGroups(leg(impacts, {
      firstAffectedTrips: [first("later", "04"), first("dated", "05"), first("d2", "07"), first("d3", "08")],
    }), now);
    const listed = [...groups, ...laterTrips].flatMap((group) => [...group.shown, ...group.more]).concat(folds.flatMap((fold) => fold.rows));
    assert.deepEqual(listed.map((row) => row.impact.id).sort(), impacts.map((impact) => impact.id).sort());
  });
});

describe("alert cards on a saved commute", () => {
  it("say whether the alert affects it, may, or misses its trips", () => {
    const commute = (outbound, back) => ({
      id: "work", label: "Work", watchReturnTrip: true,
      outboundLeg: { id: "outbound", impact: { matchedImpacts: [alert("s1", { tripReach: outbound })] } },
      returnLeg: { id: "return", impact: { matchedImpacts: [alert("s1", { tripReach: back })] } },
    });
    const label = (outbound, back) => commuteTagLabel(impactCommutes([commute(outbound, back)]).get("s1"));
    assert.equal(label("now", "trip"), "Affects Work Commute");
    assert.equal(label("now", "soon"), "May Affect Work Commute");
    assert.equal(label("now", "now"), "On Work Commute, Outside Trip Times");
  });
});

describe("an alert card's link to a saved commute", () => {
  it("finds the alert's row, with the folds that hide it", () => {
    const zones = leg([alert("s1", { tripReach: "trip" }), zone("r1"), zone("r2")]);
    assert.deepEqual(commuteAlertRowPlace(zones, "s1", duringTrip), { folds: [], missesTrips: false });
    // The suspension leads; both slow zones fold under it.
    assert.deepEqual(commuteAlertRowPlace(zones, "r2", duringTrip), { folds: ["now"], missesTrips: false });
    assert.deepEqual(commuteAlertRowPlace(leg([alert("d1", { kind: "delay" })]), "d1", now), { folds: [], missesTrips: true });
    assert.equal(commuteAlertRowPlace(zones, "elsewhere", duringTrip), null);

    const work = leg(["a", "b", "c", "d", "e"].map((id) => planned(id)), {
      firstAffectedTrips: [first("a", "05"), first("b", "08"), first("c", "14"), first("d", "14"), first("e", "14")],
    });
    assert.deepEqual(commuteAlertRowPlace(work, "c", now), { folds: ["later-trips"], missesTrips: false });
    const laterBox = commuteAlertGroups(work, now).laterTrips[0];
    assert.deepEqual(commuteAlertRowPlace(work, "e", now), { folds: ["later-trips", laterBox.key], missesTrips: false });
    // Planned work outside the trip times folds into one line.
    assert.deepEqual(commuteAlertRowPlace(leg([planned("x", { outsideTripTimes: true })]), "x", now), { folds: ["outside"], missesTrips: true });
  });

  it("shows it in the direction where it meets the trips, the one on screen when both do", () => {
    const outbound = (impacts) => ({ id: "outbound", ...leg(impacts) });
    const back = (impacts) => ({ id: "return", ...leg(impacts) });
    const meets = [alert("s1", { tripReach: "soon" })];
    const misses = [alert("s1")];
    assert.deepEqual(commuteAlertTarget([outbound(misses), back(meets)], "s1", "outbound", now), { legId: "return", folds: [] });
    assert.deepEqual(commuteAlertTarget([outbound(meets), back(meets)], "s1", "return", now), { legId: "return", folds: [] });
    assert.deepEqual(commuteAlertTarget([outbound(misses), back([])], "s1", "return", now), { legId: "outbound", folds: [] });
    assert.equal(commuteAlertTarget([outbound([]), back([])], "s1", "outbound", now), null);
  });

  it("labels residual delays distinctly on commute alerts", () => {
    const residual = alert("r1", { kind: "delay", serviceEffect: "residual-delays", tripReach: "trip" });
    assert.equal(matchedImpactTitle(residual), "Residual Delays");
    const groups = commuteAlertGroups(leg([residual]), duringTrip);
    assert.equal(groups.groups[0].shown[0].title, "Residual Delays");
    const liveOutside = commuteAlertGroups(leg([{ ...residual, tripReach: "soon" }]), now);
    assert.equal(liveOutside.groups[0].shown[0].title, "Residual Delays Now");
  });
});
