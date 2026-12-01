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

  it("names no trip for whole-day trip times, a trip already over, or none sent", () => {
    assert.equal(formatNextTrip(trip("2026-11-30T05:00:00Z", "2026-12-01T05:00:00Z", { allDay: true }), now), null);
    assert.equal(formatNextTrip(trip("2026-11-30T11:30:00Z", "2026-11-30T14:30:00Z"), now), null);
    assert.equal(formatNextTrip(null, now), null);
    assert.equal(formatNextTrip(undefined, now), null);
  });
});

describe("My Commutes first trip affected by upcoming planned work", () => {
  const affected = (startsAt, endsAt, allDay = false) => ({ impactId: "p", startsAt, endsAt, allDay });
  const first = (when) => ({ label: "First Trip Affected", when });
  // A trip's times, held on one line (no-break spaces, a word joiner after the dash).
  const held = (times) => times.replace(/ /g, "\u00a0").replace("–", "–\u2060");
  // The row's label and value.
  const row = (trip, at) => {
    const text = formatFirstAffectedTrip(trip, at);
    return text && { label: text.label, when: text.when };
  };
  // The notice's countdown and sentence.
  const notice = (trip, at) => {
    const text = formatFirstAffectedTrip(trip, at);
    return text && { countdown: text.countdown, headline: text.headline };
  };

  it("names the trip's day as the next trip does, its window, and how many days off it is from two days out", () => {
    assert.deepEqual(row(affected("2026-11-30T20:00:00Z", "2026-12-01T00:00:00Z"), now), first(`Today ${held("3–7 PM")}`));
    assert.deepEqual(row(affected("2026-12-01T11:30:00Z", "2026-12-01T14:30:00Z"), now), first(`Tomorrow ${held("6:30–9:30 AM")}`));
    assert.deepEqual(row(affected("2026-12-04T11:30:00Z", "2026-12-04T14:30:00Z"), now), first(`Fri ${held("6:30–9:30 AM")} · In 4 Days`));
    assert.deepEqual(
      row(affected("2026-12-14T11:30:00Z", "2026-12-14T14:30:00Z"), now),
      first(`Mon, Dec 14 · ${held("6:30–9:30 AM")} · In 14 Days`),
    );
  });

  it("calls a trip under way the current trip", () => {
    assert.deepEqual(row(affected("2026-11-30T14:30:00Z", "2026-11-30T16:30:00Z"), now), first("Current Trip"));
  });

  it("names the day alone for trip times covering whole days", () => {
    const day = (when) => ({ label: "First Day Affected", when });
    assert.deepEqual(row(affected("2026-11-30T05:00:00Z", "2026-12-01T05:00:00Z", true), now), day("Today"));
    assert.deepEqual(row(affected("2026-12-01T05:00:00Z", "2026-12-02T05:00:00Z", true), now), day("Tomorrow"));
    assert.deepEqual(row(affected("2026-12-05T05:00:00Z", "2026-12-06T05:00:00Z", true), now), day("Sat, Dec 5 · In 5 Days"));
  });

  it("tells the notice how soon, and which of the rider's trips, in a sentence", () => {
    assert.deepEqual(notice(affected("2026-11-30T20:00:00Z", "2026-12-01T00:00:00Z"), now),
      { countdown: "Today", headline: `Your ${held("3–7 PM")} trip today will be affected` });
    assert.deepEqual(notice(affected("2026-12-01T11:30:00Z", "2026-12-01T14:30:00Z"), now),
      { countdown: "Tomorrow", headline: `Your ${held("6:30–9:30 AM")} trip tomorrow will be affected` });
    assert.deepEqual(notice(affected("2026-12-04T11:30:00Z", "2026-12-04T14:30:00Z"), now),
      { countdown: "in 4 Days", headline: `Your Fri ${held("6:30–9:30 AM")} trip will be affected` });
    assert.deepEqual(notice(affected("2026-12-14T11:30:00Z", "2026-12-14T14:30:00Z"), now),
      { countdown: "in 14 Days", headline: `Your ${held("6:30–9:30 AM")} trip on Mon, Dec 14 will be affected` });
    assert.deepEqual(notice(affected("2026-11-30T14:30:00Z", "2026-11-30T16:30:00Z"), now),
      { countdown: "During This Trip", headline: "Your trip under way will be affected" });
    assert.deepEqual(notice(affected("2026-12-05T05:00:00Z", "2026-12-06T05:00:00Z", true), now),
      { countdown: "in 5 Days", headline: "Your trips on Sat, Dec 5 will be affected" });
    assert.equal(formatFirstAffectedTrip(affected("2026-12-04T11:30:00Z", "2026-12-04T14:30:00Z"), now).days, 4);
  });

  it("names a window across noon or midnight with each end's AM or PM", () => {
    // 11 AM to 1 PM, and 10 PM to 2 AM the next morning.
    assert.deepEqual(row(affected("2026-12-04T16:00:00Z", "2026-12-04T18:00:00Z"), now), first(`Fri ${held("11 AM–1 PM")} · In 4 Days`));
    assert.deepEqual(row(affected("2026-12-05T03:00:00Z", "2026-12-05T07:00:00Z"), now), first(`Fri ${held("10 PM–2 AM")} · In 4 Days`));
  });

  it("calls a trip the next Toronto day Tomorrow, however few hours off", () => {
    // Mon 11 PM, and the trip at 6:30 AM Tuesday.
    const lateMonday = Date.parse("2026-12-01T04:00:00Z");
    assert.equal(formatFirstAffectedTrip(affected("2026-12-01T11:30:00Z", "2026-12-01T14:30:00Z"), lateMonday).countdown, "Tomorrow");
  });

  it("names none for a trip already over or none sent", () => {
    assert.equal(formatFirstAffectedTrip(affected("2026-11-30T11:30:00Z", "2026-11-30T14:30:00Z"), now), null);
    assert.equal(formatFirstAffectedTrip(undefined, now), null);
  });
});
