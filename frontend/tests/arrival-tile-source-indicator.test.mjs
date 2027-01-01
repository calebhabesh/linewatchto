import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  arrivalSourceBadgeClassName,
  arrivalTileSourceIndicatorData,
} from "../src/app/arrival-source-badge.ts";

describe("arrival tile source indicator and badge contracts", () => {
  it("resolves arrival tile source indicator attributes and styling by status", () => {
    const liveStandard = arrivalTileSourceIndicatorData("live", false, false);
    assert.equal(liveStandard.isLive, true);
    assert.equal(liveStandard.source, "live");
    assert.equal(liveStandard.title, "Live Arrival Estimate");
    assert.equal(liveStandard.iconSize, 13);
    assert.ok(liveStandard.signalClass.includes("text-emerald-600"));

    const liveDueCompact = arrivalTileSourceIndicatorData("live", true, true);
    assert.equal(liveDueCompact.isLive, true);
    assert.equal(liveDueCompact.iconSize, 10.5);
    assert.ok(liveDueCompact.signalClass.includes("text-emerald-400"));

    const scheduledNotDue = arrivalTileSourceIndicatorData("scheduled", false, false);
    assert.equal(scheduledNotDue.isLive, false);
    assert.equal(scheduledNotDue.source, "scheduled");
    assert.equal(scheduledNotDue.title, "Scheduled Timetable");
    assert.ok(scheduledNotDue.calendarClass.includes("text-slate-400"));

    const scheduledDue = arrivalTileSourceIndicatorData("scheduled", true, false);
    assert.equal(scheduledDue.isLive, false);
    assert.ok(scheduledDue.calendarClass.includes("text-red-200"));
  });

  it("resolves distinct badge classes for Live, Scheduled, Mixed, and Demo sources", () => {
    const liveClass = arrivalSourceBadgeClassName("Live", "default");
    assert.ok(liveClass.includes("border-emerald-500"), "Live badge should have emerald border");
    assert.ok(liveClass.includes("bg-emerald-500"), "Live badge should have emerald bg");

    const schedClass = arrivalSourceBadgeClassName("Scheduled", "default");
    assert.ok(schedClass.includes("border-slate-400"), "Scheduled badge should have slate border");

    const mixedClass = arrivalSourceBadgeClassName("Mixed", "compact");
    assert.ok(mixedClass.includes("border-cyan-500"), "Mixed badge should have cyan border");

    const demoClass = arrivalSourceBadgeClassName("Demo", "default");
    assert.ok(demoClass.includes("border-violet-500"), "Demo badge should have violet border");
  });
});
