import {
  STATION_LINE_DEFINITIONS,
  STATION_LINE_STATION_IDS,
  type StationSummary,
  isStationWheelchairAccessible,
  isStationElevatorAccessible,
  isStationWashroomAvailable,
  isStationParkingAvailable,
  isStationBicycleLockupAvailable,
  isStationBicycleRepairAvailable,
  isStationBikeShareAvailable,
  isStationPpudoAvailable,
} from "./station-data.ts";
import type { NetworkId } from "./regional-data.ts";

type MatchKind = "exact" | "acronym" | "prefix" | "token-prefix" | "substring" | "subsequence";

export type StationAmenityFilterKey =
  | "wheelchair"
  | "elevator"
  | "washroom"
  | "parking"
  | "bicycleLockup"
  | "bicycleRepair"
  | "bikeShare"
  | "ppudo";

export type StationAmenityFilter = {
  wheelchair?: boolean;
  elevator?: boolean;
  operationalElevatorOnly?: boolean;
  washroom?: boolean;
  parking?: boolean;
  bicycleLockup?: boolean;
  bicycleRepair?: boolean;
  bikeShare?: boolean;
  ppudo?: boolean;
};

type StationAmenityCounts = {
  total: number;
  wheelchair: number;
  elevator: number;
  washroom: number;
  parking: number;
  bicycleLockup: number;
  bicycleRepair: number;
  bikeShare: number;
  ppudo: number;
  elevatorOutages: number;
};

export type StationSearchLine = {
  id: string;
  number: string;
  name: string;
  color: string;
  icon: string;
};

export type StationLineGroup = {
  line: StationSearchLine;
  stations: StationSummary[];
};

export type StationSearchResult = {
  station: StationSummary;
  score: number;
  matchKind: MatchKind;
  lineIds: string[];
};

export type StationSearchCatalogs = Record<NetworkId, StationSummary[]>;

type NetworkStationSearchResult = StationSearchResult & {
  networkId: NetworkId;
};

export type NetworkStationLineGroup = StationLineGroup & {
  networkId: NetworkId;
};

export const STATION_SEARCH_LINES: StationSearchLine[] = Object.values(STATION_LINE_DEFINITIONS).map((line) => ({
  id: line.id,
  number: line.number,
  name: line.name,
  color: line.color,
  icon: `/assets/linewatch/${line.id}-legend.svg?v=2`,
}));

export const REGIONAL_STATION_SEARCH_LINES: StationSearchLine[] = [
  { id: "regional-br", number: "BR", name: "Barrie", color: "#155ba0", icon: "/assets/linewatch/go-br-legend.svg?v=2" },
  { id: "regional-ki", number: "KI", name: "Kitchener", color: "#138336", icon: "/assets/linewatch/go-ki-legend.svg?v=2" },
  { id: "regional-le", number: "LE", name: "Lakeshore East", color: "#ee2722", icon: "/assets/linewatch/go-le-legend.svg?v=2" },
  { id: "regional-lw", number: "LW", name: "Lakeshore West", color: "#8b0a31", icon: "/assets/linewatch/go-lw-legend.svg?v=2" },
  { id: "regional-mi", number: "MI", name: "Milton", color: "#f47216", icon: "/assets/linewatch/go-mi-legend.svg?v=2" },
  { id: "regional-rh", number: "RH", name: "Richmond Hill", color: "#27adea", icon: "/assets/linewatch/go-rh-legend.svg?v=2" },
  { id: "regional-st", number: "ST", name: "Stouffville", color: "#774111", icon: "/assets/linewatch/go-st-legend.svg?v=2" },
  { id: "regional-up", number: "UP", name: "UP Express", color: "#4084cd", icon: "/assets/linewatch/up-express-legend.svg?v=2" },
];

export const ALL_STATION_SEARCH_LINES = [...STATION_SEARCH_LINES, ...REGIONAL_STATION_SEARCH_LINES];

export function stationSearchLineById(lineId: string) {
  return ALL_STATION_SEARCH_LINES.find((line) => line.id === lineId);
}

export function normalizeStationQuery(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\bst\.?(?=\s|$)/g, "saint")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function compact(value: string) {
  return value.replace(/\s+/g, "");
}

function acronym(value: string) {
  return normalizeStationQuery(value)
    .split(" ")
    .filter(Boolean)
    .map((token) => token[0])
    .join("");
}

function tokenPrefixScore(queryTokens: string[], targetTokens: string[]) {
  let cursor = 0;

  for (const queryToken of queryTokens) {
    const nextIndex = targetTokens.findIndex((targetToken, index) => {
      return index >= cursor && targetToken.startsWith(queryToken);
    });

    if (nextIndex === -1) {
      return null;
    }

    cursor = nextIndex + 1;
  }

  return cursor;
}

function subsequencePenalty(query: string, target: string) {
  let cursor = -1;
  let gaps = 0;

  for (const character of query) {
    const nextIndex = target.indexOf(character, cursor + 1);
    if (nextIndex === -1) {
      return null;
    }

    if (cursor >= 0) {
      gaps += nextIndex - cursor - 1;
    }
    cursor = nextIndex;
  }

  return gaps + Math.max(0, target.length - query.length);
}

