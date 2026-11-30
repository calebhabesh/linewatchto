import type {
  AccountCommuteLegPart,
  AccountCommutePath,
  AccountCrossNetworkTransfer,
  CommuteNetworkId,
} from "./commute-data.ts";
import { formatEstimateDuration } from "./commute-duration.ts";
import type { NetworkId } from "./regional-data.ts";

/** GO/UP sources that time every segment from the timetable (the others fall back to topology). */
const REGIONAL_SCHEDULED_SOURCES = new Set<AccountCommutePath["weightSource"]>([
  "regional-gtfs-timetable",
  "regional-gtfs-scheduled-median",
]);

export type CommuteTimingPart = { label: "Ride" | "Wait" | "Walk"; value: string };

/**
 * The caption under a leg's travel time: which route it is and what times it. A cross-network
 * leg names where it changes networks, and is a planning estimate when its GO/UP part is.
 */
export function commuteRouteCaption(
  networkId: CommuteNetworkId,
  path: AccountCommutePath,
  viaStationName?: string | null,
  transferName?: string | null,
  partPaths: AccountCommutePath[] = [],
): string {
  if (networkId === "cross") {
    const estimate = partPaths.some((part) => part.weightSource.startsWith("regional-")
      && part.segmentIds.length > 0 && !REGIONAL_SCHEDULED_SOURCES.has(part.weightSource));
    const route = estimate ? "Planning Estimate" : path.viaStationId && viaStationName
      ? `Scheduled Route via ${viaStationName}`
      : "Scheduled Route";
    return transferName ? `${route} · Change at ${transferName}` : route;
  }
  if (networkId === "regional" && !REGIONAL_SCHEDULED_SOURCES.has(path.weightSource)) {
    return "Topology Planning Estimate";
  }
  if (path.viaStationId && viaStationName) return `Scheduled Route via ${viaStationName}`;
  return "Default Scheduled Route";
}

/**
 * Whole minutes for each part that add up to the rounded total (largest remainder first), so the
 * card's Ride + Wait + Walk always equals its Typical time.
 */
function apportionMinutes(seconds: number[]) {
  const exact = seconds.map((value) => Math.max(0, value) / 60);
  const minutes = exact.map(Math.floor);
  const total = Math.max(1, Math.round(exact.reduce((sum, value) => sum + value, 0)));
  let spare = total - minutes.reduce((sum, value) => sum + value, 0);
  const byRemainder = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((left, right) => right.remainder - left.remainder || left.index - right.index);
  for (const { index } of byRemainder) {
    if (spare <= 0) break;
    minutes[index] += 1;
    spare -= 1;
  }
  return minutes;
}

/**
 * Riding, waiting and walking time, when the route has more than riding to show. A GO/UP time
 * starts at the first train's departure, so its wait is only the wait for connections. The parts'
 * minutes add up to the leg's typical time.
 */
export function commuteTimingParts(networkId: CommuteNetworkId, path: AccountCommutePath): CommuteTimingPart[] | null {
  const timing = path.timing;
  if (path.status !== "available" || !timing) return null;
  const parts: Array<{ label: CommuteTimingPart["label"]; seconds: number }> = [{ label: "Ride", seconds: timing.rideSeconds }];
  const showWait = timing.waitSeconds > 0 || (networkId !== "regional" && timing.waitsIncluded);
  if (showWait) parts.push({ label: "Wait", seconds: timing.waitSeconds });
  if (timing.walkSeconds > 0) parts.push({ label: "Walk", seconds: timing.walkSeconds });
  if (parts.length < 2) return null;
  const minutes = apportionMinutes(parts.map((part) => part.seconds));
  return parts.map((part, index) => ({
    label: part.label,
    value: minutes[index] === 0 ? "<1 min" : formatEstimateDuration(minutes[index] * 60),
  }));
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

const IN_TRIP_TIMES = new Set(["trip-times", "timetable"]);

/**
 * What a cross-network leg's time comes from: each network's trains for when that part is ridden
 * (the later part after the earlier one and the walk), and the estimated walk between stations.
 */
export function crossNetworkTimingNote(
  parts: AccountCommuteLegPart[],
  transfer: AccountCrossNetworkTransfer | null,
): string | null {
  const ridden = parts.filter((part) => part.path.status === "available" && part.path.segmentIds.length > 0);
  if (ridden.length === 0 || ridden.some((part) => !part.path.timing)) return null;
  const describe = (part: AccountCommuteLegPart, index: number) => {
    const goUp = part.networkId === "regional";
    if (index === 0) {
      return goUp
        ? "GO and UP trains during this leg's trip times, starting when your first train leaves"
        : "TTC trains during this leg's trip times, with the average wait";
    }
    return goUp
      ? "then GO and UP trains for when you reach them, including the average wait for one"
      : "then TTC trains for when you reach them, with the average wait";
  };
  const sentence = `From ${ridden.map(describe).join(", ")}.`;
  const walk = transfer
    ? ` Includes about ${formatEstimateDuration(transfer.walkSeconds)} to walk${transfer.outdoor ? " outside" : ""} between stations at ${transfer.name}, an estimate.`
    : "";
  const widened = ridden.some((part) => !IN_TRIP_TIMES.has(String(part.path.timing?.basis)))
    ? " Where no trains run then, it uses trains at other times."
    : "";
  return sentence + walk + widened;
}
