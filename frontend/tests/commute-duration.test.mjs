import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  formatEstimateDuration,
  formatEstimateRange,
  formatExtraTimeRange,
  formatTravelTimeHeadline,
  reportedRouteCondition,
} from "../src/app/commute-duration.ts";

describe("saved commute duration formatting", () => {
  it("uses minutes for trips shorter than one hour", () => {
    assert.equal(formatEstimateDuration(59 * 60), "59 min");
  });

  it("uses hours and remaining minutes for longer trips", () => {
    assert.equal(formatEstimateDuration(60 * 60), "1 hr");
    assert.equal(formatEstimateDuration(63 * 60), "1 hr 3 min");
    assert.equal(formatEstimateDuration(125 * 60), "2 hr 5 min");
  });

  it("formats impacted travel-time ranges with human-readable endpoints", () => {
    assert.equal(formatEstimateRange(63 * 60, 71 * 60), "1 hr 3 min\u00a0–\u00a01 hr 11 min");
    assert.equal(formatEstimateRange(59 * 60, 63 * 60), "59 min\u00a0–\u00a01 hr 3 min");
  });

  it("keeps short extra-time ranges compact", () => {
    assert.equal(formatExtraTimeRange(4 * 60, 12 * 60), "+4\u00a0–\u00a012 min");
    assert.equal(formatExtraTimeRange(63 * 60, 71 * 60), "+1 hr 3 min\u00a0–\u00a01 hr 11 min");
  });

  it("handles unavailable and zero-duration estimates", () => {
    assert.equal(formatEstimateDuration(null), "Unavailable");
    assert.equal(formatEstimateRange(null, null), "Unavailable");
    assert.equal(formatExtraTimeRange(null, null), "+0 min");
  });

  it("leads affected commute summaries with the current impacted estimate, then the typical time", () => {
    assert.deepEqual(formatTravelTimeHeadline({
      status: "estimated",
      baselineSeconds: 59 * 60,
      estimatedLowSeconds: 63 * 60,
      estimatedHighSeconds: 71 * 60,
      extraLowSeconds: 4 * 60,
      extraHighSeconds: 12 * 60,
    }), {
      value: "1 hr 3 min\u00a0–\u00a01 hr 11 min",
      context: "+4\u00a0–\u00a012 min Extra",
      typical: "59 min",
    });
  });

  it("uses the typical time as the current headline only when the route is clear", () => {
    assert.deepEqual(formatTravelTimeHeadline({
      status: "standard",
      baselineSeconds: 59 * 60,
      estimatedLowSeconds: 59 * 60,
      estimatedHighSeconds: 59 * 60,
    }), {
      value: "About 59 min",
      context: "Typical Scheduled Time",
      typical: null,
    });
  });

  it("names what is reported on the route instead of calling the time unreliable", () => {
    const unreliable = {
      status: "unreliable",
      baselineSeconds: 10 * 60,
      estimatedLowSeconds: null,
      estimatedHighSeconds: null,
    };
    const impact = (overrides) => ({
      kind: "delay", status: "current", serviceEffect: null, lineNumber: "2",
      location: "Kennedy to Victoria Park", displayDirection: "Eastbound & Westbound", ...overrides,
    });
    const suspension = reportedRouteCondition([
      impact({ kind: "reduced-speed-zone" }),
      impact({ kind: "suspension" }),
    ]);
    assert.equal(suspension.label, "Suspension");
    assert.match(suspension.context, /^No Trains: Kennedy . Victoria Park$/);
    // In parts too, for the card to draw the stretch with the incident cards' connector.
    assert.deepEqual(suspension.stretch, {
      effect: "No Trains", location: "Kennedy to Victoria Park", direction: "Eastbound & Westbound",
    });
    // The headline names the condition; the typical time follows it.
    assert.deepEqual(formatTravelTimeHeadline(unreliable, suspension), {
      value: "Suspension on Route",
      context: suspension.context,
      typical: "10 min",
    });
    // A closure in effect, and limited service (even filed as a closure or delay).
    assert.equal(reportedRouteCondition([impact({ kind: "planned-closure" })]).label, "Closure");
    assert.equal(reportedRouteCondition([impact({ kind: "planned-closure", serviceEffect: "limited-service" })]).label, "Limited Service");
    assert.equal(reportedRouteCondition([impact({ kind: "delay", serviceEffect: "limited-service" })]).label, "Limited Service");
    // Suspension outranks a closure; monitored impacts outrank ignored ones; planned ones don't count.
    assert.equal(reportedRouteCondition([impact({ kind: "planned-closure" }), impact({ kind: "suspension" })]).label, "Suspension");
    assert.equal(reportedRouteCondition([impact({ kind: "suspension", ignoredByRule: true }), impact({ kind: "planned-closure" })]).label, "Closure");
    assert.equal(reportedRouteCondition([impact({ kind: "suspension", status: "planned" })]), null);
    // Limited service: fewer trains.
    const limited = reportedRouteCondition([impact({ kind: "planned-closure", serviceEffect: "limited-service" })]);
    assert.match(limited.context, /^Fewer Trains: Kennedy . Victoria Park$/);
    // Without a stretch it still says what the alert type means.
    const unplaced = reportedRouteCondition([impact({ kind: "suspension", location: null })]);
    assert.equal(unplaced.context, "No Trains on Part of Route");
    assert.equal(unplaced.stretch, null);
  });

  it("does not invent a duration for unreliable or unavailable routes", () => {
    assert.deepEqual(formatTravelTimeHeadline({
      status: "unreliable",
      baselineSeconds: 59 * 60,
      estimatedLowSeconds: null,
      estimatedHighSeconds: null,
    }), {
      value: "Service Disrupted on Route",
      context: "No Travel Time Estimate",
      typical: "59 min",
    });
    assert.deepEqual(formatTravelTimeHeadline({
      status: "unavailable",
      baselineSeconds: 0,
      estimatedLowSeconds: null,
      estimatedHighSeconds: null,
    }), {
      value: "Estimate Unavailable",
      context: "No Route Time Available",
      typical: null,
    });
  });
});
