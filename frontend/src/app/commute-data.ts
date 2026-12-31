import {
  apiUrl,
  accountJsonRequest,
  accountEmptyRequest,
  accountRequestError,
  readJson,
  type AdapterOptions,
} from "./account-transport.ts";
import { formatEstimateDuration } from "./commute-duration.ts";
import {
  commuteLegIsClear,
  commuteLegStatus,
  commuteOverallTone,
  commuteStatusPills,
  commuteToneRank,
  groupLegImpacts,
  impactMayAffectTrip,
  impactMissesTrips,
} from "./commute-leg-status.ts";
import type { NetworkId } from "./regional-data.ts";

/**
 * A saved commute's network: one network, or `cross` for a commute that starts on one network and
 * ends on the other (Milton GO to Dundas), changing at a reviewed transfer point.
 */
export type CommuteNetworkId = NetworkId | "cross";

export type AccountCommutePath = {
  status: "available" | "unavailable";
  stationIds: string[];
  segmentIds: string[];
  segmentHops: AccountCommutePathSegmentHop[];
  lineIds: string[];
  transferStationIds: string[];
  estimatedTravelSeconds: number;
  weightSource: "gtfs-scheduled-median" | "mixed-scheduled-fallback" | "seeded-fallback" | "topology-fallback" | "regional-gtfs-timetable" | "regional-gtfs-scheduled-median" | "regional-mixed-scheduled-fallback" | "regional-topology-estimate" | "unavailable";
  summary: string;
  /** The rider's chosen via station for this route (TTC only). */
  viaStationId?: string | null;
  /** How `estimatedTravelSeconds` splits into riding, waiting and walking. Absent from older backends. */
  timing?: AccountCommutePathTiming | null;
  /** Each change of train on the route, in order. */
  transfers?: AccountCommutePathTransfer[];
};

/**
 * What the time was computed from: `trip-times` (TTC trips in the leg's trip times), `timetable`
 * (GO/UP trains in the trip times), `all-day` (the same days at any hour), `any-day` (GO/UP: no
 * trains on the leg's days) or `static` (no schedule).
 */
export type AccountCommutePathTimingBasis = "trip-times" | "timetable" | "all-day" | "any-day" | "static";

export type AccountCommutePathTiming = {
  rideSeconds: number;
  waitSeconds: number;
  walkSeconds: number;
  basis: AccountCommutePathTimingBasis | string;
  /** Whether the wait for the first train (TTC) and connections are counted. */
  waitsIncluded: boolean;
  /** Typical time between trains at the start of the route, when known. */
  serviceIntervalSeconds?: number | null;
};

export type AccountCommutePathTransfer = {
  stationId: string;
  fromLineId: string;
  toLineId: string;
  walkSeconds: number;
  waitSeconds: number;
  walkSource: "ttc-gtfs-pathways" | "reviewed-estimate" | "metrolinx-gtfs-transfers" | string;
};

export type AccountCommutePathSegmentHop = {
  segmentId: string;
  lineId: string;
  fromStationId: string;
  toStationId: string;
  travelDirection: "forward" | "reverse" | "bidirectional";
};

export type AccountMatchedImpact = {
  serviceEffect?: string | null;
  relatedPlannedClosureId?: string | null;
  id: string;
  kind: "suspension" | "delay" | "reduced-speed-zone" | "planned-closure";
  status: "current" | "planned";
  severity: "minor" | "major" | "suspended" | "planned";
  title: string;
  lineId: string | null;
  lineNumber: string | null;
  location: string | null;
  /** Direction-aware rider span; `location` keeps source text. */
  displayLocation?: string | null;
  displayDirection: string | null;
  description?: string | null;
  source: string;
  matchedSegmentIds: string[];
  matchedStationIds: string[];
  startedAt?: string | null;
  updatedAt?: string | null;
  window?: string | null;
  timingStatus?: "active-now" | "upcoming" | "unknown" | null;
  eventStartAt?: string | null;
  /** A planned advisory's published dates and hours ("Mon, Nov 16 – Wed, Nov 18", "11:00 PM – 3:30 AM"). */
  closureDates?: string | null;
  closureHours?: string | null;
  /** The route's alert-type filters leave it out of the commute's status (notifications on only). */
  ignoredByRule?: boolean;
  /**
   * Known to miss this leg's trips: planned work whose complete window list meets none of its trip
   * times, or what is in effect now and over before the next trip.
   */
  outsideTripTimes?: boolean;
  /** How something in effect now stands against this leg's trips; unset counts as reaching them. */
  tripReach?: AccountTripReach | null;
  /** A GO/UP alert naming no place ("Exact location not given"): it may affect the trip, never known to. */
  locationUnknown?: boolean;
};

