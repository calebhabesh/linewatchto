import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { formatNextTrip } from "../src/app/commute-next-trip.ts";

// Mon Nov 30 2026, 10:00 AM in Toronto.
const now = Date.parse("2026-11-30T15:00:00Z");
const trip = (startsAt, endsAt, extra = {}) => ({ startsAt, endsAt, allDay: false, impactIds: [], ...extra });

describe("My Commutes next trip", () => {
  it("names the day relative to today in Toronto, dropping minutes on the hour", () => {
    assert.deepEqual(formatNextTrip(trip("2026-11-30T20:00:00Z", "2026-12-01T00:00:00Z"), now), { underway: false, when: "Today 3 PM" });
    assert.deepEqual(formatNextTrip(trip("2026-12-01T11:30:00Z", "2026-12-01T14:30:00Z"), now), { underway: false, when: "Tomorrow 6:30 AM" });
    assert.deepEqual(formatNextTrip(trip("2026-12-04T11:30:00Z", "2026-12-04T14:30:00Z"), now), { underway: false, when: "Fri 6:30 AM" });
    assert.deepEqual(formatNextTrip(trip("2026-12-07T11:30:00Z", "2026-12-07T14:30:00Z"), now), { underway: false, when: "Mon, Dec 7 · 6:30 AM" });
    // Late evening UTC is still the same Toronto day.
    assert.deepEqual(formatNextTrip(trip("2026-12-01T03:00:00Z", "2026-12-01T05:00:00Z"), now), { underway: false, when: "Today 10 PM" });
  });

  it("says when a trip under way ends", () => {
    assert.deepEqual(formatNextTrip(trip("2026-11-30T14:30:00Z", "2026-11-30T16:30:00Z"), now), { underway: true, when: "Until 11:30 AM" });
  });

  it("names no trip for whole-day trip times, a trip already over, or none sent", () => {
    assert.equal(formatNextTrip(trip("2026-11-30T05:00:00Z", "2026-12-01T05:00:00Z", { allDay: true }), now), null);
    assert.equal(formatNextTrip(trip("2026-11-30T11:30:00Z", "2026-11-30T14:30:00Z"), now), null);
    assert.equal(formatNextTrip(null, now), null);
    assert.equal(formatNextTrip(undefined, now), null);
  });
});
