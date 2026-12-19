import { PLANNED_CLOSURE_IN_EFFECT } from "./alert-categories.ts";
import type { AccountCommuteLeg, AccountCommuteNextTrip, AccountMatchedImpact } from "./commute-data.ts";
import { formatEstimateDuration } from "./commute-duration.ts";
import { groupLegImpacts, impactMayAffectTrip, upcomingWorkOnTrips } from "./commute-leg-status.ts";

/**
 * A box's colour. Red: service is blocked for the trip, now or by planned work (closures and limited
 * service both stop trains), as the direction's tab; orange: it is slowed. Amber only ever means "may
 * affect"; grey misses the trips. When is in the heading, not the colour.
 */
export type CommuteAlertTone = "danger" | "warning" | "maybe" | "quiet";

export type CommuteAlertRow = {
  impact: AccountMatchedImpact;
  /** "Suspended Now", "Planned Closure". */
  title: string;
  /** What its dates alone do not say: "On Longer Than Usual", "On Now, Over Before Your Next Trip". */
  note: string | null;
};

/** One box: alerts that stand the same way against the rider's trips. */
export type CommuteAlertGroup = {
  key: string;
  tone: CommuteAlertTone;
  /** "Affecting This Trip", "May Affect Your Trip", "Affects Your Trip on Sat, Dec 5", "Outside Your Trip Times". */
  standing: string;
  /** Beside it: "4 Alerts", "Trip in 1 hr 20 min", "In 3 Days". */
  when: string | null;
  shown: CommuteAlertRow[];
  /** Rows folded under the ones shown, and the line that opens them ("3 Reduced Speed Zones"). */
  more: CommuteAlertRow[];
  moreLabel: string;
};

/** Alerts that miss the trips, as one line that opens them. */
export type CommuteAlertFold = {
  key: "outside" | "ignored";
  label: string;
  /** Beside the "Clear for Trips to …" heading. */
  shortLabel: string;
  rows: CommuteAlertRow[];
};

export type CommuteAlertGroups = {
  groups: CommuteAlertGroup[];
  /** Planned work first reaching trips after the ones shown, behind one line. */
  laterTrips: CommuteAlertGroup[];
  folds: CommuteAlertFold[];
};

/** Rows in a box, and planned-work boxes, before the rest fold away: GO/UP lines can hold many at once. */
const SHOWN = 2;

function stopsTrains(impact: AccountMatchedImpact) {
  return impact.kind === "suspension" || impact.kind === "planned-closure" || impact.serviceEffect === "limited-service";
}

/** A match named on its own, as alert cards name it: "Suspension", "Planned Closure · In Effect". */
export function matchedImpactTitle(impact: Pick<AccountMatchedImpact, "kind" | "status" | "serviceEffect">) {
  if (impact.status === "planned") return impact.serviceEffect === "limited-service" ? "Planned Limited Service" : "Planned Closure";
  if (impact.serviceEffect === "limited-service") return "Limited Service";
  if (impact.serviceEffect === "residual-delays") return "Residual Delays";
  switch (impact.kind) {
    case "suspension": return "Suspension";
    case "planned-closure": return PLANNED_CLOSURE_IN_EFFECT;
    case "reduced-speed-zone": return "Reduced Speed Zone";
    default: return "Delay";
  }
}

/** A row's title under its box's heading, which already says it is this trip. */
function affectingTitle(impact: AccountMatchedImpact) {
  if (impact.status === "planned" || impact.serviceEffect === "limited-service" || impact.serviceEffect === "residual-delays") {
    return matchedImpactTitle(impact);
  }
  return impact.kind === "suspension" ? "Suspended" : impact.kind === "delay" ? "Delays" : matchedImpactTitle(impact);
}

/** On now, in a box that is not about now. */
function liveTitle(impact: AccountMatchedImpact) {
  if (impact.serviceEffect === "limited-service") return "Limited Service Now";
  if (impact.serviceEffect === "residual-delays") return "Residual Delays Now";
  if (impact.kind === "suspension") return "Suspended Now";
  return impact.kind === "planned-closure" ? "Planned Closure Now" : "Delays Now";
}

function kindNoun(impact: AccountMatchedImpact) {
  if (impact.serviceEffect === "limited-service") return "Alert";
  switch (impact.kind) {
    case "suspension": return "Suspension";
    case "planned-closure": return "Planned Closure";
    case "reduced-speed-zone": return "Reduced Speed Zone";
    default: return "Delay";
  }
}

