/**
 * My Stations station boards (plan 19): one row per direction, three
 * fixed-size arrival tiles per row. This module turns a station's arrivals,
 * and its surface connections' departures, into those rows so the card only
 * lays them out.
 *
 * Every tile keeps its own live or scheduled mark, every row always has three
 * slots (a missing arrival is an empty slot), and a label too wide for a tile
 * falls back to its clock time, which always carries AM or PM.
 */
import {
  formatArrivalClockTime,
  formatArrivalTileLabel,
  groupStationArrivals,
  isArrivalDue,
  shouldUseDetailedArrivalCountdown,
} from "./station-arrivals.ts";
import {
  formatRegionalArrivalClockTime,
  getRegionalArrivalDelayMinutes,
  groupRegionalStationArrivals,
  isRegionalArrivalDue,
  isRegionalArrivalSoon,
  regionalArrivalTimeDisplay,
  shouldShowRegionalArrivalDelay,
  shouldUseDetailedRegionalArrivalCountdown,
  type RegionalArrival,
} from "./regional-arrivals.ts";
import { sortArrivalGroupsByPinnedLine } from "./arrival-pins.ts";
import {
  formatSurfaceArrivalClockTime,
  formatSurfaceArrivalTileLabel,
  getSurfaceArrivalDelayMinutes,
  groupSurfaceArrivalsByBay,
  isSurfaceArrivalDue,
  isSurfaceGroupPinned,
  parseSurfaceRouteDetails,
  shouldUseDetailedSurfaceArrivalCountdown,
  surfaceModeSections,
  surfacePinToggleId,
  surfaceRowPinLabel,
  type SurfaceArrival,
  type SurfaceArrivalGroup,
  type SurfaceArrivalMode,
} from "./surface-arrivals.ts";
import type { StationArrival, StationLine } from "./station-data";

export const BOARD_TILE_SLOTS = 3;
export const BOARD_ROW_CAP = 4;

export type BoardTileSource = "live" | "scheduled" | "demo" | "unavailable";

export type BoardTile = {
  key: string;
  /** What the tile shows: "Due", "4", "<1", "12:59". */
  value: string;
  /** A smaller unit after the value: "min" after a countdown, "AM" or "PM" after a clock time. */
  unit: string | null;
  /** True when the countdown was too wide and the tile shows its clock time. */
  showsClock: boolean;
  first: boolean;
  due: boolean;
  soon: boolean;
  delayMinutes: number | null;
  source: BoardTileSource;
  platform: string | null;
  /** Spoken and hover text: label, clock, platform, delay, source. */
  accessibleName: string;
};

export type BoardRow = {
  key: string;
  lineId: string;
  lineNumber: string;
  lineName: string | null;
  directionLabel: string;
  /** The row's first line, as in the station panel: "Northbound"; null when the label names no direction. */
  heading: (typeof CARDINALS)[number] | null;
  /** The second line: "To Finch". */
  destination: string;
  isTerminating: boolean;
  /** The next train's platform (GO/UP), or null. */
  platform: string | null;
  /** Always BOARD_TILE_SLOTS long; null is an empty slot. */
  tiles: (BoardTile | null)[];
  /** A live direction with nothing reported. */
  noTrains: boolean;
  pinned: boolean;
  /** Milliseconds until the first arrival, or Infinity. */
  soonestMs: number;
  /** Accessible name of the whole row. */
  accessibleName: string;
};

const CARDINALS = ["Northbound", "Southbound", "Eastbound", "Westbound"] as const;

/** "Northbound to Finch" → "Northbound"; a label without a direction → null. */
export function directionHeading(directionLabel: string): BoardRow["heading"] {
  const match = directionLabel.match(/^(Northbound|Southbound|Eastbound|Westbound)\b/i);
  if (!match) return null;
  return CARDINALS.find((value) => value.toLowerCase() === match[1].toLowerCase()) ?? null;
}

/** "Northbound to Finch" → "To Finch"; a label without a destination stays whole. */
export function boardDestination(directionLabel: string): string {
  const match = directionLabel.match(/^(?:Northbound|Southbound|Eastbound|Westbound)\s+to\s+(.+)$/i);
  if (match) return `To ${match[1]}`;
  return directionLabel;
}

/** "12:59 PM" → "12:59"; "Tomorrow, 5:04 AM" → "5:04". */
export function compactClock(clock: string | null | undefined): string | null {
  if (!clock) return null;
  const time = clock.includes(", ") ? clock.slice(clock.lastIndexOf(", ") + 2) : clock;
  return time.replace(/\s*[AP]M$/i, "").trim() || null;
}

/** "12:59 PM" → "PM"; a clock without a meridiem → null. */
export function clockMeridiem(clock: string | null | undefined): "AM" | "PM" | null {
  const match = clock?.match(/\b([AP])M$/i);
  return match ? (match[1].toUpperCase() === "A" ? "AM" : "PM") : null;
}

