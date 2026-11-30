import type { AlertHistoryEvent, AlertHistoryIncident } from "../app/alert-history-data";
import { suppliedAlertCause } from "../app/alert-cause.ts";
import { canonicalNoticeRoute } from "../app/notice-filters.ts";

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

/** The card's status pill: alerts open and clear; notices are posted and stop being listed. */
export function historyStatusLabel(incident: Pick<AlertHistoryIncident, "kind" | "beforeHistory">, state: string) {
  const notice = incident.kind === "notice";
  if (state === "cleared") return notice ? "No Longer Listed" : "Cleared";
  if (state === "updated") return "Updated";
  if (!notice) return "Opened";
  return incident.beforeHistory ? "Listed" : "Posted";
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
