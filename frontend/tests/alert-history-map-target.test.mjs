import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { readFileSync } from "node:fs";

import {
  alertHistoryLineSpan,
  alertHistoryMapTarget,
  alertHistoryNoticeDetail,
  alertHistoryNoticeMapTarget,
  alertHistoryPreviewId,
  listedNoticeViewTarget,
} from "../src/app/alert-history-map-target.ts";
import { prepareSurfaceSearchIndex } from "../src/app/surface-search.ts";

const segment = (lineId, a, b, impacts = []) => ({
  id: `${lineId}-${a}-${b}`, lineId, label: "", stationAId: a, stationBId: b, pathD: "", overlay: "clear", impacts,
});
// Line 2 west to east, plus a crossing line that shares St George.
const segments = [
  segment("line-2", "kipling", "keele"),
  segment("line-2", "keele", "dundas-west"),
  segment("line-2", "dundas-west", "st-george"),
  segment("line-2", "st-george", "bay"),
  segment("line-1", "spadina", "st-george"),
];
const stations = [
  { id: "keele", name: "Keele" },
  { id: "dundas-west", name: "Dundas West" },
  { id: "st-george", name: "St George" },
  { id: "bay", name: "Bay" },
];
const emptyCards = { activeAlerts: [], delays: [], plannedClosures: [], reducedSpeedZones: [] };
const incident = (overrides = {}) => ({
  incidentId: "ttc-route-1:occurrence:4",
  alertId: "ttc-route-1",
  lineId: "line-2",
  title: "No service between Keele and St George",
  eventType: "planned-closure",
  status: "cleared",
  stationIds: ["keele", "st-george"],
  events: [],
  ...overrides,
});

describe("alert history map span", () => {
  it("walks the alert's own line between its ends, in the order history names them", () => {
    assert.deepEqual(alertHistoryLineSpan("line-2", ["keele", "st-george"], segments), {
      stationIds: ["keele", "dundas-west", "st-george"],
      segmentIds: ["line-2-keele-dundas-west", "line-2-dundas-west-st-george"],
    });
    assert.deepEqual(alertHistoryLineSpan("line-2", ["st-george", "keele"], segments).stationIds, ["st-george", "dundas-west", "keele"]);
  });

  it("spans every listed station, whatever order GO/UP lists them in", () => {
    const span = alertHistoryLineSpan("line-2", ["dundas-west", "bay", "keele"], segments);
    assert.deepEqual([...span.stationIds].sort(), ["bay", "dundas-west", "keele", "st-george"]);
    assert.equal(span.segmentIds.length, 3);
  });

  it("marks one station, and nothing for stations off the line", () => {
    assert.deepEqual(alertHistoryLineSpan("line-2", ["bay"], segments), { stationIds: ["bay"], segmentIds: [] });
    assert.equal(alertHistoryLineSpan("line-2", ["spadina"], segments), null);
  });
});