/**
 * The backend's SavedCommuteTripReach, for what is in effect now. `trip`: reaches the trip under way,
 * or lasts until the next. `soon`: the next trip starts before such alerts usually clear. `lasting`:
 * already on longer than they usually are. `later`: planned work over before the next trip but back
 * for a later one. `now`: none of these.
 */
export type AccountTripReach = "trip" | "soon" | "lasting" | "later" | "now";

export type AccountCommuteTravelTimeEstimate = {
  status: "standard" | "estimated" | "unreliable" | "unavailable";
  baselineSeconds: number;
  estimatedLowSeconds: number | null;
  estimatedHighSeconds: number | null;
  extraLowSeconds: number | null;
  extraHighSeconds: number | null;
  confidence: "high" | "medium" | "low" | "none" | string;
  summary: string;
};

export type AccountCommuteImpact = {
  /** `live`: something is in effect now, and nothing is known to reach the leg's trips. */
  status: "clear" | "affected" | "planned" | "live" | "unavailable";
  severity: "clear" | "minor" | "major" | "suspended" | "planned" | "unavailable";
  statusLabel: string;
  detail: string;
  matchedImpacts: AccountMatchedImpact[];
  travelTimeEstimate?: AccountCommuteTravelTimeEstimate | null;
};

export type AccountCommuteLegId = "outbound" | "return";

/** One network's stretch of a cross-network leg, matched only by that network's source. */
export type AccountCommuteLegPart = {
  networkId: NetworkId;
  fromStationId: string;
  fromStationName: string;
  toStationId: string;
  toStationName: string;
  path: AccountCommutePath;
  impact: AccountCommuteImpact;
};

/** Where a cross-network leg changes networks: the walk between the two stations' platforms (an estimate). */
export type AccountCrossNetworkTransfer = {
  id: string;
  name: string;
  fromNetworkId: NetworkId;
  fromStationId: string;
  fromStationName: string;
  toNetworkId: NetworkId;
  toStationId: string;
  toStationName: string;
  walkSeconds: number;
  /** The walk is outside both stations (Bloor GO to Dundas West). */
  outdoor: boolean;
  walkSource: string;
};

export type AccountCommuteLeg = {
  id: AccountCommuteLegId;
  routeLabel: string;
  fromStationId: string;
  fromStationName: string;
  toStationId: string;
  toStationName: string;
  /** A cross-network leg's whole route; its station ids come from both networks, so read `parts` to place them. */
  path: AccountCommutePath;
  /** A cross-network leg's status from its parts: unknown on either network is never clear. */
  impact: AccountCommuteImpact;
  /** Cross-network legs only: each network's part in travel order. */
  parts?: AccountCommuteLegPart[] | null;
  crossTransfer?: AccountCrossNetworkTransfer | null;
  /** The leg's trip under way, else its next (Toronto trip times); null when it has no days. */
  nextTrip?: AccountCommuteNextTrip | null;
  /** Upcoming planned work that reaches the leg's trips, and the first trip each reaches. */
  firstAffectedTrips?: AccountCommuteFirstAffectedTrip[] | null;
};

/**
 * The first of a leg's trips that upcoming planned work (`impactId`, a matched impact) reaches:
 * the backend's SavedCommuteTripTimes.firstMeetingTrip, judged as the next trip's matches are.
 */
export type AccountCommuteFirstAffectedTrip = {
  impactId: string;
  startsAt: string;
  endsAt: string;
  /** The trip times cover whole days, so the day is named without a time. */
  allDay: boolean;
};

/**
 * One trip of a leg's trip times and the matches that reach it (the backend's
 * SavedCommuteTripTimes.meetsOccurrence: in effect now, or a listed window meeting it).
 */