/** "3 Reduced Speed Zones", "1 More Delay", "3 More Alerts". */
function moreLabel(shown: readonly CommuteAlertRow[], more: readonly CommuteAlertRow[]) {
  if (more.length === 0) return "";
  const nouns = new Set(more.map((row) => kindNoun(row.impact)));
  const noun = nouns.size === 1 ? [...nouns][0] : "Alert";
  const others = noun === "Alert" || shown.some((row) => kindNoun(row.impact) === noun);
  return `${more.length} ${others ? "More " : ""}${noun}${more.length === 1 ? "" : "s"}`;
}

function group(
  key: string,
  tone: CommuteAlertTone,
  standing: string,
  when: string | null,
  rows: readonly CommuteAlertRow[],
): CommuteAlertGroup {
  // A slow zone gives way to what stops or delays trains, unless everything fits.
  const pressing = rows.filter((row) => row.impact.kind !== "reduced-speed-zone");
  const shown = rows.length <= SHOWN ? [...rows] : (pressing.length > 0 ? pressing : rows).slice(0, SHOWN);
  const more = rows.filter((row) => !shown.includes(row));
  return { key, tone, standing, when, shown, more, moreLabel: moreLabel(shown, more) };
}

/** Most pressing first: what stops trains, then delays, then slow zones. Otherwise the backend's order. */
function byWeight(impacts: readonly AccountMatchedImpact[]) {
  const weight = (impact: AccountMatchedImpact) => (
    impact.kind === "suspension" ? 0 : stopsTrains(impact) ? 1 : impact.kind === "delay" ? 2 : 3
  );
  return [...impacts].sort((a, b) => weight(a) - weight(b));
}

function affectingStanding(trip: AccountCommuteNextTrip | null | undefined, now: number) {
  const start = trip && !trip.allDay ? Date.parse(trip.startsAt) : NaN;
  if (!Number.isFinite(start)) return "Affecting Your Trips";
  return start <= now ? "Affecting This Trip" : "Affecting Your Next Trip";
}

/** "Trip in 1 hr 20 min"; null once it has started (the response is due a refresh). */
function tripCountdown(trip: AccountCommuteNextTrip | null | undefined, now: number) {
  const minutes = trip ? Math.ceil((Date.parse(trip.startsAt) - now) / 60_000) : NaN;
  return minutes > 0 ? `${trip?.allDay ? "Trips Start" : "Trip"} in ${formatEstimateDuration(minutes * 60)}` : null;
}

/**
 * A direction's alerts as its card shows them: one box per way they stand against the rider's trips,
 * headed by that, then the alerts that miss them as folded lines. Every match is in exactly one place:
 *
 * 1. in effect for the trip ("Affecting This Trip");
 * 2. on now, and may still be on for the next trip, or naming no place on the line ("May Affect Your Trip");
 * 3. on now with no trip near ("Outside Your Trip Times");
 * 4. planned work, by the trip it first reaches ("Affects Your Trip on Sat, Dec 5"), soonest first. Work on now
 *    that is over before the next trip and back for a later one is here, once, and says so;
 * 5. folded: upcoming work outside the trip times, and alert types the route's filters turn off.
 */
