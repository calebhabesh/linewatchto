import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getSavedCommutes } from "../src/app/commute-data.ts";
import { commuteLineNoticeFolds, lineNoticeWhen } from "../src/app/commute-line-notices.ts";

const names = { "regional-lw": "Lakeshore West", "regional-le": "Lakeshore East" };
const lineName = (lineId) => names[lineId];
const leg = (lineIds, status = "available") => ({ path: { status, lineIds } });
const notice = (id, kind, lineIds, dates = {}) => ({ id, kind, lineIds, title: id, ...dates });

const notices = [
  notice("dec-11", "possible-impact", ["regional-lw"]),
  notice("dec-18", "possible-impact", ["regional-lw"]),
  notice("new-year", "possible-impact", ["regional-le"]),
  notice("dec-19", "schedule-announcement", ["regional-br", "regional-le", "regional-lw"]),
];
const folds = (value) => commuteLineNoticeFolds(value, notices, lineName)
  .map(({ label, notices: listed }) => [label, listed.map((entry) => entry.id)]);

describe("My Commutes line notices", () => {
  it("counts the notices on the line ridden, and lists exactly those", () => {
    assert.deepEqual(folds(leg(["regional-lw"])), [
      ["2 Possible Impacts on Lakeshore West", ["dec-11", "dec-18"]],
      ["1 Schedule Announcement on Lakeshore West", ["dec-19"]],
    ]);
  });

  it("names no one line when the notices are on several, and keeps only the lines ridden", () => {
    const through = leg(["regional-lw", "regional-le"]);
    assert.deepEqual(folds(through).map(([label]) => label), [
      "3 Possible Impacts on Your Lines", "1 Schedule Announcement on Your Lines",
    ]);
    assert.deepEqual(commuteLineNoticeFolds(through, notices, lineName)[1].notices[0].lineIds, ["regional-lw", "regional-le"]);
  });

  it("says nothing on a TTC route, a line with none, or a route that is unknown", () => {
    assert.deepEqual(folds(leg(["line-1"])), []);
    assert.deepEqual(folds(leg(["regional-up"])), []);
    assert.deepEqual(folds(leg(["regional-lw"], "unavailable")), []);
  });

  it("gives a notice's dates, or when it was posted if it states none", () => {
    const now = new Date("2026-12-03T17:00:00Z");
    assert.deepEqual(lineNoticeWhen({ startAt: "2026-12-11T05:00:00Z", endAt: "2026-12-13T05:00:00Z" }, now),
      { label: "Dates", text: "Dec 11 to Dec 12" });
    assert.deepEqual(lineNoticeWhen({ startAt: "2026-12-19T05:00:00Z" }, now), { label: "Starts", text: "Dec 19" });
    assert.equal(lineNoticeWhen({ updatedAt: "2026-12-01T14:48:18-05:00" }, now).label, "Posted");
    assert.equal(lineNoticeWhen({}, now), null);
  });

  it("reads an older backend's list as having none", async () => {
    const fetcher = async () => new Response(JSON.stringify({ commutes: [] }), { status: 200 });
    assert.deepEqual((await getSavedCommutes({ fetcher })).lineNotices, []);
  });
});
