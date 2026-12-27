// Types only: commute-data.ts imports this module, so a value import back would be circular.
import type { AccountCommuteFirstAffectedTrip, AccountCommuteLeg, AccountCommuteLegId, AccountMatchedImpact } from "./commute-data.ts";
import { tripWithoutTrains, formatFirstAffectedTrip, type FirstAffectedTripText } from "./commute-next-trip.ts";

type ReachingImpact = Pick<AccountMatchedImpact, "status" | "tripReach" | "outsideTripTimes" | "locationUnknown">;

/**
 * In effect during the trip times on a line of the route, but naming no place on it (a GO/UP closure or
 * delay reading "Exact location not given"): it may reach the trip, and is never known to.
 */
function placeUnknownDuringTrip(impact: ReachingImpact) {
  return impact.status === "current" && impact.locationUnknown === true
    && impact.tripReach !== "now" && impact.tripReach !== "later";
}

/** In effect now, but not known to reach this leg's trips: shown as on right now, apart from the trip. */
export function impactIsLiveOutsideTrip(impact: ReachingImpact) {
  return impact.status === "current"
    && ((Boolean(impact.tripReach) && impact.tripReach !== "trip") || placeUnknownDuringTrip(impact));
}

/**
 * On now, and may still be on for the next trip: it starts soon, or the alert has outlasted most. Or it
 * names no place on the line, so it may reach the trip wherever on the line that is.
 */
export function impactMayAffectTrip(impact: ReachingImpact) {
  return impact.status === "current"
    && (impact.tripReach === "soon" || impact.tripReach === "lasting" || placeUnknownDuringTrip(impact));
}

/** Misses the leg's trips: work outside their times, or on now with none near (which is not known to be over by then). */
export function impactMissesTrips(impact: ReachingImpact) {
  return impact.outsideTripTimes === true || (impact.status === "current" && impact.tripReach === "now");
}

/** On now, and nothing says it is over before the next trip, so that trip is never called clear for it. */
export function impactLeavesTripOpen(impact: ReachingImpact) {
  return impactIsLiveOutsideTrip(impact) && impact.tripReach !== "later" && !impact.outsideTripTimes;
}

/**
 * A leg's matches by how they stand against the rider's trips: `affecting` (reaches them: in effect
 * during the trip, or upcoming work meeting the leg's trip times), `live` (in effect now, but not
 * known to reach them), `outside` (upcoming work that misses them), and `ignored` (alert types the
 * route's filters turn off). Each keeps the backend's order. Planned work in effect now that is back
 * for a later trip is in both `live` and, as the upcoming work it is for that trip, `affecting`.
 */
export function groupLegImpacts(impacts: readonly AccountMatchedImpact[]) {
  const affecting: AccountMatchedImpact[] = [];
  const live: AccountMatchedImpact[] = [];
  const outside: AccountMatchedImpact[] = [];
  const ignored: AccountMatchedImpact[] = [];
  for (const impact of impacts) {
    if (impact.ignoredByRule) {
      ignored.push(impact);
    } else if (impactIsLiveOutsideTrip(impact)) {
      live.push(impact);
      // Its event start is the window under way, not the one that meets the trip.
      if (impact.tripReach === "later") affecting.push({ ...impact, kind: "planned-closure", status: "planned", eventStartAt: null });
    } else if (impact.outsideTripTimes) {
      outside.push(impact);
    } else {
      affecting.push(impact);
    }
  }
  return { affecting, live, outside, ignored };
}

/**
 * How one direction of a commute stands, worst first: service blocked (red), delays or slow zones
 * (orange), an alert on now that may still be on for the next trip (amber), planned work that reaches a trip (red: it stops trains),
 * unknown (grey), an alert on now with no trip near (grey: nothing is known of the next trip), a next trip on a
 * day the timetable has no trains (grey: neither disrupted nor clear), clear
 * only because filters hide alerts (grey), clear.
 */
export type CommuteLegTone = "danger" | "warning" | "maybe" | "planned" | "unavailable" | "live" | "unscheduled" | "filtered" | "clear";

