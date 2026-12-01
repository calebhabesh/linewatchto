// Types only: commute-data.ts imports this module, so a value import back would be circular.
import type { AccountCommuteFirstAffectedTrip, AccountCommuteLeg, AccountCommuteLegId, AccountMatchedImpact } from "./commute-data.ts";
import { formatFirstAffectedTrip, type FirstAffectedTripText } from "./commute-next-trip.ts";

/**
 * A leg's matches by whether they reach the rider's trips: `affecting` (in effect now, or
 * upcoming work meeting the leg's trip times), `outside` (upcoming work that misses them), and
 * `ignored` (alert types the route's filters turn off). Each keeps the backend's order. Only
 * `affecting` sets a direction's state (commuteLegStatus); the card lists the other two under it,
 * quieter, so nothing is dropped.
 */
export function groupLegImpacts(impacts: readonly AccountMatchedImpact[]) {
  const affecting: AccountMatchedImpact[] = [];
  const outside: AccountMatchedImpact[] = [];
  const ignored: AccountMatchedImpact[] = [];
  for (const impact of impacts) {
    if (impact.ignoredByRule) ignored.push(impact);
    else if (impact.outsideTripTimes) outside.push(impact);
    else affecting.push(impact);
  }
  return { affecting, outside, ignored };
}

/**
 * How one direction of a commute stands, worst first: service blocked (red), delays or slow zones
 * (orange), planned work (blue), unknown (grey), clear only because filters hide alerts (grey), clear.
 */
export type CommuteLegTone = "danger" | "warning" | "planned" | "unavailable" | "filtered" | "clear";

const TONE_ORDER: readonly CommuteLegTone[] = ["danger", "warning", "planned", "unavailable", "filtered", "clear"];

export type CommuteLegStatus = {
  legId: AccountCommuteLegId;
  toStationName: string;
  tone: CommuteLegTone;
  /**
   * Short Title Case state: "Suspended", "Closure in Effect", "Limited Service", "Affected", "Planned Work"
   * (with how soon its first trip is when known: "Planned Work Tomorrow", "Planned Work in 3 Days"), "Clear".
   */
  label: string;
  /** Matches that reach this direction's trips: the count beside "Affecting Trips to …". */
  affectingCount: number;
  /** Upcoming work on the route that misses this direction's trip times: listed, never a state. */
  outsideCount: number;
};

function blocksService(impact: AccountMatchedImpact) {
  return impact.kind === "suspension"
    || impact.serviceEffect === "limited-service"
    || impact.kind === "planned-closure";
}

function blockedLabel(impacts: readonly AccountMatchedImpact[]) {
  if (impacts.some((impact) => impact.kind === "suspension")) return "Suspended";
  if (impacts.some((impact) => impact.kind === "planned-closure")) return "Closure in Effect";
  return "Limited Service";
}

/**
 * One direction's state: exactly what reaches its trips, the matches "Affecting Trips to …" lists
 * (in effect now, or planned work whose windows meet its trip times). Every status in My Commutes
 * reads this: the direction tabs, the card's edge, the Compact row's pill, the toolbar counts, the
 * Most Affected sort, and search. Upcoming work outside the trip times and filter-ignored alerts
 * never set it (the card lists them under its heading), and unknown impacts are never clear. The
 * backend matches each direction separately, so a one-way suspension reaches only the direction
 * travelling that way.
 */
export function commuteLegStatus(leg: AccountCommuteLeg): CommuteLegStatus {
  const { affecting, outside, ignored } = groupLegImpacts(leg.impact.matchedImpacts);
  const base = {
    legId: leg.id,
    toStationName: leg.toStationName,
    affectingCount: affecting.length,
    outsideCount: outside.length,
  };
  if (leg.impact.status === "unavailable") {
    return { ...base, tone: "unavailable", label: leg.path.status === "available" ? "Status Unknown" : "Route Unavailable" };
  }
  const current = affecting.filter((impact) => impact.status === "current");
  const blocking = current.filter(blocksService);
  if (blocking.length > 0) return { ...base, tone: "danger", label: blockedLabel(blocking) };
  if (current.length > 0) return { ...base, tone: "warning", label: "Affected" };
  if (affecting.length > 0) return { ...base, tone: "planned", label: plannedWorkLabel(upcomingWorkOnTrips(leg)[0]?.text) };
  if (ignored.some((impact) => impact.status === "current")) return { ...base, tone: "filtered", label: "Clear by Filters" };
  return { ...base, tone: "clear", label: "Clear" };
}

/** "Planned Work Today", "Planned Work Tomorrow", "Planned Work in 3 Days"; "Planned Work" when no trip is known. */
export function plannedWorkLabel(soonest: Pick<FirstAffectedTripText, "days"> | null | undefined) {
  if (!soonest) return "Planned Work";
  return `Planned Work ${soonest.days === 0 ? "Today" : soonest.days === 1 ? "Tomorrow" : `in ${soonest.days} Days`}`;
}

export type UpcomingWorkOnTrip = {
  impact: AccountMatchedImpact;
  trip: AccountCommuteFirstAffectedTrip;
  text: FirstAffectedTripText;
};

/**
 * Upcoming planned work that reaches the leg's trips (listed under "Affecting Trips to …"), each
 * with the first trip it reaches (the backend's firstAffectedTrips), soonest first. The card's
 * Planned Work notice leads with the first; the status names how soon it is. None when the leg's
 * impacts are unknown, and none for a trip already over (the response is due a refresh).
 */