export type AccountCommuteNextTrip = {
  startsAt: string;
  endsAt: string;
  /** The trip is under way until a rider who set off at `endsAt` would be there. */
  lastArrivalAt?: string | null;
  /** The trip times cover whole days, so there is no one trip to name. */
  allDay: boolean;
  impactIds: string[];
  /** The timetable plans no GO/UP trains on the route that day; `nextServiceDate` is the next day that has some. */
  noTrains?: { date: string; nextServiceDate?: string | null } | null;
  /** The timetable plans under 10 trains that day on the route's quietest GO/UP ride, and which ride that is. */
  fewTrains?: { date: string; trains: number; fromStationId: string; toStationId: string } | null;
};

/**
 * A GO/UP line's schedule announcement that is no alert. Shown on commutes riding the line
 * (commute-line-notices.ts).
 */
export type AccountLineNotice = {
  kind: "schedule-announcement";
  id: string;
  lineIds: string[];
  title: string;
  startAt?: string | null;
  endAt?: string | null;
  updatedAt?: string | null;
};

/** A reviewed place where a commute can change between GO/UP and the TTC. */
export type AccountCommuteTransferPoint = {
  id: string;
  name: string;
  regionalStationId: string;
  regionalStationName: string;
  ttcStationId: string;
  ttcStationName: string;
  walkSeconds: number;
  outdoor: boolean;
  /** On a commute: the rider picked it (otherwise it is the fastest for the trip times when saved). */
  chosen: boolean;
};

export type AccountSavedCommuteNotificationEventTypes = {
  suspensions: boolean;
  delays: boolean;
  tripCancellations: boolean;
  reducedSpeedZones: boolean;
  plannedClosures: boolean;
  serviceRestored: boolean;
};

export type AccountSavedCommuteNotificationSchedule = {
  dayMask: number;
  startMinute: number | null;
  endMinute: number | null;
};

export type AccountSavedCommuteNotificationRule = {
  enabled: boolean;
  dayMask: number;
  startMinute: number | null;
  endMinute: number | null;
  outboundEnabled: boolean;
  returnEnabled: boolean;
  eventTypes: AccountSavedCommuteNotificationEventTypes;
  outboundSchedule: AccountSavedCommuteNotificationSchedule;
  returnSchedule: AccountSavedCommuteNotificationSchedule;
};

export const defaultSavedCommuteNotificationRule: AccountSavedCommuteNotificationRule = {
  enabled: true,
  dayMask: 62,
  startMinute: 390,
  endMinute: 570,
  outboundEnabled: true,
  returnEnabled: true,
  eventTypes: {
    suspensions: true,
    delays: true,
    tripCancellations: true,
    reducedSpeedZones: true,
    plannedClosures: true,
    serviceRestored: true,
  },
  outboundSchedule: {
    dayMask: 62,
    startMinute: 390,
    endMinute: 570,
  },
  returnSchedule: {
    dayMask: 62,
    startMinute: 900,
    endMinute: 1140,
  },
};

export type AccountSavedCommute = {
  id: string;
  label: string;
  networkId: CommuteNetworkId;
  /** Each end's network (both `networkId` unless it is `cross`). */
  originNetworkId?: NetworkId;
  destinationNetworkId?: NetworkId;
  /** Cross-network commutes only: where the commute changes networks. */
  transferPoint?: AccountCommuteTransferPoint | null;
  originStationId: string;
  originStationName: string;
  destinationStationId: string;
  destinationStationName: string;
  /** A TTC station the rider routes the TTC part through; null uses the default route. */
  viaStationId?: string | null;
  viaStationName?: string | null;
  routeLabel: string;
  watchReturnTrip: boolean;
  outboundLeg: AccountCommuteLeg;
  returnLeg: AccountCommuteLeg | null;
  path: AccountCommutePath;
  impact: AccountCommuteImpact;
  notificationRule: AccountSavedCommuteNotificationRule;
  createdAt: string;
  updatedAt: string;
};

/**
 * A route drawn on the map with a "Viewing …" chip: a saved commute's leg, or
 * where a past alert was (Alert History's View), which sets `returnView`.
 */
