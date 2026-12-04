import type {
  AlertHistoryEvent,
  AlertHistoryIncident,
} from "../app/alert-history-data";
import type { AlertHistoryMode } from "../app/alert-history-mode.ts";
import { canonicalNoticeRoute, noticeRouteLabel, regionalNoticeLine } from "../app/notice-filters.ts";
import type { NetworkId } from "../app/regional-data.ts";
import { surfaceNoticeCategoryLabel } from "../app/surface-notice-groups.ts";

export type AlertHistoryStatusFilter = "all" | "active" | "cleared";

export type AlertHistoryLineOption = {
  value: string;
  label: string;
  sortKey: number;
  lineId?: string | null;
  lineNumber?: string | null;
  lineName?: string | null;
  /** A notice route (canonical code), drawn with the Service Notices badge. */
  routeId?: string;
  regional?: boolean;
};

export type AlertHistorySortGroup = {
  id: string;
  label: string;
  options: AlertHistorySortOption[];
};

export type AlertHistorySortOption = {
  value: string;
  label: string;
  group?: "timing" | "duration" | "status" | "attributes" | "types";
  eventType: string | null;
  iconType?: string;
};

export type AlertHistoryTypeOption = {
  value: string;
  label: string;
  eventType: string | null;
  /** Listed under Alerts or Notices when both kinds are offered. */
  group?: "alerts" | "notices";
};

export type AlertHistoryViewItem = {
  incident: AlertHistoryIncident;
  latestEvent: AlertHistoryEvent;
  cleared: boolean;
};

export type AlertHistorySearchIndex = ReadonlyMap<AlertHistoryIncident, string>;

export type AlertHistoryFilterControls = {
  statusFilter: AlertHistoryStatusFilter;
  lineId: string;
  typeId?: string;
  searchQuery: string;
  sortBy?: string;
  since?: string;
  until?: string;
  /** Which network's routes a notice's route codes name (GO/UP line codes join their corridor). */
  network?: NetworkId;
  /** All Types lists the alerts only; notices are listed by their own types (`alertHistoryNoticesApart`). */
  noticesApart?: boolean;
};

export const ALL_LINES_VALUE = "all";
export const ALL_TYPES_VALUE = "all";
/** Every notice, where the alerts are listed apart from them. */
export const ALL_NOTICES_VALUE = "all-notices";
export const UNKNOWN_LINE_VALUE = "__unknown";
export const NO_ROUTE_VALUE = "__no-route";
const ROUTE_VALUE_PREFIX = "route:";
export const MOST_RECENT_SORT_VALUE = "most-recent";

export const SORT_MOST_RECENT = "most-recent";
export const SORT_OLDEST = "oldest";
export const SORT_LONGEST_DURATION = "longest-duration";
export const SORT_SHORTEST_DURATION = "shortest-duration";
export const SORT_ALERT_TYPE = "alert-type";
export const SORT_LINE = "line";
export const SORT_LOCATION_AZ = "location-az";
export const SORT_LOCATION_ZA = "location-za";
export const SORT_CAUSE_AZ = "cause-az";
export const SORT_MOST_UPDATES = "most-updates";
export const SORT_LEAST_UPDATES = "least-updates";
export const SORT_ACTIVE_FIRST = "active-first";
export const SORT_CLEARED_FIRST = "cleared-first";

const TTC_LINE_ORDER = new Map<string, number>([
  ["line-1", 1],
  ["line-2", 2],
  ["line-4", 4],
  ["line-5", 5],
  ["line-6", 6],
]);

const STANDARD_ALERT_TYPES = [
  "suspension",
  "delay",
  "reduced-speed-zone",
  "planned-closure",
];

const EVENT_TYPE_RANKS: Record<string, number> = {
  "suspension": 1,
  "delay": 2,
  "reduced-speed-zone": 3,
  "planned-closure": 4,
};

