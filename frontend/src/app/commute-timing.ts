import type { AccountCommutePath } from "./commute-data.ts";
import { formatEstimateDuration } from "./commute-duration.ts";
import type { NetworkId } from "./regional-data.ts";

/** GO/UP sources that time every segment from the timetable (the others fall back to topology). */
const REGIONAL_SCHEDULED_SOURCES = new Set<AccountCommutePath["weightSource"]>([
  "regional-gtfs-timetable",
  "regional-gtfs-scheduled-median",
]);

export type CommuteTimingPart = { label: "Ride" | "Wait" | "Walk"; value: string };

/** The caption under a leg's travel time: which route it is and what times it. */
export function commuteRouteCaption(
  networkId: NetworkId,
  path: AccountCommutePath,
  viaStationName?: string | null,
): string {
  if (networkId === "regional" && !REGIONAL_SCHEDULED_SOURCES.has(path.weightSource)) {
    return "Topology Planning Estimate";
  }
  if (path.viaStationId && viaStationName) return `Scheduled Route via ${viaStationName}`;
  return "Default Scheduled Route";
}

function formatPartDuration(seconds: number) {
  if (seconds < 30) return "<1 min";
  return formatEstimateDuration(seconds);
}

/**
 * Riding, waiting and walking time, when the route has more than riding to show. A GO/UP time
 * starts at the first train's departure, so its wait is only the wait for connections.
 */
export function commuteTimingParts(networkId: NetworkId, path: AccountCommutePath): CommuteTimingPart[] | null {
  const timing = path.timing;
  if (path.status !== "available" || !timing) return null;
  const parts: CommuteTimingPart[] = [{ label: "Ride", value: formatPartDuration(timing.rideSeconds) }];
  const showWait = timing.waitSeconds > 0 || (networkId === "ttc" && timing.waitsIncluded);
  if (showWait) parts.push({ label: "Wait", value: formatPartDuration(timing.waitSeconds) });
  if (timing.walkSeconds > 0) parts.push({ label: "Walk", value: formatPartDuration(timing.walkSeconds) });
  return parts.length > 1 ? parts : null;
}

/** One sentence on what the leg's time comes from, or null when the backend sent no timing. */
export function commuteTimingBasisNote(networkId: NetworkId, path: AccountCommutePath): string | null {
  const timing = path.timing;
  if (path.status !== "available" || !timing) return null;
  if (networkId === "regional") {
    switch (timing.basis) {
      case "timetable":
        return "From GO and UP trains scheduled during this leg's trip times, starting when your first train leaves.";
      case "all-day":
        return "No GO or UP trains run during this leg's trip times, so this uses other hours on the same days, starting when your first train leaves.";
      case "any-day":
        return "No GO or UP trains run on this leg's days, so this uses another day's trains, starting when your first train leaves.";
      default:
        return null;
    }
  }
  switch (timing.basis) {
    case "trip-times":
      return "From TTC trains scheduled during this leg's trip times, including the average wait for a train and walks between platforms.";
    case "all-day":
      return "No TTC trains are scheduled during this leg's trip times, so this uses other hours.";
    case "static":
      return "No TTC schedule is loaded, so this uses typical run times without waits.";
    default:
      return null;
  }
}