describe("alert history View target", () => {
  it("draws a cleared alert as a past route that returns to Alert History", () => {
    const target = alertHistoryMapTarget(incident(), { ...emptyCards, networkSegments: segments, stations });
    assert.equal(target.type, "path");
    assert.equal(target.preview.routeLabel, "Keele to St George");
    assert.equal(target.preview.chipLabel, "Cleared Alert");
    assert.equal(target.preview.returnView, "alert-history");
    assert.deepEqual(target.preview.segmentIds, ["line-2-keele-dundas-west", "line-2-dundas-west-st-george"]);
  });

  it("opens the live card of an alert that is still listed", () => {
    const plannedClosures = [{ id: "ttc-route-1", lineId: "line-2" }];
    assert.deepEqual(
      alertHistoryMapTarget(incident({ status: "active" }), { ...emptyCards, plannedClosures, networkSegments: segments, stations }),
      { type: "live", selection: { kind: "planned-closure", id: "ttc-route-1" } },
    );
    // A card that folded this alert in is found from the map's impacts.
    const folded = [segment("line-2", "keele", "dundas-west", [{ kind: "suspension", cardId: "card-9", travelDirection: "bidirectional", sourceAlertIds: ["ttc-route-1"] }])];
    assert.deepEqual(
      alertHistoryMapTarget(incident({ status: "active" }), { ...emptyCards, networkSegments: folded, stations }),
      { type: "live", selection: { kind: "suspension", id: "card-9" } },
    );
  });

  it("opens the running closure of a planned advisory, or the copy the map lists it by", () => {
    const advisory = incident({ status: "active", alertIds: ["ttc-route-night", "ttc-route-1", "ttc-route-copy"] });
    const running = [segment("line-2", "keele", "dundas-west", [{ kind: "suspension", cardId: "ttc-route-night", travelDirection: "bidirectional", sourceAlertIds: ["ttc-route-night"] }])];
    const plannedClosures = [{ id: "ttc-route-copy", lineId: "line-2" }];
    assert.deepEqual(
      alertHistoryMapTarget(advisory, { ...emptyCards, plannedClosures, networkSegments: running, stations }),
      { type: "live", selection: { kind: "suspension", id: "ttc-route-night" } },
    );
    assert.deepEqual(
      alertHistoryMapTarget(advisory, { ...emptyCards, plannedClosures, networkSegments: segments, stations }),
      { type: "live", selection: { kind: "planned-closure", id: "ttc-route-copy" } },
    );
  });

  it("never opens a live card for a cleared occurrence, and draws an unlisted one from history", () => {
    const plannedClosures = [{ id: "ttc-route-1", lineId: "line-2" }];
    assert.equal(alertHistoryMapTarget(incident(), { ...emptyCards, plannedClosures, networkSegments: segments, stations }).type, "path");
    const unlisted = alertHistoryMapTarget(incident({ status: "active" }), { ...emptyCards, networkSegments: segments, stations });
    assert.equal(unlisted.preview.chipLabel, "Alert History");
  });

  it("offers nothing without recorded stations on the line", () => {
    assert.deepEqual(alertHistoryMapTarget(incident({ stationIds: [] }), { ...emptyCards, networkSegments: segments, stations }), { type: "none" });
    assert.deepEqual(alertHistoryMapTarget(incident({ stationIds: undefined }), { ...emptyCards, networkSegments: segments, stations }), { type: "none" });
  });
});

