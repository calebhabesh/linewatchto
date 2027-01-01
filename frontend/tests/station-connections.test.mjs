import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { REGIONAL_ROUTE_STATIONS } from "../src/app/regional-data.ts";
import {
  CONNECTED_STATION_IDS,
  INTER_NETWORK_CONNECTIONS,
  regionalStationConnections,
  ttcStationIdForRegionalStation,
  ttcStationConnections,
} from "../src/app/station-connections.ts";
import { STATION_LINE_STATION_IDS } from "../src/app/station-data.ts";

const regionalMap = readFileSync(
  new URL("../public/assets/linewatch/regional-rail-map.svg", import.meta.url),
  "utf8",
);

describe("station connection metadata and map labels", () => {
  it("records reviewed TTC to GO/UP station pairs as reusable product data", () => {
    assert.deepEqual(
      INTER_NETWORK_CONNECTIONS.find((connection) => connection.ttcStationId === "dundas-west"),
      { ttcStationId: "dundas-west", regionalStationId: "bloor", services: ["go", "up"] },
    );
    assert.deepEqual(
      ttcStationConnections("union").map((connection) => ({ kind: connection.kind, detail: connection.detail })),
      [
        { kind: "go", detail: "All GO Lines" },
        { kind: "via", detail: "Intercity Rail Connection" },
        { kind: "up", detail: "Union Station" },
        { kind: "agency", detail: "Intercity Service" },
      ],
    );
    assert.deepEqual(
      ttcStationConnections("kipling"),
      [
        { kind: "go", label: "GO Transit", detail: "Milton Line" },
        {
          kind: "agency",
          label: "MiWay",
          detail: "Local Buses",
          onWhite: true,
          icon: "/assets/linewatch/connections/miway.svg",
        },
      ],
    );
    assert.deepEqual(
      ttcStationConnections("downsview-park"),
      [{ kind: "go", label: "GO Transit", detail: "Barrie Line" }],
    );
    assert.deepEqual(
      ttcStationConnections("kennedy"),
      [{ kind: "go", label: "GO Transit", detail: "Stouffville Line" }],
    );
    assert.deepEqual(
      ttcStationConnections("main-street"),
      [{ kind: "go", label: "GO Transit", detail: "Lakeshore East Line" }],
    );
    assert.deepEqual(
      ttcStationConnections("leslie"),
      [{ kind: "go", label: "GO Transit", detail: "Richmond Hill Line" }],
    );
    assert.deepEqual(
      ttcStationConnections("dundas-west"),
      [
        { kind: "go", label: "GO Transit", detail: "Kitchener Line" },
        { kind: "up", label: "UP Express", detail: "Bloor" },
      ],
    );
    assert.deepEqual(
      ttcStationConnections("mount-dennis"),
      [
        { kind: "go", label: "GO Transit", detail: "Kitchener Line" },
        { kind: "up", label: "UP Express", detail: "Mount Dennis" },
      ],
    );
    assert.equal(ttcStationIdForRegionalStation("bloor"), "dundas-west");
    assert.equal(ttcStationIdForRegionalStation("danforth"), "main-street");
  });

  it("records VIA Rail, airport, and TTC connections for regional station details", () => {
    assert.deepEqual(
      regionalStationConnections("union").map((connection) => connection.label),
      ["VIA Rail", "Billy Bishop Airport", "TTC · Line 1", "Ontario Northland"],
    );
    assert.deepEqual(
      regionalStationConnections("pearson-airport").map((connection) => connection.label),
      ["Pearson Airport", "TTC", "Brampton Transit", "MiWay"],
    );
    assert.deepEqual(
      regionalStationConnections("guildwood").map((connection) => connection.kind),
      ["via", "agency"],
    );
    assert.deepEqual(
      regionalStationConnections("kipling").map((connection) => ({ label: connection.label, detail: connection.detail })),
      [{ label: "TTC · Line 2", detail: "Bloor-Danforth" }, { label: "MiWay", detail: "Local Buses" }],
    );
    assert.deepEqual(
      regionalStationConnections("kennedy").map((connection) => ({ label: connection.label, detail: connection.detail })),
      [
        { label: "TTC · Line 2", detail: "Bloor-Danforth" },
        { label: "TTC · Line 5", detail: "Eglinton Crosstown" },
      ],
    );
  });

  it("lists the GO buses and other agencies at TTC stations without GO rail", () => {
    assert.deepEqual(
      ttcStationConnections("yorkdale").map(({ kind, label, detail }) => ({ kind, label, detail })),
      [
        { kind: "go", label: "GO Transit", detail: "GO Buses" },
        { kind: "agency", label: "Ontario Northland", detail: "Intercity Service" },
        { kind: "agency", label: "York Region Transit", detail: "Local Buses" },
      ],
    );
    assert.deepEqual(
      ttcStationConnections("vaughan-metropolitan-centre").map((connection) => connection.label),
      ["Brampton Transit", "York Region Transit"],
    );
    assert.deepEqual(ttcStationConnections("museum"), []);
  });

  it("never joins a GO station to the TTC station that only shares its name", () => {
    assert.equal(ttcStationIdForRegionalStation("eglinton"), undefined);
    assert.deepEqual(
      regionalStationConnections("eglinton").map(({ kind, label, detail }) => ({ kind, label, detail })),
      [{ kind: "agency", label: "TTC", detail: "Local Transit" }],
    );
    assert.deepEqual(
      regionalStationConnections("mount-pleasant").map((connection) => connection.label),
      ["Brampton Transit"],
    );
  });

  it("keys every connection to a mapped station", () => {
    const ttcIds = new Set(Object.values(STATION_LINE_STATION_IDS).flat());
    const regionalIds = new Set(Object.values(REGIONAL_ROUTE_STATIONS).flat());
    for (const id of CONNECTED_STATION_IDS.ttc) assert.ok(ttcIds.has(id), `${id} is not a TTC station`);
    for (const id of CONNECTED_STATION_IDS.regional) assert.ok(regionalIds.has(id), `${id} is not a GO/UP station`);
  });

  it("marks non-text connection artwork as collision keepouts", () => {
    // Every VIA and airport connection mark is a prepared badge obstacle.
    const geometry = JSON.parse(readFileSync(new URL("../src/app/map-geometry/regional.json", import.meta.url), "utf8"));
    const connectionMarks = regionalMap.match(/inkscape:label="(?:via-rail-[^"]+|[^"]*airport-icon)"/g) ?? [];
    assert.equal(
      geometry.artwork.boxes.filter((box) => box.kind === "connection-label").length,
      connectionMarks.length,
    );
  });
});
