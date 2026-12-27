import { RUSH_HOUR_ONLY, lineScheduleGap } from "./line-schedule.ts";
import { PLANNED_CLOSURE_IN_EFFECT, serviceEffectLabel } from "./alert-categories.ts";
import { suppliedAlertCause } from "./alert-cause.ts";
import { commutesByTripTimes, type ImpactCommute } from "./commute-data.ts";
import { impactDirectionLabel } from "./entire-line.ts";
import { formatCompactDuration } from "./impact-time.ts";
import type { ActiveAlert, DelayAlert, IncidentRiderDetails, ImpactKind, LineStatus, PlannedClosure, ReducedSpeedZone } from "./linewatch-data.ts";
import { upcomingCountdown } from "./planned-advisory-status.ts";
import { formatServiceDay, lastServiceDay, serviceDayRange, serviceEndTime } from "./planned-advisory-schedule.ts";
import { unclearNoticeLabel } from "./line-advisories.ts";
import { countReducedSpeedZones } from "./reduced-speed-zone-count.ts";
import { isGoBusNotice, type SurfaceNoticeDetail } from "./surface-notice-data.ts";
import { compareSurfaceNotices } from "./surface-notice-groups.ts";

type CurrentServiceData = {
  networkId?: "ttc" | "regional";
  snapshot?: { savedAt: number | null };
  activeAlerts: ActiveAlert[];
  delays: DelayAlert[];
  reducedSpeedZones: ReducedSpeedZone[];
  plannedClosures: PlannedClosure[];
  lineStatuses: LineStatus[];
  generatedAt: { live: boolean };
  availability: "available" | "degraded" | "unavailable" | "fixture";
};
export type CurrentServiceRow = IncidentRiderDetails & {
  id: string;
  kind: ImpactKind;
  iconKind?: ImpactKind;
  lineId: string;
  lineNumber: string;
  condition: string;
  location: string;
  timing?: string;
  timingTarget?: string | null;
  cause?: string | null;
  updatedAt?: string | null;
  /** Card footer anchor; set only for unplanned rows without a service window. */
  postedAt?: string | null;
  direction?: string | null;
  shuttle: boolean;
  /** A planned window starting within 24h that has not begun; replacement service reads in the future tense. */
  notStarted?: boolean;
  priority: number;
};

export function windowTime(value: string | null | undefined, now: number, ending = false) {
  const time = Date.parse(value || "");
  if (!Number.isFinite(time)) return undefined;
  const dateFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" });
  const day = now > 0 && dateFormat.format(time) === dateFormat.format(now)
    ? "today"
    : new Intl.DateTimeFormat("en-US", { timeZone: "America/Toronto", weekday: "short" }).format(time);
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: "America/Toronto", hour: "numeric", minute: "2-digit", hour12: true }).format(time);
  const label = `${day} at ${clock}`;
  const remaining = remainingWindowTime(time, now);
  return `${ending ? "Ends " : ""}${label}${remaining ? ` (${remaining})` : ""}`;
}

const torontoDayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" });
const torontoWeekday = new Intl.DateTimeFormat("en-US", { timeZone: "America/Toronto", weekday: "short" });
const DAY_MS = 24 * 60 * 60 * 1000;

/** "Today", "Tomorrow", "Sun" within the week, else "Sun, Dec 6". */
function serviceDayName(time: number, now: number): string | undefined {
  if (!Number.isFinite(time)) return undefined;
  if (now > 0) {
    const day = torontoDayKey.format(time);
    if (day === torontoDayKey.format(now)) return "Today";
    if (day === torontoDayKey.format(now + DAY_MS)) return "Tomorrow";
    if (time - now > 6 * DAY_MS) return formatServiceDay(time) ?? undefined;
  }
  return torontoWeekday.format(time);
}

type ClosureWindow = Pick<PlannedClosure, "activeNow" | "activeWindowStart" | "activeWindowEnd" | "nextWindowStart" | "nextWindowEnd" | "windowPrecision" | "windowDates">;

/**
 * Current Service timing for a planned closure. GO/UP service-day windows name days, not the
 * midnight bounds they are stored with ("Through Sun", "All Day Sat – Sun"); GO/UP's posted period
 * makes no claim at all. Otherwise the window's end ("Ends Mon at 3:30 AM (1d 13h)") or start.
 */
