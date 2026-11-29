import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { plannedAdvisorySchedule } from "../src/app/planned-advisory-schedule.ts";
import { currentServiceSummary, currentServiceIncidentPresentation, plannedClosureTiming } from "../src/app/current-service.ts";
import { plannedClosureWhen } from "../src/app/disruption-row-facts.ts";

const rows = (view) => view.rows.map(({ label, value }) => [label, value.replace(/\u00A0/g, " ")]);

// "Nov. 28-29: Service adjustments" on Lakeshore East: stored Sat 00:00 to Mon 00:00 Toronto time.
const weekend = {
  id: "regional-go-533119-le",
  lineId: "regional-le",
  lineNumber: "LE",
  title: "Nov. 28-29: Service adjustments",
  location: "Lakeshore East Line",
  serviceEffect: "suspension",
  windowPrecision: "service-days",
  nightly: false,
  windowCount: 1,
  windowDates: "Sat, Nov 28 – Sun, Nov 29",
  windowHours: "All Day",
  window: "Sat, Nov 28 – Sun, Nov 29 · All Day",
  activeWindowLabel: "Sat, Nov 28 – Sun, Nov 29 · All Day · Resumes Mon",
  lastWindowEnd: "2026-11-30T05:00:00Z",
  previewSegmentIds: [],
  shuttle: false,
  source: "Metrolinx Open API",
  description: "",
};
const inEffect = { ...weekend, activeNow: true, timingStatus: "active-now", activeWindowStart: "2026-11-28T05:00:00Z", activeWindowEnd: "2026-11-30T05:00:00Z" };
const upcoming = { ...weekend, activeNow: false, timingStatus: "upcoming", nextWindowStart: "2026-11-28T05:00:00Z", nextWindowEnd: "2026-11-30T05:00:00Z" };
const SATURDAY_AFTERNOON = Date.parse("2026-11-28T19:00:00Z");
const FRIDAY_AFTERNOON = Date.parse("2026-11-27T19:00:00Z");

describe("GO/UP planned work", () => {
  it("names the days of a service-day window and never its midnight bounds", () => {
    const view = plannedAdvisorySchedule(inEffect);
    assert.equal(view.heading, "Current Closure");
    assert.deepEqual(rows(view), [
      ["Closed", "All day, Sat, Nov 28 – Sun, Nov 29"],
      ["Regular Service Resumes", "Mon, Nov 30"],
    ]);
    assert.ok(!JSON.stringify(view).includes("12:00"));
  });

  it("does not say regular service resumes when another closure follows on the line", () => {
    const view = plannedAdvisorySchedule({ ...upcoming, lastWindowEnd: null });
    assert.equal(view.heading, "Next Closure");
    assert.deepEqual(view.rows.map((row) => row.label), ["Closed"]);
  });

  it("makes no schedule claims from Metrolinx's posted period", () => {
    const posted = { ...inEffect, windowPrecision: "source-period", windowDates: null, windowHours: null, activeWindowLabel: null, lastWindowEnd: null };
    assert.equal(plannedAdvisorySchedule(posted), null);
    assert.equal(plannedClosureTiming(posted, SATURDAY_AFTERNOON, true), undefined);
  });

  it("times a closure in effect by its last day and an upcoming one by its days", () => {
    assert.equal(plannedClosureTiming(inEffect, SATURDAY_AFTERNOON, true), "Through Tomorrow");
    assert.equal(plannedClosureTiming(inEffect, Date.parse("2026-11-29T19:00:00Z"), true), "Through Today");
    assert.equal(plannedClosureTiming(upcoming, FRIDAY_AFTERNOON, false), "All Day Tomorrow – Sun");
  });

  it("shows planned work in effect as a planned closure in Current Service, timed by its days", () => {
    const summary = currentServiceSummary({
      networkId: "regional",
      activeAlerts: [{ ...weekend, severity: "planned", affectedSegmentIds: [] }],
      delays: [], reducedSpeedZones: [], plannedClosures: [inEffect], lineStatuses: [],
      generatedAt: { live: true }, availability: "available",
    }, SATURDAY_AFTERNOON);
    assert.equal(summary.rows.length, 1);
    const row = summary.rows[0];
    assert.equal(row.condition, "Planned Closure in Effect");
    assert.equal(row.timing, "Through Tomorrow");
    assert.equal(currentServiceIncidentPresentation(row, SATURDAY_AFTERNOON).title, "Planned Closure · In Effect");
  });

  it("states the row facts by day", () => {
    assert.equal(plannedClosureWhen(inEffect).replace(/\u00A0/g, " "), "Through Sun, Nov 29");
    assert.equal(plannedClosureWhen(upcoming), "Sat, Nov 28 – Sun, Nov 29 · All Day");
  });

  // "Nov. 30-Dec. 1: Service adjustments ... On Monday, Nov. 30 until 12:00 on Dec. 1": trains return
  // at noon on Tuesday, and the notice adjusts the trains after that, so it is not "regular" service.
  const untilNoon = {
    ...weekend,
    windowDates: "Mon, Nov 30 – Tue, Dec 1",
    windowHours: "Until 12:00 PM",
    lastWindowEnd: "2026-12-01T17:00:00Z",
  };
  const untilNoonInEffect = { ...untilNoon, activeNow: true, timingStatus: "active-now", activeWindowStart: "2026-11-30T05:00:00Z", activeWindowEnd: "2026-12-01T17:00:00Z" };
  const untilNoonUpcoming = { ...untilNoon, activeNow: false, timingStatus: "upcoming", nextWindowStart: "2026-11-30T05:00:00Z", nextWindowEnd: "2026-12-01T17:00:00Z" };
  const plain = (value) => value.replace(/[\u00A0\u202F]/g, " ");

  it("names a stated end time instead of all day", () => {
    assert.deepEqual(rows(plannedAdvisorySchedule(untilNoonUpcoming)).map(([label, value]) => [label, plain(value)]), [
      ["Closed", "Mon, Nov 30 – Tue, Dec 1, until 12:00 PM"],
      ["Service Resumes", "Tue, Dec 1 · 12:00 PM"],
    ]);
    assert.equal(plain(plannedClosureTiming(untilNoonUpcoming, Date.parse("2026-11-29T19:00:00Z"), false)), "Tomorrow – Tue, until 12:00 PM");
    assert.equal(plannedClosureTiming(untilNoonInEffect, Date.parse("2026-12-01T14:00:00Z"), true), "Ends today at 12:00 PM (3h)");
    assert.equal(plain(plannedClosureWhen(untilNoonUpcoming)), "Mon, Nov 30 – Tue, Dec 1 · Until 12:00 PM");
    assert.equal(plain(plannedClosureWhen(untilNoonInEffect)), "Until Tue, Dec 1 · 12:00 PM");
    // A whole-day window is unchanged.
    assert.equal(rows(plannedAdvisorySchedule(inEffect))[0][1], "All day, Sat, Nov 28 – Sun, Nov 29");
  });
});
