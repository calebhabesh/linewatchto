import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  fallbackStationDetails,
  formatStationNoticeDate,
  stationNoticeCategoryLabel,
} from "../src/app/station-data.ts";

const stationPanelSource = readFileSync(new URL("../src/components/StationDetailPanel.tsx", import.meta.url), "utf8");
const regionalPanelSource = readFileSync(
  new URL("../src/components/RegionalStationDetailPanel.tsx", import.meta.url),
  "utf8",
);

describe("TTC station notices domain & UI contract", () => {
  it("keeps fallback data empty and preserves the backend station-notice contract", () => {
    assert.ok(Object.values(fallbackStationDetails).every((station) => (station.notices ?? []).length === 0));
  });

  it("formats notice categories into user-facing labels", () => {
    assert.equal(stationNoticeCategoryLabel("construction"), "Construction");
    assert.equal(stationNoticeCategoryLabel("service-change"), "Service Change");
    assert.equal(stationNoticeCategoryLabel("facility"), "Facility");
    assert.equal(stationNoticeCategoryLabel("other"), "Notice");
    assert.equal(stationNoticeCategoryLabel("unknown-kind"), "Notice");
  });

  it("formats notice dates in Toronto timezone and handles null/invalid gracefully", () => {
    assert.equal(formatStationNoticeDate(null), null);
    assert.equal(formatStationNoticeDate(undefined), null);
    assert.equal(formatStationNoticeDate("invalid-date-string"), null);

    const formattedIso = formatStationNoticeDate("2026-09-01T12:00:00Z");
    assert.ok(formattedIso && formattedIso.includes("2026") && formattedIso.includes("1"));

    const formattedDateOnly = formatStationNoticeDate("2026-09-01");
    assert.ok(formattedDateOnly && formattedDateOnly.includes("2026") && formattedDateOnly.includes("1"));
  });

  it("shows the TTC's paragraphs, and a heading only when the TTC gave one", () => {
    assert.match(stationPanelSource, /\{notice\.title && \(/);
    assert.match(stationPanelSource, /whitespace-pre-line[^"]*">\{notice\.summary\}/);
  });

  it("lists notices under impacts, as the GO/UP panel does, in the sections and the Jump To buttons", () => {
    const order = (source, pattern) => [...source.matchAll(pattern)].map((match) => match[1]);
    for (const source of [stationPanelSource, regionalPanelSource]) {
      for (const pattern of [/data-station-section="([^"]+)"/g, /^ +id: "([^"]+)",$/gm]) {
        const ids = order(source, pattern).filter((id) => ["station-impacts", "notices", "accessibility"].includes(id));
        assert.deepEqual(ids, ["station-impacts", "notices", "accessibility"]);
      }
    }
  });

  it("opens the notices section by default when there are notices", () => {
    assert.match(stationPanelSource, /\{stationNotices\.length > 0 && \(\s*<details[^>]*data-station-section="notices"[^>]*\sopen\s*>/);
    assert.match(regionalPanelSource, /data-station-section="notices"[^>]*open=\{linkedNotices\.length > 0\}/);
  });
});