export function plannedClosureTiming(closure: ClosureWindow | undefined, now: number, inEffect: boolean): string | undefined {
  if (!closure || closure.windowPrecision === "source-period") return undefined;
  const end = closure.activeWindowEnd ?? closure.nextWindowEnd;
  if (closure.windowPrecision === "service-days") {
    // A stated end time ("until 12:00 on Dec. 1") is named like any timed end.
    const endTime = serviceEndTime(end);
    if (inEffect && endTime) return windowTime(end, now, true);
    if (inEffect) {
      const through = serviceDayName(lastServiceDay(end) ?? Number.NaN, now);
      return through ? `Through ${through}` : undefined;
    }
    const start = Date.parse(closure.nextWindowStart || "");
    const first = serviceDayName(start, now);
    const last = serviceDayName(lastServiceDay(closure.nextWindowEnd) ?? Number.NaN, now);
    if (!first) return serviceDayRange(closure, closure.nextWindowStart, closure.nextWindowEnd) ?? undefined;
    if (endTime) return `${first}${last && last !== first ? ` – ${last}` : ""}, until ${endTime}`;
    return `All Day ${first}${last && last !== first ? ` – ${last}` : ""}`;
  }
  return inEffect ? windowTime(end, now, true) : windowTime(closure.nextWindowStart, now);
}

function remainingWindowTime(time: number, now: number): string | undefined {
  if (!Number.isFinite(now) || now <= 0 || time <= now) return undefined;
  return formatCompactDuration(time - now);
}

export function windowCountdownStage(value: string | null | undefined, now: number) {
  const remaining = Date.parse(value || "") - now;
  if (!Number.isFinite(remaining) || now <= 0 || remaining <= 0) return undefined;
  return remaining <= 15 * 60_000 ? "imminent" : remaining <= 60 * 60_000 ? "soon" : "distant";
}

export function getPlannedClosureCountBadgeLabel(count: number): string {
  if (count <= 1) {
    return "1 Planned Advisory";
  }
  return `${count} Planned Advisories`;
}

function incidentRiderDetails(incident: IncidentRiderDetails & { cause?: string | null; updatedAt?: string | null }) {
  return {
    cause: incident.cause,
    updatedAt: incident.updatedAt,
    publishedAt: incident.publishedAt,
    replacementService: incident.replacementService,
    replacementSkippedStations: incident.replacementSkippedStations,
    maximumDelayMinutes: incident.maximumDelayMinutes,
    serviceEffect: incident.serviceEffect,
  };
}

/**
 * "GO Buses Replace Trains", or undefined when the source names no replacement.
 * `future` words it for a planned window that has not started ("GO Buses Will Replace Trains").
 */
export function replacementServiceLabel(replacementService: IncidentRiderDetails["replacementService"], future = false) {
  const buses = replacementService === "go-bus" ? "GO Buses" : replacementService === "bus" ? "Buses" : undefined;
  return buses && `${buses} ${future ? "Will Replace" : "Replace"} Trains`;
}

/** TTC shuttle buses, in the tense of their window: running now, or yet to start. */
export function shuttleServiceLabel(future = false) {
  return future ? "Shuttle Buses Will Run" : "Shuttle Buses Running";
}

