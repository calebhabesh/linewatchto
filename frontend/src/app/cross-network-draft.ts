import type { AccountCommuteTransferPoint, CommuteNetworkId } from "./commute-data.ts";
import { formatEstimateDuration } from "./commute-duration.ts";
import type { NetworkId } from "./regional-data.ts";
import type { StationSummary } from "./station-data.ts";
import { networkOrder, searchStations, type StationSearchResult } from "./station-search.ts";

/**
 * A station of either network in the Both route editor. Station ids repeat across networks
 * (`union`, `kipling`, and `eglinton`, which is two different places), so a choice names its
 * network: `regional:union`, `ttc:union`.
 */
export type CrossNetworkStationChoice = { networkId: NetworkId; stationId: string };

const NETWORK_TAGS: Record<NetworkId, string> = { ttc: "TTC", regional: "GO & UP" };

/** Section headings in a station picker that lists both networks. */
export const CROSS_NETWORK_HEADINGS: Record<NetworkId, string> = {
  ttc: "TTC Subway & LRT",
  regional: "GO & UP Rail",
};

export function crossNetworkStationKey(networkId: NetworkId, stationId: string) {
  return `${networkId}:${stationId}`;
}

export function parseCrossNetworkStationKey(key: string): CrossNetworkStationChoice | null {
  const separator = key.indexOf(":");
  if (separator <= 0) return null;
  const networkId = key.slice(0, separator);
  const stationId = key.slice(separator + 1);
  if ((networkId !== "ttc" && networkId !== "regional") || !stationId) return null;
  return { networkId, stationId };
}

/** The network of a station in a list of both (`ttc:union`); null in a single-network list. */
export function crossNetworkStationNetwork(station: Pick<StationSummary, "id">): NetworkId | null {
  return parseCrossNetworkStationKey(station.id)?.networkId ?? null;
}

export type CrossNetworkSearchGroup = { networkId: NetworkId | null; results: StationSearchResult[] };

/**
 * Search a station list, grouped by network with the current map's network first. Its matches
 * rank ahead of equally good ones on the other network, as in the main station search, so
 * "Union" on the TTC map leads with the subway station. A single-network list is one group.
 */
export function searchCrossNetworkStations(
  stations: StationSummary[],
  query: string,
  currentNetwork: NetworkId,
  limit: number,
): CrossNetworkSearchGroup[] {
  const ranked = searchStations(stations, query, Number.POSITIVE_INFINITY)
    .map((result) => ({ result, networkId: crossNetworkStationNetwork(result.station) }));
  if (ranked.every((entry) => entry.networkId === null)) {
    return ranked.length ? [{ networkId: null, results: ranked.slice(0, limit).map((entry) => entry.result) }] : [];
  }
  const penalty = (networkId: NetworkId | null) => (networkId === currentNetwork ? 0 : 3);
  const kept = ranked
    .slice()
    .sort((a, b) => (a.result.score + penalty(a.networkId)) - (b.result.score + penalty(b.networkId))
      || a.result.station.name.localeCompare(b.result.station.name))
    .slice(0, limit);
  return networkOrder(currentNetwork)
    .map((networkId) => ({
      networkId,
      results: kept.filter((entry) => entry.networkId === networkId).map((entry) => entry.result),
    }))
    .filter((group) => group.results.length > 0);
}

/** Both networks' stations for one picker, TTC first, keyed by network (`ttc:union`). */
export function crossNetworkStations(catalogs: Record<NetworkId, StationSummary[]>): StationSummary[] {
  const keyed = (networkId: NetworkId, station: StationSummary): StationSummary => ({
    ...station,
    id: crossNetworkStationKey(networkId, station.id),
  });
  return [
    ...(catalogs.ttc ?? []).map((station) => keyed("ttc", station)),
    ...(catalogs.regional ?? []).map((station) => keyed("regional", station)),
  ];
}

/**
 * A network caption ("TTC", "GO & UP") for each station whose name both networks use in the list
 * (Union, Kipling, Eglinton), keyed by station key; line badges tell the rest apart.
 */
export function sharedNameNetworkCaptions(stations: StationSummary[]): Map<string, string> {
  const networksByName = new Map<string, Set<NetworkId>>();
  for (const station of stations) {
    const networkId = crossNetworkStationNetwork(station);
    if (!networkId) continue;
    const name = station.name.toLowerCase();
    networksByName.set(name, (networksByName.get(name) ?? new Set()).add(networkId));
  }
  const captions = new Map<string, string>();
  for (const station of stations) {
    const networkId = crossNetworkStationNetwork(station);
    if (networkId && (networksByName.get(station.name.toLowerCase())?.size ?? 0) > 1) {
      captions.set(station.id, NETWORK_TAGS[networkId]);
    }
  }
  return captions;
}

/**
 * The commute a route editor's chosen ends make: one network's, `cross` when they are on
 * different networks, or null until both ends are chosen.
 */
export function draftCommuteNetworkId(
  origin: CrossNetworkStationChoice | null,
  destination: CrossNetworkStationChoice | null,
): CommuteNetworkId | null {
  if (!origin || !destination) return null;
  return origin.networkId === destination.networkId ? origin.networkId : "cross";
}

/** The two stations are one transfer point's pair (Union GO and TTC Union): only a walk, not a commute. */
export function isTransferPointPair(
  points: AccountCommuteTransferPoint[],
  origin: CrossNetworkStationChoice,
  destination: CrossNetworkStationChoice,
) {
  if (origin.networkId === destination.networkId) return false;
  return points.some((point) =>
    stationOn(point, origin.networkId) === origin.stationId
    && stationOn(point, destination.networkId) === destination.stationId);
}

export function stationOn(point: AccountCommuteTransferPoint, networkId: NetworkId) {
  return networkId === "regional" ? point.regionalStationId : point.ttcStationId;
}

/** A transfer point's walk: "7 min Walk", or "7 min Street Walk" outside both stations. */
export function transferPointWalkLabel(point: AccountCommuteTransferPoint) {
  return `${formatEstimateDuration(point.walkSeconds)} ${point.outdoor ? "Street Walk" : "Walk"}`;
}