export function commuteAlertGroups(
  leg: Pick<AccountCommuteLeg, "impact" | "nextTrip" | "firstAffectedTrips">,
  now: number = Date.now(),
): CommuteAlertGroups {
  const { affecting, live, outside, ignored } = groupLegImpacts(leg.impact.matchedImpacts);
  const groups: CommuteAlertGroup[] = [];

  const current = byWeight(affecting.filter((impact) => impact.status === "current"));
  if (current.length > 0) {
    groups.push(group(
      "now",
      current.some(stopsTrains) ? "danger" : "warning",
      affectingStanding(leg.nextTrip, now),
      current.length > 1 ? `${current.length} Alerts` : null,
      current.map((impact) => ({ impact, title: affectingTitle(impact), note: null })),
    ));
  }

  const maybe = byWeight(live.filter(impactMayAffectTrip));
  if (maybe.length > 0) {
    // One naming no place is in effect during the trip times, so it is about this trip, not the next.
    const soon = maybe.some((impact) => impact.tripReach === "soon"
      || (impact.locationUnknown === true && impact.tripReach !== "lasting"));
    groups.push(group(
      "maybe",
      "maybe",
      soon ? `May Affect Your ${leg.nextTrip?.allDay ? "Trips" : "Trip"}` : "May Affect Your Next Trip",
      soon ? tripCountdown(leg.nextTrip, now) : null,
      maybe.map((impact) => ({
        impact,
        title: liveTitle(impact),
        note: impact.tripReach === "lasting" ? "On Longer Than Usual" : null,
      })),
    ));
  }

  const missing = byWeight(live.filter((impact) => !impactMayAffectTrip(impact) && impact.tripReach !== "later"));
  if (missing.length > 0) {
    groups.push(group("missing", "quiet", "Outside Your Trip Times", null, missing.map((impact) => (
      { impact, title: liveTitle(impact), note: null }
    ))));
  }

  const onNow = new Set(live.filter((impact) => impact.tripReach === "later").map((impact) => impact.id));
  const plannedRow = (impact: AccountMatchedImpact): CommuteAlertRow => ({
    impact,
    title: matchedImpactTitle(impact),
    note: onNow.has(impact.id) ? "On Now, Over Before Your Next Trip" : null,
  });
  const work = upcomingWorkOnTrips(leg, now);
  const trips = new Map<string, { when: string | null; rows: CommuteAlertRow[] }>();
  for (const { impact, text } of work) {
    const trip = trips.get(text.standing) ?? { when: text.when, rows: [] };
    trip.rows.push(plannedRow(impact));
    trips.set(text.standing, trip);
  }
  const planned = [...trips].map(([standing, { when, rows }]) => group(`planned-${standing}`, "danger", standing, when, rows));
  // No trip is known for it (unknown impacts, or work that lists no window and no start).
  const placed = new Set(work.map((entry) => entry.impact.id));
  const undated = affecting.filter((impact) => impact.status === "planned" && !placed.has(impact.id));
  if (undated.length > 0) planned.push(group("planned-undated", "danger", "Planned on Your Route", null, undated.map(plannedRow)));
  groups.push(...planned.slice(0, SHOWN));

  const folds: CommuteAlertFold[] = [];
  if (outside.length > 0) {
    folds.push({
      key: "outside",
      label: `${outside.length} Upcoming Outside Your Trip Times`,
      shortLabel: `${outside.length} Outside Trip Times`,
      rows: outside.map(plannedRow),
    });
  }
  if (ignored.length > 0) {
    const label = `${ignored.length} Ignored by Route Filters`;
    folds.push({
      key: "ignored",
      label,
      shortLabel: label,
      rows: byWeight(ignored).map((impact) => ({ impact, title: matchedImpactTitle(impact), note: null })),
    });
  }
  return { groups, laterTrips: planned.slice(SHOWN), folds };
}

/** The line that opens planned-work boxes past the first two (CommuteAlerts). */
export const LATER_TRIPS_FOLD = "later-trips";

/**
 * Where a direction lists an alert: the folds to open to show its row, outermost first (none when it
 * shows as is), and whether it is with alerts that miss the trips. Null when the direction does not list it.
 */
export function commuteAlertRowPlace(
  leg: Pick<AccountCommuteLeg, "impact" | "nextTrip" | "firstAffectedTrips">,
  impactId: string,
  now: number = Date.now(),
): { folds: string[]; missesTrips: boolean } | null {
  const { groups, laterTrips, folds } = commuteAlertGroups(leg, now);
  const lists = (rows: readonly CommuteAlertRow[]) => rows.some((row) => row.impact.id === impactId);
  const inBox = (box: CommuteAlertGroup, outer: string[]) => (
    lists(box.shown) ? { folds: outer, missesTrips: box.tone === "quiet" }
      : lists(box.more) ? { folds: [...outer, box.key], missesTrips: box.tone === "quiet" }
        : null
  );
  for (const box of groups) {
    const place = inBox(box, []);
    if (place) return place;
  }
  for (const box of laterTrips) {
    const place = inBox(box, [LATER_TRIPS_FOLD]);
    if (place) return place;
  }
  const fold = folds.find((entry) => lists(entry.rows));
  return fold ? { folds: [fold.key], missesTrips: true } : null;
}

/**
 * The direction to show an alert in when its alert card opens the commute: the one on screen if it
 * lists the alert where it meets the trips, else the first that does, else the first that lists it at
 * all (the one on screen first). With the folds to open there; null when no direction lists it.
 */
export function commuteAlertTarget<LegId extends string>(
  legs: readonly (Pick<AccountCommuteLeg, "impact" | "nextTrip" | "firstAffectedTrips"> & { id: LegId })[],
  impactId: string,
  shownLegId: LegId,
  now: number = Date.now(),
): { legId: LegId; folds: string[] } | null {
  const ordered = [...legs].sort((a, b) => Number(b.id === shownLegId) - Number(a.id === shownLegId));
  const places = ordered
    .map((leg) => ({ legId: leg.id, place: commuteAlertRowPlace(leg, impactId, now) }))
    .filter((entry) => entry.place !== null);
  const best = places.find((entry) => !entry.place!.missesTrips) ?? places[0];
  return best ? { legId: best.legId, folds: best.place!.folds } : null;
}