const SHORT_LABEL = /^(<1|1–2|\d{1,2}) min$/;

/**
 * Fits a tile label into a tile: "Due", and minute counts under an hour
 * ("59 min", "<1 min", "1–2 min") fit; anything longer ("1 hr 5 min") shows
 * its clock time, with AM or PM as the small unit so "5:53" before dawn is
 * never read as evening.
 */
export function fitTileLabel(label: string, clock: string | null): Pick<BoardTile, "value" | "unit" | "showsClock"> {
  if (/^due$/i.test(label)) return { value: "Due", unit: null, showsClock: false };
  const short = label.match(SHORT_LABEL);
  if (short) return { value: short[1], unit: "min", showsClock: false };
  const source = compactClock(clock) ? clock : label;
  const compact = compactClock(source);
  if (compact && /^\d{1,2}:\d{2}$/.test(compact)) return { value: compact, unit: clockMeridiem(source), showsClock: true };
  return { value: label, unit: null, showsClock: false };
}

function sourceOf(status: string): BoardTileSource {
  if (status === "live" || status === "scheduled" || status === "demo") return status;
  return "unavailable";
}

const SOURCE_WORD: Record<BoardTileSource, string> = {
  live: "Live",
  scheduled: "Scheduled",
  demo: "Demo",
  unavailable: "Unavailable",
};

function tileName(parts: Array<string | null | undefined | false>) {
  return parts.filter(Boolean).join(", ");
}

function padTiles(tiles: BoardTile[]): (BoardTile | null)[] {
  const slots: (BoardTile | null)[] = tiles.slice(0, BOARD_TILE_SLOTS);
  while (slots.length < BOARD_TILE_SLOTS) slots.push(null);
  return slots;
}

function millisUntil(predictedAt: string | null | undefined, minutes: number | null, now: number) {
  const parsed = predictedAt ? Date.parse(predictedAt) : Number.NaN;
  if (!Number.isNaN(parsed)) return parsed - now;
  return minutes === null ? Number.POSITIVE_INFINITY : minutes * 60_000;
}

function rowName(lineLabel: string, directionLabel: string, destination: string) {
  const direction = directionLabel.toLowerCase().includes(destination.replace(/^To /, "").toLowerCase())
    ? directionLabel
    : `${directionLabel} ${destination}`;
  return `${lineLabel}, ${direction}`;
}

function lineLabelFor(lineId: string, lineNumber: string, lineName: string | null) {
  if (lineId.startsWith("line-")) return `Line ${lineNumber}${lineName ? ` ${lineName}` : ""}`;
  return lineName ?? lineNumber;
}

export function buildTtcTile(arrival: StationArrival, index: number, now: number): BoardTile {
  const detailed = index === 0 && shouldUseDetailedArrivalCountdown(arrival, now);
  const due = isArrivalDue(arrival, now);
  const label = formatArrivalTileLabel(arrival, { detailedCountdown: detailed, now });
  const clock = formatArrivalClockTime(arrival.predictedAt, now);
  const fitted = fitTileLabel(label, clock);
  const source = sourceOf(arrival.status);
  return {
    key: `${arrival.predictedAt ?? arrival.label}-${index}`,
    ...fitted,
    first: index === 0,
    due,
    soon: !due && detailed,
    delayMinutes: null,
    source,
    platform: null,
    accessibleName: tileName([label, clock !== label && clock, SOURCE_WORD[source]]),
  };
}

export function buildRegionalTile(arrival: RegionalArrival, index: number, now: number): BoardTile {
  const due = isRegionalArrivalDue(arrival, now);
  const soon = !due && isRegionalArrivalSoon(arrival, now);
  const detailed = index === 0 && shouldUseDetailedRegionalArrivalCountdown(arrival, now);
  const display = regionalArrivalTimeDisplay(arrival, now, { detailedCountdown: detailed });
  const clock = formatRegionalArrivalClockTime(arrival.predictedAt, now) || null;
  const fitted = fitTileLabel(display.primary, clock);
  const delayMinutes = shouldShowRegionalArrivalDelay(arrival, now) ? getRegionalArrivalDelayMinutes(arrival) : null;
  const scheduledClock = formatRegionalArrivalClockTime(arrival.scheduledAt || arrival.predictedAt, now) || null;
  const platform = arrival.platform.trim() || null;
  const source = sourceOf(arrival.status);
  return {
    key: `${arrival.tripNumber}:${arrival.predictedAt}`,
    ...fitted,
    first: index === 0,
    due,
    soon,
    delayMinutes,
    source,
    platform,
    accessibleName: tileName([
      display.primary,
      clock !== display.primary && clock,
      platform && `Platform ${platform}`,
      delayMinutes !== null && `${delayMinutes} min late: scheduled ${scheduledClock}, expected ${clock}`,
      SOURCE_WORD[source],
    ]),
  };
}