export function upcomingWorkOnTrips(
  leg: Pick<AccountCommuteLeg, "impact" | "firstAffectedTrips">,
  now: number = Date.now(),
): UpcomingWorkOnTrip[] {
  if (leg.impact.status === "unavailable" || !leg.firstAffectedTrips?.length) return [];
  const trips = new Map(leg.firstAffectedTrips.map((trip) => [trip.impactId, trip]));
  const seen = new Set<string>();
  const entries: UpcomingWorkOnTrip[] = [];
  for (const impact of groupLegImpacts(leg.impact.matchedImpacts).affecting) {
    const trip = trips.get(impact.id);
    if (impact.status !== "planned" || !trip || seen.has(impact.id)) continue;
    seen.add(impact.id);
    const text = formatFirstAffectedTrip(trip, now);
    if (text) entries.push({ impact, trip, text });
  }
  return entries.sort((a, b) => Date.parse(a.trip.startsAt) - Date.parse(b.trip.startsAt));
}

export function commuteLegIsFlagged(status: CommuteLegStatus) {
  return status.tone !== "clear" && status.tone !== "filtered";
}

/** The worst tone across the commute's directions (the card's edge, and the Most Affected sort). */
export function commuteOverallTone(statuses: readonly CommuteLegStatus[]): CommuteLegTone {
  return TONE_ORDER.find((tone) => statuses.some((status) => status.tone === tone)) ?? "clear";
}

export type CommuteStatusPill = {
  tone: CommuteLegTone;
  text: string;
  legIds: AccountCommuteLegId[];
};

/**
 * A commute's status where its direction tabs are not shown (the Compact row, search), naming
 * which direction each problem is on the way the tabs do: "Suspended to Union", "Affected Both
 * Ways" (the same state each way), or one pill per direction when they differ. A clear commute
 * with upcoming work outside its trip times reads "Clear for Your Trips", the card heading's words.
 * A one-way commute names its state alone.
 */
export function commuteStatusPills(statuses: readonly CommuteLegStatus[]): CommuteStatusPill[] {
  const allLegIds = statuses.map((status) => status.legId);
  const flagged = statuses.filter(commuteLegIsFlagged);
  if (flagged.length === 0) {
    if (statuses.some((status) => status.tone === "filtered")) {
      return [{ tone: "filtered", text: "Clear by Filters", legIds: allLegIds }];
    }
    const text = statuses.some((status) => status.outsideCount > 0)
      ? "Clear for Your Trips"
      : statuses.length > 1 ? "Clear Both Ways" : "Clear";
    return [{ tone: "clear", text, legIds: allLegIds }];
  }
  if (statuses.length === 1) {
    return [{ tone: statuses[0].tone, text: statuses[0].label, legIds: allLegIds }];
  }
  if (flagged.length === statuses.length && flagged.every((status) => status.label === flagged[0].label)) {
    return [{ tone: flagged[0].tone, text: `${flagged[0].label} Both Ways`, legIds: allLegIds }];
  }
  return flagged.map((status) => ({
    tone: status.tone,
    text: `${status.label} to ${status.toStationName}`,
    legIds: [status.legId],
  }));
}

export type ImpactDirectionScope = "this-direction" | "both-directions";

/**
 * Whether a match on the selected direction is also on the other one (by alert kind and id). Null
 * for a one-way commute, or when the other direction's impacts are unknown or it has no route, so
 * an alert is never called one-way against a direction we cannot see.
 */
export function impactDirectionScope(
  impact: Pick<AccountMatchedImpact, "id" | "kind">,
  selectedLegId: AccountCommuteLegId,
  legs: readonly AccountCommuteLeg[],
): ImpactDirectionScope | null {
  if (legs.length < 2) return null;
  const other = legs.find((leg) => leg.id !== selectedLegId);
  if (!other) return null;
  if (other.impact.matchedImpacts.some((match) => match.id === impact.id && match.kind === impact.kind)) {
    return "both-directions";
  }
  if (other.impact.status === "unavailable" || other.path.status !== "available") return null;
  return "this-direction";
}

/**
 * The direction to show until the rider picks one, by time of day: the one whose trip is under
 * way (the PM-rush return during the PM rush), else whichever trip comes next. Each leg's
 * `nextTrip` is from its own trip times; a trip already over (the response is older than it) is
 * skipped. The first direction when neither has a timed trip (no days, or whole-day trip times).
 */
export function defaultCommuteLegId(
  legs: readonly Pick<AccountCommuteLeg, "id" | "nextTrip">[],
  now: number = Date.now(),
): AccountCommuteLegId {
  const trips = legs.flatMap((leg) => {
    const trip = leg.nextTrip;
    if (!trip || trip.allDay) return [];
    const start = Date.parse(trip.startsAt);
    const end = Date.parse(trip.endsAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= now) return [];
    return [{ id: leg.id, start }];
  });
  const underway = trips.filter((trip) => trip.start <= now);
  // Overlapping trip times: the trip that started last is the narrower, more specific one.
  if (underway.length > 0) return underway.reduce((latest, trip) => (trip.start > latest.start ? trip : latest)).id;
  const next = trips.reduce<(typeof trips)[number] | null>((soonest, trip) => (!soonest || trip.start < soonest.start ? trip : soonest), null);
  return next?.id ?? legs[0]?.id ?? "outbound";
}

const TONE_RANK: Record<CommuteLegTone, number> = {
  danger: 4,
  warning: 3,
  planned: 2,
  unavailable: 1,
  // Clear by filters is clear: nothing the rider asked about reaches the trips.
  filtered: 0,
  clear: 0,
};

/** Most Affected sort rank: blocked service first, then delays, planned work, unknown, then clear. */
export function commuteToneRank(tone: CommuteLegTone) {
  return TONE_RANK[tone];
}
