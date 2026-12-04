import type { AlertHistoryClosure, AlertHistoryEvent, AlertHistoryIncident } from "../app/alert-history-data";
import { suppliedAlertCause } from "../app/alert-cause.ts";
import { formatAlertHistoryDuration } from "../app/alert-history-time.ts";
import { canonicalNoticeRoute } from "../app/notice-filters.ts";
import { plannedHistoryInEffect, plannedHistoryStatusLabel } from "../app/planned-advisory-progress.ts";

function comparable(value: string | null | undefined) {
  return (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function historyDescription(event: Pick<AlertHistoryEvent, "title" | "description">) {
  const description = event.description?.trim() ?? "";
  return comparable(description) === comparable(event.title) ? "" : description;
}

export function historyCause(cause: string | null | undefined) {
  return suppliedAlertCause(cause);
}

export function affectedStationLabel(location: string) {
  return /\s(?:to|↔|⇄|→|<->)\s/i.test(location) ? "Affected Stations" : "Affected Station";
}

// This is a source title category, never a replacement structured cause.
export function historyCategory(incident: AlertHistoryIncident) {
  if (incident.source !== "Metrolinx Open API") return null;
  const parts = incident.title.split(/\s+[–—-]\s+/);
  if (parts.length !== 2) return null;
  const prefix = comparable(parts[0]);
  const corridor = comparable(incident.lineName).replace(/\s+line$/, "");
  if (!corridor || ![corridor, `${corridor} line`, "all corridors"].includes(prefix)) return null;
  return parts[1].trim() || null;
}

export function historyChangedFields(event: AlertHistoryEvent, previous?: AlertHistoryEvent) {
  if (!previous) return [];
  const fields = [
    ["title", "Title"], ["description", "Description"], ["location", affectedStationLabel(event.location || previous.location)],
    ["displayDirection", "Direction"], ["cause", "Cause"], ["source", "Source"],
  ] as const;
  return fields.filter(([key]) => comparable(event[key]) !== comparable(previous[key]))
    .map(([, label]) => label);
}

export function historyEventsNewestFirst(events: AlertHistoryEvent[]) {
  return [...events].sort((a, b) => Date.parse(b.happenedAt) - Date.parse(a.happenedAt) || b.id - a.id);
}

/** A closure or service-day window that is running now, of a planned advisory. */
export function closureInEffect(
  incident: Pick<AlertHistoryIncident, "status" | "eventType" | "closures" | "plannedSchedule">,
  nowMs: number | null = null,
) {
  if (nowMs !== null && incident.plannedSchedule) {
    return plannedHistoryInEffect(incident, nowMs);
  }
  return (incident.closures ?? []).some((closure) => !closure.endedAt);
}

/**
 * The card's status pill: alerts open and clear; notices are posted and stop being listed.
 * A planned advisory distinguishes Upcoming (before any window), In Progress (between windows
 * of a series), In Effect (while a window runs), and Ended / No Longer Listed once over.
 */
export function historyStatusLabel(
  incident: Pick<
    AlertHistoryIncident,
    "kind" | "status" | "eventType" | "beforeHistory" | "plannedAdvisory" | "closures" | "plannedSchedule" | "clearedAt"
  >,
  state: string,
  nowMs: number | null = null,
) {
  if (incident.plannedAdvisory) {
    return plannedHistoryStatusLabel(incident, state, nowMs);
  }
  const notice = incident.kind === "notice";
  // A GO/UP advisory closed or delayed nothing that could clear.
  if (state === "cleared") return notice || incident.eventType === "advisory" ? "No Longer Listed" : "Cleared";
  if (state === "updated") return "Updated";
  if (!notice) return "Opened";
  return incident.beforeHistory ? "Listed" : "Posted";
}

const isClosureEvent = (event: Pick<AlertHistoryEvent, "state">) => event.state.startsWith("closure-");

/** A lifecycle row's colour: an advisory being posted or changed is news, not a disruption starting. */
export function historyEventTone(event: Pick<AlertHistoryEvent, "state">, plannedAdvisory = false) {
  if (event.state === "cleared" || event.state === "closure-ended") return "cleared";
  if (event.state === "closure-started" || (event.state === "opened" && !plannedAdvisory)) return "opened";
  return "updated";
}

/**
 * The event a row's changes are read against, from events newest first: the one before it. In a
 * planned advisory an advisory's event follows its last one, not the closure between them, and a
 * closure starting or ending changes nothing.
 */
export function historyPreviousEvent(events: AlertHistoryEvent[], index: number, plannedAdvisory = false) {
  const event = events[index];
  if (!plannedAdvisory) return events[index + 1];
  if (event.state === "closure-started" || event.state === "closure-ended") return undefined;
  return events.slice(index + 1).find((earlier) => isClosureEvent(earlier) === isClosureEvent(event));
}

/** The event whose description the card shows; a planned advisory's own words, never a closure's. */
export function historyDescribedEvent(incident: AlertHistoryIncident, latestEvent: AlertHistoryEvent) {
  if (!incident.plannedAdvisory) return latestEvent;
  return historyEventsNewestFirst(incident.events)
    .find((event) => !isClosureEvent(event) && comparable(event.title) === comparable(incident.title)) ?? null;
}

/** How long a closure that ended at this event ran. */
export function closureLength(closures: AlertHistoryClosure[] | null | undefined, event: AlertHistoryEvent) {
  if (event.state !== "closure-ended") return null;
  const closure = (closures ?? []).find((candidate) => candidate.endedAt === event.happenedAt);
  return closure?.durationMinutes == null ? null : formatAlertHistoryDuration(closure.durationMinutes);
}

/** "2 Closures: 5 hr 11 min" together; an advisory has no duration of its own. Null until one has ended. */
export function closureSummary(closures: AlertHistoryClosure[] | null | undefined) {
  const ended = (closures ?? []).filter((closure) => closure.durationMinutes != null);
  if (ended.length === 0) return null;
  const limited = ended.every((closure) => closure.eventType === "limited-service");
  return {
    label: limited ? "Limited Service" : ended.length === 1 ? "1 Closure" : `${ended.length} Closures`,
    value: formatAlertHistoryDuration(ended.reduce((sum, closure) => sum + (closure.durationMinutes ?? 0), 0)),
  };
}

export function noticeTimingLabel(timing: string | null | undefined) {
  const normalized = timing?.trim().toLowerCase();
  if (normalized === "live") return "Live";
  if (normalized === "planned") return "Planned";
  return null;
}

/** Each route a notice names once, canonical (GT is KI), in its order. */
export function noticeHistoryRoutes(incident: Pick<AlertHistoryIncident, "routeIds">) {
  return [...new Set((incident.routeIds ?? []).map(canonicalNoticeRoute).filter(Boolean))];
}

const SUMMARY_STOPS = 2;

/** "King St W at Spadina Ave, Queen St W at Spadina Ave and 3 more", labelled Stop or Stops. */
export function noticeStopsSummary(stops: AlertHistoryIncident["stops"]) {
  const names = [...new Set((stops ?? [])
    .map((stop) => stop.stopName?.trim() || (stop.stopId ? `Stop ${stop.stopId}` : ""))
    .filter(Boolean))];
  if (names.length === 0) return null;
  const shown = names.slice(0, SUMMARY_STOPS).join(", ");
  const more = names.length - SUMMARY_STOPS;
  return {
    label: names.length === 1 ? "Stop" : "Stops",
    value: more > 0 ? `${shown} and ${more} more` : shown,
  };
}

/**
 * Where a notice applies, under its routes: its stops summarized (a notice's
 * location line joins every stop), or the location line when it names none.
 */
export function noticeHistoryPlace(incident: Pick<AlertHistoryIncident, "stops" | "location">) {
  const stops = noticeStopsSummary(incident.stops);
  if (stops) return stops;
  const location = incident.location?.trim();
  return location ? { label: "Location", value: location } : null;
}

/** The notice facts a card shows: when it applies, and a first-seen note before history began. */
export function noticeHistoryFacts(incident: Pick<AlertHistoryIncident, "timing" | "beforeHistory">) {
  const timing = noticeTimingLabel(incident.timing);
  return [
    timing ? { label: "Timing", value: timing } : null,
    incident.beforeHistory ? { label: "First Seen", value: "Listed before history began" } : null,
  ].filter((fact): fact is { label: string; value: string } => Boolean(fact));
}