export function filterAndSortAlertHistory(
  incidents: AlertHistoryIncident[],
  controls: AlertHistoryFilterControls,
  searchIndex?: AlertHistorySearchIndex,
): AlertHistoryViewItem[] {
  const sortBy = controls.sortBy ?? MOST_RECENT_SORT_VALUE;
  const filtered = scanAlertHistory(incidents, controls, searchIndex).filter(alertHistoryMatcher(controls));

  return filtered.sort((a, b) => {
    const timeA = a.time;
    const timeB = b.time;

    switch (sortBy) {
      case SORT_OLDEST:
        return timeA - timeB;

      case SORT_LONGEST_DURATION: {
        const durA = getIncidentDuration(a.incident);
        const durB = getIncidentDuration(b.incident);
        if (durA !== durB) {
          return durB - durA;
        }
        return timeB - timeA;
      }

      case SORT_SHORTEST_DURATION: {
        const durA = endedDuration(a.incident) ?? Number.POSITIVE_INFINITY;
        const durB = endedDuration(b.incident) ?? Number.POSITIVE_INFINITY;
        if (durA !== durB) {
          return durA - durB;
        }
        return timeB - timeA;
      }

      case SORT_ALERT_TYPE: {
        const typeOrderA = getEventTypeSortRank(a.incident.eventType);
        const typeOrderB = getEventTypeSortRank(b.incident.eventType);
        if (typeOrderA !== typeOrderB) {
          return typeOrderA - typeOrderB;
        }
        return timeB - timeA;
      }

      case SORT_LINE: {
        const rankA = lineSortKey(a.incident);
        const rankB = lineSortKey(b.incident);
        if (rankA !== rankB) {
          return rankA - rankB;
        }
        const nameA = a.incident.lineName ?? a.incident.lineNumber ?? "";
        const nameB = b.incident.lineName ?? b.incident.lineNumber ?? "";
        const nameComp = nameA.localeCompare(nameB);
        if (nameComp !== 0) return nameComp;
        return timeB - timeA;
      }

      case SORT_LOCATION_AZ: {
        const locA = (a.incident.location || "").trim();
        const locB = (b.incident.location || "").trim();
        if (locA && !locB) return -1;
        if (!locA && locB) return 1;
        if (locA && locB) {
          const comp = locA.localeCompare(locB);
          if (comp !== 0) return comp;
        }
        return timeB - timeA;
      }

      case SORT_LOCATION_ZA: {
        const locA = (a.incident.location || "").trim();
        const locB = (b.incident.location || "").trim();
        if (locA && !locB) return -1;
        if (!locA && locB) return 1;
        if (locA && locB) {
          const comp = locB.localeCompare(locA);
          if (comp !== 0) return comp;
        }
        return timeB - timeA;
      }

      case SORT_CAUSE_AZ: {
        const causeA = (a.incident.cause || "").trim();
        const causeB = (b.incident.cause || "").trim();
        if (causeA && !causeB) return -1;
        if (!causeA && causeB) return 1;
        if (causeA && causeB) {
          const comp = causeA.localeCompare(causeB);
          if (comp !== 0) return comp;
        }
        return timeB - timeA;
      }

      case SORT_MOST_UPDATES: {
        const countA = getIncidentUpdateCount(a.incident);
        const countB = getIncidentUpdateCount(b.incident);
        if (countA !== countB) {
          return countB - countA;
        }
        return timeB - timeA;
      }

      case SORT_LEAST_UPDATES: {
        const countA = getIncidentUpdateCount(a.incident);
        const countB = getIncidentUpdateCount(b.incident);
        if (countA !== countB) {
          return countA - countB;
        }
        return timeB - timeA;
      }

      case SORT_ACTIVE_FIRST: {
        if (a.cleared !== b.cleared) {
          return a.cleared ? 1 : -1;
        }
        return timeB - timeA;
      }

      case SORT_CLEARED_FIRST: {
        if (a.cleared !== b.cleared) {
          return a.cleared ? -1 : 1;
        }
        return timeB - timeA;
      }

      case SORT_MOST_RECENT:
      default: {
        if (sortBy !== MOST_RECENT_SORT_VALUE) {
          const sortKey = normalizeEventTypeKey(sortBy);
          const aMatches = a.typeKeys.includes(sortKey);
          const bMatches = b.typeKeys.includes(sortKey);
          if (aMatches && !bMatches) return -1;
          if (!aMatches && bMatches) return 1;
        }
        return timeB - timeA;
      }
    }
  }).map(({ incident, latestEvent, cleared }) => ({ incident, latestEvent, cleared }));
}

