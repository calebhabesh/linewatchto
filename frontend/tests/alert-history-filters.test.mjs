import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ALL_LINES_VALUE,
  ALL_TYPES_VALUE,
  SORT_ACTIVE_FIRST,
  SORT_ALERT_TYPE,
  SORT_CAUSE_AZ,
  SORT_CLEARED_FIRST,
  SORT_LEAST_UPDATES,
  SORT_LINE,
  SORT_LOCATION_AZ,
  SORT_LOCATION_ZA,
  SORT_LONGEST_DURATION,
  SORT_MOST_UPDATES,
  SORT_OLDEST,
  SORT_SHORTEST_DURATION,
  buildAlertHistoryLineOptions,
  buildAlertHistorySearchIndex,
  buildAlertHistorySortGroups,
  buildAlertHistorySortOptions,
  buildAlertHistoryTypeOptions,
  countAlertHistoryOptions,
  filterAndSortAlertHistory,
  formatAlertTypeName,
  selectLatestEvent,
} from "../src/components/alert-history-filters.ts";

function event(overrides) {
  return {
    id: overrides.id,
    state: overrides.state,
    label: overrides.label,
    happenedAt: overrides.happenedAt,
    title: overrides.title ?? "Line 2 delay",
    description: overrides.description ?? "Delay at Warden while crews respond.",
    location: overrides.location ?? "Warden",
    displayDirection: overrides.displayDirection ?? "Westbound",
    cause: overrides.cause ?? "Mechanical Problem",
    source: overrides.source ?? "TTC Live Alerts",
  };
}

function incident(overrides) {
  const latestEvent = overrides.events.reduce((latest, candidate) => (
    !latest || new Date(candidate.happenedAt).getTime() > new Date(latest.happenedAt).getTime()
      ? candidate
      : latest
  ), null);
  return {
    incidentId: overrides.incidentId ?? `${overrides.alertId}:occurrence:${overrides.events.at(-1)?.id}`,
    alertId: overrides.alertId,
    sourceId: overrides.sourceId ?? `${overrides.alertId}-source`,
    lineId: overrides.lineId,
    lineNumber: overrides.lineNumber,
    lineName: overrides.lineName,
    eventType: overrides.eventType ?? "delay",
    title: overrides.title,
    location: overrides.location,
    displayDirection: overrides.displayDirection ?? null,
    source: overrides.source ?? "TTC Live Alerts",
    cause: overrides.cause ?? null,
    status: overrides.status,
    latestState: overrides.latestState ?? latestEvent?.state ?? "opened",
    latestEventAt: overrides.latestEventAt ?? latestEvent?.happenedAt ?? "",
    firstSeenAt: overrides.firstSeenAt ?? "2026-06-23T12:05:00-04:00",
    lastUpdatedAt: overrides.lastUpdatedAt ?? null,
    clearedAt: overrides.clearedAt ?? null,
    durationMinutes: overrides.durationMinutes ?? null,
    events: overrides.events,
  };
}

const clearedLine2Incident = incident({
  alertId: "ttc-route-2-warden",
  lineId: "line-2",
  lineNumber: "2",
  lineName: "Bloor-Danforth",
  title: "Line 2 delay at Warden",
  location: "Warden",
  displayDirection: "Westbound",
  cause: "Mechanical Problem",
  status: "cleared",
  clearedAt: "2026-06-23T12:20:00-04:00",
  durationMinutes: 15,
  events: [
    event({
      id: 2,
      state: "cleared",
      label: "Service restored",
      happenedAt: "2026-06-23T12:20:00-04:00",
    }),
    event({
      id: 1,
      state: "opened",
      label: "Alert opened",
      happenedAt: "2026-06-23T12:05:00-04:00",
    }),
  ],
});

const activeLine5Incident = incident({
  alertId: "ttc-route-5-avenue",
  lineId: "line-5",
  lineNumber: "5",
  lineName: "Eglinton",
  eventType: "reduced-speed-zone",
  title: "Line 5 reduced speed zone",
  location: "Avenue to Mount Pleasant",
  displayDirection: "Eastbound",
  cause: "Track Work",
  status: "active",
  firstSeenAt: "2026-06-23T12:25:00-04:00",
  events: [
    event({
      id: 3,
      state: "updated",
      label: "Alert updated",
      happenedAt: "2026-06-23T12:25:00-04:00",
      title: "Line 5 reduced speed zone",
      description: "Reduced speed zone eastbound near Avenue.",
      location: "Avenue to Mount Pleasant",
      displayDirection: "Eastbound",
      cause: "Track Work",
    }),
  ],
});

