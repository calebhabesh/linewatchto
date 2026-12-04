import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  plannedHistoryStatusLabel,
  plannedProgressFromClosure,
  plannedProgressFromHistory,
} from "../src/app/planned-advisory-progress.ts";

const fourNightWindows = [
  { startsAt: "2026-11-30T00:00:00-05:00", endsAt: "2026-12-01T00:00:00-05:00", dateOnly: true, serviceEffect: "suspension" },
  { startsAt: "2026-12-01T23:59:00-05:00", endsAt: "2026-12-02T06:00:00-05:00", serviceEffect: "suspension" },
  { startsAt: "2026-12-02T23:59:00-05:00", endsAt: "2026-12-03T06:00:00-05:00", serviceEffect: "suspension" },
  { startsAt: "2026-12-03T23:59:00-05:00", endsAt: "2026-12-04T06:00:00-05:00", serviceEffect: "suspension" },
];

describe("planned advisory progress", () => {
  it("shows mid-series TTC nightly progress between windows on Alert History and cards", () => {
    const now = Date.parse("2026-12-03T20:35:00-05:00");
    const incident = {
      status: "active",
      eventType: "planned-closure",
      plannedAdvisory: true,
      closures: [
        { alertId: "n3", eventType: "suspension", startedAt: "2026-12-02T23:59:00-05:00", endedAt: "2026-12-03T03:11:00-05:00", durationMinutes: 192 },
        { alertId: "n2", eventType: "suspension", startedAt: "2026-12-01T23:59:00-05:00", endedAt: "2026-12-02T01:58:00-05:00", durationMinutes: 119 },
      ],
      plannedSchedule: {
        windowPrecision: "exact",
        nightly: true,
        serviceEffect: "suspension",
        windowDates: "Mon, Nov 30 – Thu, Dec 3",
        windowHours: "11:59 PM – 6:00 AM",
        lastWindowEnd: "2026-12-04T06:00:00-05:00",
        windows: fourNightWindows,
      },
    };

    assert.equal(plannedHistoryStatusLabel(incident, "updated", now), "In Progress");
    const view = plannedProgressFromHistory(incident, now);
    assert.equal(view.kind, "stepper");
    assert.equal(view.tone, "planned");
    assert.equal(view.headline, "3 of 4 Nights");
    assert.match(view.sublabel, /Final Night Tonight · 11:59\sPM/);
    assert.deepEqual(view.steps.map((s) => s.state), ["past", "completed", "completed", "next"]);
    assert.deepEqual(view.steps.map((s) => s.shortLabel), ["Mon", "Tue", "Wed", "Thu"]);
    assert.match(view.footer, /Regular Service Resumes/);
    assert.equal(view.liveClock, false);

    // Overnight 3:30 AM TTC Live Alerts cutoff says "Final Window Ends", not "Regular Service Resumes".
    const overnightEnd = plannedProgressFromHistory({
      ...incident,
      plannedSchedule: {
        ...incident.plannedSchedule,
        lastWindowEnd: "2026-12-04T03:30:00-05:00",
      },
    }, now);
    assert.match(overnightEnd.footer, /^Final Window Ends Fri,\sDec\s4\s·\s3:30\sAM$/);
  });

  it("shows stepper plus live bar when an exact night in a series is actively running", () => {
    const now = Date.parse("2026-12-03T01:30:00-05:00");
    const closure = {
      activeNow: true,
      timingStatus: "active-now",
      nightly: true,
      serviceEffect: "suspension",
      windowDates: "Mon, Nov 30 – Thu, Dec 3",
      windowHours: "11:59 PM – 6:00 AM",
      lastWindowEnd: "2026-12-04T06:00:00-05:00",
      scheduledWindows: fourNightWindows,
    };

    const view = plannedProgressFromClosure(closure, now);
    assert.equal(view.kind, "stepper");
    assert.equal(view.tone, "closure");
    assert.equal(view.headline, "Night 3 of 4 · In Effect");
    assert.match(view.sublabel, /1 Night Left After/);
    assert.deepEqual(view.steps.map((s) => s.state), ["completed", "completed", "active", "upcoming"]);
    assert.ok(view.activeBar);
    assert.equal(view.activeBar.overdue, false);
    assert.ok(view.activeBar.percent > 20 && view.activeBar.percent < 30);
    assert.equal(view.liveClock, true);
  });

  it("uses limited-service tone and wording without implying full shutdown", () => {
    const now = Date.parse("2026-12-03T01:30:00-05:00");
    const closure = {
      activeNow: true,
      timingStatus: "active-now",
      nightly: true,
      serviceEffect: "limited-service",
      windowDates: "Wed, Dec 2 – Thu, Dec 3",
      lastWindowEnd: "2026-12-04T06:00:00-05:00",
      scheduledWindows: [
        { startsAt: "2026-12-02T23:59:00-05:00", endsAt: "2026-12-03T06:00:00-05:00", serviceEffect: "limited-service" },
        { startsAt: "2026-12-03T23:59:00-05:00", endsAt: "2026-12-04T06:00:00-05:00", serviceEffect: "limited-service" },
      ],
    };

    const view = plannedProgressFromClosure(closure, now);
    assert.equal(view.tone, "limited-service");
    assert.equal(view.headline, "Night 1 of 2 · Limited Service");
    assert.doesNotMatch(view.headline, /Closure/i);
  });

  it("treats overnight alert removal before 6 AM as completed rather than still active", () => {
    // Scheduled 11:59 PM – 6:00 AM, TTC dropped live alert at 3:11 AM, viewed at 4:15 AM.
    const now = Date.parse("2026-12-03T04:15:00-05:00");
    const incident = {
      status: "active",
      eventType: "planned-closure",
      plannedAdvisory: true,
      closures: [
        { alertId: "n3", eventType: "suspension", startedAt: "2026-12-02T23:59:00-05:00", endedAt: "2026-12-03T03:11:00-05:00", durationMinutes: 192 },
      ],
      plannedSchedule: {
        windowPrecision: "exact",
        nightly: true,
        serviceEffect: "suspension",
        windowDates: "Wed, Dec 2 – Thu, Dec 3",
        lastWindowEnd: "2026-12-04T06:00:00-05:00",
        windows: [
          { startsAt: "2026-12-02T23:59:00-05:00", endsAt: "2026-12-03T06:00:00-05:00", serviceEffect: "suspension" },
          { startsAt: "2026-12-03T23:59:00-05:00", endsAt: "2026-12-04T06:00:00-05:00", serviceEffect: "suspension" },
        ],
      },
    };

    assert.equal(plannedHistoryStatusLabel(incident, "updated", now), "In Progress");
    const view = plannedProgressFromHistory(incident, now);
    assert.equal(view.tone, "planned");
    assert.deepEqual(view.steps.map((s) => s.state), ["completed", "next"]);
    assert.equal(view.activeBar ?? null, null);
  });

  it("renders a continuous bar for an active weekend closure and clamps when overrunning", () => {
    const closure = {
      activeNow: true,
      timingStatus: "active-now",
      nightly: false,
      serviceEffect: "suspension",
      windowDates: "Fri, Dec 4 – Sun, Dec 6",
      lastWindowEnd: "2026-12-07T06:00:00-05:00",
      scheduledWindows: [
        { startsAt: "2026-12-04T23:59:00-05:00", endsAt: "2026-12-07T06:00:00-05:00", serviceEffect: "suspension" },
      ],
    };

    // Upcoming weekend closure on card omits a 0% bar.
    assert.equal(
      plannedProgressFromClosure({ ...closure, activeNow: false, timingStatus: "upcoming" }, Date.parse("2026-12-03T20:35:00-05:00")),
      null,
    );

    // Saturday afternoon mid-closure.
    const active = plannedProgressFromClosure(closure, Date.parse("2026-12-05T14:00:00-05:00"));
    assert.equal(active.kind, "bar");
    assert.equal(active.tone, "closure");
    assert.equal(active.headline, "Closure In Progress");
    assert.equal(active.activeBar.overdue, false);
    assert.equal(active.activeBar.percent, 26);
    assert.match(active.activeBar.endLabel, /Regular Service Resumes/);

    // Overrunning Monday 6:25 AM while still active.
    const overdue = plannedProgressFromClosure(closure, Date.parse("2026-12-07T06:25:00-05:00"));
    assert.equal(overdue.kind, "bar");
    assert.equal(overdue.tone, "overdue");
    assert.equal(overdue.activeBar.overdue, true);
    assert.equal(overdue.activeBar.percent, 100);
    assert.equal(overdue.activeBar.statusText, "Past Scheduled End · Still Active");
  });

  it("surfaces ENDED EARLY nights distinctly while keeping remaining nights upcoming", () => {
    const now = Date.parse("2026-12-02T15:00:00-05:00");
    const closure = {
      activeNow: false,
      timingStatus: "upcoming",
      nightly: true,
      serviceEffect: "suspension",
      lastWindowEnd: "2026-12-04T06:00:00-05:00",
      scheduledWindows: [
        { startsAt: "2026-12-01T23:59:00-05:00", endsAt: "2026-12-02T06:00:00-05:00", endedEarly: true, serviceEffect: "suspension" },
        { startsAt: "2026-12-02T23:59:00-05:00", endsAt: "2026-12-03T06:00:00-05:00", serviceEffect: "suspension" },
        { startsAt: "2026-12-03T23:59:00-05:00", endsAt: "2026-12-04T06:00:00-05:00", serviceEffect: "suspension" },
      ],
    };

    const view = plannedProgressFromClosure(closure, now);
    assert.equal(view.kind, "stepper");
    assert.deepEqual(view.steps.map((s) => s.state), ["ended-early", "next", "upcoming"]);
    assert.match(view.footer, /1 Night Ended Early/);
  });

  it("uses day-level steppers for GO/UP service-days and respects timed ends and back-to-back closures", () => {
    const weekend = {
      windowPrecision: "service-days",
      activeNow: true,
      timingStatus: "active-now",
      nightly: false,
      serviceEffect: "suspension",
      windowDates: "Sat, Oct 31 – Sun, Nov 1",
      lastWindowEnd: "2026-11-02T00:00:00-05:00",
      scheduledWindows: [
        // Spans real 2026 Toronto DST fall-back night (Sat Oct 31 EDT to Mon Nov 2 EST).
        { startsAt: "2026-10-31T00:00:00-04:00", endsAt: "2026-11-02T00:00:00-05:00", serviceEffect: "suspension" },
      ],
    };

    const sat = plannedProgressFromClosure(weekend, Date.parse("2026-10-31T14:00:00-04:00"));
    assert.equal(sat.kind, "stepper");
    assert.equal(sat.tone, "closure");
    assert.equal(sat.headline, "Day 1 of 2 · In Effect");
    assert.deepEqual(sat.steps.map((s) => s.shortLabel), ["Sat", "Sun"]);
    assert.deepEqual(sat.steps.map((s) => s.state), ["active", "upcoming"]);
    assert.equal(sat.activeBar ?? null, null);
    assert.equal(sat.liveClock, false);
    assert.match(sat.footer, /Regular Service Resumes Mon/);

    // Explicit end time on final day says "Service Resumes" (never "Regular Service Resumes").
    const timed = {
      ...weekend,
      lastWindowEnd: "2026-11-01T12:00:00-05:00",
      scheduledWindows: [
        { startsAt: "2026-10-31T00:00:00-04:00", endsAt: "2026-11-01T12:00:00-05:00", serviceEffect: "suspension" },
      ],
    };
    const sun = plannedProgressFromClosure(timed, Date.parse("2026-11-01T09:00:00-05:00"));
    assert.equal(sun.headline, "Day 2 of 2 · Final Day");
    assert.match(sun.sublabel, /Until 12:00\sPM/);
    assert.match(sun.footer, /^Service Resumes /);
    assert.doesNotMatch(sun.footer, /Regular Service/);

    // Overrunning past an explicit stated end time flags overdue.
    const pastTimed = plannedProgressFromClosure(timed, Date.parse("2026-11-01T13:30:00-05:00"));
    assert.equal(pastTimed.tone, "overdue");
    assert.equal(pastTimed.headline, "Past Scheduled End · Still Active");

    // Back-to-back closure on line (lastWindowEnd null) withholds resumption footer.
    const followed = plannedProgressFromClosure({ ...weekend, lastWindowEnd: null }, Date.parse("2026-11-01T14:00:00-05:00"));
    assert.equal(followed.footer, null);
  });

  it("suppresses progress for source-period, unknown schedules, offline snapshots, upcoming, and ended history", () => {
    const now = Date.parse("2026-12-05T14:00:00-05:00");
    assert.equal(
      plannedProgressFromClosure({
        windowPrecision: "source-period",
        activeNow: true,
        timingStatus: "active-now",
        scheduledWindows: [{ startsAt: "2026-12-05T00:00:00-05:00", endsAt: "2026-12-06T00:00:00-05:00" }],
      }, now),
      null,
    );
    assert.equal(
      plannedProgressFromClosure({
        activeNow: false,
        timingStatus: "unknown",
        scheduledWindows: [],
      }, now),
      null,
    );
    assert.equal(
      plannedProgressFromClosure({
        activeNow: true,
        timingStatus: "active-now",
        scheduledWindows: [{ startsAt: "2026-12-04T23:59:00-05:00", endsAt: "2026-12-07T06:00:00-05:00" }],
      }, now, { offline: true }),
      null,
    );

    // Completed advisories in Alert History omit redundant summary containers.
    const endedIncident = {
      status: "cleared",
      eventType: "planned-closure",
      plannedAdvisory: true,
      clearedAt: "2026-12-04T06:00:00-05:00",
      closures: [
        { alertId: "n1", eventType: "suspension", startedAt: "2026-12-01T23:59:00-05:00", endedAt: "2026-12-02T03:00:00-05:00", durationMinutes: 181 },
        { alertId: "n2", eventType: "suspension", startedAt: "2026-12-02T23:59:00-05:00", endedAt: "2026-12-03T03:00:00-05:00", durationMinutes: 181 },
      ],
      plannedSchedule: {
        windowPrecision: "exact",
        nightly: true,
        serviceEffect: "suspension",
        windowDates: "Mon, Nov 30 – Thu, Dec 3",
        windows: fourNightWindows,
      },
    };
    assert.equal(plannedHistoryStatusLabel(endedIncident, "cleared", now), "Ended");
    assert.equal(plannedProgressFromHistory(endedIncident, now), null);

    // Ended GO/UP service-day closure and upcoming TTC/GO advisories also omit summary boxes.
    const endedGoIncident = {
      status: "cleared",
      eventType: "planned-closure",
      plannedAdvisory: true,
      clearedAt: "2026-12-01T12:05:00-05:00",
      closures: [],
      plannedSchedule: {
        windowPrecision: "service-days",
        nightly: false,
        serviceEffect: "suspension",
        windowDates: "Mon, Nov 30 – Tue, Dec 1",
        windows: [{ startsAt: "2026-11-30T00:00:00-05:00", endsAt: "2026-12-01T12:00:00-05:00", serviceEffect: "suspension" }],
      },
    };
    assert.equal(plannedProgressFromHistory(endedGoIncident, now), null);

    const upcomingIncident = {
      status: "active",
      eventType: "planned-closure",
      plannedAdvisory: true,
      closures: [],
      plannedSchedule: {
        windowPrecision: "exact",
        nightly: false,
        serviceEffect: "suspension",
        windowDates: "Sat, Dec 12 – Sun, Dec 13",
        lastWindowEnd: "2026-12-14T06:00:00-05:00",
        windows: [{ startsAt: "2026-12-12T00:00:00-05:00", endsAt: "2026-12-14T06:00:00-05:00", serviceEffect: "suspension" }],
      },
    };
    assert.equal(plannedHistoryStatusLabel(upcomingIncident, "opened", now), "Upcoming");
    assert.equal(plannedProgressFromHistory(upcomingIncident, now), null);

    const upcomingSeries = {
      ...upcomingIncident,
      plannedSchedule: {
        windowPrecision: "exact",
        nightly: true,
        serviceEffect: "suspension",
        windowDates: "Mon, Dec 7 – Thu, Dec 10",
        windows: [
          { startsAt: "2026-12-07T23:59:00-05:00", endsAt: "2026-12-08T06:00:00-05:00", serviceEffect: "suspension" },
          { startsAt: "2026-12-08T23:59:00-05:00", endsAt: "2026-12-09T06:00:00-05:00", serviceEffect: "suspension" },
        ],
      },
    };
    assert.equal(plannedHistoryStatusLabel(upcomingSeries, "opened", now), "Upcoming");
    assert.equal(plannedProgressFromHistory(upcomingSeries, now), null);
  });

  it("handles multi-week non-contiguous schedules with date bounds instead of colliding weekday labels", () => {
    const now = Date.parse("2026-12-03T15:00:00-05:00");
    const windows = [
      { startsAt: "2026-11-30T23:59:00-05:00", endsAt: "2026-12-01T06:00:00-05:00" },
      { startsAt: "2026-12-01T23:59:00-05:00", endsAt: "2026-12-02T06:00:00-05:00" },
      { startsAt: "2026-12-02T23:59:00-05:00", endsAt: "2026-12-03T06:00:00-05:00" },
      { startsAt: "2026-12-03T23:59:00-05:00", endsAt: "2026-12-04T06:00:00-05:00" },
      { startsAt: "2026-12-07T23:59:00-05:00", endsAt: "2026-12-08T06:00:00-05:00" },
      { startsAt: "2026-12-08T23:59:00-05:00", endsAt: "2026-12-09T06:00:00-05:00" },
      { startsAt: "2026-12-09T23:59:00-05:00", endsAt: "2026-12-10T06:00:00-05:00" },
      { startsAt: "2026-12-10T23:59:00-05:00", endsAt: "2026-12-11T06:00:00-05:00" },
    ];
    const view = plannedProgressFromClosure({
      activeNow: false,
      timingStatus: "upcoming",
      nightly: true,
      serviceEffect: "suspension",
      scheduledWindows: windows,
    }, now);

    assert.equal(view.kind, "stepper");
    assert.equal(view.headline, "3 of 8 Nights");
    assert.equal(view.steps.length, 8);
    assert.ok(view.rangeBounds);
    assert.match(view.steps[0].shortLabel, /Nov\s30/);
    assert.match(view.steps[4].shortLabel, /Dec\s7/);
  });
});
