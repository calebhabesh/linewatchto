import { STATION_LINE_DEFINITIONS, STATION_LINE_STATION_IDS } from "./station-data.ts";
import { REGIONAL_ROUTE_DEFINITIONS, REGIONAL_ROUTE_STATIONS, stationName } from "./regional-data.ts";

type ConnectionText = { label: string; detail: string };

/** "agency" is another transit agency, drawn with its own logo. `onWhite` marks a logo made only for a white page. */
export type StationConnection = ConnectionText & (
  | { kind: "go" | "via" | "up" | "airport" | "ttc"; icon?: string }
  | { kind: "agency"; icon: string; onWhite?: true }
);

type InterNetworkConnection = {
  ttcStationId: string;
  regionalStationId: string;
  services: readonly ("go" | "up")[];
};

// These links are product data as well as map annotations. Keeping the paired
// station ids here lets station details, search, and future routing reuse the
// same reviewed relationship instead of inferring it from SVG artwork.
export const INTER_NETWORK_CONNECTIONS: readonly InterNetworkConnection[] = [
  { ttcStationId: "union", regionalStationId: "union", services: ["go", "up"] },
  { ttcStationId: "dundas-west", regionalStationId: "bloor", services: ["go", "up"] },
  { ttcStationId: "kipling", regionalStationId: "kipling", services: ["go"] },
  { ttcStationId: "downsview-park", regionalStationId: "downsview-park", services: ["go"] },
  { ttcStationId: "mount-dennis", regionalStationId: "mount-dennis", services: ["go", "up"] },
  { ttcStationId: "main-street", regionalStationId: "danforth", services: ["go"] },
  { ttcStationId: "kennedy", regionalStationId: "kennedy", services: ["go"] },
  { ttcStationId: "leslie", regionalStationId: "oriole", services: ["go"] },
] as const;

type Agency =
  | "ttc" | "yrt" | "miway" | "brampton" | "drt" | "burlington" | "oakville" | "milton" | "hsr" | "grt" | "guelph"
  | "barrie" | "ontario-northland";

// Logo files live in public/assets/linewatch/connections; THIRD_PARTY_NOTICES.md names each one's source.
const AGENCY_CONNECTIONS: Readonly<Record<Agency, ConnectionText & { logo: string; onWhite?: true }>> = {
  ttc: { label: "TTC", detail: "Local Transit", logo: "ttc.svg" },
  yrt: { label: "York Region Transit", detail: "Local Buses", logo: "yrt.svg" },
  miway: { label: "MiWay", detail: "Local Buses", logo: "miway.svg", onWhite: true },
  brampton: { label: "Brampton Transit", detail: "Local Buses", logo: "brampton-transit.svg", onWhite: true },
  drt: { label: "Durham Region Transit", detail: "Local Buses", logo: "durham-region-transit.svg", onWhite: true },
  burlington: { label: "Burlington Transit", detail: "Local Buses", logo: "burlington-transit.png", onWhite: true },
  oakville: { label: "Oakville Transit", detail: "Local Buses", logo: "oakville-transit.svg", onWhite: true },
  milton: { label: "Milton Transit", detail: "Local Buses", logo: "milton-transit.svg", onWhite: true },
  hsr: { label: "Hamilton Street Railway", detail: "Local Buses", logo: "hsr.png" },
  grt: { label: "Grand River Transit", detail: "Local Transit", logo: "grand-river-transit.svg", onWhite: true },
  guelph: { label: "Guelph Transit", detail: "Local Buses", logo: "guelph-transit.png", onWhite: true },
  barrie: { label: "Barrie Transit", detail: "Local Buses", logo: "barrie-transit.png", onWhite: true },
  "ontario-northland": { label: "Ontario Northland", detail: "Intercity Service", logo: "ontario-northland.svg" },
};

