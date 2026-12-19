import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { closureStationRuns, stationLabelLines } from "../src/app/closure-stations.ts";
import { regionalSegments, regionalStations } from "../src/app/regional-data.ts";

const NAMES = ["Main Street", "Victoria Park", "Warden", "Kennedy", "Scarborough Centre", "McCowan"];
const id = (name) => name.toLowerCase().replaceAll(" ", "-");
const stations = NAMES.map((name) => ({ id: id(name), name }));
const segments = NAMES.slice(1).map((name, index) => ({
  id: `${id(NAMES[index])}-${id(name)}`, lineId: "line-2", stationAId: id(NAMES[index]), stationBId: id(name),
}));
const between = (from, to) => segments.slice(NAMES.indexOf(from), NAMES.indexOf(to)).map((segment) => segment.id);
const closure = (location, segmentIds, over = {}) => ({
  kind: "suspension", lineId: "line-2", location, displayDirection: "Eastbound & Westbound", segmentIds, ...over,
});
const runs = (input, from = segments, named = stations) => (
  closureStationRuns(input, from, named)?.map((run) => run.map((stop) => stop.name)) ?? null
);
const toKennedy = between("Victoria Park", "Kennedy");

describe("closureStationRuns", () => {
  it("lists every station of a closure in its heading's order", () => {
    assert.deepEqual(runs(closure("Victoria Park ⇄ Kennedy", toKennedy)), [["Victoria Park", "Warden", "Kennedy"]]);
    assert.deepEqual(runs(closure("Kennedy → Victoria Park", toKennedy.toReversed())), [["Kennedy", "Warden", "Victoria Park"]]);
    assert.deepEqual(runs(closure("Victoria Park to Kennedy", toKennedy, { displayDirection: null })), [["Victoria Park", "Warden", "Kennedy"]]);
  });

  it("counts two stations, and has nothing to count for one or for a list of stations", () => {
    assert.deepEqual(runs(closure("Warden ⇄ Kennedy", between("Warden", "Kennedy"))), [["Warden", "Kennedy"]]);
    assert.equal(runs(closure("Warden", [])), null);
    assert.equal(runs(closure("Warden and Main Street", [])), null);
  });

  it("keeps separately closed sections apart, in the heading's order", () => {
    const ids = [...between("Main Street", "Warden"), ...between("Scarborough Centre", "McCowan")];
    assert.deepEqual(
      runs(closure("Scarborough Centre ⇄ McCowan and Main Street ⇄ Warden", ids)),
      [["Scarborough Centre", "McCowan"], ["Main Street", "Victoria Park", "Warden"]],
    );
  });

  it("leaves a whole line to its heading", () => {
    const all = segments.map((segment) => segment.id);
    assert.equal(runs(closure("Main Street ⇄ McCowan", all)), null);
    assert.equal(runs(closure("Victoria Park ⇄ Kennedy", toKennedy, { displayDirection: "Entire Line · Eastbound" })), null);
  });

  it("lists only closures: trains still run through a delay or limited service", () => {
    const planned = (serviceEffect) => runs(closure("Victoria Park ⇄ Kennedy", toKennedy, { kind: "planned-closure", serviceEffect }));
    assert.equal(planned("suspension")?.[0].length, 3);
    for (const effect of ["delay", "limited-service", null, undefined]) assert.equal(planned(effect), null);
    for (const kind of ["delay", "reduced-speed-zone"]) assert.equal(runs(closure("Victoria Park ⇄ Kennedy", toKennedy, { kind })), null);
  });

  it("gives no list rather than a partial or contradicting one", () => {
    assert.equal(runs(closure("Victoria Park ⇄ Kennedy", [...toKennedy, "unknown"])), null);
    assert.equal(runs(closure("Victoria Park ⇄ Kennedy", toKennedy), segments, stations.filter(({ name }) => name !== "Warden")), null);
    assert.equal(runs(closure("Main Street ⇄ Kennedy", toKennedy)), null);
    assert.equal(runs(closure("Victoria Park ⇄ Kennedy", [segments[1].id, segments[3].id])), null);
    assert.equal(runs(closure("Victoria Park area", toKennedy)), null);
  });

  it("gives no list where Lakeshore West forks at Aldershot, and one before it", () => {
    const lakeshore = regionalSegments.filter((segment) => segment.lineId === "regional-lw");
    const touching = (...ids) => lakeshore.filter((s) => ids.includes(s.stationAId) && ids.includes(s.stationBId)).map((s) => s.id);
    const go = (location, ids) => runs(closure(location, ids, { lineId: "regional-lw", displayDirection: null }), regionalSegments, regionalStations);
    assert.equal(go("Burlington ⇄ Hamilton", touching("burlington", "aldershot", "hamilton", "west-harbour")), null);
    assert.deepEqual(go("Aldershot ⇄ Appleby", touching("appleby", "burlington", "aldershot")), [["Aldershot", "Burlington", "Appleby"]]);
  });
});

describe("stationLabelLines", () => {
  it("splits a name over at most two even lines", () => {
    assert.deepEqual(stationLabelLines("Kennedy"), ["Kennedy"]);
    assert.deepEqual(stationLabelLines("St Clair West"), ["St Clair", "West"]);
    assert.deepEqual(stationLabelLines("Vaughan Metropolitan Centre"), ["Vaughan", "Metropolitan Centre"]);
  });
});