/** The counts each filter menu shows: what the other filters, period and search leave for each option. */
export type AlertHistoryOptionCounts = {
  status: Record<AlertHistoryStatusFilter, number>;
  line: (lineId: string) => number;
  type: (typeId: string) => number;
};

/**
 * Every status, Line / Route and Type count in one pass. Each option's count is
 * what filterAndSortAlertHistory would list with that option chosen and the
 * other filters kept, so the menus agree with the list.
 */
export function countAlertHistoryOptions(
  incidents: AlertHistoryIncident[],
  controls: AlertHistoryFilterControls,
  searchIndex?: AlertHistorySearchIndex,
): AlertHistoryOptionCounts {
  const status: Record<AlertHistoryStatusFilter, number> = { all: 0, active: 0, cleared: 0 };
  const lines = new Map<string, number>();
  const types = new Map<string, number>();
  let linesTotal = 0;
  let typesTotal = 0;
  let noticesTotal = 0;
  const lineId = controls.lineId;
  const matchesType = typeMatcher(controls);

  for (const candidate of scanAlertHistory(incidents, controls, searchIndex)) {
    const statusOk = matchesStatus(candidate, controls.statusFilter);
    const lineOk = lineId === ALL_LINES_VALUE || candidate.lineValues.includes(lineId);
    const typeOk = matchesType(candidate);
    if (lineOk && typeOk) {
      status.all += 1;
      status[candidate.cleared ? "cleared" : "active"] += 1;
    }
    if (statusOk && typeOk) {
      linesTotal += 1;
      for (const value of candidate.lineValues) lines.set(value, (lines.get(value) ?? 0) + 1);
    }
    if (statusOk && lineOk) {
      if (candidate.notice) noticesTotal += 1;
      if (!candidate.notice || !controls.noticesApart) typesTotal += 1;
      for (const key of candidate.typeKeys) types.set(key, (types.get(key) ?? 0) + 1);
    }
  }

  return {
    status,
    line: (value) => (value === ALL_LINES_VALUE ? linesTotal : lines.get(value) ?? 0),
    type: (value) => {
      if (value === ALL_TYPES_VALUE) return typesTotal;
      if (value === ALL_NOTICES_VALUE) return noticesTotal;
      return types.get(normalizeEventTypeKey(value)) ?? 0;
    },
  };
}

type AlertHistoryCandidate = AlertHistoryViewItem & {
  /** The latest event's time, for sorting (0 when unreadable). */
  time: number;
  lineValues: string[];
  typeKeys: string[];
  /** Listed among notices (`listedAsNotice`). */
  notice: boolean;
};

type IncidentTimes = {
  latestEvent: AlertHistoryEvent | null;
  time: number;
  /** Each event's time, NaN when unreadable. */
  eventTimes: number[];
};

// Incidents are fresh objects per response and never mutated, so their parsed
// times are kept for as long as the response is.
const incidentTimesCache = new WeakMap<AlertHistoryIncident, IncidentTimes>();

function incidentTimes(incident: AlertHistoryIncident): IncidentTimes {
  const cached = incidentTimesCache.get(incident);
  if (cached) return cached;
  const latestEvent = selectLatestEvent(incident);
  const times: IncidentTimes = {
    latestEvent,
    time: latestEvent ? getEventTimestamp({ incident, latestEvent, cleared: false }) : 0,
    eventTimes: incident.events.map((event) => new Date(event.happenedAt).getTime()),
  };
  incidentTimesCache.set(incident, times);
  return times;
}