export function buildTtcBoardRows(
  arrivals: StationArrival[],
  lines: StationLine[],
  options: { stationId: string; now: number; pinnedLineIds: string[] },
): BoardRow[] {
  const live = arrivals.some((arrival) => arrival.status === "live");
  const groups = sortArrivalGroupsByPinnedLine(groupStationArrivals(arrivals, lines, {
    stationId: options.stationId,
    maxArrivalsPerDirection: BOARD_TILE_SLOTS,
    includeEmptyDirections: live,
  }), options.pinnedLineIds);
  const pinned = new Set(options.pinnedLineIds);
  return groups.map((group) => {
    const tiles = group.arrivals.slice(0, BOARD_TILE_SLOTS).map((arrival, index) => buildTtcTile(arrival, index, options.now));
    const destination = boardDestination(group.directionLabel);
    const lineName = group.line?.name ?? null;
    const first = group.arrivals[0];
    return {
      key: group.key,
      lineId: group.lineId,
      lineNumber: group.lineNumber,
      lineName,
      directionLabel: group.directionLabel,
      heading: directionHeading(group.directionLabel),
      destination,
      isTerminating: Boolean(group.isTerminating),
      platform: null,
      tiles: padTiles(tiles),
      noTrains: tiles.length === 0,
      pinned: pinned.has(group.lineId),
      soonestMs: first ? millisUntil(first.predictedAt, first.minutes, options.now) : Number.POSITIVE_INFINITY,
      accessibleName: rowName(lineLabelFor(group.lineId, group.lineNumber, lineName), group.directionLabel, destination),
    };
  });
}

export function buildRegionalBoardRows(
  arrivals: RegionalArrival[],
  options: { stationId: string; now: number; pinnedLineIds: string[] },
): BoardRow[] {
  const groups = sortArrivalGroupsByPinnedLine(groupRegionalStationArrivals(arrivals, options.stationId), options.pinnedLineIds);
  const pinned = new Set(options.pinnedLineIds);
  return groups.map((group) => {
    const groupArrivals = group.platforms
      .flatMap((platform) => platform.arrivals)
      .sort((left, right) => left.minutes - right.minutes)
      .slice(0, BOARD_TILE_SLOTS);
    const tiles = groupArrivals.map((arrival, index) => buildRegionalTile(arrival, index, options.now));
    const first = groupArrivals[0];
    return {
      key: group.key,
      lineId: group.lineId,
      lineNumber: group.lineNumber,
      lineName: group.lineName || null,
      directionLabel: group.directionLabel,
      heading: directionHeading(group.directionLabel),
      destination: group.destinationLabel,
      isTerminating: group.isTerminating,
      platform: first?.platform.trim() || null,
      tiles: padTiles(tiles),
      noTrains: tiles.length === 0,
      pinned: pinned.has(group.lineId),
      soonestMs: first ? millisUntil(first.predictedAt, first.minutes, options.now) : Number.POSITIVE_INFINITY,
      accessibleName: rowName(lineLabelFor(group.lineId, group.lineNumber, group.lineName || null), group.directionLabel, group.destinationLabel),
    };
  });
}

/**
 * Above `cap` rows a card shows starred lines first, then the soonest
 * departures, keeping the board's own order so each line's rows stay together.
 */
export function capBoardRows(rows: BoardRow[], cap = BOARD_ROW_CAP): { rows: BoardRow[]; hiddenCount: number } {
  if (rows.length <= cap) return { rows, hiddenCount: 0 };
  const chosen = new Set(
    rows
      .map((row, index) => ({ row, index }))
      .sort((left, right) => (
        Number(right.row.pinned) - Number(left.row.pinned)
        || left.row.soonestMs - right.row.soonestMs
        || left.index - right.index
      ))
      .slice(0, cap)
      .map(({ row }) => row.key),
  );
  return { rows: rows.filter((row) => chosen.has(row.key)), hiddenCount: rows.length - cap };
}

/** Header badges: at most three, then "+N". */
export function boardHeaderBadges(lineIds: string[], max = 3): { shown: string[]; more: number } {
  return { shown: lineIds.slice(0, max), more: Math.max(0, lineIds.length - max) };
}

