import assert from "node:assert/strict";
import { test } from "node:test";
import {
  lineServiceNoticeCounts,
  lineServiceNotices,
  serviceNoticeLabel,
} from "../src/app/line-advisories.ts";

const lakeshoreWest = { number: "LW" };

test("a line's Service Notices pill counts what its panel lists", () => {
  const card = (id, routeIds, title = id) => ({ id, title, routeIds, category: "notice" });
  const notices = [
    card("parking", ["LW"]),
    card("schedule", ["BR", "KI", "LW"]),
    card("unstated", ["LW"], "Dec. 18-19: Service adjustments"),
    card("kitchener-by-its-feed-code", ["GT"]),
    card("bus", ["70"]),
  ];
  const lines = [{ id: "regional-lw", ...lakeshoreWest }, { id: "regional-ki", number: "KI" }, { id: "regional-up", number: "UP" }];

  assert.deepEqual(lineServiceNotices(lakeshoreWest, notices).map(({ id }) => id), ["parking", "schedule", "unstated"]);
  assert.deepEqual([...lineServiceNoticeCounts("regional", lines, { fresh: true, notices })],
    [["regional-lw", 3], ["regional-ki", 2], ["regional-up", 0]]);
  assert.equal(lineServiceNoticeCounts("regional", lines, { fresh: false, notices }).size, 0, "a saved list is not a current count");
  assert.equal(lineServiceNoticeCounts("regional", lines, null).size, 0);
  assert.equal(lineServiceNoticeCounts("ttc", [{ id: "line-5", number: "5" }], { fresh: true, notices: [card("avenue-road", ["5"])] }).size, 0,
    "a TTC route 5 notice is for the bus, not Line 5");
  assert.equal(serviceNoticeLabel(1), "1 Service Notice");
  assert.equal(serviceNoticeLabel(9), "9 Service Notices");
});
