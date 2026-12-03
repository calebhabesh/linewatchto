import type { NetworkId } from "./dashboard-contract.ts";
import type { SurfaceNoticeDetail } from "./surface-notice-data.ts";
import {
  ALL_STATION_SEARCH_LINES,
  normalizeStationQuery,
  type StationSearchLine,
} from "./station-search.ts";

/** What the search box says it covers, wherever it is drawn. */
export const SEARCH_PLACEHOLDER = "Search stations, stops, routes, and alerts...";
/** The phone's: the full one is cut off beside the logo and account button at 360 px. */
export const SEARCH_PLACEHOLDER_COMPACT = "Search stations, stops, alerts...";

export type GlobalDestinationView =
  | "accessibility-outages"
  | "commutes"
  | "my-stations"
  | "go-bus-notices"
  | "surface-notices";

type GlobalDestination = {
  view: GlobalDestinationView;
  label: string;
  description: string;
  aliases: string[];
  /** Offered on this network only. */
  network?: NetworkId;
};

type TransitLineSearchResult = {
  line: StationSearchLine;
  score: number;
};

type SearchableSavedCommute = {
  id: string;
  label: string;
  originStationName: string;
  destinationStationName: string;
  routeLabel: string;
  impact: {
    statusLabel: string;
  };
};

type SavedCommuteSearchResult<T extends SearchableSavedCommute = SearchableSavedCommute> = {
  commute: T;
  score: number;
};

type SurfaceNoticeSearchResult = {
  notice: SurfaceNoticeDetail;
  score: number;
};

const GLOBAL_SEARCH_DESTINATIONS: GlobalDestination[] = [
  {
    view: "commutes",
    label: "My Commutes",
    description: "Open monitored routes and travel-time impacts",
    aliases: ["my commute", "my commutes", "saved commute", "saved commutes", "commute", "commutes", "route", "routes", "trip", "trips", "saved"],
  },
  {
    view: "my-stations",
    label: "My Stations",
    description: "Open your station watchlist",
    aliases: ["my station", "my stations", "saved station", "saved stations", "watchlist", "bookmark", "bookmarks", "saved"],
  },
  {
    view: "accessibility-outages",
    label: "Accessibility Outages",
    description: "Elevator and escalator outage drill-downs",
    aliases: ["accessibility", "accessibility outage", "elevator", "escalator", "outage", "outages"],
  },
  {
    view: "surface-notices",
    label: "Streetcar & Bus Notices",
    description: "Search route, stop, detour, and bypass notices",
    aliases: ["streetcar", "bus", "surface", "surface notice", "service notice", "detour", "bypass", "route notice"],
    network: "ttc",
  },
  {
    view: "go-bus-notices",
    label: "GO Bus Notices",
    description: "Delays, cancelled trips, detours, and stop changes",
    aliases: ["go bus", "bus", "bus notice", "bus delay", "surface notice", "service notice", "detour", "cancelled trip", "route notice"],
    network: "regional",
  },
  {
    view: "surface-notices",
    label: "Service Notices",
    description: "Train, station, and GO Bus notices",
    aliases: ["train notice", "station notice", "service notice", "schedule", "construction"],
    network: "regional",
  },
];

function scoreText(documentValue: string, queryValue: string) {
  const document = normalizeStationQuery(documentValue);
  const query = normalizeStationQuery(queryValue);
  if (!query) return null;
  if (document === query) return 0;
  if (document.startsWith(query)) return 10;
  if (document.includes(query)) return 20 + document.indexOf(query);

  const tokens = query.split(" ").filter(Boolean);
  if (tokens.every((token) => document.includes(token))) return 60;
  return null;
}

export function searchTransitLines(
  visibleLineIds: string[],
  query: string,
  limit = 5,
): TransitLineSearchResult[] {
  const visible = new Set(visibleLineIds);
  return ALL_STATION_SEARCH_LINES
    .filter((line) => visible.has(line.id))
    .map((line) => {
      const lineLabel = line.id.startsWith("regional-")
        ? `${line.number} ${line.name} ${line.name === "UP Express" || line.name === "Union Pearson Express" ? "Union Pearson Express UP Express" : ""}`
        : `Line ${line.number} ${line.name}`;
      const score = scoreText(lineLabel, query);
      return score === null ? null : { line, score };
    })
    .filter((result): result is TransitLineSearchResult => result !== null)
    .sort((a, b) => a.score - b.score || a.line.name.localeCompare(b.line.name))
    .slice(0, limit);
}