export type SurfaceBoardRow = {
  key: string;
  route: string;
  /** The code on the trip's sign, for the badge: "52F" where the route is "52". */
  badge: string;
  mode: SurfaceArrivalMode;
  /** The route's name: "Kipling", "Airport Express". */
  name: string;
  /** "To Steeles", or "" when the sign names no destination. */
  destination: string;
  /** "Bay 3" or "Platform" when the source publishes one; never inferred. */
  bay: string | null;
  /** The station panel's meta line: "TTC Bus · North · Bay 3" ("Bay Unknown" without one). */
  meta: string;
  /** The meta line in parts, so a narrow card can drop the mode and keep the bay. */
  metaMode: string;
  metaDirection: string;
  metaBay: string;
  /** Always BOARD_TILE_SLOTS long; null is an empty slot. */
  tiles: (BoardTile | null)[];
  /** A starred row with nothing listed right now. */
  noDepartures: boolean;
  /** Starred on its own, or by an older route-wide star. */
  pinned: boolean;
  /** The pin the row's star toggles (see `surfacePinToggleId`). */
  pinToggleId: string;
  /** The star's name: "Route 320A To Steeles". */
  pinLabel: string;
  accessibleName: string;
};

export function buildSurfaceTile(arrival: SurfaceArrival, index: number, now: number): BoardTile {
  const detailed = index === 0 && shouldUseDetailedSurfaceArrivalCountdown(arrival, now);
  const due = isSurfaceArrivalDue(arrival, now);
  const label = formatSurfaceArrivalTileLabel(arrival, { detailedCountdown: detailed, now });
  const clock = formatSurfaceArrivalClockTime(arrival.predictedAt || arrival.scheduledAt);
  const fitted = fitTileLabel(label, clock);
  const delayMinutes = getSurfaceArrivalDelayMinutes(arrival, now);
  const scheduledClock = formatSurfaceArrivalClockTime(arrival.scheduledAt);
  const source = sourceOf(arrival.status);
  return {
    key: `${arrival.tripId || arrival.predictedAt || arrival.scheduledAt}-${index}`,
    ...fitted,
    first: index === 0,
    due,
    soon: !due && detailed,
    delayMinutes,
    source,
    platform: null,
    accessibleName: tileName([
      label,
      clock !== label && clock,
      delayMinutes !== null && `${delayMinutes} min late: scheduled ${scheduledClock}, expected ${clock}`,
      SOURCE_WORD[source],
    ]),
  };
}

/**
 * A published bay ("7" or "Bay 7") reads "Bay 7"; a streetcar platform reads
 * "Platform". The API sends null for a route without a published bay.
 */
export function surfaceBayLabel(bayPlatform: string | null | undefined): string | null {
  const bay = (bayPlatform ?? "").trim();
  if (!bay) return null;
  if (/^\d+$/.test(bay)) return `Bay ${bay}`;
  if (/^streetcar\s+platform$/i.test(bay)) return "Platform";
  return bay;
}

/**
 * A station's surface routes as board rows, in the station panel's order:
 * streetcars then buses, each by bay, and within a bay the soonest departure
 * first. Each route and direction is starred on its own.
 */
export function buildSurfaceBoardRows(
  groups: SurfaceArrivalGroup[],
  options: { networkId: "ttc" | "regional"; now: number; pinnedLineIds: string[] },
): SurfaceBoardRow[] {
  return surfaceModeSections(groups)
    .flatMap((section) => groupSurfaceArrivalsByBay(section.items))
    .flatMap((section) => section.groups)
    .map((group) => surfaceBoardRow(group, options));
}

export function surfaceBoardRow(
  group: SurfaceArrivalGroup,
  { networkId, now, pinnedLineIds }: { networkId: "ttc" | "regional"; now: number; pinnedLineIds: string[] },
): SurfaceBoardRow {
  const details = parseSurfaceRouteDetails(group, networkId);
  const tiles = group.arrivals.slice(0, BOARD_TILE_SLOTS).map((arrival, index) => buildSurfaceTile(arrival, index, now));
  const bay = surfaceBayLabel(group.bayPlatform);
  const modeWord = group.mode === "streetcar" ? "Streetcar" : networkId === "regional" ? "GO Bus" : "Bus";
  return {
    key: group.key,
    route: group.route,
    badge: details.branchCode,
    mode: group.mode,
    name: details.displayRouteName,
    destination: details.destinationTarget,
    bay,
    meta: details.metaSubtitle,
    metaMode: group.mode === "streetcar" ? "TTC Streetcar" : networkId === "regional" ? "GO Bus" : "TTC Bus",
    metaDirection: details.direction,
    metaBay: bay ?? "Bay Unknown",
    tiles: padTiles(tiles),
    noDepartures: tiles.length === 0,
    pinned: isSurfaceGroupPinned(group, pinnedLineIds),
    pinToggleId: surfacePinToggleId(group, pinnedLineIds),
    pinLabel: surfaceRowPinLabel(group, networkId),
    accessibleName: tileName([
      `${modeWord} ${details.branchCode} ${details.displayRouteName}`,
      details.destinationTarget,
      bay,
    ]),
  };
}
