import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lineFewerTrainsNotes, stationFewerTrainsNotes } from "../src/app/fewer-trains.ts";
import { currentServiceLineGroups } from "../src/app/current-service.ts";

const day = { serviceDate: "2027-01-12", runsToday: true, nextServiceDate: null, rushHourOnly: false, stationsWithoutTrains: [] };
const few = (stationId, trainsToUnion, trainsFromUnion = trainsToUnion, rushHourOnly = false) => ({ stationId, trainsToUnion, trainsFromUnion, rushHourOnly });
const line = (code, stationsWithFewerTrains, extra = {}) => ({
  id: `regional-${code.toLowerCase()}`, number: code, name: code, status: "normal", statusLabel: "Normal",
  schedule: { ...day, stationsWithFewerTrains, ...extra },
});
const lakeshoreWest = line("LW", [
  few("hamilton", 4, 4, true), few("confederation", 5, 4), few("st-catharines", 1), few("niagara-falls", 1),
]);
const text = (notes) => notes.map(({ label, detail }) => `${label} · ${detail}`);

describe("GO lines with fewer trains on part of the line", () => {
  it("names the stretch by the last station with full service", () => {
    assert.deepEqual(text(lineFewerTrainsNotes(line("BR", [
      few("newmarket", 9), few("east-gwillimbury", 9), few("bradford", 9), few("barrie-south", 8), few("allandale-waterfront", 8),
    ]))), ["Fewer Trains Past Aurora · 8–9 scheduled each way today"]);
    assert.deepEqual(text(lineFewerTrainsNotes(line("KI", [few("stratford", 1)]))), ["Fewer Trains at Stratford · 1 scheduled each way today"]);
  });

  it("keeps Hamilton's branch apart from the trains to Niagara Falls", () => {
    assert.deepEqual(text(lineFewerTrainsNotes(lakeshoreWest)), [
      "Fewer Trains Past West Harbour · 1–5 scheduled each way today",
      "Rush Hour Only at Hamilton · 4 scheduled each way today",
    ]);
  });

  it("does not claim a terminal its trains skip today, and names a trunk stretch once", () => {
    assert.deepEqual(text(lineFewerTrainsNotes(line("KI", [few("georgetown", 2), few("acton", 2)]))),
      ["Fewer Trains from Georgetown to Acton · 2 scheduled each way today"]);
    assert.equal(lineFewerTrainsNotes(line("LW", [few("mimico", 3)])).length, 1);
  });

  it("says Rush Hour Only once for a whole line, and nothing without trains or a timetable", () => {
    assert.deepEqual(text(lineFewerTrainsNotes(line("MI", [], { rushHourOnly: true }))), ["Rush Hour Only · To Union mornings, from Union afternoons"]);
    assert.deepEqual(lineFewerTrainsNotes(line("MI", [], { runsToday: false })), []);
    assert.deepEqual(lineFewerTrainsNotes({ number: "LW", schedule: null }), []);
    assert.deepEqual(lineFewerTrainsNotes(line("LW", undefined)), []);
  });

  it("counts a station's trains each way", () => {
    const at = (stationId, ...lines) => stationFewerTrainsNotes(lines, stationId).get(lines[0].id);
    assert.deepEqual(at("hamilton", lakeshoreWest), { label: "Rush Hour Only", detail: "4 scheduled each way today" });
    assert.deepEqual(at("niagara-falls", lakeshoreWest), { label: "1 Train Each Way", detail: "Scheduled today" });
    assert.equal(at("confederation", lakeshoreWest).label, "5 Trains to Union, 4 From Union");
    assert.equal(at("acton", line("KI", [few("acton", 0, 3)])).label, "3 Trains From Union, None to Union");
    assert.equal(at("oakville", lakeshoreWest), undefined);
    assert.equal(at("milton", line("MI", [], { rushHourOnly: true })).label, "Rush Hour Only");
    const skipped = line("LW", [], { rushHourOnly: true, stationsWithoutTrains: [{ stationId: "hamilton" }] });
    assert.equal(at("hamilton", skipped), undefined);
  });

  it("says when the day's last train each way has gone", () => {
    const falls = line("LW", [
      { ...few("niagara-falls", 1), lastToUnionAt: "2027-01-12T06:37:00-05:00", lastFromUnionAt: "2027-01-12T19:39:00-05:00" },
      { ...few("hamilton", 4, 4, true), lastToUnionAt: "2027-01-12T07:22:00-05:00", lastFromUnionAt: "2027-01-12T19:08:00-05:00" },
    ]);
    const at = (time, stationId = "niagara-falls", trains = []) =>
      stationFewerTrainsNotes([falls], stationId, trains, Date.parse(`2027-01-12T${time}:00-05:00`)).get("regional-lw");
    const train = (direction, predictedAt) => ({ lineId: "regional-lw", direction, predictedAt });
    assert.equal(at("06:00").label, "1 Train Each Way");
    assert.deepEqual(at("12:00"), { label: "No More Trains to Union Today", detail: null });
    assert.deepEqual(at("20:00"), { label: "No More Trains Today", detail: null });
    assert.deepEqual(at("12:00", "hamilton"), { label: "Rush Hour Only", detail: "No More Trains to Union Today" });
    // Tomorrow's train is not today's; a late one of today's is still to come.
    assert.equal(at("07:00", "niagara-falls", [train("LW - Union Station GO", "2027-01-13T06:37:00-05:00")]).label, "No More Trains to Union Today");
    assert.equal(at("07:00", "niagara-falls", [train("LW - Union Station GO", "2027-01-12T07:05:00-05:00")]).label, "1 Train Each Way");
    assert.equal(at("07:00", "niagara-falls", [train("LW - Niagara Falls GO", "2027-01-12T19:39:00-05:00")]).label, "No More Trains to Union Today");
  });

  it("leaves the line's Current Service row alone", () => {
    const { remaining } = currentServiceLineGroups({
      networkId: "regional", availability: "available", generatedAt: { live: true }, lineStatuses: [lakeshoreWest],
      activeAlerts: [], delays: [], reducedSpeedZones: [], plannedClosures: [],
    }, { fresh: true, rows: [], upcoming: [] });
    assert.equal(remaining[0].presentation.label, "Normal Service");
    assert.equal(remaining[0].presentation.note, undefined);
  });
});
