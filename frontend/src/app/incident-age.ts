import type { IncidentRiderDetails } from "./linewatch-data.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * How long is long. Most TTC stoppages clear within 20 minutes and nine in ten within about
 * an hour; GO/UP delays typically run about an hour. Reduced speed zones last weeks, so hours
 * would mark every one of them: they are judged in days (about half clear within two weeks).
 */
const AGE_SCALES = {
  incident: { long: HOUR_MS, extended: 3 * HOUR_MS },
  "speed-zone": { long: 30 * DAY_MS, extended: 90 * DAY_MS },
} as const;

export type IncidentAge = { scale: keyof typeof AGE_SCALES; since: string };

/** Undefined while an age is ordinary for its kind, unknown, or still in the future. */
export function incidentAgeTone(age: IncidentAge | null | undefined, now: number): "long" | "extended" | undefined {
  if (!age) return undefined;
  const elapsed = now - Date.parse(age.since);
  const scale = AGE_SCALES[age.scale];
  if (!(elapsed >= scale.long)) return undefined;
  return elapsed >= scale.extended ? "extended" : "long";
}

/**
 * When an unplanned incident was posted. Planned notices are posted long before
 * they start, so they keep their window timing instead. GO/UP supplies a
 * publication time (its active-period start is a service-day boundary). TTC
 * sets an unplanned alert's active-period start to its posting time.
 */
export function unplannedPostedAt(
  incident: IncidentRiderDetails & { startedAt?: string | null },
  networkId: "ttc" | "regional" | undefined,
) {
  return incident.publishedAt ?? (networkId === "regional" ? undefined : incident.startedAt);
}

/** The age a detail card may colour: none for planned work, scheduled windows, or saved reports. */
export function unplannedIncidentAge(
  incident: IncidentRiderDetails & {
    startedAt?: string | null;
    severity?: string;
    relatedPlannedClosureId?: string | null;
    activeWindowEnd?: string | null;
  },
  { networkId, snapshot }: { networkId?: "ttc" | "regional"; snapshot?: unknown },
  plannedClosureId = incident.relatedPlannedClosureId,
): IncidentAge | undefined {
  if (snapshot || plannedClosureId || incident.severity === "planned" || incident.activeWindowEnd) return undefined;
  const since = unplannedPostedAt(incident, networkId);
  return since ? { scale: "incident", since } : undefined;
}
