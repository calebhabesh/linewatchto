import { surfaceNoticeTiming } from "./surface-route-stops.ts";
import type { SurfaceNoticeDetail } from "./surface-notice-data.ts";

/**
 * Metrolinx's rail stop codes, as `RegionalNetworkCatalog` reviewed them. They are not the stations'
 * initials: ML is Milton, MA Malton, WR West Harbour.
 */
export const REGIONAL_STOP_CODE_STATIONS: Readonly<Record<string, string>> = {
  AC: "acton", AD: "allandale-waterfront", AG: "agincourt", AJ: "ajax", AL: "aldershot",
  AP: "appleby", AU: "aurora", BA: "barrie-south", BD: "bradford", BE: "bramalea", BL: "bloor",
  BM: "bloomington", BO: "bronte", BR: "brampton-innovation-district", BU: "burlington",
  CE: "centennial", CF: "confederation", CL: "clarkson", CO: "cooksville", DA: "danforth",
  DI: "dixie", DW: "downsview-park", EA: "east-gwillimbury", EG: "eglinton", ER: "erindale",
  ET: "etobicoke-north", EX: "exhibition", GE: "georgetown", GL: "guelph-central", GO: "gormley",
  GU: "guildwood", HA: "hamilton", KC: "king-city", KE: "kennedy", KI: "kitchener", KP: "kipling",
  LA: "langstaff", LI: "old-elm", LO: "long-branch", LS: "lisgar", MA: "malton",
  MD: "mount-dennis", ME: "meadowvale", MI: "mimico", MJ: "mount-joy", MK: "milliken",
  ML: "milton", MO: "mount-pleasant", MP: "maple", MR: "markham", NE: "newmarket",
  NI: "niagara-falls", OA: "oakville", OL: "old-cummer", OR: "oriole",
  OS: "durham-college-oshawa", PA: "pearson-airport", PIN: "pickering", PO: "port-credit",
  RI: "richmond-hill", RO: "rouge-hill", RU: "rutherford", SC: "scarborough",
  SCTH: "st-catharines", SF: "stratford", SR: "streetsville", ST: "stouffville", UI: "unionville",
  UN: "union", WE: "weston", WH: "whitby", WR: "west-harbour",
};
const STATION_IDS = new Set(Object.values(REGIONAL_STOP_CODE_STATIONS));

/** The GO/UP stations a notice lists as its stops. */
function listedStationIds(notice: Pick<SurfaceNoticeDetail, "stopIds" | "stops">): Set<string> {
  const codes = [...(notice.stopIds ?? []), ...(notice.stops ?? []).map((stop) => stop.stopId ?? "")].map((code) => code.trim());
  return new Set(codes.flatMap((code) => {
    const stationId = REGIONAL_STOP_CODE_STATIONS[code.toUpperCase()] ?? code.toLowerCase();
    return STATION_IDS.has(stationId) ? [stationId] : [];
  }));
}

/** Whether station details list the notice: it lists the station or, naming no known stop, its text or location does. */
export function isNoticeLinkedToRegionalStation(
  notice: SurfaceNoticeDetail,
  stationId: string,
  stationName: string,
): boolean {
  if (notice.routeType === "GO Bus") return false;
  const listed = listedStationIds(notice);
  if (listed.has(stationId)) return true;

  const name = stationName.toLowerCase();
  // A listed code is the station; matching names as well would find Union in Unionville.
  if (listed.size === 0) {
    if (notice.stops?.some((stop) => {
      const stopName = (stop.stopName ?? "").trim().toLowerCase();
      return stopName !== "" && (stopName.includes(name) || name.includes(stopName.replace(/\s+go$/, "")));
    })) return true;
    const location = notice.location?.trim().toLowerCase() ?? "";
    if (location.includes(name) || location.includes(stationId)) return true;
  }
  const text = `${notice.title} ${notice.description}`.toLowerCase();
  return text.includes(`${name} go`) || text.includes(`${name} station`);
}

const ACCESS_WAY = /\b(?:tunnel|underpass|ramp|(?:pedestrian|foot) ?bridge|entrance|walkway|pathway|stair(?:case|way|well)?|platform)s?\b/i;
const CLOSED = /\b(?:clos(?:ed|ures?|ing)|out of (?:service|order)|unavailable)\b/i;
const NOT_STATION_ACCESS = /\b(?:parking|garage|bus|pick-?up|drop-?off|washrooms?)\b/i;

/**
 * A GO/UP station's closed ways in or through it: tunnels, ramps, bridges, entrances, stairs, platforms.
 * Read from the title alone, as elevator outages are: a "Platform repairs" notice says in its text that
 * parts of the platform are closed and the platforms stay accessible. They usually last months and
 * leave another way, so My Stations lists them without counting the station as affected.
 */
export function stationAccessClosures(
  notices: readonly SurfaceNoticeDetail[],
  stationId: string,
  now: number | Date = Date.now(),
): SurfaceNoticeDetail[] {
  return notices.filter((notice) => notice.routeType !== "GO Bus"
    && ACCESS_WAY.test(notice.title) && CLOSED.test(notice.title) && !NOT_STATION_ACCESS.test(notice.title)
    && listedStationIds(notice).has(stationId)
    && surfaceNoticeTiming(notice, now) !== "ended");
}

export function accessClosureLabel(count: number): string {
  return `${count} Access ${count === 1 ? "Closure" : "Closures"}`;
}
