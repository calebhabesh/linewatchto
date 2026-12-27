import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lineScheduleGap, nextTrainsLabel, stationScheduleGap, stationScheduleGaps } from "../src/app/line-schedule.ts";
import { currentServiceLineGroups, lineStatusDescription } from "../src/app/current-service.ts";
import { snapshotDashboard } from "../src/app/dashboard-snapshot.ts";
import { regionalDashboardData } from "../src/app/regional-data.ts";

const off = { serviceDate: "2026-12-27", runsToday: false, nextServiceDate: "2026-12-29", rushHourOnly: false, stationsWithoutTrains: [] };
const on = { serviceDate: "2026-12-29", runsToday: true, nextServiceDate: null, rushHourOnly: false, stationsWithoutTrains: [] };
const line = (code, schedule, extra = {}) => ({ id: `regional-${code}`, number: code.toUpperCase(), name: code, status: "normal", statusLabel: "Normal", schedule, ...extra });
const data = (lineStatuses, extra = {}) => ({
  networkId: "regional", availability: "available", generatedAt: { live: true }, lineStatuses,
  activeAlerts: [], delays: [], reducedSpeedZones: [], plannedClosures: [], ...extra,
});
const groups = (dashboard, { rows = [], upcoming = [], notices, unclear } = {}) =>
  currentServiceLineGroups(dashboard, { fresh: true, rows, upcoming }, undefined, notices, unclear);

describe("GO/UP timetable days", () => {
  it("names the next day with trains by date, whatever the reader's time zone", () => {
    assert.equal(nextTrainsLabel("2026-12-27", "2026-12-29"), "Next Trains Tue, Dec 29");
    assert.equal(nextTrainsLabel("2026-12-28", "2026-12-29"), "Next Trains Tomorrow");
    assert.equal(nextTrainsLabel("2026-12-28", null), null);
    assert.equal(nextTrainsLabel("2026-12-28", "soon"), null);
  });

  it("says nothing without a timetable or when the line runs", () => {
    assert.equal(lineScheduleGap(undefined), null);
    assert.equal(lineScheduleGap(on), null);
    assert.deepEqual(lineScheduleGap(off), { label: "No Scheduled Service", next: "Next Trains Tue, Dec 29" });
  });

  it("says No Weekend Service only for a line or station the timetable never runs on weekends", () => {
    assert.equal(lineScheduleGap({ ...off, noWeekendService: true }).label, "No Weekend Service");
    assert.equal(lineScheduleGap({ ...off, noWeekendService: false }).label, "No Scheduled Service");
    const skips = (noWeekendService) => ({ ...on, stationsWithoutTrains: [{ stationId: "hamilton", nextServiceDate: null, noWeekendService }] });
    assert.equal(stationScheduleGap(skips(true), "hamilton").label, "No Weekend Service");
    assert.equal(stationScheduleGap(skips(false), "hamilton").label, "No Scheduled Service");
  });

  it("reads a station its line skips, unless a live train is there", () => {
    const lakeshore = { ...on, serviceDate: "2027-01-09", stationsWithoutTrains: [{ stationId: "hamilton", nextServiceDate: "2027-01-11" }] };
    assert.equal(stationScheduleGap(lakeshore, "hamilton").next, "Next Trains Mon, Jan 11");
    assert.equal(stationScheduleGap(lakeshore, "oakville"), null);
    const lines = [line("lw", lakeshore), line("mi", off), line("br")];
    assert.deepEqual([...stationScheduleGaps(lines, "hamilton").keys()], ["regional-lw", "regional-mi"]);
    assert.deepEqual([...stationScheduleGaps(lines, "hamilton", [
      { lineId: "regional-mi", status: "live" }, { lineId: "regional-lw", status: "scheduled" },
    ]).keys()], ["regional-lw"]);
  });
});

describe("Current Service on a day a line has no trains", () => {
  it("replaces Normal Service, keeps the line's place, and counts its notices", () => {
    const { remaining } = groups(data([line("lw", on), line("mi", off), line("st", on)]), {
      notices: new Map([["regional-mi", 5]]), unclear: new Map([["regional-mi", 1]]),
    });
    assert.deepEqual(remaining.map((item) => item.line.number), ["LW", "MI", "ST"]);
    const { presentation, otherAdvisories } = remaining[1];
    assert.equal(presentation.state, "not-scheduled");
    assert.equal(presentation.isNormal, false);
    assert.equal(lineStatusDescription(presentation), "No Scheduled Service, + 5 Advisories");
    assert.equal(otherAdvisories, 5);
  });

  it("leaves a reported disruption and an unverified status alone", () => {
    const first = (status, statusLabel) => groups(data([line("mi", off, { status, statusLabel })])).remaining[0].presentation.state;
    assert.equal(first("suspension", "Service suspended"), "suspension");
    assert.equal(first("delay", "Service change"), "delay");
    assert.equal(first("ready", "Alert coverage incomplete"), "ready");
    const stale = data([line("mi", off)], { generatedAt: { live: false } });
    assert.equal(groups(stale).remaining[0].presentation.state, "unavailable");
  });

  it("notes a rush hour line under Normal Service", () => {
    const { presentation } = groups(data([line("mi", { ...on, rushHourOnly: true })])).remaining[0];
    assert.equal(presentation.label, "Normal Service");
    assert.equal(presentation.note, "Rush Hour Only");
    assert.equal(presentation.isNormal, true);
  });

  it("drops a saved day's timetable offline", () => {
    const saved = { ...regionalDashboardData, lineStatuses: [line("mi", off)] };
    assert.equal(snapshotDashboard(saved, Date.now(), "offline").lineStatuses[0].schedule, null);
  });
});