/** The incidents the period and search leave, with what the other filters and the sort read. */
function scanAlertHistory(
  incidents: AlertHistoryIncident[],
  controls: AlertHistoryFilterControls,
  searchIndex?: AlertHistorySearchIndex,
): AlertHistoryCandidate[] {
  const query = normalizeSearchText(controls.searchQuery);
  const windowStart = controls.since && controls.until ? new Date(controls.since).getTime() : Number.NaN;
  const windowEnd = controls.since && controls.until ? new Date(controls.until).getTime() : Number.NaN;
  // A missing or unreadable bound lists every event, as before.
  const windowed = !Number.isNaN(windowStart) && !Number.isNaN(windowEnd);

  const candidates: AlertHistoryCandidate[] = [];
  for (const incident of incidents) {
    const { latestEvent, time, eventTimes } = incidentTimes(incident);
    if (!latestEvent) continue;
    if (windowed && !eventTimes.some((at) => Number.isNaN(at) || (at >= windowStart && at < windowEnd))) continue;
    if (query && !incidentMatchesSearch(incident, query, searchIndex)) continue;
    candidates.push({
      incident,
      latestEvent,
      cleared: latestIncidentState(incident, latestEvent) === "cleared",
      time,
      lineValues: incidentLineValues(incident, controls.network),
      typeKeys: incidentTypeKeys(incident),
      notice: listedAsNotice(incident),
    });
  }
  return candidates;
}

/** The status, Line / Route and Type filters together. */
function alertHistoryMatcher(controls: AlertHistoryFilterControls) {
  const lineId = controls.lineId;
  const matchesType = typeMatcher(controls);
  return (candidate: AlertHistoryCandidate) => (
    matchesStatus(candidate, controls.statusFilter)
    && (lineId === ALL_LINES_VALUE || candidate.lineValues.includes(lineId))
    && matchesType(candidate)
  );
}

function typeMatcher({ typeId = ALL_TYPES_VALUE, noticesApart = false }: AlertHistoryFilterControls) {
  const typeKey = normalizeEventTypeKey(typeId);
  return (candidate: AlertHistoryCandidate) => {
    if (typeId === ALL_TYPES_VALUE) return !noticesApart || !candidate.notice;
    if (typeId === ALL_NOTICES_VALUE) return candidate.notice;
    return candidate.typeKeys.includes(typeKey);
  };
}

function matchesStatus(candidate: AlertHistoryCandidate, statusFilter: AlertHistoryStatusFilter) {
  if (statusFilter === "active") return !candidate.cleared;
  if (statusFilter === "cleared") return candidate.cleared;
  return true;
}

export function buildAlertHistorySearchIndex(
  incidents: AlertHistoryIncident[],
): AlertHistorySearchIndex {
  return new Map(incidents.map((incident) => [incident, buildIncidentSearchText(incident)]));
}

/** Every type an incident is listed under: a planned advisory whose closures ran is a suspension too. */
function incidentTypeKeys(incident: AlertHistoryIncident): string[] {
  return [...new Set([incident.eventType || "", ...(incident.alsoEventTypes ?? [])].map(normalizeEventTypeKey))];
}

/** How long it lasted, once over: for a planned advisory, its closures together, never its listing. */
function endedDuration(incident: AlertHistoryIncident): number | null {
  if (incident.plannedAdvisory) {
    const ended = (incident.closures ?? []).filter((closure) => closure.durationMinutes != null);
    return ended.length ? ended.reduce((sum, closure) => sum + (closure.durationMinutes ?? 0), 0) : null;
  }
  return incident.durationMinutes != null && incident.durationMinutes >= 0 ? incident.durationMinutes : null;
}

function getIncidentDuration(incident: AlertHistoryIncident): number {
  const ended = endedDuration(incident);
  if (ended !== null || incident.plannedAdvisory) return ended ?? -1;
  if (incident.status === "active" && incident.firstSeenAt) {
    const start = new Date(incident.firstSeenAt).getTime();
    if (!Number.isNaN(start)) {
      return Math.max(0, Math.round((Date.now() - start) / 60000));
    }
  }
  return -1;
}

function getEventTypeSortRank(eventType: string | null | undefined): number {
  if (!eventType) return 99;
  const key = normalizeEventTypeKey(eventType);
  return EVENT_TYPE_RANKS[key] ?? 50;
}