const activeLine1Suspension = incident({
  alertId: "ttc-route-1-bloor-suspension",
  lineId: "line-1",
  lineNumber: "1",
  lineName: "Yonge-University",
  eventType: "suspension",
  title: "Line 1 major suspension",
  location: "Bloor-Yonge to St Clair",
  displayDirection: "Both",
  cause: "Signal Problem",
  status: "active",
  firstSeenAt: "2026-06-23T11:00:00-04:00",
  events: [
    event({
      id: 5,
      state: "opened",
      label: "Alert opened",
      happenedAt: "2026-06-23T11:00:00-04:00",
      title: "Line 1 suspension",
      location: "Bloor-Yonge to St Clair",
      cause: "Signal Problem",
    }),
    event({
      id: 6,
      state: "updated",
      label: "Alert updated",
      happenedAt: "2026-06-23T11:30:00-04:00",
    }),
    event({
      id: 7,
      state: "updated",
      label: "Alert updated",
      happenedAt: "2026-06-23T12:00:00-04:00",
    }),
  ],
});

const clearedLine4Incident = incident({
  alertId: "ttc-route-4-bayview",
  lineId: "line-4",
  lineNumber: "4",
  lineName: "Sheppard",
  eventType: "delay",
  title: "Line 4 delay at Bayview",
  location: "Bayview",
  displayDirection: "Eastbound",
  cause: "Door Issue",
  status: "cleared",
  firstSeenAt: "2026-06-23T10:00:00-04:00",
  clearedAt: "2026-06-23T10:05:00-04:00",
  durationMinutes: 5,
  events: [
    event({
      id: 8,
      state: "cleared",
      label: "Service restored",
      happenedAt: "2026-06-23T10:05:00-04:00",
    }),
  ],
});

const unknownLineIncident = incident({
  alertId: "ttc-route-unknown",
  lineId: null,
  lineNumber: null,
  lineName: null,
  title: "TTC service alert",
  location: "",
  status: "active",
  events: [
    event({
      id: 4,
      state: "opened",
      label: "Alert opened",
      happenedAt: "2026-06-23T12:10:00-04:00",
      title: "TTC service alert",
      location: "",
    }),
  ],
});

