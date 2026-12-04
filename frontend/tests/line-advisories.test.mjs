import assert from "node:assert/strict";
import { test } from "node:test";
import {
  POSSIBLE_IMPACT_CAUSE,
  lineAdvisoryCount,
  lineAdvisoryNotices,
  lineServiceNoticeCounts,
  lineServiceNotices,
  repeatsLineAdvisory,
  possibleImpactLabel,
  serviceNoticeLabel,
} from "../src/app/line-advisories.ts";

const lakeshoreWest = {
  number: "LW",
  advisories: [
    { id: "regional-go-534503-lw", title: "Dec. 11-12: Service adjustments", description: "Service timing or scope unverified. On Friday, Dec. 11 and Saturday, Dec. 12, service will be adjusted.", startAt: "2026-12-11T05:00:00Z", endAt: "2026-12-13T05:00:00Z", updatedAt: "2026-11-27T17:00:00Z" },
    { id: "regional-go-535520-lw", title: "Dec. 18-19: Service adjustments", description: "Service timing or scope unverified.", startAt: null, endAt: null, updatedAt: null },
  ],
};

test("the pill, legend and line panel count and name the same advisories", () => {
  assert.equal(lineAdvisoryCount(lakeshoreWest), 2);
  assert.equal(lineAdvisoryCount({ advisories: undefined }), 0, "TTC, fixtures and older snapshots send none");
  assert.equal(lineAdvisoryCount(undefined), 0);
  assert.equal(possibleImpactLabel(1), "1 Possible Impact");
  assert.equal(possibleImpactLabel(2), "2 Possible Impacts");

  const notices = lineAdvisoryNotices(lakeshoreWest);
  assert.deepEqual(notices.map((notice) => notice.id), ["regional-go-534503-lw", "regional-go-535520-lw"]);
  assert.ok(notices.every((notice) => notice.routeType === "GO / UP" && notice.routeIds[0] === "LW"));
  assert.ok(notices.every((notice) => notice.cause === POSSIBLE_IMPACT_CAUSE && notice.category === "notice"));
  assert.equal(notices[0].startAt, "2026-12-11T05:00:00Z");
  assert.equal(notices[1].startAt, null, "an undated advisory claims no window");
});

test("a Service Notices card that repeats an advisory is listed once, under Possible Impacts", () => {
  const card = (title) => ({ id: title, title, routeIds: ["LW"], category: "notice" });
  assert.equal(repeatsLineAdvisory(card("Advisory — Dec. 11-12: Service adjustments"), lakeshoreWest.advisories), true);
  assert.equal(repeatsLineAdvisory(card("Dec. 11-12: Service adjustments"), lakeshoreWest.advisories), false,
    "the record's own notice is not an advisory card");
  assert.equal(repeatsLineAdvisory(card("Advisory — Elevator back in service"), lakeshoreWest.advisories), false);
  assert.equal(repeatsLineAdvisory(card("Advisory — Dec. 11-12: Service adjustments"), undefined), false);
});

test("a line's Service Notices pill counts what its panel lists", () => {
  const card = (id, routeIds, title = id) => ({ id, title, routeIds, category: "notice" });
  const notices = [
    card("parking", ["LW"]),
    card("schedule", ["BR", "KI", "LW"]),
    card("repeat", ["LW"], "Advisory — Dec. 11-12: Service adjustments"),
    card("kitchener-by-its-feed-code", ["GT"]),
    card("bus", ["70"]),
  ];
  const lines = [{ id: "regional-lw", ...lakeshoreWest }, { id: "regional-ki", number: "KI" }, { id: "regional-up", number: "UP" }];

  assert.deepEqual(lineServiceNotices(lakeshoreWest, notices).map(({ id }) => id), ["parking", "schedule"]);
  assert.deepEqual([...lineServiceNoticeCounts("regional", lines, { fresh: true, notices })],
    [["regional-lw", 2], ["regional-ki", 2], ["regional-up", 0]]);
  assert.equal(lineServiceNoticeCounts("regional", lines, { fresh: false, notices }).size, 0, "a saved list is not a current count");
  assert.equal(lineServiceNoticeCounts("regional", lines, null).size, 0);
  assert.equal(lineServiceNoticeCounts("ttc", [{ id: "line-5", number: "5" }], { fresh: true, notices: [card("avenue-road", ["5"])] }).size, 0,
    "a TTC route 5 notice is for the bus, not Line 5");
  assert.equal(serviceNoticeLabel(1), "1 Service Notice");
  assert.equal(serviceNoticeLabel(9), "9 Service Notices");
});