function scoreStation(station: StationSummary, query: string): Pick<StationSearchResult, "score" | "matchKind"> | null {
  const normalizedName = normalizeStationQuery(station.name);
  const normalizedQuery = normalizeStationQuery(query);
  const compactName = compact(normalizedName);
  const compactQuery = compact(normalizedQuery);

  if (!compactQuery) {
    return null;
  }

  const stationAcronym = acronym(station.name);

  if (normalizedName === normalizedQuery || compactName === compactQuery) {
    return { score: 0, matchKind: "exact" };
  }

  if (stationAcronym === compactQuery) {
    return { score: 2, matchKind: "acronym" };
  }

  if (normalizedName.startsWith(normalizedQuery) || compactName.startsWith(compactQuery)) {
    return { score: 8, matchKind: "prefix" };
  }

  if (stationAcronym.startsWith(compactQuery)) {
    return { score: 12, matchKind: "acronym" };
  }

  const tokenScore = tokenPrefixScore(normalizedQuery.split(" "), normalizedName.split(" "));
  if (tokenScore !== null) {
    return { score: 20 + tokenScore, matchKind: "token-prefix" };
  }

  if (normalizedName.includes(normalizedQuery) || compactName.includes(compactQuery)) {
    return { score: 40, matchKind: "substring" };
  }

  const penalty = subsequencePenalty(compactQuery, compactName);
  if (penalty !== null) {
    return { score: 80 + penalty, matchKind: "subsequence" };
  }

  return null;
}

export function stationMatchesAmenityFilter(
  station: StationSummary,
  networkId: NetworkId,
  filter?: StationAmenityFilter | null,
): boolean {
  if (!filter) return true;
  if (filter.wheelchair) {
    const isWheelchair = station.wheelchairAccessible ?? isStationWheelchairAccessible(station.id, station.lineIds, networkId);
    if (!isWheelchair) return false;
  }
  if (filter.elevator) {
    const hasElev = station.hasElevator ?? isStationElevatorAccessible(station.id, station.lineIds, networkId);
    if (!hasElev) return false;
  }
  if (filter.operationalElevatorOnly) {
    const hasElev = station.hasElevator ?? isStationElevatorAccessible(station.id, station.lineIds, networkId);
    const hasOutage = (station.accessOutageCounts?.elevator ?? 0) > 0;
    if (!hasElev || hasOutage) return false;
  }
  if (filter.washroom) {
    const hasWash = station.hasWashroom ?? isStationWashroomAvailable(station.id, networkId);
    if (!hasWash) return false;
  }
  if (filter.parking) {
    const hasPark = station.hasParking ?? isStationParkingAvailable(station.id, networkId);
    if (!hasPark) return false;
  }
  if (filter.bicycleLockup) {
    const hasLockup = station.hasBicycleLockup ?? isStationBicycleLockupAvailable(station.id, networkId);
    if (!hasLockup) return false;
  }
  if (filter.bicycleRepair) {
    const hasRepair = station.hasBicycleRepair ?? isStationBicycleRepairAvailable(station.id, networkId);
    if (!hasRepair) return false;
  }
  if (filter.bikeShare) {
    const hasShare = station.hasBikeShare ?? isStationBikeShareAvailable(station.id, networkId);
    if (!hasShare) return false;
  }
  if (filter.ppudo) {
    const hasPpudo = station.hasPpudo ?? isStationPpudoAvailable(station.id, networkId);
    if (!hasPpudo) return false;
  }
  return true;
}

export function hasActiveAmenityFilters(filter?: StationAmenityFilter | null): boolean {
  if (!filter) return false;
  return Boolean(
    filter.wheelchair ||
    filter.elevator ||
    filter.operationalElevatorOnly ||
    filter.washroom ||
    filter.parking ||
    filter.bicycleLockup ||
    filter.bicycleRepair ||
    filter.bikeShare ||
    filter.ppudo
  );
}

export function filterStationSummariesByAmenities(
  stations: StationSummary[],
  networkId: NetworkId,
  filter?: StationAmenityFilter | null,
): StationSummary[] {
  if (!hasActiveAmenityFilters(filter)) {
    return stations;
  }
  return stations.filter((station) => stationMatchesAmenityFilter(station, networkId, filter));
}