// "Other transit connections" on each station's ttc.ca page, read 2026-12-19. GO rail and UP come from
// INTER_NETWORK_CONNECTIONS; GO at any other station is its buses.
const TTC_GO_BUS_STATION_IDS = new Set([
  "finch", "highway-407", "humber-college", "sheppard-yonge", "york-mills", "yorkdale",
]);
const TTC_STATION_AGENCIES: Readonly<Record<string, readonly Agency[]>> = {
  albion: ["yrt"],
  "don-mills": ["yrt"],
  finch: ["yrt"],
  "highway-407": ["ontario-northland", "yrt"],
  "humber-college": ["brampton", "miway", "yrt"],
  kipling: ["miway"],
  "martin-grove": ["yrt"],
  "mount-olive": ["yrt"],
  "pioneer-village": ["yrt"],
  "rowntree-mills": ["yrt"],
  stevenson: ["yrt"],
  union: ["ontario-northland"],
  "vaughan-metropolitan-centre": ["brampton", "yrt"],
  westmore: ["brampton", "miway", "yrt"],
  yorkdale: ["ontario-northland", "yrt"],
};

// "Local transit connections" on each station's gotransit.com page, read 2026-12-19, less UP Express,
// which the panel lists among the station's lines. GO's page names no agency at Hamilton, West Harbour,
// Kitchener, Guelph or Barrie; those come from the agencies' own pages (hamilton.ca, grt.ca, guelph.ca,
// barrie.ca), and Ontario Northland at Union from the TTC's. A TTC entry here is a station with
// no rapid transit beside it: INTER_NETWORK_CONNECTIONS names the lines at the others.
const REGIONAL_STATION_AGENCIES: Readonly<Record<string, readonly Agency[]>> = {
  agincourt: ["ttc"],
  ajax: ["drt"],
  aldershot: ["burlington"],
  "allandale-waterfront": ["barrie"],
  appleby: ["burlington", "oakville"],
  aurora: ["yrt"],
  "barrie-south": ["barrie"],
  bramalea: ["brampton", "miway"],
  "brampton-innovation-district": ["brampton"],
  bronte: ["oakville"],
  burlington: ["burlington"],
  centennial: ["ttc", "yrt"],
  clarkson: ["miway", "oakville"],
  cooksville: ["miway"],
  dixie: ["miway"],
  "durham-college-oshawa": ["drt"],
  "east-gwillimbury": ["yrt"],
  eglinton: ["ttc"],
  erindale: ["miway"],
  "etobicoke-north": ["ttc"],
  exhibition: ["ttc"],
  "guelph-central": ["guelph"],
  guildwood: ["ttc"],
  hamilton: ["burlington", "hsr"],
  "king-city": ["yrt"],
  kipling: ["miway"],
  kitchener: ["grt"],
  langstaff: ["yrt"],
  lisgar: ["brampton", "milton", "miway"],
  "long-branch": ["ttc", "miway"],
  malton: ["ttc", "brampton", "miway"],
  maple: ["yrt"],
  markham: ["ttc", "yrt"],
  meadowvale: ["miway"],
  milliken: ["ttc", "yrt"],
  milton: ["milton"],
  mimico: ["ttc"],
  "mount-joy": ["ttc", "yrt"],
  "mount-pleasant": ["brampton"],
  newmarket: ["yrt"],
  oakville: ["oakville"],
  "old-cummer": ["ttc"],
  "pearson-airport": ["ttc", "brampton", "miway"],
  pickering: ["drt"],
  "port-credit": ["miway"],
  "richmond-hill": ["yrt"],
  "rouge-hill": ["ttc"],
  rutherford: ["yrt"],
  scarborough: ["ttc"],
  stouffville: ["yrt"],
  streetsville: ["miway"],
  union: ["ontario-northland"],
  unionville: ["yrt"],
  "west-harbour": ["hsr"],
  weston: ["ttc"],
  whitby: ["drt"],
};

/** Every station with another agency or GO buses, by network. A test checks each against its map. */
export const CONNECTED_STATION_IDS = {
  ttc: [...TTC_GO_BUS_STATION_IDS, ...Object.keys(TTC_STATION_AGENCIES)],
  regional: Object.keys(REGIONAL_STATION_AGENCIES),
};

function agencyConnections(agencies: readonly Agency[] = []): StationConnection[] {
  return agencies.map((agency) => {
    const { logo, ...connection } = AGENCY_CONNECTIONS[agency];
    return { kind: "agency", ...connection, icon: `/assets/linewatch/connections/${logo}` };
  });
}