describe("alert history notice View target (plan 18)", () => {
  const asset = (name) => JSON.parse(readFileSync(new URL(`../public/assets/linewatch/geographic/${name}`, import.meta.url), "utf8"));
  const ttc = { index: prepareSurfaceSearchIndex(asset("search-index-ttc.json")), failed: false };
  const go = { index: prepareSurfaceSearchIndex(asset("search-index-go.json")), failed: false };
  const notice = (overrides = {}) => ({
    incidentId: "notice:ttc:12",
    alertId: "gtfsrt-41-detour",
    sourceId: "gtfsrt-41-detour",
    lineId: null,
    title: "41 Keele: Detour via Sheppard",
    location: "Keele St at Sheppard Ave West North Side",
    eventType: "notice-detour",
    source: "TTC Live Alerts + GTFS-RT",
    status: "cleared",
    latestEventAt: "2026-11-30T12:00:00Z",
    stationIds: [],
    events: [],
    mode: "surface",
    kind: "notice",
    routeIds: ["41"],
    routeType: "Bus",
    category: "detour",
    stops: [
      { stopId: "7897", stopName: "Keele St at Sheppard Ave West North Side" },
      { stopId: "11321", stopName: "Keele St at Finch Ave West - Finch West Station" },
    ],
    ...overrides,
  });

  it("opens a notice still listed at its Service Notices card, by the panel's notice id", () => {
    const target = alertHistoryNoticeMapTarget(notice({ status: "active" }), "ttc", { index: null, failed: false });
    assert.equal(target.type, "live-notice");
    assert.equal(target.notice.id, "gtfsrt-41-detour");
    assert.deepEqual(target.notice.routeIds, ["41"]);
  });

  it("frames a past notice's recorded stops, with its card's preview id", () => {
    const incident = notice();
    const target = alertHistoryNoticeMapTarget(incident, "ttc", ttc);
    assert.equal(target.type, "past-notice");
    assert.deepEqual(target.target, { kind: "stops", stopCodes: ["7897", "11321"] });
    assert.equal(target.previewId, alertHistoryPreviewId(incident));
  });

  it("frames a past notice's routes when it named no stops, and has nothing for an undrawn one", () => {
    assert.deepEqual(alertHistoryNoticeMapTarget(notice({ routeIds: ["29C"], stops: [] }), "ttc", ttc).target, {
      kind: "routes", routes: [{ layer: "bus", route: "29" }],
    });
    assert.deepEqual(alertHistoryNoticeMapTarget(notice({ routeType: "Streetcar", routeIds: ["503"], stops: [] }), "ttc", ttc), { type: "none" });
  });

  it("waits for the stop index, and gives up on it when it can't load", () => {
    assert.equal(alertHistoryNoticeMapTarget(notice(), "ttc", { index: null, failed: false }), null);
    assert.deepEqual(alertHistoryNoticeMapTarget(notice(), "ttc", { index: null, failed: true }), { type: "none" });
  });

  it("has nothing for a past GO/UP train notice, and frames a GO Bus one", () => {
    const train = notice({ incidentId: "notice:regional:3", mode: "rail", routeType: "GO / UP", routeIds: ["BR"], stops: [{ stopId: "AU", stopName: "Aurora GO" }] });
    assert.deepEqual(alertHistoryNoticeMapTarget(train, "regional", go), { type: "none" });
    const bus = alertHistoryNoticeMapTarget(notice({ routeType: "GO Bus", routeIds: ["31"], stops: [] }), "regional", go);
    assert.equal(bus.type, "past-notice");
    assert.equal(bus.target.kind, "routes");
  });

  describe("a listed notice, checked against Service Notices when View is pressed", () => {
    const listed = () => alertHistoryNoticeMapTarget(notice({ status: "active" }), "ttc", { index: null, failed: false });
    const fresh = (notices) => ({ source: "backend", data: { fresh: true, notices } });

    it("opens the card as Service Notices has it now", () => {
      const current = { ...listed().notice, title: "41 Keele: Detour via Sheppard (updated)" };
      const target = listedNoticeViewTarget(listed(), fresh([current]), "ttc", null);
      assert.equal(target.type, "live-notice");
      assert.equal(target.notice.title, "41 Keele: Detour via Sheppard (updated)");
    });

    it("shows a notice gone from a fresh list as a past notice", () => {
      const target = listedNoticeViewTarget(listed(), fresh([]), "ttc", ttc.index);
      assert.equal(target.type, "past-notice");
      assert.deepEqual(target.target, { kind: "stops", stopCodes: ["7897", "11321"] });
      assert.equal(target.previewId, alertHistoryPreviewId(notice()));
    });

    it("trusts history when the list isn't fresh, didn't load, or the notice has nothing to frame", () => {
      assert.equal(listedNoticeViewTarget(listed(), { source: "fallback", data: { fresh: false, notices: [] } }, "ttc", ttc.index).type, "live-notice");
      assert.equal(listedNoticeViewTarget(listed(), null, "ttc", ttc.index).type, "live-notice");
      assert.equal(listedNoticeViewTarget(listed(), fresh([]), "ttc", null).type, "live-notice");
      const train = alertHistoryNoticeMapTarget(notice({ status: "active", routeType: "GO / UP", routeIds: ["BR"] }), "regional", go);
      assert.equal(listedNoticeViewTarget(train, fresh([]), "regional", go.index).type, "live-notice");
    });
  });

  it("reads recorded stops with either half missing", () => {
    const detail = alertHistoryNoticeDetail(notice({ stops: [{ stopId: null, stopName: "Dufferin St at College St" }, { stopId: " ", stopName: null }] }));
    assert.deepEqual(detail.stops, [{ stopId: "", stopName: "Dufferin St at College St" }]);
    assert.deepEqual(detail.stopIds, []);
  });
});
