import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { formatFirstAffectedTrip, formatNextTrip } from "../src/app/commute-next-trip.ts";

// Mon Nov 30 2026, 10:00 AM in Toronto.
const now = Date.parse("2026-11-30T15:00:00Z");
const trip = (startsAt, endsAt, extra = {}) => ({ startsAt, endsAt, allDay: false, impactIds: [], ...extra });

describe("My Commutes next trip", () => {
  // A trip's times, held on one line (no-break spaces, a word joiner after the dash).
  const held = (times) => times.replace(/ /g, "\u00a0").replace("–", "–\u2060");

  it("names the day relative to today in Toronto and the trip's window, dropping minutes on the hour", () => {
    assert.deepEqual(formatNextTrip(trip("2026-11-30T20:00:00Z", "2026-12-01T00:00:00Z"), now), { underway: false, when: `Today ${held("3–7 PM")}` });
    assert.deepEqual(formatNextTrip(trip("2026-12-01T11:30:00Z", "2026-12-01T14:30:00Z"), now), { underway: false, when: `Tomorrow ${held("6:30–9:30 AM")}` });
    assert.deepEqual(formatNextTrip(trip("2026-12-04T11:30:00Z", "2026-12-04T14:30:00Z"), now), { underway: false, when: `Fri ${held("6:30–9:30 AM")}` });
    assert.deepEqual(formatNextTrip(trip("2026-12-07T11:30:00Z", "2026-12-07T14:30:00Z"), now), { underway: false, when: `Mon, Dec 7 · ${held("6:30–9:30 AM")}` });
    // Late evening UTC is still the same Toronto day; a window past midnight names both periods.
    assert.deepEqual(formatNextTrip(trip("2026-12-01T03:00:00Z", "2026-12-01T06:00:00Z"), now), { underway: false, when: `Today ${held("10 PM–1 AM")}` });
  });

  it("gives a trip under way its whole window", () => {
    assert.deepEqual(formatNextTrip(trip("2026-11-30T14:30:00Z", "2026-11-30T16:30:00Z"), now), { underway: true, when: held("9:30–11:30 AM") });
  });

  it("keeps a trip under way until a rider who set off at the end of it would be there", () => {
    const morning = trip("2026-11-30T11:30:00Z", "2026-11-30T14:30:00Z", { lastArrivalAt: "2026-11-30T15:07:00Z" });
    assert.deepEqual(formatNextTrip(morning, now), { underway: true, when: held("6:30–9:30 AM") });
    assert.equal(formatNextTrip(morning, now + 7 * 60_000), null);
  });

  it("names no trip for whole-day trip times, a trip already over, or none sent", () => {
    assert.equal(formatNextTrip(trip("2026-11-30T05:00:00Z", "2026-12-01T05:00:00Z", { allDay: true }), now), null);
    assert.equal(formatNextTrip(trip("2026-11-30T11:30:00Z", "2026-11-30T14:30:00Z"), now), null);
    assert.equal(formatNextTrip(null, now), null);
    assert.equal(formatNextTrip(undefined, now), null);
  });
});

describe("My Commutes first trip affected by upcoming planned work", () => {
  const affected = (startsAt, endsAt, allDay = false) => ({ impactId: "p", startsAt, endsAt, allDay });
  const text = (trip, at = now) => {
    const { standing, when } = formatFirstAffectedTrip(trip, at);
    return [standing.replace(/\u00a0/g, " "), when];
  };

  it("names which trip it is and how soon", () => {
    assert.deepEqual(text(affected("2026-11-30T20:00:00Z", "2026-12-01T00:00:00Z")), ["Affects Your Trip", "Today"]);
    assert.deepEqual(text(affected("2026-12-01T11:30:00Z", "2026-12-01T14:30:00Z")), ["Affects Your Trip on Tue, Dec 1", "Tomorrow"]);
    assert.deepEqual(text(affected("2026-12-04T11:30:00Z", "2026-12-04T14:30:00Z")), ["Affects Your Trip on Fri, Dec 4", "In 4 Days"]);
    // The weekday and the date, however far off.
    assert.deepEqual(text(affected("2026-12-07T11:30:00Z", "2026-12-07T14:30:00Z")), ["Affects Your Trip on Mon, Dec 7", "In 7 Days"]);
    assert.equal(formatFirstAffectedTrip(affected("2026-12-04T11:30:00Z", "2026-12-04T14:30:00Z"), now).days, 4);
    // The tab's chip: the weekday and date, never split.
    assert.equal(formatFirstAffectedTrip(affected("2026-12-04T11:30:00Z", "2026-12-04T14:30:00Z"), now).day, "Fri,\u00a0Dec\u00a04");
  });

  it("calls a trip under way this trip", () => {
    assert.deepEqual(text(affected("2026-11-30T14:30:00Z", "2026-11-30T16:30:00Z")), ["Affects This Trip", null]);
  });

  it("says trips for trip times covering whole days, today's included", () => {
    assert.deepEqual(text(affected("2026-11-30T05:00:00Z", "2026-12-01T05:00:00Z", true)), ["Affects Your Trips", "Today"]);
    assert.deepEqual(text(affected("2026-12-05T05:00:00Z", "2026-12-06T05:00:00Z", true)), ["Affects Your Trips on Sat, Dec 5", "In 5 Days"]);
  });

  it("calls a trip the next Toronto day Tomorrow, however few hours off", () => {
    // Mon 11 PM, and the trip at 6:30 AM Tuesday.
    const lateMonday = Date.parse("2026-12-01T04:00:00Z");
    assert.deepEqual(text(affected("2026-12-01T11:30:00Z", "2026-12-01T14:30:00Z"), lateMonday), ["Affects Your Trip on Tue, Dec 1", "Tomorrow"]);
  });

  it("names none for a trip already over or none sent", () => {
    assert.equal(formatFirstAffectedTrip(affected("2026-11-30T11:30:00Z", "2026-11-30T14:30:00Z"), now), null);
    assert.equal(formatFirstAffectedTrip(undefined, now), null);
  });
});