describe("alert history filtering", () => {
  it("always selects the latest lifecycle event as the card state", () => {
    const selected = selectLatestEvent(clearedLine2Incident);

    assert.equal(selected?.state, "cleared");
    assert.equal(selected?.label, "Service restored");
  });

  it("selects the latest event by timestamp even when lifecycle rows are unsorted", () => {
    const selected = selectLatestEvent(activeLine1Suspension);

    assert.equal(selected?.state, "updated");
    assert.equal(selected?.happenedAt, "2026-06-23T12:00:00-04:00");
  });

  it("uses the selected period to qualify a card while retaining its stable latest state and full lifecycle", () => {
    const since = "2026-06-23T12:10:00-04:00";
    const until = "2026-06-23T12:30:00-04:00";
    const visible = filterAndSortAlertHistory(
      [clearedLine2Incident],
      {
        statusFilter: "cleared",
        lineId: ALL_LINES_VALUE,
        searchQuery: "",
        since,
        until,
      },
    );

    assert.equal(visible.length, 1);
    assert.equal(visible[0].latestEvent.state, "cleared");
    assert.equal(clearedLine2Incident.events.length, 2);
  });

  it("filters whole incident cards by their latest active or cleared state", () => {
    const active = filterAndSortAlertHistory(
      [clearedLine2Incident, activeLine5Incident],
      { statusFilter: "active", lineId: ALL_LINES_VALUE, searchQuery: "" },
    );
    const cleared = filterAndSortAlertHistory(
      [clearedLine2Incident, activeLine5Incident],
      { statusFilter: "cleared", lineId: ALL_LINES_VALUE, searchQuery: "" },
    );

    assert.deepEqual(active.map((item) => item.incident.alertId), ["ttc-route-5-avenue"]);
    assert.deepEqual(cleared.map((item) => item.incident.alertId), ["ttc-route-2-warden"]);
  });

  it("filters search text across incident and lifecycle event fields", () => {
    const visible = filterAndSortAlertHistory(
      [clearedLine2Incident, activeLine5Incident],
      {
        statusFilter: "cleared",
        lineId: ALL_LINES_VALUE,
        searchQuery: "warden mechanical opened",
      },
    );

    assert.equal(visible.length, 1);
    assert.equal(visible[0].incident.alertId, "ttc-route-2-warden");
    assert.equal(visible[0].latestEvent.state, "cleared");
  });

  it("uses a precomputed search index without rebuilding incident text per query", () => {
    const indexedIncident = incident({
      alertId: "indexed-alert",
      lineId: "line-2",
      lineNumber: "2",
      lineName: "Bloor-Danforth",
      title: "Unique cached phrase",
      location: "",
      status: "active",
      events: [event({
        id: 99,
        state: "opened",
        label: "Alert opened",
        happenedAt: "2026-06-23T12:05:00-04:00",
        title: "Generic alert",
        description: "Generic description",
        location: "",
      })],
    });
    const searchIndex = buildAlertHistorySearchIndex([indexedIncident]);
    indexedIncident.title = "Title changed after indexing";

    const visible = filterAndSortAlertHistory(
      [indexedIncident],
      {
        statusFilter: "all",
        lineId: ALL_LINES_VALUE,
        searchQuery: "unique cached",
      },
      searchIndex,
    );

    assert.equal(visible.length, 1);
    assert.match(searchIndex.get(indexedIncident), /unique cached phrase/);
  });

  it("filters by selected transit line while preserving chronological input order", () => {
    const visible = filterAndSortAlertHistory(
      [activeLine5Incident, clearedLine2Incident],
      {
        statusFilter: "all",
        lineId: "line-2",
        searchQuery: "",
      },
    );

    assert.deepEqual(
      visible.map((item) => item.incident.alertId),
      ["ttc-route-2-warden"],
    );
  });

  it("filters by selected alert type", () => {
    const visible = filterAndSortAlertHistory(
      [activeLine5Incident, clearedLine2Incident, activeLine1Suspension],
      {
        statusFilter: "all",
        lineId: ALL_LINES_VALUE,
        typeId: "reduced-speed-zone",
        searchQuery: "",
      },
    );

    assert.equal(visible.length, 1);
    assert.equal(visible[0].incident.alertId, "ttc-route-5-avenue");
  });

  it("builds line selector options in TTC line order with unknown lines last", () => {
    const options = buildAlertHistoryLineOptions([
      activeLine5Incident,
      unknownLineIncident,
      clearedLine2Incident,
    ]);

    assert.deepEqual(
      options.map((option) => option.label),
      ["All Lines", "Line 2 Bloor-Danforth", "Line 5 Eglinton", "Line Unavailable"],
    );
  });

  it("builds type selector options starting with All Types and canonical types", () => {
    const options = buildAlertHistoryTypeOptions([
      activeLine5Incident,
      clearedLine2Incident,
    ]);

    assert.equal(options[0].value, ALL_TYPES_VALUE);
    assert.equal(options[0].label, "All Types");
    assert.ok(options.some((o) => o.value === "suspension" && o.label === "Suspension"));
    assert.ok(options.some((o) => o.value === "delay" && o.label === "Delay"));
    assert.ok(options.some((o) => o.value === "reduced-speed-zone" && o.label === "Reduced Speed Zone"));
    assert.ok(options.some((o) => o.value === "planned-closure" && o.label === "Planned Advisory"));
  });

  it("builds categorized sort groups for logical organization", () => {
    const groups = buildAlertHistorySortGroups();
    assert.deepEqual(
      groups.map((g) => g.id),
      ["timing", "duration", "status", "attributes"],
    );
    assert.equal(groups[0].label, "Timing");
    assert.equal(groups[1].label, "Duration");
    assert.equal(groups[2].label, "Status & Updates");
    assert.equal(groups[3].label, "Line & Location");
  });

  it("builds sort options with rich metrics", () => {
    const options = buildAlertHistorySortOptions([
      activeLine5Incident,
      clearedLine2Incident,
    ]);

    assert.equal(options[0].value, "most-recent");
    assert.equal(options[0].label, "Most Recent");
    assert.ok(options.some((o) => o.value === SORT_OLDEST && o.label === "Oldest"));
    assert.ok(options.some((o) => o.value === SORT_LONGEST_DURATION && o.label === "Longest Duration"));
    assert.ok(options.some((o) => o.value === SORT_SHORTEST_DURATION && o.label === "Shortest Duration"));
    assert.ok(options.some((o) => o.value === SORT_ALERT_TYPE && o.label === "Alert Type"));
    assert.ok(options.some((o) => o.value === SORT_LINE && o.label === "Transit Line"));
    assert.ok(options.some((o) => o.value === SORT_LOCATION_AZ && o.label === "Location (A → Z)"));
    assert.ok(options.some((o) => o.value === SORT_LOCATION_ZA && o.label === "Location (Z → A)"));
    assert.ok(options.some((o) => o.value === SORT_CAUSE_AZ && o.label === "Cause (A → Z)"));
    assert.ok(options.some((o) => o.value === SORT_MOST_UPDATES && o.label === "Most Updates"));
    assert.ok(options.some((o) => o.value === SORT_LEAST_UPDATES && o.label === "Least Updates"));
    assert.ok(options.some((o) => o.value === SORT_ACTIVE_FIRST && o.label === "Active First"));
    assert.ok(options.some((o) => o.value === SORT_CLEARED_FIRST && o.label === "Cleared First"));
  });

  it("formats canonical alert type names consistently", () => {
    assert.equal(formatAlertTypeName("suspension"), "Suspension");
    assert.equal(formatAlertTypeName("active-alert"), "Suspension");
    assert.equal(formatAlertTypeName("delay"), "Delay");
    assert.equal(formatAlertTypeName("reduced-speed-zone"), "Reduced Speed Zone");
    assert.equal(formatAlertTypeName("planned-closure"), "Planned Advisory");
  });

  it("sorts by longest duration descending", () => {
    const visible = filterAndSortAlertHistory(
      [clearedLine4Incident, clearedLine2Incident],
      {
        statusFilter: "all",
        lineId: ALL_LINES_VALUE,
        searchQuery: "",
        sortBy: SORT_LONGEST_DURATION,
      },
    );

    assert.equal(visible[0].incident.alertId, "ttc-route-2-warden"); // 15 mins
    assert.equal(visible[1].incident.alertId, "ttc-route-4-bayview"); // 5 mins
  });

  it("sorts by shortest duration ascending", () => {
    const visible = filterAndSortAlertHistory(
      [clearedLine2Incident, clearedLine4Incident],
      {
        statusFilter: "all",
        lineId: ALL_LINES_VALUE,
        searchQuery: "",
        sortBy: SORT_SHORTEST_DURATION,
      },
    );

    assert.equal(visible[0].incident.alertId, "ttc-route-4-bayview"); // 5 mins
    assert.equal(visible[1].incident.alertId, "ttc-route-2-warden"); // 15 mins
  });

  it("sorts by oldest first ascending", () => {
    const visible = filterAndSortAlertHistory(
      [activeLine5Incident, clearedLine4Incident],
      {
        statusFilter: "all",
        lineId: ALL_LINES_VALUE,
        searchQuery: "",
        sortBy: SORT_OLDEST,
      },
    );

    assert.equal(visible[0].incident.alertId, "ttc-route-4-bayview"); // 10:05
    assert.equal(visible[1].incident.alertId, "ttc-route-5-avenue"); // 12:25
  });

  it("sorts by alert type rank (suspension -> delay -> rsz)", () => {
    const visible = filterAndSortAlertHistory(
      [activeLine5Incident, clearedLine2Incident, activeLine1Suspension],
      {
        statusFilter: "all",
        lineId: ALL_LINES_VALUE,
        searchQuery: "",
        sortBy: SORT_ALERT_TYPE,
      },
    );

    assert.equal(visible[0].incident.alertId, "ttc-route-1-bloor-suspension"); // suspension
    assert.equal(visible[1].incident.alertId, "ttc-route-2-warden"); // delay
    assert.equal(visible[2].incident.alertId, "ttc-route-5-avenue"); // rsz
  });

  it("sorts by transit line order (Line 1 -> Line 2 -> Line 4 -> Line 5)", () => {
    const visible = filterAndSortAlertHistory(
      [activeLine5Incident, clearedLine4Incident, clearedLine2Incident, activeLine1Suspension],
      {
        statusFilter: "all",
        lineId: ALL_LINES_VALUE,
        searchQuery: "",
        sortBy: SORT_LINE,
      },
    );

    assert.equal(visible[0].incident.alertId, "ttc-route-1-bloor-suspension"); // Line 1
    assert.equal(visible[1].incident.alertId, "ttc-route-2-warden"); // Line 2
    assert.equal(visible[2].incident.alertId, "ttc-route-4-bayview"); // Line 4
    assert.equal(visible[3].incident.alertId, "ttc-route-5-avenue"); // Line 5
  });

  it("sorts by location A-Z", () => {
    const visible = filterAndSortAlertHistory(
      [clearedLine2Incident, activeLine5Incident, clearedLine4Incident],
      {
        statusFilter: "all",
        lineId: ALL_LINES_VALUE,
        searchQuery: "",
        sortBy: SORT_LOCATION_AZ,
      },
    );

    assert.equal(visible[0].incident.alertId, "ttc-route-5-avenue"); // Avenue to Mount Pleasant
    assert.equal(visible[1].incident.alertId, "ttc-route-4-bayview"); // Bayview
    assert.equal(visible[2].incident.alertId, "ttc-route-2-warden"); // Warden
  });

  it("sorts by cause A-Z", () => {
    const visible = filterAndSortAlertHistory(
      [activeLine1Suspension, clearedLine4Incident, clearedLine2Incident],
      {
        statusFilter: "all",
        lineId: ALL_LINES_VALUE,
        searchQuery: "",
        sortBy: SORT_CAUSE_AZ,
      },
    );

    assert.equal(visible[0].incident.alertId, "ttc-route-4-bayview"); // Door Issue
    assert.equal(visible[1].incident.alertId, "ttc-route-2-warden"); // Mechanical Problem
    assert.equal(visible[2].incident.alertId, "ttc-route-1-bloor-suspension"); // Signal Problem
  });

  it("sorts by most updates descending", () => {
    const visible = filterAndSortAlertHistory(
      [clearedLine4Incident, activeLine1Suspension, clearedLine2Incident],
      {
        statusFilter: "all",
        lineId: ALL_LINES_VALUE,
        searchQuery: "",
        sortBy: SORT_MOST_UPDATES,
      },
    );

    assert.equal(visible[0].incident.alertId, "ttc-route-1-bloor-suspension"); // 3 events
    assert.equal(visible[1].incident.alertId, "ttc-route-2-warden"); // 2 events
    assert.equal(visible[2].incident.alertId, "ttc-route-4-bayview"); // 1 event
  });

  it("sorts by active first and cleared first", () => {
    const activeFirst = filterAndSortAlertHistory(
      [clearedLine2Incident, activeLine5Incident],
      {
        statusFilter: "all",
        lineId: ALL_LINES_VALUE,
        searchQuery: "",
        sortBy: SORT_ACTIVE_FIRST,
      },
    );
    assert.equal(activeFirst[0].incident.alertId, "ttc-route-5-avenue");
    assert.equal(activeFirst[1].incident.alertId, "ttc-route-2-warden");

    const clearedFirst = filterAndSortAlertHistory(
      [activeLine5Incident, clearedLine2Incident],
      {
        statusFilter: "all",
        lineId: ALL_LINES_VALUE,
        searchQuery: "",
        sortBy: SORT_CLEARED_FIRST,
      },
    );
    assert.equal(clearedFirst[0].incident.alertId, "ttc-route-2-warden");
    assert.equal(clearedFirst[1].incident.alertId, "ttc-route-5-avenue");
  });

  it("sorts incidents matching selected alert type to top for legacy type sorts", () => {
    const visible = filterAndSortAlertHistory(
      [clearedLine2Incident, activeLine5Incident],
      {
        statusFilter: "all",
        lineId: ALL_LINES_VALUE,
        searchQuery: "",
        sortBy: "reduced-speed-zone",
      },
    );

    assert.equal(visible[0].incident.alertId, "ttc-route-5-avenue");
    assert.equal(visible[1].incident.alertId, "ttc-route-2-warden");
  });
});