export type AccountCommutePathPreview = {
  id: string;
  commuteId: string;
  legId: AccountCommuteLegId;
  label: string;
  routeLabel: string;
  stationIds: string[];
  segmentIds: string[];
  /** The panel Back returns to; My Commutes when unset. */
  returnView?: "alert-history";
  /** Names what is shown before the route ("Cleared Alert"); commutes show the route alone. */
  chipLabel?: string;
  /** The map the route is drawn on; a cross-network commute shows one network's part at a time. */
  networkId?: NetworkId;
  /**
   * A cross-network commute's parts in travel order. The System Map draws the active one (the
   * fields above) and switching network shows the other; Map View draws them all.
   */
  parts?: AccountCommutePathPreviewPart[];
  /** A cross-network commute's whole leg ("Milton → Dundas"), for a map that draws every part. */
  legRouteLabel?: string;
  /** The walk between networks, which Map View draws between its two stations. */
  transferWalk?: AccountCommutePreviewTransferWalk;
  /**
   * Counts presses of a part in Map View's route banner: each new value frames the part on
   * `networkId`. Unset, Map View frames the whole route.
   */
  partFocus?: number;
};

/** One network's part of a cross-network preview. */
export type AccountCommutePathPreviewPart = {
  networkId: NetworkId;
  /** "Union → Dundas", or for a part with no ride its station and walk ("Kipling · 4 min Walk to GO & UP"). */
  routeLabel: string;
  stationIds: string[];
  segmentIds: string[];
  /** The part's ends, for Map View's itinerary; a part with no ride has the one station at both. */
  fromStationName: string;
  toStationName: string;
  /** The lines ridden in order, for the itinerary's line badges (none for a part with no ride). */
  lineIds: string[];
  /** No ride on this network: the commute's end is the transfer station, so only its station is shown. */
  walkOnly: boolean;
};

export type AccountCommutePreviewTransferWalk = {
  fromNetworkId: NetworkId;
  fromStationId: string;
  toNetworkId: NetworkId;
  toStationId: string;
  /** Outside both stations (Bloor GO to Dundas West). */
  outdoor: boolean;
  /** The reviewed walk estimate, which Map View's itinerary shows between the parts. */
  walkSeconds: number;
};

const PREVIEW_NETWORK_NAMES: Record<NetworkId, string> = { ttc: "TTC", regional: "GO & UP" };

export function commuteLegsForCommute(commute: AccountSavedCommute): AccountCommuteLeg[] {
  const outbound = commute.outboundLeg ?? {
    id: "outbound" as const,
    routeLabel: commute.routeLabel,
    fromStationId: commute.originStationId,
    fromStationName: commute.originStationName,
    toStationId: commute.destinationStationId,
    toStationName: commute.destinationStationName,
    path: commute.path,
    impact: commute.impact,
  };
  return commute.watchReturnTrip && commute.returnLeg ? [outbound, commute.returnLeg] : [outbound];
}

/**
 * A saved commute an impact lies on. `outsideTripTimes`: it misses every watched leg's trips (upcoming
 * work outside their times, or an alert on now with no trip near). `mayAffect`: the most it does is
 * possibly reach the next one.
 */
export type ImpactCommute = { id: string; label: string; outsideTripTimes: boolean; mayAffect?: boolean };

/**
 * The saved commutes each impact lies on, by impact id: a watched leg's path
 * crosses it (the backend matches current alerts and delays and every planned
 * closure, current or upcoming). A match the route's alert-type filters ignore
 * on every leg links nothing, as My Commutes leaves it out. Notification
 * switches and trip times never hide one; one that misses every leg's trips is
 * marked so the cards can show it quietly. Commutes keep their saved order, each once.
 */
export function impactCommutes(commutes: AccountSavedCommute[]): Map<string, ImpactCommute[]> {
  const byImpact = new Map<string, ImpactCommute[]>();
  for (const commute of commutes) {
    const legMatches = new Map<string, AccountMatchedImpact[]>();
    for (const leg of commuteLegsForCommute(commute)) {
      for (const impact of leg.impact.matchedImpacts) {
        if (impact.ignoredByRule) continue;
        legMatches.set(impact.id, [...(legMatches.get(impact.id) ?? []), impact]);
      }
    }
    for (const [impactId, matches] of legMatches) {
      const list = byImpact.get(impactId) ?? [];
      const reaching = matches.filter((match) => !impactMissesTrips(match));
      list.push({
        id: commute.id,
        label: commute.label,
        outsideTripTimes: reaching.length === 0,
        ...(reaching.length > 0 && reaching.every(impactMayAffectTrip) ? { mayAffect: true } : {}),
      });
      byImpact.set(impactId, list);
    }
  }
  return byImpact;
}