function getEventTimestamp(item: AlertHistoryViewItem): number {
  const isoString =
    item.latestEvent.happenedAt ??
    item.incident.latestEventAt ??
    item.incident.clearedAt ??
    item.incident.firstSeenAt ??
    "";
  const time = new Date(isoString).getTime();
  return Number.isNaN(time) ? 0 : time;
}

export function selectLatestEvent(
  incident: AlertHistoryIncident,
): AlertHistoryEvent | null {
  return incident.events.reduce<AlertHistoryEvent | null>((latest, event) => {
    if (!latest) return event;
    const eventTime = eventTimestamp(event);
    const latestTime = eventTimestamp(latest);
    if (eventTime !== latestTime) {
      return eventTime > latestTime ? event : latest;
    }
    return event.id > latest.id ? event : latest;
  }, null);
}

function latestIncidentState(
  incident: AlertHistoryIncident,
  latestEvent: AlertHistoryEvent,
) {
  return (incident.latestState || latestEvent.state).trim().toLowerCase();
}

function eventTimestamp(event: AlertHistoryEvent) {
  const timestamp = new Date(event.happenedAt).getTime();
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

function getIncidentUpdateCount(incident: AlertHistoryIncident) {
  return incident.events.filter((event) => event.state === "updated").length;
}

export function buildAlertHistoryLineOptions(
  incidents: AlertHistoryIncident[],
  network: NetworkId = "ttc",
): AlertHistoryLineOption[] {
  const byValue = new Map<string, AlertHistoryLineOption>();

  byValue.set(ALL_LINES_VALUE, {
    value: ALL_LINES_VALUE,
    label: "All Lines",
    sortKey: 0,
  });

  for (const incident of incidents) {
    if (isNoticeIncident(incident)) {
      for (const value of incidentLineValues(incident, network)) {
        if (!byValue.has(value)) byValue.set(value, noticeLineOption(value, network));
      }
      continue;
    }
    const value = lineValue(incident);
    if (byValue.has(value)) {
      continue;
    }
    byValue.set(value, {
      value,
      label: lineOptionLabel(incident),
      sortKey: lineSortKey(incident),
      lineId: incident.lineId,
      lineNumber: incident.lineNumber,
      lineName: incident.lineName,
    });
  }

  return Array.from(byValue.values()).sort((a, b) => {
    if (a.sortKey !== b.sortKey) {
      return a.sortKey - b.sortKey;
    }
    return a.label.localeCompare(b.label);
  });
}

/**
 * The rail alert kinds (always offered where the mode lists alerts) and each
 * notice category present. Notice options follow the alert ones; both carry
 * their group so `all` (and GO/UP `rail`) can head them Alerts and Notices.
 * Where notices are listed apart, each group starts with its own All.
 */
export function buildAlertHistoryTypeOptions(
  incidents: AlertHistoryIncident[],
  mode: AlertHistoryMode = "rail",
  noticesApart = false,
): AlertHistoryTypeOption[] {
  const alertOptions: AlertHistoryTypeOption[] = [];
  const noticeOptions: AlertHistoryTypeOption[] = [];
  const seen = new Set<string>();
  const add = (eventType: string) => {
    const key = normalizeEventTypeKey(eventType);
    if (seen.has(key)) return;
    seen.add(key);
    const notice = isNoticeEventType(key) || key === ADVISORY_EVENT_TYPE;
    (notice ? noticeOptions : alertOptions).push({
      value: key,
      label: formatAlertTypeName(eventType),
      eventType,
      group: notice ? "notices" : "alerts",
    });
  };

  if (mode !== "surface") STANDARD_ALERT_TYPES.forEach(add);
  for (const incident of incidents) {
    if (incident.eventType) add(incident.eventType);
  }
  noticeOptions.sort((a, b) => noticeTypeRank(a.value) - noticeTypeRank(b.value) || a.label.localeCompare(b.label));

  if (noticesApart) {
    return [
      { value: ALL_TYPES_VALUE, label: "All Alerts", eventType: null, group: "alerts" },
      ...alertOptions,
      ...(noticeOptions.length ? [{ value: ALL_NOTICES_VALUE, label: "All Notices", eventType: null, group: "notices" as const }] : []),
      ...noticeOptions,
    ];
  }
  return [
    { value: ALL_TYPES_VALUE, label: "All Types", eventType: null },
    ...alertOptions,
    ...noticeOptions,
  ];
}

/** Whether the type options mix alerts and notices, so the menu heads each group. */
export function alertHistoryTypeOptionsGrouped(options: AlertHistoryTypeOption[]) {
  return options.some((option) => option.group === "alerts") && options.some((option) => option.group === "notices");
}

/**
 * A Line / Route or Type selection the current options don't offer (after a
 * mode switch, say) falls back to All; one still offered is kept.
 */
export function availableAlertHistorySelection(
  value: string,
  options: ReadonlyArray<{ value: string }>,
  allValue = ALL_LINES_VALUE,
) {
  return value === allValue || options.some((option) => option.value === value) ? value : allValue;
}

export function buildAlertHistorySortGroups(): AlertHistorySortGroup[] {
  return [
    {
      id: "timing",
      label: "Timing",
      options: [
        { value: SORT_MOST_RECENT, label: "Most Recent", group: "timing", eventType: null, iconType: "clock" },
        { value: SORT_OLDEST, label: "Oldest", group: "timing", eventType: null, iconType: "history" },
      ],
    },
    {
      id: "duration",
      label: "Duration",
      options: [
        { value: SORT_LONGEST_DURATION, label: "Longest Duration", group: "duration", eventType: null, iconType: "duration-desc" },
        { value: SORT_SHORTEST_DURATION, label: "Shortest Duration", group: "duration", eventType: null, iconType: "duration-asc" },
      ],
    },
    {
      id: "status",
      label: "Status & Updates",
      options: [
        { value: SORT_ACTIVE_FIRST, label: "Active First", group: "status", eventType: null, iconType: "active" },
        { value: SORT_CLEARED_FIRST, label: "Cleared First", group: "status", eventType: null, iconType: "cleared" },
        { value: SORT_MOST_UPDATES, label: "Most Updates", group: "status", eventType: null, iconType: "most-updates" },
        { value: SORT_LEAST_UPDATES, label: "Least Updates", group: "status", eventType: null, iconType: "least-updates" },
      ],
    },
    {
      id: "attributes",
      label: "Line & Location",
      options: [
        { value: SORT_ALERT_TYPE, label: "Alert Type", group: "attributes", eventType: null, iconType: "alert-type" },
        { value: SORT_LINE, label: "Transit Line", group: "attributes", eventType: null, iconType: "line" },
        { value: SORT_LOCATION_AZ, label: "Location (A → Z)", group: "attributes", eventType: null, iconType: "location" },
        { value: SORT_LOCATION_ZA, label: "Location (Z → A)", group: "attributes", eventType: null, iconType: "location" },
        { value: SORT_CAUSE_AZ, label: "Cause (A → Z)", group: "attributes", eventType: null, iconType: "cause" },
      ],
    },
  ];
}

export function buildAlertHistorySortOptions(
  incidents?: AlertHistoryIncident[],
): AlertHistorySortOption[] {
  const groups = buildAlertHistorySortGroups();
  const options = groups.flatMap((g) => g.options);

  const seenValues = new Set<string>(options.map((o) => o.value));

  for (const type of STANDARD_ALERT_TYPES) {
    const key = normalizeEventTypeKey(type);
    if (!seenValues.has(key)) {
      seenValues.add(key);
      options.push({
        value: key,
        label: formatAlertTypeName(type),
        group: "types",
        eventType: type,
      });
    }
  }

  if (incidents) {
    for (const incident of incidents) {
      if (incident.eventType) {
        const key = normalizeEventTypeKey(incident.eventType);
        if (!seenValues.has(key)) {
          seenValues.add(key);
          options.push({
            value: key,
            label: formatAlertTypeName(incident.eventType),
            group: "types",
            eventType: incident.eventType,
          });
        }
      }
    }
  }

  return options;
}

/** A GO/UP notice Metrolinx posts about a line without a clear place, time or effect: no alert kind fits it. */
export const ADVISORY_EVENT_TYPE = "advisory";

const NOTICE_TYPE_ORDER = [ADVISORY_EVENT_TYPE, "notice-no-service", "notice-detour", "notice-bypass", "notice-service-change", "notice"];

function noticeTypeRank(key: string) {
  const rank = NOTICE_TYPE_ORDER.indexOf(key);
  return rank === -1 ? NOTICE_TYPE_ORDER.length : rank;
}

/** A recorded Service Notice (plan 18), rather than a rail alert. */
export function isNoticeIncident(incident: AlertHistoryIncident) {
  return incident.kind === "notice";
}

/** Whether the Type menu lists it under Notices: a Service Notice, or a GO/UP advisory, though recorded with the rail alerts. */
export function listedAsNotice(incident: AlertHistoryIncident) {
  return isNoticeIncident(incident) || normalizeEventTypeKey(incident.eventType) === ADVISORY_EVENT_TYPE;
}

/** Notice event types are `notice` or `notice-<category>`, apart from every rail kind. */
export function isNoticeEventType(eventType: string) {
  const normalized = (eventType || "").trim().toLowerCase();
  return normalized === "notice" || normalized.startsWith("notice-");
}

export function normalizeEventTypeKey(eventType: string): string {
  const normalized = (eventType || "").trim().toLowerCase();
  if (
    normalized === "suspension" ||
    normalized === "active-alert" ||
    normalized === "active_alert"
  ) {
    return "suspension";
  }
  if (normalized === "limited-service") return "delay";
  if (
    normalized === "reduced-speed-zone" ||
    normalized === "reduced_speed_zone"
  ) {
    return "reduced-speed-zone";
  }
  if (
    normalized === "planned-closure" ||
    normalized === "planned_closure" ||
    normalized === "closure"
  ) {
    return "planned-closure";
  }
  return normalized;
}

export function formatAlertTypeName(eventType: string): string {
  if (!eventType) return "Alert";
  const normalized = eventType.trim().toLowerCase();
  if (isNoticeEventType(normalized)) {
    return surfaceNoticeCategoryLabel(normalized.slice("notice-".length) || "notice");
  }
  if (
    normalized === "suspension" ||
    normalized === "active-alert" ||
    normalized === "active_alert"
  ) {
    return "Suspension";
  }
  if (normalized === "limited-service") return "Limited Service";
  if (normalized === "delay") {
    return "Delay";
  }
  if (
    normalized === "reduced-speed-zone" ||
    normalized === "reduced_speed_zone"
  ) {
    return "Reduced Speed Zone";
  }
  if (
    normalized === "planned-closure" ||
    normalized === "planned_closure" ||
    normalized === "closure"
  ) {
    return "Planned Advisory";
  }
  return eventType
    .split(/[-_\s]+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function incidentMatchesSearch(
  incident: AlertHistoryIncident,
  normalizedQuery: string,
  searchIndex?: AlertHistorySearchIndex,
): boolean {
  const searchable = searchIndex?.get(incident) ?? buildIncidentSearchText(incident);

  return normalizedQuery
    .split(" ")
    .every((token) => searchable.includes(token));
}

function buildIncidentSearchText(incident: AlertHistoryIncident): string {
  const eventTypeLabel = formatAlertTypeName(incident.eventType ?? "");
  return normalizeSearchText([
    incident.alertId,
    incident.sourceId,
    incident.lineId,
    incident.lineNumber,
    incident.lineName,
    incident.eventType,
    eventTypeLabel,
    ...(incident.alsoEventTypes ?? []).map(formatAlertTypeName),
    incident.title,
    incident.location,
    incident.displayDirection,
    incident.source,
    incident.cause,
    incident.status,
    ...noticeSearchTerms(incident),
    ...incident.events.flatMap((event) => [
      event.state,
      event.label,
      event.title,
      event.description,
      event.location,
      event.displayDirection,
      event.cause,
      event.source,
    ]),
  ].filter(Boolean).join(" "));
}

/** Route codes and their names, stops by number and name, and the notice's kind. */
function noticeSearchTerms(incident: AlertHistoryIncident): Array<string | null | undefined> {
  if (!isNoticeIncident(incident)) return [];
  const regional = incident.alertId.startsWith("regional-");
  const routes = (incident.routeIds ?? []).map(canonicalNoticeRoute).filter(Boolean);
  return [
    ...(incident.routeIds ?? []),
    ...routes.map((route) => noticeRouteLabel(route, regional)),
    ...(incident.stops ?? []).flatMap((stop) => [stop.stopId, stop.stopName]),
    incident.routeType,
    incident.category ? surfaceNoticeCategoryLabel(incident.category) : null,
    incident.timing,
  ];
}

function normalizeSearchText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function lineValue(incident: AlertHistoryIncident): string {
  return incident.lineId || UNKNOWN_LINE_VALUE;
}

const lineValueCache = new WeakMap<AlertHistoryIncident, { network: NetworkId; values: string[] }>();

/**
 * The Line / Route values an incident falls under: an alert's line, or each
 * route a notice names (canonical, so GT is KI). On GO/UP a rail line code
 * joins its corridor's option; a notice naming no route is No Route Specified.
 */
export function incidentLineValues(incident: AlertHistoryIncident, network: NetworkId = "ttc"): string[] {
  if (!isNoticeIncident(incident)) return [lineValue(incident)];
  const cached = lineValueCache.get(incident);
  if (cached?.network === network) return cached.values;
  const routes = [...new Set((incident.routeIds ?? []).map(canonicalNoticeRoute).filter(Boolean))];
  const values = routes.length
    ? [...new Set(routes.map((route) => (network === "regional" ? regionalNoticeLine(route)?.id : null) ?? `${ROUTE_VALUE_PREFIX}${route}`))]
    : [NO_ROUTE_VALUE];
  lineValueCache.set(incident, { network, values });
  return values;
}

function noticeLineOption(value: string, network: NetworkId): AlertHistoryLineOption {
  if (value === NO_ROUTE_VALUE) {
    return { value, label: "No Route Specified", sortKey: Number.MAX_SAFE_INTEGER };
  }
  if (value.startsWith(ROUTE_VALUE_PREFIX)) {
    const route = value.slice(ROUTE_VALUE_PREFIX.length);
    return { value, label: noticeRouteLabel(route, network === "regional"), sortKey: routeSortKey(route), routeId: route, regional: network === "regional" };
  }
  const line = regionalNoticeLine(value.replace(/^regional-/, ""));
  return {
    value,
    label: line ? `Line ${line.number} ${line.name}` : value,
    sortKey: 999,
    lineId: value,
    lineNumber: line?.number ?? null,
    lineName: line?.name ?? null,
  };
}

/** Routes follow the lines, in route-number order. */
function routeSortKey(route: string) {
  const number = Number.parseInt(route, 10);
  return Number.isFinite(number) ? 1_000 + number : 100_000;
}

function lineOptionLabel(incident: AlertHistoryIncident): string {
  if (!incident.lineNumber) {
    return "Line Unavailable";
  }
  return incident.lineName
    ? `Line ${incident.lineNumber} ${incident.lineName}`
    : `Line ${incident.lineNumber}`;
}

function lineSortKey(incident: AlertHistoryIncident): number {
  if (isNoticeIncident(incident)) {
    const route = incident.routeIds?.[0];
    return route ? routeSortKey(canonicalNoticeRoute(route)) : Number.MAX_SAFE_INTEGER;
  }
  if (incident.lineId) {
    const knownOrder = TTC_LINE_ORDER.get(incident.lineId);
    if (knownOrder !== undefined) {
      return knownOrder;
    }
  }

  const parsedLineNumber = Number.parseInt(incident.lineNumber ?? "", 10);
  if (Number.isFinite(parsedLineNumber)) {
    return parsedLineNumber;
  }

  return 999;
}