describe("alert history filters by mode (plan 18)", async () => {
  const filters = await import("../src/components/alert-history-filters.ts");
  const at = "2026-11-30T15:00:00-05:00";
  const event = (id, state = "opened") => ({ id, state, label: "Notice Posted", happenedAt: at, title: "t", description: "", location: "", displayDirection: null, cause: null, source: "TTC Live Alerts" });
  const alert = (id, lineId, eventType = "delay") => ({
    incidentId: `alert-${id}`, alertId: `alert-${id}`, sourceId: null, lineId, lineNumber: lineId.replace(/^line-|^regional-/, "").toUpperCase(), lineName: null,
    eventType, title: "Alert", location: "", displayDirection: null, source: "TTC Live Alerts", cause: null, status: "active", latestState: "opened",
    latestEventAt: at, firstSeenAt: at, lastUpdatedAt: null, clearedAt: null, durationMinutes: null, events: [event(id)], kind: "alert", mode: "rail",
  });
  const notice = (id, routeIds, { category = "detour", stops = [], alertId = `ttc-surface-${id}`, title = "Notice" } = {}) => ({
    ...alert(id, "line-1"), incidentId: `notice:ttc:${id}`, alertId, lineId: null, lineNumber: null,
    eventType: category === "notice" ? "notice" : `notice-${category}`, title, kind: "notice", mode: "surface",
    routeIds, stops, routeType: "Bus", category, timing: "live", beforeHistory: false,
  });

  it("offers only notice types in surface, and both groups in all", () => {
    const surfaceNotices = [notice(1, ["504"]), notice(2, ["29"], { category: "no-service" })];
    const surface = filters.buildAlertHistoryTypeOptions(surfaceNotices, "surface");
    assert.deepEqual(surface.map((option) => option.value), ["all", "notice-no-service", "notice-detour"]);
    assert.deepEqual(surface.map((option) => option.label), ["All Types", "No Service", "Detour"]);
    assert.equal(filters.alertHistoryTypeOptionsGrouped(surface), false);

    const all = filters.buildAlertHistoryTypeOptions([alert(3, "line-1"), ...surfaceNotices], "all");
    assert.deepEqual(all.map((option) => option.group ?? null), [null, "alerts", "alerts", "alerts", "alerts", "notices", "notices"]);
    assert.equal(filters.alertHistoryTypeOptionsGrouped(all), true);
    // TTC rail with no notices reads as before: no group headings.
    assert.equal(filters.alertHistoryTypeOptionsGrouped(filters.buildAlertHistoryTypeOptions([alert(3, "line-1")], "rail")), false);
  });

  it("resets a line or type selection the new mode doesn't offer, and keeps one it does", () => {
    const surfaceNotices = [notice(1, ["504"])];
    const surfaceTypes = filters.buildAlertHistoryTypeOptions(surfaceNotices, "surface");
    const surfaceLines = filters.buildAlertHistoryLineOptions(surfaceNotices, "ttc");
    assert.equal(filters.availableAlertHistorySelection("delay", surfaceTypes, ALL_TYPES_VALUE), ALL_TYPES_VALUE);
    assert.equal(filters.availableAlertHistorySelection("line-1", surfaceLines, ALL_LINES_VALUE), ALL_LINES_VALUE);
    assert.equal(filters.availableAlertHistorySelection("route:504", surfaceLines, ALL_LINES_VALUE), "route:504");

    const all = [alert(3, "line-1"), ...surfaceNotices];
    assert.equal(filters.availableAlertHistorySelection("line-1", filters.buildAlertHistoryLineOptions(all, "ttc"), ALL_LINES_VALUE), "line-1");
    assert.equal(filters.availableAlertHistorySelection("delay", filters.buildAlertHistoryTypeOptions(all, "all"), ALL_TYPES_VALUE), "delay");
  });

  it("lists notice routes by canonical code after the lines, and a notice with none last", () => {
    const options = filters.buildAlertHistoryLineOptions([
      notice(1, ["505", "504"]), notice(2, [" 29 "]), notice(3, []), alert(4, "line-2"),
    ], "ttc");
    assert.deepEqual(options.map((option) => option.value), ["all", "line-2", "route:29", "route:504", "route:505", filters.NO_ROUTE_VALUE]);
    assert.deepEqual(options.slice(2).map((option) => option.label), ["Route 29", "Route 504", "Route 505", "No Route Specified"]);
    assert.equal(options[2].routeId, "29");
  });

  it("joins a GO/UP train notice to its corridor (GT is Kitchener) and keeps GO Bus routes apart", () => {
    const corridorAlert = { ...alert(1, "regional-ki"), lineNumber: "KI", lineName: "Kitchener" };
    const trainNotice = notice(2, ["GT"], { alertId: "regional-notice-2" });
    const busNotice = notice(3, ["56"], { alertId: "regional-notice-3" });
    const incidents = [corridorAlert, trainNotice, busNotice];

    assert.deepEqual(filters.incidentLineValues(trainNotice, "regional"), ["regional-ki"]);
    assert.deepEqual(filters.incidentLineValues(busNotice, "regional"), ["route:56"]);
    const options = filters.buildAlertHistoryLineOptions(incidents, "regional");
    assert.deepEqual(options.map((option) => option.value), ["all", "regional-ki", "route:56"]);
    assert.equal(options[2].label, "GO Bus 56");

    const kitchener = filters.filterAndSortAlertHistory(incidents, { statusFilter: "all", lineId: "regional-ki", searchQuery: "", network: "regional" });
    assert.deepEqual(kitchener.map((item) => item.incident.incidentId).sort(), ["alert-1", "notice:ttc:2"]);
  });

  it("lists GO/UP train alerts apart from its notices and advisories, which have their own types", () => {
    const corridorAlert = { ...alert(1, "regional-ki"), lineNumber: "KI", lineName: "Kitchener" };
    const advisory = { ...alert(2, "regional-ki", "advisory"), lineNumber: "KI", lineName: "Kitchener" };
    const incidents = [
      corridorAlert,
      advisory,
      notice(3, ["GT"], { alertId: "regional-notice-3", category: "notice" }),
      notice(4, ["LW"], { alertId: "regional-notice-4", category: "service-change" }),
    ];
    const options = filters.buildAlertHistoryTypeOptions(incidents, "rail", true);
    assert.deepEqual(options.filter((option) => option.group === "notices").map((option) => [option.value, option.label]), [
      ["all-notices", "All Notices"], ["advisory", "Advisory"], ["notice-service-change", "Service Change"], ["notice", "Notice"],
    ]);
    assert.deepEqual(options.slice(0, 2).map((option) => [option.label, option.group]), [["All Alerts", "alerts"], ["Suspension", "alerts"]]);
    assert.equal(filters.alertHistoryTypeOptionsGrouped(options), true);
    // With no notices there is nothing to list apart.
    assert.equal(filters.alertHistoryTypeOptionsGrouped(filters.buildAlertHistoryTypeOptions([corridorAlert], "rail", true)), false);

    const base = { statusFilter: "all", lineId: ALL_LINES_VALUE, searchQuery: "", network: "regional", noticesApart: true };
    const ids = (controls) => filterAndSortAlertHistory(incidents, { ...base, ...controls }).map((item) => item.incident.incidentId);
    assert.deepEqual(ids({}), ["alert-1"]);
    assert.deepEqual(ids({ typeId: "all-notices" }).sort(), ["alert-2", "notice:ttc:3", "notice:ttc:4"]);
    assert.deepEqual(ids({ typeId: "advisory" }), ["alert-2"]);

    // Every count is what choosing the option lists.
    for (const typeId of options.map((option) => option.value)) {
      for (const lineId of [ALL_LINES_VALUE, "regional-ki", "regional-lw"]) {
        const counts = countAlertHistoryOptions(incidents, { ...base, typeId, lineId });
        assert.equal(counts.status.all, ids({ typeId, lineId }).length, `${typeId} ${lineId} status`);
        assert.equal(counts.line(lineId), ids({ typeId, lineId }).length, `${typeId} ${lineId} line`);
        for (const option of options) assert.equal(counts.type(option.value), ids({ typeId: option.value, lineId }).length, `${lineId} ${option.value}`);
      }
    }
    // Elsewhere All Types lists everything, advisories under Notices.
    assert.equal(filterAndSortAlertHistory(incidents, { ...base, noticesApart: false }).length, 4);
    const all = filters.buildAlertHistoryTypeOptions(incidents, "all");
    assert.equal(all[0].label, "All Types");
    assert.equal(all.find((option) => option.value === "advisory").group, "notices");
    assert.equal(all.some((option) => option.value === "all-notices"), false);
  });

  it("filters a notice under any route it names", () => {
    const incidents = [notice(1, ["504", "505"]), notice(2, ["29"]), alert(3, "line-1")];
    const on505 = filters.filterAndSortAlertHistory(incidents, { statusFilter: "all", lineId: "route:505", searchQuery: "" });
    assert.deepEqual(on505.map((item) => item.incident.incidentId), ["notice:ttc:1"]);
  });

  it("searches notice route numbers, route names and stop names and numbers", () => {
    const incidents = [
      notice(1, ["504"], { stops: [{ stopId: "1234", stopName: "King St West at Spadina Ave" }] }),
      notice(2, ["29"]),
      notice(3, ["56"], { alertId: "regional-notice-3" }),
    ];
    const search = (searchQuery) => filters.filterAndSortAlertHistory(incidents, { statusFilter: "all", lineId: ALL_LINES_VALUE, searchQuery })
      .map((item) => item.incident.incidentId);
    assert.deepEqual(search("spadina"), ["notice:ttc:1"]);
    assert.deepEqual(search("1234"), ["notice:ttc:1"]);
    assert.deepEqual(search("route 29"), ["notice:ttc:2"]);
    assert.deepEqual(search("go bus 56"), ["notice:ttc:3"]);
    assert.deepEqual(search("detour").length, 3);
  });

  it("counts every menu option in one pass as the list would show it with that option chosen", () => {
    const timed = (base, happenedAt, state = "opened") => ({ ...base, latestState: state, latestEventAt: happenedAt, events: [{ ...base.events[0], state, happenedAt }] });
    const incidents = [
      timed(alert(1, "line-1"), "2026-11-30T10:00:00Z"),
      timed(alert(2, "line-1", "limited-service"), "2026-11-29T10:00:00Z", "cleared"),
      timed(alert(3, "line-2", "closure"), "2026-11-28T10:00:00Z"),
      timed(alert(4, "line-2", "planned-closure"), "2026-10-01T10:00:00Z"), // before the period
      timed(notice(5, ["504", "505"]), "2026-11-30T09:00:00Z", "cleared"),
      timed(notice(6, ["29"], { category: "no-service", title: "Detour ends" }), "2026-11-27T09:00:00Z"),
      timed(notice(7, []), "not a time"), // unreadable times are listed, as before
    ];
    const since = "2026-11-01T00:00:00Z";
    const until = "2026-12-01T00:00:00Z";
    const lineValues = filters.buildAlertHistoryLineOptions(incidents, "ttc").map((option) => option.value);
    const typeValues = filters.buildAlertHistoryTypeOptions(incidents, "all").map((option) => option.value);
    const searchIndex = filters.buildAlertHistorySearchIndex(incidents);
    const listed = (controls) => filters.filterAndSortAlertHistory(incidents, controls, searchIndex).length;

    for (const statusFilter of ["all", "active", "cleared"]) {
      for (const lineId of lineValues) {
        for (const typeId of typeValues) {
          for (const searchQuery of ["", "detour", "no match"]) {
            const controls = { statusFilter, lineId, typeId, searchQuery, since, until, network: "ttc" };
            const counts = filters.countAlertHistoryOptions(incidents, controls, searchIndex);
            const label = JSON.stringify(controls);
            for (const status of ["all", "active", "cleared"]) {
              assert.equal(counts.status[status], listed({ ...controls, statusFilter: status }), `${label} status ${status}`);
            }
            for (const line of lineValues) assert.equal(counts.line(line), listed({ ...controls, lineId: line }), `${label} line ${line}`);
            for (const type of typeValues) assert.equal(counts.type(type), listed({ ...controls, typeId: type }), `${label} type ${type}`);
          }
        }
      }
    }
    // Aliases count under their canonical type, and the period leaves the October closure out.
    const all = filters.countAlertHistoryOptions(incidents, { statusFilter: "all", lineId: ALL_LINES_VALUE, typeId: ALL_TYPES_VALUE, searchQuery: "", since, until, network: "ttc" });
    assert.equal(all.type("delay"), 2);
    assert.equal(all.type("planned-closure"), 1);
    assert.equal(all.line("route:505"), 1);
    assert.equal(all.line(filters.NO_ROUTE_VALUE), 1);
    assert.equal(all.status.all, 6);
  });

  it("names notice types by their Service Notices category", () => {
    assert.equal(filters.formatAlertTypeName("notice-detour"), "Detour");
    assert.equal(filters.formatAlertTypeName("notice-service-change"), "Service Change");
    assert.equal(filters.formatAlertTypeName("notice"), "Notice");
    assert.equal(filters.isNoticeEventType("notice-no-service"), true);
    assert.equal(filters.isNoticeEventType("delay"), false);
  });
});