/** Commutes an impact meets during their trip times, before those it meets only outside them. */
export function commutesByTripTimes(commutes: ImpactCommute[] | undefined) {
  const list = commutes ?? [];
  return { during: list.filter((entry) => !entry.outsideTripTimes), outside: list.filter((entry) => entry.outsideTripTimes) };
}

// The leg grouping lives with the direction state it feeds; re-exported for existing importers.
export { groupLegImpacts };

export type SavedCommuteSort = "impact" | "recent" | "oldest" | "name";

/**
 * Most Affected: the worst direction state (commuteLegStatus), then how many alerts reach the
 * commute's trips. Work outside the trip times and filtered alert types never raise a commute.
 */
function commuteImpactSortKey(commute: AccountSavedCommute) {
  const statuses = commuteLegsForCommute(commute).map(commuteLegStatus);
  return {
    severity: commuteToneRank(commuteOverallTone(statuses)),
    affectingImpacts: statuses.reduce((total, status) => total + status.affectingCount, 0),
  };
}

function savedCommuteTime(value: string) {
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

/**
 * Returns a copy so changing the display order never changes the account-owned route order.
 * The default puts the routes needing the most attention first, then newest routes for ties.
 */
export function sortSavedCommutes(commutes: AccountSavedCommute[], sort: SavedCommuteSort = "impact") {
  return [...commutes].sort((a, b) => {
    if (sort === "name") {
      return a.label.localeCompare(b.label, undefined, { sensitivity: "base" })
        || savedCommuteTime(b.createdAt) - savedCommuteTime(a.createdAt);
    }

    if (sort === "recent") {
      return savedCommuteTime(b.createdAt) - savedCommuteTime(a.createdAt)
        || a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
    }

    if (sort === "oldest") {
      return savedCommuteTime(a.createdAt) - savedCommuteTime(b.createdAt)
        || a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
    }

    const aImpact = commuteImpactSortKey(a);
    const bImpact = commuteImpactSortKey(b);
    return bImpact.severity - aImpact.severity
      || bImpact.affectingImpacts - aImpact.affectingImpacts
      || savedCommuteTime(b.createdAt) - savedCommuteTime(a.createdAt)
      || a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
  });
}

export type SavedCommuteStatusSummary = {
  clear: number;
  affectedNow: number;
};

/**
 * The toolbar's and menus' counts, from each direction's state (commuteLegStatus): affected now
 * when something in effect reaches either direction's trips, clear when neither direction has
 * anything reaching its trips. Planned work that does reach them, an alert on now that may, or that
 * nobody can say will be over by then, and unknown status are neither.
 */
export function summarizeSavedCommuteStatuses(commutes: AccountSavedCommute[]): SavedCommuteStatusSummary {
  return commutes.reduce<SavedCommuteStatusSummary>((summary, commute) => {
    const statuses = commuteLegsForCommute(commute).map(commuteLegStatus);
    if (statuses.some((status) => status.tone === "danger" || status.tone === "warning")) {
      summary.affectedNow++;
    } else if (statuses.length > 0 && statuses.every(commuteLegIsClear)) {
      summary.clear++;
    }
    return summary;
  }, { clear: 0, affectedNow: 0 });
}

/** A commute's status as text where its direction tabs are not shown ("Suspended to Union"). */
export function commuteStatusText(commute: AccountSavedCommute) {
  return commuteStatusPills(commuteLegsForCommute(commute).map(commuteLegStatus)).map((pill) => pill.text).join(" · ");
}

export function commuteLegForCommute(commute: AccountSavedCommute, legId: AccountCommuteLegId = "outbound"): AccountCommuteLeg {
  return commuteLegsForCommute(commute).find((leg) => leg.id === legId) ?? commuteLegsForCommute(commute)[0];
}

export function isCrossNetworkCommute(commute: Pick<AccountSavedCommute, "networkId">) {
  return commute.networkId === "cross";
}

/** The commute's networks in outbound travel order (one, or both for a cross-network commute). */
export function commuteNetworkIds(commute: AccountSavedCommute): NetworkId[] {
  if (!isCrossNetworkCommute(commute)) return [(commute.networkId ?? "ttc") as NetworkId];
  const origin = commute.originNetworkId ?? "regional";
  const destination = commute.destinationNetworkId ?? (origin === "regional" ? "ttc" : "regional");
  return origin === destination ? [origin] : [origin, destination];
}

/**
 * A leg's parts in travel order: a cross-network leg's own, or the whole leg as one part of the
 * commute's network.
 */
export function commuteLegParts(commute: AccountSavedCommute, leg: AccountCommuteLeg): AccountCommuteLegPart[] {
  if (leg.parts && leg.parts.length > 0) return leg.parts;
  return [{
    networkId: commuteNetworkIds(commute)[0],
    fromStationId: leg.fromStationId,
    fromStationName: leg.fromStationName,
    toStationId: leg.toStationId,
    toStationName: leg.toStationName,
    path: leg.path,
    impact: leg.impact,
  }];
}

/** A part with no ride: the commute's end is the transfer station, so it starts or ends with the walk. */
export function commutePartIsWalkOnly(part: AccountCommuteLegPart) {
  return part.path.status === "available" && part.path.segmentIds.length === 0;
}

/** Whether the commute shows under a My Commutes network filter: a cross-network commute shows under both. */
export function commuteMatchesNetworkFilter(commute: AccountSavedCommute, filter: "all" | NetworkId) {
  return filter === "all" || commuteNetworkIds(commute).includes(filter);
}

/**
 * The route to draw for a leg. A System Map shows one network, so a cross-network leg draws one
 * part at a time: the one with a ride on `networkId`, else its first part with a ride. The
 * preview carries every part, so the other network's map can show its own part
 * (`commutePreviewOnNetwork`) and Map View can draw the whole route.
 */
export function commutePathPreviewFromCommute(
  commute: AccountSavedCommute,
  legId: AccountCommuteLegId = "outbound",
  networkId?: NetworkId,
): AccountCommutePathPreview | null {
  const leg = commuteLegForCommute(commute, legId);
  if (!isCrossNetworkCommute(commute)) {
    if (leg.path.status !== "available" || leg.path.segmentIds.length === 0) {
      return null;
    }
    return {
      id: `${commute.id}-${leg.id}`,
      commuteId: commute.id,
      legId: leg.id,
      label: commute.label,
      routeLabel: leg.routeLabel.replace(/\s*-\s*>\s*/g, " → "),
      stationIds: leg.path.stationIds,
      segmentIds: leg.path.segmentIds,
      networkId: (commute.networkId ?? "ttc") as NetworkId,
    };
  }
  if (leg.path.status !== "available") return null;
  const parts = crossNetworkPreviewParts(commuteLegParts(commute, leg), leg.crossTransfer ?? null);
  const active = parts.find((part) => !part.walkOnly && part.networkId === networkId)
    ?? parts.find((part) => !part.walkOnly);
  if (!active) return null;
  const transfer = leg.crossTransfer;
  return {
    id: `${commute.id}-${leg.id}`,
    commuteId: commute.id,
    legId: leg.id,
    label: commute.label,
    routeLabel: active.routeLabel,
    stationIds: active.stationIds,
    segmentIds: active.segmentIds,
    networkId: active.networkId,
    parts,
    legRouteLabel: `${leg.fromStationName} → ${leg.toStationName}`,
    ...(transfer ? {
      transferWalk: {
        fromNetworkId: transfer.fromNetworkId,
        fromStationId: transfer.fromStationId,
        toNetworkId: transfer.toNetworkId,
        toStationId: transfer.toStationId,
        outdoor: transfer.outdoor,
        walkSeconds: transfer.walkSeconds,
      },
    } : {}),
  };
}

/**
 * The same preview on another network's map: that network's part becomes the one drawn. Null when
 * the route has no part there (a single-network commute, or a part that could not be routed).
 */
export function commutePreviewOnNetwork(
  preview: AccountCommutePathPreview | null | undefined,
  networkId: NetworkId,
): AccountCommutePathPreview | null {
  if (!preview) return null;
  if (!preview.parts) return preview.networkId === networkId ? preview : null;
  const part = preview.parts.find((candidate) => candidate.networkId === networkId);
  if (!part) return null;
  return {
    ...preview,
    networkId: part.networkId,
    routeLabel: part.routeLabel,
    stationIds: part.stationIds,
    segmentIds: part.segmentIds,
  };
}

/**
 * Each routed part of a cross-network leg, in travel order. A part with no ride (the commute
 * starts or ends at the transfer station) keeps its one station and says where the walk goes.
 */
function crossNetworkPreviewParts(
  legParts: AccountCommuteLegPart[],
  transfer: AccountCrossNetworkTransfer | null,
): AccountCommutePathPreviewPart[] {
  return legParts.flatMap((part, index): AccountCommutePathPreviewPart[] => {
    if (part.path.status !== "available") return [];
    if (!commutePartIsWalkOnly(part)) {
      return [{
        networkId: part.networkId,
        routeLabel: `${part.fromStationName} → ${part.toStationName}`,
        stationIds: part.path.stationIds,
        segmentIds: part.path.segmentIds,
        fromStationName: part.fromStationName,
        toStationName: part.toStationName,
        lineIds: part.path.lineIds,
        walkOnly: false,
      }];
    }
    const stationId = part.path.stationIds[0] ?? part.fromStationId;
    const other = legParts[index === 0 ? 1 : index - 1]?.networkId;
    const walk = transfer ? `${formatEstimateDuration(transfer.walkSeconds)} ${transfer.outdoor ? "Street Walk" : "Walk"}` : "Walk";
    const direction = index === 0 ? "to" : "from";
    return [{
      networkId: part.networkId,
      routeLabel: other ? `${part.fromStationName} · ${walk} ${direction} ${PREVIEW_NETWORK_NAMES[other]}` : part.fromStationName,
      stationIds: [stationId],
      segmentIds: [],
      fromStationName: part.fromStationName,
      toStationName: part.fromStationName,
      lineIds: [],
      walkOnly: true,
    }];
  });
}

export type AccountSavedCommuteResult = {
  source: "backend" | "unavailable";
  commutes: AccountSavedCommute[];
  /** Where a cross-network commute can change networks (empty from older backends). */
  transferPoints?: AccountCommuteTransferPoint[];
  /** The GO/UP lines' notices, when a commute rides one (empty from older backends). */
  lineNotices?: AccountLineNotice[];
  message?: string;
};

export type CreateSavedCommuteInput = {
  label: string;
  networkId?: CommuteNetworkId;
  originStationId: string;
  destinationStationId: string;
  /** Cross-network commutes: each end's network. */
  originNetworkId?: NetworkId;
  destinationNetworkId?: NetworkId;
  /** Cross-network commutes: a transfer point id, or omitted for the fastest. */
  transferPointId?: string;
  watchReturnTrip?: boolean;
  notificationRule?: AccountSavedCommuteNotificationRule;
  /** The TTC part's route. */
  viaStationId?: string | null;
};

export type UpdateSavedCommuteInput = {
  label: string;
  originStationId: string;
  destinationStationId: string;
  /** Omit to keep each end's network; different networks make the commute cross-network. */
  originNetworkId?: NetworkId;
  destinationNetworkId?: NetworkId;
  /** Omit to keep a transfer the rider picked; an empty string picks the fastest. */
  transferPointId?: string;
  watchReturnTrip: boolean;
  /** The TTC part's route. Omit to keep the saved via station; an empty string clears it. */
  viaStationId?: string;
};

export function normalizeSavedCommuteNotificationRule(
  rule?: Partial<AccountSavedCommuteNotificationRule> | null
): AccountSavedCommuteNotificationRule {
  const legacySchedule: AccountSavedCommuteNotificationSchedule = rule ? {
    dayMask: typeof rule.dayMask === "number" ? rule.dayMask : 127,
    startMinute: typeof rule.startMinute === "number" ? rule.startMinute : null,
    endMinute: typeof rule.endMinute === "number" ? rule.endMinute : null,
  } : defaultSavedCommuteNotificationRule.outboundSchedule;
  const normalizeSchedule = (
    schedule: AccountSavedCommuteNotificationSchedule | undefined,
    fallback: AccountSavedCommuteNotificationSchedule,
  ): AccountSavedCommuteNotificationSchedule => schedule ? ({
    dayMask: typeof schedule.dayMask === "number" ? schedule.dayMask : fallback.dayMask,
    startMinute: typeof schedule.startMinute === "number" ? schedule.startMinute : null,
    endMinute: typeof schedule.endMinute === "number" ? schedule.endMinute : null,
  }) : ({ ...fallback });
  const outboundSchedule = normalizeSchedule(rule?.outboundSchedule, legacySchedule);
  const returnSchedule = normalizeSchedule(
    rule?.returnSchedule,
    rule ? legacySchedule : defaultSavedCommuteNotificationRule.returnSchedule,
  );
  return {
    ...defaultSavedCommuteNotificationRule,
    ...rule,
    // The legacy fields mirror outbound so an older backend/client remains safe during rollout.
    dayMask: outboundSchedule.dayMask,
    startMinute: outboundSchedule.startMinute,
    endMinute: outboundSchedule.endMinute,
    eventTypes: {
      ...defaultSavedCommuteNotificationRule.eventTypes,
      ...(rule?.eventTypes ?? {}),
    },
    outboundSchedule,
    returnSchedule,
  };
}

export function normalizeSavedCommute(commute: AccountSavedCommute): AccountSavedCommute {
  const networkId = commute.networkId ?? "ttc";
  const single = networkId === "cross" ? null : networkId;
  return {
    ...commute,
    networkId,
    originNetworkId: commute.originNetworkId ?? single ?? "regional",
    destinationNetworkId: commute.destinationNetworkId ?? single ?? "ttc",
    transferPoint: commute.transferPoint ?? null,
    notificationRule: normalizeSavedCommuteNotificationRule(commute.notificationRule),
  };
}

export async function getSavedCommutes(options: AdapterOptions = {}): Promise<AccountSavedCommuteResult> {
  try {
    const fetcher = options.fetcher ?? fetch;
    const response = await fetcher(apiUrl("/api/account/commutes", options), {
      method: "GET",
      credentials: "include",
    });
    if (!response.ok) {
      throw await accountRequestError(response, "My Commutes request failed");
    }
    const body = await readJson<{
      commutes: AccountSavedCommute[];
      transferPoints?: AccountCommuteTransferPoint[];
      lineNotices?: AccountLineNotice[];
    }>(response);
    return {
      source: "backend",
      commutes: body.commutes.map(normalizeSavedCommute),
      transferPoints: body.transferPoints ?? [],
      lineNotices: body.lineNotices ?? [],
    };
  } catch {
    return {
      source: "unavailable",
      commutes: [],
      message: "My Commutes is unavailable.",
    };
  }
}

export async function createSavedCommute(input: CreateSavedCommuteInput, options: AdapterOptions = {}) {
  const data = await accountJsonRequest<AccountSavedCommute>(
    "/api/account/commutes",
    { method: "POST", body: JSON.stringify(input) },
    options,
  );
  return normalizeSavedCommute(data);
}

export async function updateSavedCommuteNotificationRule(
  id: string,
  notificationRule: AccountSavedCommuteNotificationRule,
  options: AdapterOptions = {},
) {
  const data = await accountJsonRequest<AccountSavedCommute>(
    `/api/account/commutes/${encodeURIComponent(id)}/notification-rule`,
    { method: "PATCH", body: JSON.stringify(notificationRule) },
    options,
  );
  return normalizeSavedCommute(data);
}

export async function updateSavedCommute(
  id: string,
  input: UpdateSavedCommuteInput,
  options: AdapterOptions = {},
) {
  const data = await accountJsonRequest<AccountSavedCommute>(
    `/api/account/commutes/${encodeURIComponent(id)}`,
    { method: "PATCH", body: JSON.stringify(input) },
    options,
  );
  return normalizeSavedCommute(data);
}

export async function deleteSavedCommute(id: string, options: AdapterOptions = {}) {
  await accountEmptyRequest(
    `/api/account/commutes/${encodeURIComponent(id)}`,
    { method: "DELETE" },
    options,
  );
}