export function countStationAmenities(
  stations: StationSummary[],
  networkId: NetworkId,
): StationAmenityCounts {
  let wheelchair = 0;
  let elevator = 0;
  let washroom = 0;
  let parking = 0;
  let bicycleLockup = 0;
  let bicycleRepair = 0;
  let bikeShare = 0;
  let ppudo = 0;
  let elevatorOutages = 0;

  for (const station of stations) {
    if (station.wheelchairAccessible ?? isStationWheelchairAccessible(station.id, station.lineIds, networkId)) {
      wheelchair++;
    }
    if (station.hasElevator ?? isStationElevatorAccessible(station.id, station.lineIds, networkId)) {
      elevator++;
    }
    if (station.hasWashroom ?? isStationWashroomAvailable(station.id, networkId)) {
      washroom++;
    }
    if (station.hasParking ?? isStationParkingAvailable(station.id, networkId)) {
      parking++;
    }
    if (station.hasBicycleLockup ?? isStationBicycleLockupAvailable(station.id, networkId)) {
      bicycleLockup++;
    }
    if (station.hasBicycleRepair ?? isStationBicycleRepairAvailable(station.id, networkId)) {
      bicycleRepair++;
    }
    if (station.hasBikeShare ?? isStationBikeShareAvailable(station.id, networkId)) {
      bikeShare++;
    }
    if (station.hasPpudo ?? isStationPpudoAvailable(station.id, networkId)) {
      ppudo++;
    }
    if ((station.accessOutageCounts?.elevator ?? 0) > 0) {
      elevatorOutages += station.accessOutageCounts?.elevator ?? 0;
    }
  }

  return {
    total: stations.length,
    wheelchair,
    elevator,
    washroom,
    parking,
    bicycleLockup,
    bicycleRepair,
    bikeShare,
    ppudo,
    elevatorOutages,
  };
}

/** The current map's network first, so its stations lead a list of both. */
export function networkOrder(currentNetwork: NetworkId): NetworkId[] {
  return currentNetwork === "regional" ? ["regional", "ttc"] : ["ttc", "regional"];
}

/** The network a line runs on; GO and UP line ids start with `regional-`. */
export function lineNetworkId(lineId: string): NetworkId {
  return lineId.startsWith("regional-") ? "regional" : "ttc";
}

export function buildStationLineGroups(stations: StationSummary[]): StationLineGroup[] {
  const stationById = new Map(stations.map((station) => [station.id, station]));
  const visibleLineIds = new Set(stations.flatMap((station) => station.lineIds));
  const lines = ALL_STATION_SEARCH_LINES.filter((line) => visibleLineIds.has(line.id));

  return lines.map((line) => {
    const orderedIds = STATION_LINE_STATION_IDS[line.id] ?? [];
    // A list of both networks keys each station by its network (`regional:union`, as in the
    // My Commutes Both editor); line ids already say which network a line is on.
    const networkKey = lineNetworkId(line.id);
    const orderedStations = orderedIds
      .map((stationId) => stationById.get(stationId) ?? stationById.get(`${networkKey}:${stationId}`))
      .filter((station): station is StationSummary => Boolean(station));
    const orderedStationIds = new Set(orderedStations.map((station) => station.id));
    const appendedStations = stations
      .filter((station) => station.lineIds.includes(line.id) && !orderedStationIds.has(station.id))
      .sort((a, b) => a.name.localeCompare(b.name));

    return {
      line,
      stations: [...orderedStations, ...appendedStations],
    };
  }).filter((group) => group.stations.length > 0);
}

export function buildNetworkStationLineGroups(
  catalogs: StationSearchCatalogs,
  currentNetwork: NetworkId,
  amenityFilter?: StationAmenityFilter | null,
): NetworkStationLineGroup[] {
  return networkOrder(currentNetwork).flatMap((networkId) => {
    const networkStations = catalogs[networkId] ?? [];
    const filteredStations = filterStationSummariesByAmenities(networkStations, networkId, amenityFilter);
    return buildStationLineGroups(filteredStations).map((group) => ({
      ...group,
      networkId,
    }));
  });
}

export function searchStations(stations: StationSummary[], query: string, limit = 12): StationSearchResult[] {
  return stations
    .map((station) => {
      const scored = scoreStation(station, query);
      if (!scored) {
        return null;
      }

      return {
        station,
        score: scored.score,
        matchKind: scored.matchKind,
        lineIds: station.lineIds,
      };
    })
    .filter((result): result is StationSearchResult => Boolean(result))
    .sort((a, b) => {
      if (a.score !== b.score) {
        return a.score - b.score;
      }

      return a.station.name.localeCompare(b.station.name);
    })
    .slice(0, limit);
}

export function searchStationsAcrossNetworks(
  catalogs: StationSearchCatalogs,
  currentNetwork: NetworkId,
  query: string,
  limit = 16,
  amenityFilter?: StationAmenityFilter | null,
): NetworkStationSearchResult[] {
  const results = (Object.entries(catalogs) as Array<[NetworkId, StationSummary[]]>)
    .flatMap(([networkId, stations]) => {
      const filteredStations = filterStationSummariesByAmenities(stations, networkId, amenityFilter);
      return searchStations(filteredStations, query, limit).map((result) => ({
        ...result,
        networkId,
      }));
    });

  return results
    .sort((a, b) => {
      const aScore = a.score + (a.networkId === currentNetwork ? 0 : 3);
      const bScore = b.score + (b.networkId === currentNetwork ? 0 : 3);
      if (aScore !== bScore) return aScore - bScore;
      if (a.networkId !== b.networkId) return a.networkId === currentNetwork ? -1 : 1;
      return a.station.name.localeCompare(b.station.name);
    })
    .slice(0, limit);
}