export function matchGlobalDestinations(query: string, network: NetworkId, limit = 4) {
  const normalizedQuery = normalizeStationQuery(query);
  if (!normalizedQuery) return [];

  return GLOBAL_SEARCH_DESTINATIONS
    .filter((destination) => !destination.network || destination.network === network)
    .map((destination) => {
      const scores = destination.aliases
        .map((alias) => scoreText(alias, normalizedQuery))
        .filter((score): score is number => score !== null);
      if (scores.length === 0) return null;
      return { ...destination, score: Math.min(...scores) };
    })
    .filter((result): result is GlobalDestination & { score: number } => result !== null)
    .sort((a, b) => a.score - b.score)
    .slice(0, limit);
}

/** `statusText` is the status the result shows, so a rider can search by it ("suspended"). */
export function searchSavedCommutes<T extends SearchableSavedCommute>(
  commutes: T[],
  query: string,
  limit = 5,
  statusText: (commute: T) => string = (commute) => commute.impact.statusLabel,
): SavedCommuteSearchResult<T>[] {
  return commutes
    .map((commute) => {
      const score = scoreText(
        [
          commute.label,
          commute.originStationName,
          commute.destinationStationName,
          commute.routeLabel,
          statusText(commute),
        ].join(" "),
        query,
      );
      return score === null ? null : { commute, score };
    })
    .filter((result): result is SavedCommuteSearchResult<T> => result !== null)
    .sort((a, b) => a.score - b.score || a.commute.label.localeCompare(b.commute.label))
    .slice(0, limit);
}

export function searchSurfaceNotices(
  notices: SurfaceNoticeDetail[],
  query: string,
  limit = 5,
): SurfaceNoticeSearchResult[] {
  return notices
    .map((notice) => {
      const score = scoreText(
        [
          notice.category,
          notice.routeType,
          ...notice.routeIds,
          notice.title,
          notice.description,
          notice.location,
          ...notice.stopIds,
          ...(notice.stops ?? []).flatMap((stop) => [stop.stopId, stop.stopName]),
          notice.direction,
          notice.cause,
        ].filter(Boolean).join(" "),
        query,
      );
      return score === null ? null : { notice, score };
    })
    .filter((result): result is SurfaceNoticeSearchResult => result !== null)
    .sort((a, b) => a.score - b.score || b.notice.updatedAt.localeCompare(a.notice.updatedAt))
    .slice(0, limit);
}

/**
 * Result groups in the search panel (plan 14, U2), in the order a rider
 * means them: a typed route number, then a stop number, then stations, route
 * names, stop names, lines and notices. A group's tier comes from its best
 * match, so "504" puts the 504 King first (nearly every route number is also
 * some stop's number), "7658" its stop, and "dufferin" its station.
 */
export type SearchGroupTier =
  | "stop-number"
  | "route-number"
  | "station"
  | "route-name"
  | "stop-name"
  | "line"
  | "notice";

const SEARCH_GROUP_TIER_ORDER: SearchGroupTier[] = [
  "route-number",
  "stop-number",
  "station",
  "route-name",
  "stop-name",
  "line",
  "notice",
];

/** Stops and routes show this many rows before "Show All". */
export const SEARCH_GROUP_LIMIT = 5;

export function orderSearchGroups<T extends { tier: SearchGroupTier }>(groups: T[]): T[] {
  return groups
    .map((group, position) => ({ group, position }))
    .sort((a, b) => SEARCH_GROUP_TIER_ORDER.indexOf(a.group.tier) - SEARCH_GROUP_TIER_ORDER.indexOf(b.group.tier) || a.position - b.position)
    .map(({ group }) => group);
}

/** The rows a group shows and how many "Show All" adds. */
export function capSearchGroup<T>(items: T[], expanded: boolean, limit = SEARCH_GROUP_LIMIT) {
  const visible = expanded ? items : items.slice(0, limit);
  return { visible, hiddenCount: items.length - visible.length };
}