const TONE_ORDER: readonly CommuteLegTone[] = ["danger", "warning", "maybe", "planned", "unavailable", "live", "unscheduled", "filtered", "clear"];

export type CommuteLegStatus = {
  legId: AccountCommuteLegId;
  toStationName: string;
  tone: CommuteLegTone;
  /**
   * Short Title Case state: "Suspended", "Closure in Effect", "Limited Service", "Affected", "May Be Affected",
   * "Planned Work" (with how soon its first trip is when known: "Planned Work Tomorrow", "Planned Work in 3
   * Days"), "Suspension Outside Trip Times", "No Scheduled Service Tomorrow", "Clear".
   */
  label: string;
  /** Matches that reach this direction's trips: the tab's count. */
  affectingCount: number;
  /** Upcoming work on the route that misses this direction's trip times: listed, never a state. */
  outsideCount: number;
  /** Alerts on right now that are not known to reach this direction's trips. */
  liveCount: number;
  /** One of those may still be on for the next trip (the tab's dot is amber only then). */
  mayAffect: boolean;
  /** What those are, when they set the state ("Suspension", "2 Alerts"); null otherwise. */
  liveNoun: string | null;
  /**
   * For planned work only: the day of the first trip it reaches ("Today", "Sat, Dec 5"), which the
   * tab shows in place of its count, so it reads as coming rather than on now. Null when none is known.
   */
  plannedDay: string | null;
  /** For planned work only: it reaches the next trip (or the one under way), so that trip is not clear. */
  plannedNext: boolean;
  /** The next trip is on a day with no scheduled trains, so the direction is never drawn as clear. */
  noTrains: boolean;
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

function liveNoun(impacts: readonly AccountMatchedImpact[]) {
  if (impacts.length !== 1) return `${impacts.length} Alerts`;
  const [impact] = impacts;
  if (impact.serviceEffect === "limited-service") return "Limited Service";
  if (impact.serviceEffect === "residual-delays") return "Residual Delays";
  return impact.kind === "suspension" ? "Suspension" : impact.kind === "planned-closure" ? "Closure" : "Delay";
}

/**
 * One direction's state: what reaches its trips (in effect
 * during the trip, or planned work whose windows meet its trip times), then what is on right now and
 * may still be on for the next one. Every status in My Commutes reads this: the direction tabs, the
 * card's edge, the Compact row's pill, the toolbar counts, the Most Affected sort, and search. An
 * alert on now with no trip near leaves the direction neither affected nor clear, unless it is known
 * to be over by then. Upcoming work outside the trip times and filter-ignored alerts never set it
 * (the card folds them into a line), and unknown impacts are never clear. The backend matches
 * each direction separately, so a one-way suspension reaches only the direction travelling that way.
 */
export function commuteLegStatus(leg: AccountCommuteLeg): CommuteLegStatus {
  const { affecting, live, outside, ignored } = groupLegImpacts(leg.impact.matchedImpacts);
  const noTrains = tripWithoutTrains(leg.nextTrip);
  const base = {
    legId: leg.id,
    toStationName: leg.toStationName,
    affectingCount: affecting.length,
    outsideCount: outside.length,
    liveCount: live.length,
    mayAffect: live.some(impactMayAffectTrip),
    liveNoun: null,
    plannedDay: null,
    plannedNext: false,
    noTrains: noTrains !== null,
  };
  if (leg.impact.status === "unavailable") {
    return { ...base, tone: "unavailable", label: leg.path.status === "available" ? "Status Unknown" : "Route Unavailable" };
  }
  const current = affecting.filter((impact) => impact.status === "current");
  const blocking = current.filter(blocksService);
  if (blocking.length > 0) return { ...base, tone: "danger", label: blockedLabel(blocking) };
  if (current.length > 0) return { ...base, tone: "warning", label: "Affected" };
  if (base.mayAffect) return { ...base, tone: "maybe", label: "May Be Affected" };
  if (affecting.length > 0) {
    const soonest = upcomingWorkOnTrips(leg)[0]?.text;
    const nextTripIds = new Set(leg.nextTrip?.impactIds ?? []);
    const plannedNext = affecting.some((impact) => nextTripIds.has(impact.id));
    return { ...base, tone: "planned", label: plannedWorkLabel(soonest), plannedDay: soonest?.day ?? null, plannedNext };
  }
  const open = live.filter(impactLeavesTripOpen);
  if (open.length > 0) {
    return { ...base, tone: "live", label: `${liveNoun(open)} Outside Trip Times`, liveNoun: liveNoun(open) };
  }
  if (noTrains) return { ...base, tone: "unscheduled", label: noTrains.label };
  if (ignored.some((impact) => impact.status === "current" && !impactIsLiveOutsideTrip(impact))) return { ...base, tone: "filtered", label: "Clear by Filters" };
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
 * Upcoming planned work that reaches the leg's trips, each with the first trip it reaches (the
 * backend's firstAffectedTrips), soonest first. The card heads its boxes with those trips; the status
 * names how soon the first is. None when the leg's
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

/** Nothing reaches the direction's trips, yet it is not clear: an alert outside them, or no trains that day. */
function commuteLegIsQuiet(status: CommuteLegStatus) {
  return status.tone === "live" || status.tone === "unscheduled";
}

/** Something reaches the direction's trips, or may, or cannot be known. */
export function commuteLegIsFlagged(status: CommuteLegStatus) {
  return !commuteLegIsQuiet(status) && !commuteLegIsClear(status);
}

export function commuteLegIsClear(status: CommuteLegStatus) {
  return status.tone === "clear" || status.tone === "filtered";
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
 * with upcoming work outside its trip times reads "Clear for Your Trips", as the card does.
 * An alert on now with no trip near shows only when nothing else does: "Suspension Outside Trip
 * Times", naming the direction when it is on one of two ("Suspension to Union, Outside Trip Times").
 * A next trip on a day with no scheduled trains shows the same way ("No Scheduled Service Tomorrow").
 * A one-way commute names its state alone.
 */
export function commuteStatusPills(statuses: readonly CommuteLegStatus[]): CommuteStatusPill[] {
  const allLegIds = statuses.map((status) => status.legId);
  const flagged = statuses.filter(commuteLegIsFlagged);
  const quiet = statuses.filter(commuteLegIsQuiet);
  if (flagged.length === 0 && quiet.length > 0) {
    return quiet.length === statuses.length && quiet.every((status) => status.label === quiet[0].label)
      ? [{ tone: quiet[0].tone, text: quiet[0].label, legIds: allLegIds }]
      : quiet.map((status) => ({
        tone: status.tone,
        text: status.tone === "unscheduled"
          ? `${status.label} to ${status.toStationName}`
          : `${status.liveNoun} to ${status.toStationName}, Outside Trip Times`,
        legIds: [status.legId],
      }));
  }
  if (flagged.length === 0) {
    if (statuses.some((status) => status.tone === "filtered")) {
      return [{ tone: "filtered", text: "Clear by Filters", legIds: allLegIds }];
    }
    const text = statuses.some((status) => status.outsideCount > 0 || status.liveCount > 0)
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
 * way (the PM-rush return during the PM rush, and until a rider who set off at the end of it would
 * be there), else whichever trip comes next. Each leg's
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
    const end = Date.parse(trip.lastArrivalAt ?? trip.endsAt);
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
  danger: 6,
  warning: 5,
  maybe: 4,
  planned: 3,
  unavailable: 2,
  live: 1,
  unscheduled: 1,
  // Clear by filters is clear: nothing the rider asked about reaches the trips.
  filtered: 0,
  clear: 0,
};

/** Most Affected sort rank: blocked service first, then delays, what may affect a trip, planned work, unknown, on now with no trip near, then clear. */
export function commuteToneRank(tone: CommuteLegTone) {
  return TONE_RANK[tone];
}
