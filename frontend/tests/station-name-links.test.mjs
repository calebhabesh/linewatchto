import assert from "node:assert/strict";
import test from "node:test";
import { stationListParts, stationNameLookup } from "../src/app/station-name-links.ts";
import { regionalStationSummaries } from "../src/app/regional-data.ts";
import { stationCardBackLabel } from "../src/app/navigation-transitions.ts";

const lookup = stationNameLookup(regionalStationSummaries.stations);

test("a station name links only when the whole name belongs to one station", () => {
  assert.equal(lookup("Clarkson"), regionalStationSummaries.stations.find(({ name }) => name === "Clarkson").id);
  assert.equal(lookup("St Catharines"), lookup("St. Catharines"));
  assert.ok(lookup("St Catharines"));
  assert.equal(lookup("Mount"), null);
  assert.equal(lookup("Entire Lakeshore West"), null);
  const twins = stationNameLookup([{ id: "a", name: "Union" }, { id: "b", name: "union" }]);
  assert.equal(twins("Union"), null);
});

test("every GO/UP station can be opened by its own name", () => {
  for (const { id, name } of regionalStationSummaries.stations) assert.equal(lookup(name), id);
});

test("a list of stations links each one, and nothing when any piece is not a station", () => {
  const parts = stationListParts("Clarkson, Oakville & Burlington", lookup);
  assert.equal(parts.map(({ text }) => text).join(""), "Clarkson, Oakville & Burlington");
  assert.deepEqual(parts.filter(({ stationId }) => stationId).map(({ text }) => text), ["Clarkson", "Oakville", "Burlington"]);
  assert.equal(stationListParts("Kennedy", lookup).length, 1);
  assert.equal(stationListParts("Clarkson and the south platform", lookup), null);
  assert.equal(stationListParts("Lakeshore West Line", lookup), null);
});

test("Back names the list the card is in, or the alert on the map", () => {
  assert.equal(stationCardBackLabel("reduced-speed-zones"), "Back to Reduced Speed Zones");
  assert.equal(stationCardBackLabel("map"), "Back to Alert");
});