describe("planned advisories in the filters", () => {
  const advisory = (alertId, closures, alsoEventTypes) => ({
    ...incident({
      alertId, lineId: "line-1", lineNumber: "1", lineName: "Yonge-University", eventType: "planned-closure",
      title: `Advisory ${alertId}`, location: "Bloor-Yonge to Osgoode", status: "active",
      events: [event({ id: Number(alertId), state: "opened", label: "Advisory Posted", happenedAt: "2026-06-20T12:00:00-04:00" })],
    }),
    latestState: "opened", firstSeenAt: "2026-06-20T12:00:00-04:00",
    plannedAdvisory: true, closures, alsoEventTypes,
  });
  const ran = (durationMinutes) => ({ alertId: "night", eventType: "suspension", startedAt: "2026-06-21T00:00:00-04:00", endedAt: "2026-06-21T03:00:00-04:00", durationMinutes });
  const upcoming = advisory("101", [], []);
  const twice = advisory("102", [ran(119), ran(192)], ["suspension"]);
  const limited = advisory("103", [{ ...ran(30), eventType: "limited-service" }], ["limited-service"]);
  const incidents = [upcoming, twice, limited, clearedLine2Incident];
  const controls = { statusFilter: "all", lineId: ALL_LINES_VALUE, typeId: ALL_TYPES_VALUE, searchQuery: "" };
  const ids = (overrides) => filterAndSortAlertHistory(incidents, { ...controls, ...overrides }).map((item) => item.incident.alertId);

  it("lists one whose closures ran under both types, and counts it once in all", () => {
    assert.deepEqual(ids({ typeId: "planned-closure" }).sort(), ["101", "102", "103"]);
    assert.deepEqual(ids({ typeId: "suspension" }), ["102"]);
    assert.deepEqual(ids({ typeId: "delay" }).sort(), ["103", "ttc-route-2-warden"]);
    const counts = countAlertHistoryOptions(incidents, controls);
    assert.deepEqual(["planned-closure", "suspension", "delay", ALL_TYPES_VALUE].map(counts.type), [3, 1, 2, 4]);
    assert.equal(ids({ sortBy: "suspension" })[0], "102");
    assert.deepEqual(ids({ searchQuery: "suspension" }), ["102"]);
  });

  it("sorts by how long its closures ran, not how long it was listed", () => {
    assert.deepEqual(ids({ sortBy: SORT_LONGEST_DURATION }), ["102", "103", "ttc-route-2-warden", "101"]);
    assert.deepEqual(ids({ sortBy: SORT_SHORTEST_DURATION }), ["ttc-route-2-warden", "103", "102", "101"]);
  });
});
