import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatAlertHistoryDuration, historyDayHeadings } from "../src/app/alert-history-time.ts";

describe("alert history duration formatting", () => {
  it("uses minutes for short incidents", () => {
    assert.equal(formatAlertHistoryDuration(0), "0 min");
    assert.equal(formatAlertHistoryDuration(43), "43 min");
  });

  it("rolls long minute counts into hours while retaining minute precision", () => {
    assert.equal(formatAlertHistoryDuration(60), "1 hr");
    assert.equal(formatAlertHistoryDuration(1_343), "22 hr 23 min");
  });

  it("uses days, hours, and minutes for multi-day incidents", () => {
    assert.equal(formatAlertHistoryDuration(1_440), "1 day");
    assert.equal(formatAlertHistoryDuration(3_065), "2 days 3 hr 5 min");
  });
});

it("day headings follow Toronto days, once per day", () => {
  // 12:10 AM on Friday in Toronto.
  const now = Date.parse("2027-01-01T05:10:00Z");
  const times = ["2027-01-01T05:05:00Z", "2027-01-01T04:50:00Z", "2026-12-31T15:00:00Z", "2026-12-30T15:00:00Z"].map(Date.parse);
  assert.deepEqual(historyDayHeadings(times, now), ["Today", "Yesterday", null, "Wednesday, Dec 30"]);
});

it("yesterday is right the day after the clocks change", () => {
  const now = Date.parse("2026-11-02T05:30:00Z");
  assert.deepEqual(historyDayHeadings([Date.parse("2026-11-01T12:00:00Z")], now), ["Yesterday"]);
});
