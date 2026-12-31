import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  CONNECTED_STATION_IDS,
  regionalStationConnections,
  ttcStationConnections,
} from "../src/app/station-connections.ts";

// CI runs this file for Markdown-only changes before anything is installed
// (.github/scripts/ci-docs-only.sh), so it and what it imports may use no npm package.
describe("station connection credits", () => {
  it("ships a credited, script-free logo for every agency", () => {
    const notices = readFileSync(new URL("../../THIRD_PARTY_NOTICES.md", import.meta.url), "utf8");
    const agencies = [
      ...CONNECTED_STATION_IDS.ttc.flatMap(ttcStationConnections),
      ...CONNECTED_STATION_IDS.regional.flatMap(regionalStationConnections),
    ].filter((connection) => connection.kind === "agency");
    const icons = new Map(agencies.map((connection) => [connection.icon, connection.label]));
    assert.equal(icons.size, 13);
    for (const [icon, label] of icons) {
      const file = readFileSync(new URL(`../public${icon}`, import.meta.url));
      if (icon.endsWith(".svg")) {
        assert.doesNotMatch(file.toString("utf8"), /<script|<foreignObject|\son\w+=|javascript:|href="http/i, icon);
      } else {
        assert.equal(file.subarray(1, 4).toString(), "PNG", icon);
      }
      assert.ok(notices.includes(`\`${icon.split("/").at(-1)}\``), `${label}'s logo is not credited`);
    }
  });
});