const VIA_STATION_IDS = new Set([
  "union",
  "kitchener",
  "stratford",
  "durham-college-oshawa",
  "guelph-central",
  "georgetown",
  "oakville",
  "aldershot",
  "brampton-innovation-district",
  "malton",
  "st-catharines",
  "niagara-falls",
  "guildwood",
]);

const REGIONAL_AIRPORT_CONNECTIONS: Readonly<Record<string, StationConnection>> = {
  "pearson-airport": {
    kind: "airport",
    label: "Pearson Airport",
    detail: "Airport Terminal Connection",
  },
  union: {
    kind: "airport",
    label: "Billy Bishop Airport",
    detail: "Nearby Airport Connection",
  },
};

const TTC_LINE_LEGENDS: Record<string, string> = {
  "line-1": "/assets/linewatch/line-1-legend.svg",
  "line-2": "/assets/linewatch/line-2-legend.svg",
  "line-4": "/assets/linewatch/line-4-legend.svg",
  "line-5": "/assets/linewatch/line-5-legend.svg",
  "line-6": "/assets/linewatch/line-6-legend.svg",
};

function goDetailForTtcStation(regionalStationId: string): string {
  if (regionalStationId === "union") {
    return "All GO Lines";
  }
  const matchingRoutes = REGIONAL_ROUTE_DEFINITIONS.filter(
    (route) => route.number !== "UP" && REGIONAL_ROUTE_STATIONS[route.number]?.includes(regionalStationId),
  );
  if (matchingRoutes.length === 1) {
    return `${matchingRoutes[0].name} Line`;
  }
  if (matchingRoutes.length > 1) {
    return `${matchingRoutes.map((r) => `${r.name} Line`).join(", ")}`;
  }
  return "Regional Rail Connection";
}

function upDetailForTtcStation(regionalStationId: string): string {
  if (regionalStationId === "union") {
    return "Union Station";
  }
  return stationName(regionalStationId);
}

export function ttcStationConnections(stationId: string): StationConnection[] {
  const link = INTER_NETWORK_CONNECTIONS.find((connection) => connection.ttcStationId === stationId);
  const connections: StationConnection[] = [];
  if (TTC_GO_BUS_STATION_IDS.has(stationId)) {
    connections.push({ kind: "go", label: "GO Transit", detail: "GO Buses" });
  }
  if (link) {
    for (const service of link.services) {
      connections.push(service === "go"
        ? { kind: "go", label: "GO Transit", detail: goDetailForTtcStation(link.regionalStationId) }
        : { kind: "up", label: "UP Express", detail: upDetailForTtcStation(link.regionalStationId) });
    }
  }

  if (stationId === "union") {
    connections.splice(1, 0, { kind: "via", label: "VIA Rail", detail: "Intercity Rail Connection" });
  }
  return [...connections, ...agencyConnections(TTC_STATION_AGENCIES[stationId])];
}

export function regionalStationConnections(stationId: string): StationConnection[] {
  const connections: StationConnection[] = [];
  if (VIA_STATION_IDS.has(stationId)) {
    connections.push({ kind: "via", label: "VIA Rail", detail: "Intercity Rail Connection" });
  }
  const airport = REGIONAL_AIRPORT_CONNECTIONS[stationId];
  if (airport) connections.push(airport);

  const ttcStationId = ttcStationIdForRegionalStation(stationId);
  const matchedTtcLines = ttcStationId
    ? Object.values(STATION_LINE_DEFINITIONS).filter((line) => STATION_LINE_STATION_IDS[line.id]?.includes(ttcStationId))
    : [];
  for (const line of matchedTtcLines) {
    connections.push({
      kind: "ttc",
      label: `TTC · Line ${line.number}`,
      detail: line.name,
      icon: TTC_LINE_LEGENDS[line.id],
    });
  }

  return [...connections, ...agencyConnections(REGIONAL_STATION_AGENCIES[stationId])];
}

/**
 * The TTC station joined to a GO/UP one, if any. Never the one with the same id: Eglinton GO and
 * Mount Pleasant GO are far from the TTC stations that share their names.
 */
export function ttcStationIdForRegionalStation(regionalStationId: string): string | undefined {
  return INTER_NETWORK_CONNECTIONS.find(
    (connection) => connection.regionalStationId === regionalStationId,
  )?.ttcStationId;
}