/** "Bloor, Mount Dennis and Weston" for stops a replacement service skips. */
export function skippedStationsLabel(stations: IncidentRiderDetails["replacementSkippedStations"]) {
  const names = (stations ?? []).map(name => name.trim()).filter(Boolean);
  if (names.length <= 1) return names[0];
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * When an unplanned incident was posted. Planned notices are posted long before
 * they start, so they keep their window timing instead. GO/UP supplies a
 * publication time (its active-period start is a service-day boundary). TTC
 * sets an unplanned alert's active-period start to its posting time.
 */
function unplannedPostedAt(
  incident: IncidentRiderDetails & { startedAt?: string | null },
  networkId: CurrentServiceData["networkId"],
) {
  return incident.publishedAt ?? (networkId === "regional" ? undefined : incident.startedAt);
}

/** Optional, source-reported facts only; generic classifier fallbacks add no rider information. */
export function incidentFacts(row: CurrentServiceRow, now = 0) {
  const cause = suppliedAlertCause(row.cause);
  const delay = row.maximumDelayMinutes;
  const posted = Date.parse(row.postedAt || "");
  return {
    cause: cause && !/^(unknown|other(?: cause)?|metrolinx service update|modified trip|no service|delay(?:s)?)$/i.test(cause.replace(/_/g, " ").trim()) ? cause : undefined,
    service: [
      Number.isInteger(delay) && delay! > 0 ? `Reported Delay: ${delay} min` : undefined,
      replacementServiceLabel(row.replacementService, row.notStarted),
      row.replacementService && skippedStationsLabel(row.replacementSkippedStations)
        ? `Buses Skip ${skippedStationsLabel(row.replacementSkippedStations)}` : undefined,
    ].filter(Boolean).join(" · "),
    // A future anchor is not yet posted; never render it as an elapsed age.
    postedAt: Number.isFinite(posted) && (now <= 0 || posted <= now) ? row.postedAt! : undefined,
  };
}

/** Presentation of the dashboard's already time-gated impacts, never a second feed. */
export function currentServiceSummary(data: CurrentServiceData, now = 0) {
  const fresh = data.generatedAt.live && data.availability !== "unavailable" && data.availability !== "fixture";
  if (data.snapshot?.savedAt != null) now = data.snapshot.savedAt;
  if (!fresh && data.snapshot?.savedAt == null) return { fresh: false, rows: [] as CurrentServiceRow[], unaffected: [] as LineStatus[], upcoming: [] as PlannedClosure[] };
  const rows: CurrentServiceRow[] = data.activeAlerts.map((alert) => {
    const closure = data.plannedClosures.find(item => item.id === (alert.relatedPlannedClosureId || alert.id));
    const planned = alert.severity === "planned" || !!closure || !!alert.relatedPlannedClosureId;
    return ({
    id: alert.id,
    kind: alert.severity === "delay" ? "delay" : "suspension",
    lineId: alert.lineId, lineNumber: alert.lineNumber,
    condition: planned ? "Planned Closure in Effect" : /\bbypass(?:ing|ed)?\b/i.test(alert.title) ? "Bypassing Station" : alert.severity === "delay" ? "Delays" : alert.severity === "planned" ? "Closure in effect" : "No Service",
    iconKind: planned ? "suspension" : undefined,
    timing: planned
      ? closure?.windowPrecision ? plannedClosureTiming(closure, now, true) : windowTime(closure?.activeWindowEnd, now, true)
      : undefined,
    timingTarget: planned ? closure?.activeWindowEnd : undefined,
    location: alert.location || alert.title,
    direction: impactDirectionLabel(alert), shuttle: alert.shuttle,
    ...incidentRiderDetails(alert),
    postedAt: planned ? undefined : unplannedPostedAt(alert, data.networkId),
    priority: alert.severity === "delay" ? 1 : 0,
  });
  });
  for (const delay of data.delays) {
    if (rows.some((row) => row.id === delay.id && row.lineId === delay.lineId)) continue;
    const closure = data.plannedClosures.find(item => item.id === delay.relatedPlannedClosureId);
    const timing = windowTime(delay.activeWindowEnd ?? closure?.activeWindowEnd, now, true);
    rows.push({ id: delay.id, kind: "delay", lineId: delay.lineId, lineNumber: delay.lineNumber,
      condition: delay.serviceEffect === "limited-service"
        ? "Limited Service"
        : delay.serviceEffect === "residual-delays"
          ? "Residual Delays"
          : "Delays",
      timing,
      timingTarget: delay.activeWindowEnd ?? closure?.activeWindowEnd,
      location: delay.location || delay.title, direction: impactDirectionLabel(delay), shuttle: !!delay.shuttle,
      priority: 1, ...incidentRiderDetails(delay),
      // One time anchor per card: a scheduled end outranks the posting time.
      postedAt: timing || delay.relatedPlannedClosureId ? undefined : unplannedPostedAt(delay, data.networkId) });
  }
  // Published windows starting within 24 hours (or active now) qualify as current service entries.
  const qualifyingClosures = data.plannedClosures.filter((closure) => {
    const start = Date.parse(closure.nextWindowStart || "");
    const end = Date.parse(closure.nextWindowEnd || "");
    return now > 0 && !closure.activeNow && Number.isFinite(start) && Number.isFinite(end)
      && end > start && end > now && start <= now + 24 * 60 * 60 * 1000
      && !data.activeAlerts.some((alert) => alert.id === closure.id || alert.relatedPlannedClosureId === closure.id);
  }).sort((a, b) => Date.parse(a.nextWindowStart!) - Date.parse(b.nextWindowStart!) || a.id.localeCompare(b.id));

  for (const closure of qualifyingClosures) {
    const start = Date.parse(closure.nextWindowStart!);
    const active = start <= now;
    rows.push({
      id: closure.id,
      kind: "planned-closure",
      lineId: closure.lineId,
      lineNumber: closure.lineNumber,
      condition: closure.serviceEffect === "limited-service"
        ? active ? "Limited Service" : "Planned Limited Service"
        : active ? "Planned Closure in Effect" : "Upcoming Closure",
      iconKind: active ? closure.serviceEffect === "limited-service" ? "delay" : "suspension" : undefined,
      timing: closure.windowPrecision
        ? plannedClosureTiming(closure, now, active)
        : windowTime(active ? closure.nextWindowEnd : closure.nextWindowStart, now, active),
      timingTarget: active ? closure.nextWindowEnd : closure.nextWindowStart,
      location: closure.location || closure.title,
      direction: impactDirectionLabel(closure),
      ...incidentRiderDetails(closure),
      shuttle: closure.shuttle,
      notStarted: !active,
      priority: active ? 0 : 2,
    });
  }

  // Planned notices can lack structured service windows. Keep them discoverable
  // as badges without treating their publication/validity dates as a schedule.
  const upcoming = data.plannedClosures.filter((closure) => {
    if (closure.activeNow || data.activeAlerts.some((alert) => alert.id === closure.id || alert.relatedPlannedClosureId === closure.id)) return false;
    const start = Date.parse(closure.nextWindowStart || "");
    const end = Date.parse(closure.nextWindowEnd || "");
    if (!closure.nextWindowStart && !closure.nextWindowEnd) return true;
    return now > 0 && Number.isFinite(start) && Number.isFinite(end)
      && end > start && end > now && start > now + 24 * 60 * 60 * 1000;
  }).sort((a, b) => Date.parse(a.nextWindowStart || "") - Date.parse(b.nextWindowStart || "") || a.id.localeCompare(b.id));

  // Stable within severity and line: source timestamp changes must not move a row.
  const lineOrder = new Map(data.lineStatuses.map((line, index) => [line.id, index]));
  rows.sort((a, b) => a.priority - b.priority || (lineOrder.get(a.lineId) ?? 99) - (lineOrder.get(b.lineId) ?? 99) || a.id.localeCompare(b.id));
  const affected = new Set([...rows.map((row) => row.lineId), ...(data.reducedSpeedZones ?? []).map((rsz) => rsz.lineId)]);
  return { fresh, rows: data.snapshot ? rows.map((row) => ({ ...row, condition: `Last reported: ${row.condition}`, timing: undefined, timingTarget: undefined })) : rows, unaffected: fresh ? data.lineStatuses.filter((line) => !affected.has(line.id)) : [], upcoming };
}

/** Notices in effect for the surface preview: TTC streetcars and buses, or GO buses. */
export function currentSurfaceNotices(
  notices: SurfaceNoticeDetail[],
  now: number,
  networkId: "ttc" | "regional",
) {
  return notices.filter((notice) => {
    if (networkId === "regional" && !isGoBusNotice(notice)) return false;
    const start = notice.startAt ? Date.parse(notice.startAt) : null;
    const end = notice.endAt ? Date.parse(notice.endAt) : null;
    return (start === null || Number.isFinite(start) && start <= now)
      && (end === null || Number.isFinite(end) && end > now);
  }).sort((a, b) => compareSurfaceNotices(a, b, "importance", undefined, networkId === "ttc"));
}

/**
 * The incident card header for a planned advisory that has not begun: "Planned
 * Limited Service" when the source says so, otherwise "Planned Closure" (as
 * getCanonicalAlertTitle titles upcoming planned rows). Upcoming cards share it.
 */
export function plannedAdvisoryHeader(incident: IncidentRiderDetails): string {
  return incident.serviceEffect === "limited-service" ? serviceEffectLabel(incident, true) : "Planned Closure";
}

export function getCanonicalAlertTitle(row: CurrentServiceRow): string {
  const isSnapshot = row.condition.startsWith("Last reported: ");
  const rawCondition = isSnapshot ? row.condition.replace(/^Last reported:\s*/, "") : row.condition;

  let title = "Suspension";
  if (row.serviceEffect === "limited-service") {
    title = serviceEffectLabel(row, row.priority === 2);
  } else if (row.serviceEffect === "residual-delays" || rawCondition === "Residual Delays") {
    title = "Residual Delays";
  } else if (
    rawCondition === "Planned Closure in Effect" ||
    rawCondition === "Closure in effect" ||
    (row.kind === "planned-closure" && row.iconKind === "suspension")
  ) {
    title = "Planned Closure in Effect";
  } else if (
    rawCondition === "Upcoming Closure" ||
    rawCondition === "Planned Closure" ||
    row.kind === "planned-closure"
  ) {
    title = "Planned Closure";
  } else if (
    row.kind === "delay" ||
    rawCondition === "Delays" ||
    rawCondition === "Delay"
  ) {
    title = "Delay";
  } else if (/bypass/i.test(rawCondition)) {
    title = "Bypassing Station";
  } else if (
    row.kind === "suspension" ||
    rawCondition === "No Service" ||
    rawCondition === "Active Alert"
  ) {
    title = "Suspension";
  } else {
    title = rawCondition;
  }

  return isSnapshot ? `Last reported: ${title}` : title;
}

/**
 * Compact incident copy shared by desktop and mobile status views. A planned
 * advisory that has not begun says when it starts in the Upcoming cards'
 * countdown words, so the card above the Upcoming list reads "Planned Closure ·
 * Tonight" rather than "Upcoming"; without a start time (a saved snapshot, or
 * before the clock is read) it says "Upcoming".
 */
export function currentServiceIncidentPresentation(row: CurrentServiceRow, now = 0) {
  const title = getCanonicalAlertTitle(row)
    .replace(/\blimited service\b/i, "Limited Service")
    .replace("Planned Closure in Effect", PLANNED_CLOSURE_IN_EFFECT)
    .replace("Suspension", row.condition.endsWith("No Service") ? "No Service" : "Suspension")
    .replace("Last reported:", "Last Reported:");
  const startsIn = row.priority === 2
    ? upcomingCountdown(Date.parse(row.timingTarget ?? ""), now) ?? "Upcoming"
    : undefined;
  const timing = row.timing;
  return {
    title: startsIn ? `${title} · ${startsIn}` : title,
    timing: timing && row.priority === 2 && !/^(Starts|Ends|Through|All Day) /.test(timing)
      ? `Starts ${timing}`
      : timing,
  };
}

export type LineStatusPresentationState =
  | "normal"
  | "not-scheduled"
  | "reduced-speed-zones"
  | "running"
  | "closed"
  | "ready"
  | "delay"
  | "suspension"
  | "unavailable"
  | "snapshot";

export type LineStatusPresentation = {
  state: LineStatusPresentationState;
  label: string;
  isNormal: boolean;
  hasRsz: boolean;
  rszCount?: number;
  /** GO/UP Service Notices, listed beside Reduced Speed Zones; information only, so a line keeps its green "Normal Service". */
  serviceNoticeCount?: number;
  advisoryCount?: number;
  /** The timetable's word under the label: when the next trains are, or that they run at rush hour only. */
  note?: string;
  qualifiers?: { kind: "reduced-speed-zones" | "planned-closure" | "unclear-notices"; label: string }[];
};

export function lineStatusDescription(presentation: LineStatusPresentation): string {
  return [
    presentation.label,
    ...(presentation.note ? [presentation.note] : []),
    ...(presentation.qualifiers ?? []).map(({ label }) => label),
    ...(presentation.advisoryCount ? [`+ ${lineAdvisoryCountLabel(presentation.advisoryCount)}`] : []),
  ].join(", ");
}

/**
 * The status for a view that lists upcoming planned advisories as their own
 * cards (Current Service's Upcoming): the line keeps its yellow "Normal
 * Service" and qualifiers, since non-urgent disruptions still exist, but its
 * count covers only Reduced Speed Zones, which have no card.
 */
export function withUpcomingListedSeparately(presentation: LineStatusPresentation): LineStatusPresentation {
  if (!presentation.qualifiers?.some(({ kind }) => kind === "planned-closure")) return presentation;
  return { ...presentation, advisoryCount: (presentation.rszCount ?? 0) || undefined };
}

/**
 * Adds a line's Service Notices to its count, and nothing else unless one does not say how it affects
 * trains (`unclear`): then a normal line is not an all-clear. It keeps "Normal Service", in yellow, with an
 * Unclear Notice qualifier, and follows lines with other advisories; its status is never set by it.
 */
function withServiceNotices(presentation: LineStatusPresentation, count: number, unclear = 0): LineStatusPresentation {
  if (!count || !["normal", "not-scheduled", "running", "reduced-speed-zones"].includes(presentation.state)) return presentation;
  const counted = { ...presentation, serviceNoticeCount: count, advisoryCount: (presentation.advisoryCount ?? 0) + count };
  // A line with no trains today claims no all-clear for a notice to take back.
  if (unclear <= 0 || presentation.state === "not-scheduled") return counted;
  return {
    ...counted,
    state: presentation.state === "normal" ? "running" : presentation.state,
    isNormal: false,
    qualifiers: [...(presentation.qualifiers ?? []), { kind: "unclear-notices", label: unclearNoticeLabel(unclear) }],
  };
}

/** What a line's Other Advisories heading counts: the pills under it. */
function otherAdvisoryCount(counts: Pick<LineStatusPresentation, "rszCount" | "serviceNoticeCount">): number {
  return (counts.rszCount ?? 0) + (counts.serviceNoticeCount ?? 0);
}

export function lineAdvisoryCountLabel(count: number): string {
  return `${count} ${count === 1 ? "Advisory" : "Advisories"}`;
}

export function getLineStatusPresentation(
  line: LineStatus,
  data: CurrentServiceData,
  summary: { fresh: boolean; rows: CurrentServiceRow[]; upcoming?: PlannedClosure[] },
): LineStatusPresentation {
  if (data.snapshot) {
    return {
      state: "snapshot",
      label: data.snapshot.savedAt != null ? (line.statusLabel || "Saved Status") : "Current Status Unknown",
      isNormal: false,
      hasRsz: false,
    };
  }

  if (data.availability === "fixture") {
    return {
      state: "snapshot",
      label: line.statusLabel || "Demo Status",
      isNormal: false,
      hasRsz: false,
    };
  }

  if (!summary.fresh || data.availability === "unavailable" || !data.generatedAt?.live) {
    return {
      state: "unavailable",
      label: "Current Status Unavailable",
      isNormal: false,
      hasRsz: false,
    };
  }

  const rawStatus = (line.status || "").toLowerCase();
  const rawStatusLabel = (line.statusLabel || "").toLowerCase();

  if (rawStatus === "closed" || rawStatusLabel === "closed") {
    return {
      state: "closed",
      label: line.statusLabel || "Closed",
      isNormal: false,
      hasRsz: false,
    };
  }

  if (rawStatus === "ready" || rawStatusLabel.includes("not running") || rawStatusLabel.includes("ready")) {
    return {
      state: "ready",
      label: line.statusLabel || "Not Running",
      isNormal: false,
      hasRsz: false,
    };
  }

  if (rawStatus === "delay" || rawStatusLabel.includes("delay")) {
    return {
      state: "delay",
      label: line.statusLabel || "Delays",
      isNormal: false,
      hasRsz: false,
    };
  }

  if (rawStatus === "suspension" || rawStatusLabel.includes("no service")) {
    return {
      state: "suspension",
      label: line.statusLabel || "No Service",
      isNormal: false,
      hasRsz: false,
    };
  }

  const rszList = (data.reducedSpeedZones ?? []).filter((rsz) => rsz.lineId === line.id);
  const closureCount = (summary.upcoming ?? []).filter((closure) => closure.lineId === line.id).length;
  // The timetable, not a disruption: a reported one has returned above, or has its own card.
  const gap = lineScheduleGap(line.schedule);
  if (gap) {
    return {
      state: "not-scheduled",
      label: gap.label,
      isNormal: false,
      hasRsz: false,
      advisoryCount: closureCount || undefined,
      qualifiers: closureCount > 0 ? [{ kind: "planned-closure", label: "Advisory Planned" }] : undefined,
    };
  }
  const note = line.schedule?.rushHourOnly ? RUSH_HOUR_ONLY : undefined;
  if (rszList.length > 0 || closureCount > 0) {
    const rszCount = countReducedSpeedZones(rszList);
    const qualifiers: NonNullable<LineStatusPresentation["qualifiers"]> = [];
    if (rszList.length > 0) qualifiers.push({ kind: "reduced-speed-zones", label: "Speed Zones" });
    if (closureCount > 0) qualifiers.push({ kind: "planned-closure", label: "Advisory Planned" });
    return {
      state: rszList.length > 0 ? "reduced-speed-zones" : "running",
      label: "Normal Service",
      note,
      isNormal: false,
      hasRsz: rszList.length > 0,
      rszCount: rszList.length > 0 ? rszCount : undefined,
      advisoryCount: rszCount + closureCount,
      qualifiers,
    };
  }

  return {
    state: "normal",
    label: "Normal Service",
    note,
    isNormal: true,
    hasRsz: false,
  };
}

/** Remaining lines: reported disruption, upcoming work, other advisories, status not known, then normal. */
function remainingLineRank(presentation: LineStatusPresentation, upcoming: PlannedClosure[]): number {
  if (presentation.state === "suspension") return 0;
  if (presentation.state === "delay") return 1;
  if (upcoming.length > 0) return 2;
  if (presentation.hasRsz) return 3;
  // No trains today is as planned, so the line stays in its place among those running normally.
  return presentation.isNormal || presentation.state === "not-scheduled" ? 5 : 4;
}

/** When a line's first dated upcoming work starts; undated work follows dated work. */
function firstUpcomingStart(upcoming: PlannedClosure[]): number {
  return Math.min(...upcoming.map((closure) => {
    const start = Date.parse(closure.nextWindowStart || "");
    return Number.isFinite(start) ? start : Number.MAX_SAFE_INTEGER;
  }), Number.MAX_SAFE_INTEGER);
}

/**
 * Impact IDs promoted for a signed-in rider in Current Service: impacts affecting
 * a saved commute during its trip times, or involving one of their saved stations.
 * Upcoming work that misses every watched commute leg's trip times stays muted
 * unless it also involves a saved station.
 */
export function relevantCurrentServiceImpactIds(
  commutesByImpact?: Map<string, ImpactCommute[]>,
  savedStationImpactIds?: ReadonlySet<string>,
): Set<string> {
  const relevant = new Set<string>();
  if (commutesByImpact) {
    for (const [impactId, commutes] of commutesByImpact) {
      if (commutesByTripTimes(commutes).during.length > 0) {
        relevant.add(impactId);
      }
    }
  }
  if (savedStationImpactIds) {
    for (const impactId of savedStationImpactIds) {
      relevant.add(impactId);
    }
  }
  return relevant;
}

/**
 * Current Service's lines, most pressing first, for TTC and GO/UP alike. `affected` lines have an
 * incident card, ranked by their worst one: no service or a closure in effect, delays, then work
 * starting within 24 hours. `remaining` lines follow: upcoming work (soonest first), Reduced Speed
 * Zones only, status not known, and normal service last. When `relevantImpactIds` is supplied for
 * a signed-in rider, lines and cards affecting their saved commutes (during trip times) or saved
 * stations lead within their section while preserving severity/date order inside each tier. Ties
 * keep the network's line order, so polling never moves a line whose service has not changed.
 */
export function currentServiceLineGroups(
  data: CurrentServiceData,
  summary: ReturnType<typeof currentServiceSummary>,
  relevantImpactIds?: ReadonlySet<string>,
  /** lineServiceNoticeCounts */
  serviceNoticeCounts?: ReadonlyMap<string, number>,
  /** lineUnclearNoticeCounts: those of them that do not say how they affect trains. */
  unclearNoticeCounts?: ReadonlyMap<string, number>,
) {
  const isRelevant = (id: string) => Boolean(relevantImpactIds?.has(id));
  const hasRelevance = Boolean(relevantImpactIds && relevantImpactIds.size > 0);
  const lines = data.lineStatuses.map((line) => {
    const rawRows = summary.rows.filter((row) => row.lineId === line.id);
    const rawUpcoming = summary.upcoming.filter((closure) => closure.lineId === line.id);
    const rows = hasRelevance
      ? [...rawRows].sort((a, b) => Number(isRelevant(b.id)) - Number(isRelevant(a.id)))
      : rawRows;
    const upcoming = hasRelevance
      ? [...rawUpcoming].sort((a, b) => Number(isRelevant(b.id)) - Number(isRelevant(a.id)))
      : rawUpcoming;
    return { line, rows, upcoming };
  });
  // Rows are sorted by priority (with relevant cards leading when signed in), so a line's first
  // row gives its leading priority. Array sorts are stable.
  const affected = lines
    .filter(({ rows }) => rows.length > 0)
    .map((item) => {
      const counts = {
        rszCount: countReducedSpeedZones((data.reducedSpeedZones ?? []).filter((zone) => zone.lineId === item.line.id)),
        serviceNoticeCount: serviceNoticeCounts?.get(item.line.id) ?? 0,
      };
      return { ...item, ...counts, otherAdvisories: otherAdvisoryCount(counts) };
    })
    .sort((a, b) => {
      if (hasRelevance) {
        const relevantRowDiff = Number(b.rows.some((row) => isRelevant(row.id)))
          - Number(a.rows.some((row) => isRelevant(row.id)));
        if (relevantRowDiff !== 0) return relevantRowDiff;
      }
      const priorityDiff = a.rows[0].priority - b.rows[0].priority;
      if (priorityDiff !== 0) return priorityDiff;
      if (hasRelevance) {
        const relevantUpcomingDiff = Number(b.upcoming.some((closure) => isRelevant(closure.id)))
          - Number(a.upcoming.some((closure) => isRelevant(closure.id)));
        if (relevantUpcomingDiff !== 0) return relevantUpcomingDiff;
      }
      return 0;
    });
  const remaining = lines
    .filter(({ rows }) => rows.length === 0)
    .map(({ line, upcoming }) => {
      const presentation = withServiceNotices(
        withUpcomingListedSeparately(getLineStatusPresentation(line, data, summary)),
        serviceNoticeCounts?.get(line.id) ?? 0,
        unclearNoticeCounts?.get(line.id) ?? 0,
      );
      return { line, upcoming, presentation, otherAdvisories: otherAdvisoryCount(presentation) };
    })
    .sort((a, b) => {
      const rankDiff = remainingLineRank(a.presentation, a.upcoming)
        - remainingLineRank(b.presentation, b.upcoming);
      if (rankDiff !== 0) return rankDiff;
      if (hasRelevance) {
        const aRelevantUpcoming = a.upcoming.filter((closure) => isRelevant(closure.id));
        const bRelevantUpcoming = b.upcoming.filter((closure) => isRelevant(closure.id));
        const relevantUpcomingDiff = Number(bRelevantUpcoming.length > 0)
          - Number(aRelevantUpcoming.length > 0);
        if (relevantUpcomingDiff !== 0) return relevantUpcomingDiff;
        if (aRelevantUpcoming.length > 0 && bRelevantUpcoming.length > 0) {
          const relevantStartDiff = firstUpcomingStart(aRelevantUpcoming)
            - firstUpcomingStart(bRelevantUpcoming);
          if (relevantStartDiff !== 0) return relevantStartDiff;
        }
        if (a.presentation.hasRsz && b.presentation.hasRsz) {
          const aRelevantRsz = (data.reducedSpeedZones ?? []).some(
            (zone) => zone.lineId === a.line.id && isRelevant(zone.id),
          );
          const bRelevantRsz = (data.reducedSpeedZones ?? []).some(
            (zone) => zone.lineId === b.line.id && isRelevant(zone.id),
          );
          const relevantRszDiff = Number(bRelevantRsz) - Number(aRelevantRsz);
          if (relevantRszDiff !== 0) return relevantRszDiff;
        }
      }
      return firstUpcomingStart(a.upcoming) - firstUpcomingStart(b.upcoming);
    });
  return { affected, remaining };
}
