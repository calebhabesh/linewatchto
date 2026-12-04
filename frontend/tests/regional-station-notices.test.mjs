import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  accessClosureLabel,
  isNoticeLinkedToRegionalStation,
  REGIONAL_STOP_CODE_STATIONS,
  stationAccessClosures,
} from "../src/app/regional-station-notices.ts";

const now = Date.parse("2026-12-03T17:00:00Z");
const notice = (title, code, overrides = {}) => ({
  id: title, category: "notice", routeType: "GO / UP", routeIds: ["LE"], title, description: "", location: "",
  stopIds: code ? [code] : [], stops: code ? [{ stopId: code, stopName: code }] : [], updatedAt: "2026-12-01T12:00:00Z",
  source: "Metrolinx", ...overrides,
});
const closures = (title, code, stationId, overrides) => stationAccessClosures([notice(title, code, overrides)], stationId, now).length;

describe("GO/UP station notices", () => {
  it("read a stop code as the backend does", () => {
    const catalog = readFileSync(new URL("../../backend/src/main/java/com/calebhabesh/linewatch/regional/RegionalNetworkCatalog.java", import.meta.url), "utf8");
    const reviewed = Object.fromEntries([...catalog.matchAll(/Map\.entry\("([A-Z0-9]{2,5})", "([a-z0-9-]+)"\)/g)].map(([, code, id]) => [code, id]));
    assert.ok(Object.keys(reviewed).length > 60);
    assert.deepEqual({ ...REGIONAL_STOP_CODE_STATIONS }, reviewed);
  });

  it("are the station's a notice lists, not one whose name or initials look alike", () => {
    const whitby = notice("Parking system under repair", "WH", { stops: [{ stopId: "WH", stopName: "Whitby GO" }], location: "Whitby GO" });
    assert.equal(isNoticeLinkedToRegionalStation(whitby, "whitby", "Whitby"), true);
    assert.equal(isNoticeLinkedToRegionalStation(whitby, "west-harbour", "West Harbour"), false);
    const unionville = notice("Washroom closed", "UI", { stops: [{ stopId: "UI", stopName: "Unionville GO" }], location: "Unionville GO" });
    assert.equal(isNoticeLinkedToRegionalStation(unionville, "unionville", "Unionville"), true);
    assert.equal(isNoticeLinkedToRegionalStation(unionville, "union", "Union"), false);
    // A station the text sends riders to, and one with no known code, are still found.
    assert.equal(isNoticeLinkedToRegionalStation({ ...whitby, description: "Use Ajax GO instead." }, "ajax", "Ajax"), true);
    assert.equal(isNoticeLinkedToRegionalStation(notice("Lot closed", null, { location: "Bronte GO" }), "bronte", "Bronte"), true);
  });

  it("list a station's closed ways in as access closures", () => {
    for (const [title, code, stationId] of [
      ["Tunnel closure", "DA", "danforth"],
      ["Overnight east tunnel closure", "PIN", "pickering"],
      ["Pedestrian Bridge Closed", "EX", "exhibition"],
      ["Accessibility ramp is out of service.", "LA", "langstaff"],
      ["Entrance to Bloor GO from the West Toronto Rail Path is closed on Dec. 2", "BL", "bloor"],
    ]) {
      assert.equal(closures(title, code, stationId), 1, title);
      assert.equal(closures(title, code, "oshawa"), 0, `${title} elsewhere`);
    }
  });

  it("leave out what closes no way in, what is over, and GO Bus notices", () => {
    for (const title of [
      "Platform repairs", "Parking garage closed Nov. 14", "Parking space closure", "Nov. 15: Temporary Outer Bus Loop Closure at Oakville GO",
      "Temporary closure of pick-up and drop-off area in effect", "Washroom out of Service", "Pedestrian bridge repairs ongoing",
      "Dec. 12-13: Service adjustments",
    ]) assert.equal(closures(title, "DA", "danforth"), 0, title);
    assert.equal(closures("Tunnel closure", "DA", "danforth", { startAt: "2026-11-01T05:00:00Z", endAt: "2026-11-02T05:00:00Z" }), 0);
    assert.equal(closures("Tunnel closure", "DA", "danforth", { startAt: "2026-12-10T05:00:00Z" }), 1, "an upcoming one is listed with its date");
    assert.equal(closures("Tunnel closure", "DA", "danforth", { routeType: "GO Bus" }), 0);
    assert.equal(accessClosureLabel(1), "1 Access Closure");
    assert.equal(accessClosureLabel(2), "2 Access Closures");
  });
});
