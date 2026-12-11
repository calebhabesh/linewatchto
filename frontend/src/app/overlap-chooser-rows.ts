/**
 * Choose Alert's rows: their order and the kind filter above them. Shared by
 * every map's chooser (System Maps and the Map View), and pure, so the order
 * and the filter are tested without a map.
 */
import type { DashboardData } from "./dashboard-contract.ts";
import type { MapImpact, MapImpactKind, NetworkSegment, TravelDirection } from "./linewatch-data.ts";
import { compareImpactKindsForList } from "./map-alert-selector.ts";
import { REGIONAL_ROUTE_DEFINITIONS, REGIONAL_ROUTE_STATIONS } from "./regional-data.ts";
import { STATION_LINE_STATION_IDS } from "./station-catalog.ts";

export type ChooserRowData = Pick<
  DashboardData,
  "activeAlerts" | "delays" | "reducedSpeedZones" | "plannedClosures" | "networkSegments" | "lineStatuses"
>;

/** Where a row's alert sits: its line, and its stretch along that line's station order. */
type RowPlace = {
  lineId: string | null;
  /** First and last station positions in the line's order; Infinity when unknown. */
  start: number;
  end: number;
  /** 0 along the line's order, 1 against it, 2 both ways or unknown. */
  direction: number;
};

type RowTiming = { activeNow: boolean; startsAt: number };

/** A line's stations in order: TTC lines from the station catalog, GO/UP outward from Union. */
function lineStationOrder(lineId: string): readonly string[] {
  const ttc = STATION_LINE_STATION_IDS[lineId];
  if (ttc) return ttc;
  const route = REGIONAL_ROUTE_DEFINITIONS.find(({ id }) => id === lineId);
  return route ? REGIONAL_ROUTE_STATIONS[route.number] : [];
}

function alertRecord(impact: MapImpact, data: ChooserRowData) {
  switch (impact.kind) {
    case "suspension":
      return data.activeAlerts.find(({ id }) => id === impact.cardId);
    case "delay":
      return data.delays.find(({ id }) => id === impact.cardId)
        ?? data.activeAlerts.find(({ id }) => id === impact.cardId);
    case "reduced-speed-zone":
      return data.reducedSpeedZones.find(({ id }) => id === impact.cardId);
    case "planned-closure":
      return data.plannedClosures.find(({ id }) => id === impact.cardId)
        ?? data.activeAlerts.find(({ id }) => id === impact.cardId);
  }
}

function recordSegmentIds(record: ReturnType<typeof alertRecord>): string[] {
  if (!record) return [];
  if ("previewSegmentIds" in record) return record.previewSegmentIds ?? [];
  return record.affectedSegmentIds ?? [];
}

/**
 * The stretch an alert covers on its line. The map's segments name the alert
 * with its direction on each; an alert drawn only as a preview (a planned
 * advisory not yet in effect) falls back to its record's segments.
 */
function rowPlace(impact: MapImpact, data: ChooserRowData, segmentsById: Map<string, NetworkSegment>): RowPlace {
  const record = alertRecord(impact, data);
  const drawn = data.networkSegments.flatMap((segment) => {
    const own = segment.impacts?.find((candidate) => candidate.kind === impact.kind && candidate.cardId === impact.cardId);
    return own ? [{ segment, travelDirection: own.travelDirection }] : [];
  });
  const segments: Array<{ segment: NetworkSegment; travelDirection: TravelDirection | null }> = drawn.length > 0
    ? drawn
    : recordSegmentIds(record).flatMap((id) => {
      const segment = segmentsById.get(id);
      return segment ? [{ segment, travelDirection: null }] : [];
    });
  const lineId = record?.lineId ?? segments[0]?.segment.lineId ?? null;
  const order = lineId ? lineStationOrder(lineId) : [];
  let start = Infinity;
  let end = -Infinity;
  const directions = new Set<number>();
  for (const { segment, travelDirection } of segments) {
    if (segment.lineId !== lineId) continue;
    const a = segment.stationAId ? order.indexOf(segment.stationAId) : -1;
    const b = segment.stationBId ? order.indexOf(segment.stationBId) : -1;
    for (const position of [a, b]) {
      if (position < 0) continue;
      start = Math.min(start, position);
      end = Math.max(end, position);
    }
    const way = travelDirection ?? impact.travelDirection;
    if (a < 0 || b < 0 || way === "bidirectional") directions.add(2);
    else directions.add((a < b) === (way === "forward") ? 0 : 1);
  }
  return {
    lineId,
    start,
    end: Number.isFinite(end) ? end : Infinity,
    direction: directions.size === 1 ? [...directions][0] : 2,
  };
}

function parseTime(value: string | null | undefined): number {
  const parsed = Date.parse(value ?? "");
  return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
}

/** A planned advisory in effect now comes first; the rest by their next start. */
function rowTiming(impact: MapImpact, data: ChooserRowData): RowTiming {
  const closure = data.plannedClosures.find(({ id }) => id === impact.cardId);
  if (!closure) return { activeNow: true, startsAt: 0 };
  return {
    activeNow: Boolean(closure.activeNow),
    startsAt: parseTime(closure.activeNow
      ? closure.activeWindowStart ?? closure.nextWindowStart
      : closure.nextWindowStart ?? closure.activeWindowStart),
  };
}

/**
 * Choose Alert's row order. Kinds go in list order (`IMPACT_KIND_LIST_ORDER`:
 * suspensions, delays, planned advisories, Reduced Speed Zones). Current
 * alerts then follow their line, each line's rows together in the sidebar's
 * line order, in station order along the line so the list reads like a ride;
 * direction breaks a tie on one stretch. Planned advisories go by time
 * instead: in effect now first, then the soonest start. The alert's ID
 * settles anything left, so the order never changes between polls.
 */
export function orderChooserImpacts(impacts: readonly MapImpact[], data: ChooserRowData): MapImpact[] {
  const segmentsById = new Map(data.networkSegments.map((segment) => [segment.id, segment]));
  const lineOrder = new Map(data.lineStatuses.map((line, index) => [line.id, index]));
  const rows = impacts.map((impact) => ({
    impact,
    place: rowPlace(impact, data, segmentsById),
    timing: impact.kind === "planned-closure" ? rowTiming(impact, data) : null,
  }));
  const lineRank = (lineId: string | null) => (lineId ? lineOrder.get(lineId) ?? Infinity : Infinity);
  const compareNumbers = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1);
  return rows.sort((a, b) => (
    compareImpactKindsForList(a.impact.kind, b.impact.kind)
    || (a.timing && b.timing
      ? Number(b.timing.activeNow) - Number(a.timing.activeNow) || compareNumbers(a.timing.startsAt, b.timing.startsAt)
      : 0)
    || compareNumbers(lineRank(a.place.lineId), lineRank(b.place.lineId))
    || (a.place.lineId ?? "").localeCompare(b.place.lineId ?? "")
    || compareNumbers(a.place.start, b.place.start)
    || compareNumbers(a.place.end, b.place.end)
    || a.place.direction - b.place.direction
    || a.impact.cardId.localeCompare(b.impact.cardId)
  )).map(({ impact }) => impact);
}

/** Kind filters appear only when they help: two or more kinds, and four or more rows. */
export const CHOOSER_KIND_FILTER_MIN_ROWS = 4;

export type ChooserKindCount = { kind: MapImpactKind; count: number };

/** The chooser's kind filters, in list order, or null when the list is short or has one kind. */
export function chooserKindFilters(impacts: readonly Pick<MapImpact, "kind">[]): ChooserKindCount[] | null {
  if (impacts.length < CHOOSER_KIND_FILTER_MIN_ROWS) return null;
  const counts = new Map<MapImpactKind, number>();
  for (const { kind } of impacts) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  if (counts.size < 2) return null;
  return [...counts]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => compareImpactKindsForList(a.kind, b.kind));
}

/**
 * The kind a chooser's filter actually shows: null (every row) when no filter
 * is picked, or when the picked kind has left the list or the filters have gone.
 */
export function effectiveChooserKindFilter(
  impacts: readonly Pick<MapImpact, "kind">[],
  kind: MapImpactKind | null,
): MapImpactKind | null {
  if (!kind) return null;
  return chooserKindFilters(impacts)?.some((filter) => filter.kind === kind) ? kind : null;
}

/** The alerts an open chooser shows under its filter: the ones its map outlines while no row is hovered. */
export function chooserShownImpacts<T extends Pick<MapImpact, "kind">>(impacts: readonly T[], kind: MapImpactKind | null): readonly T[] {
  const shown = effectiveChooserKindFilter(impacts, kind);
  return shown ? impacts.filter((impact) => impact.kind === shown) : impacts;
}

/** A kind filter's accessible name, also its tooltip: "Reduced Speed Zones, 4". */
export function chooserKindFilterLabel(kind: MapImpactKind | null, count: number): string {
  switch (kind) {
    case null:
      return `All Alerts, ${count}`;
    case "suspension":
      return `Suspensions, ${count}`;
    case "delay":
      return `Delays, ${count}`;
    case "reduced-speed-zone":
      return `Reduced Speed Zones, ${count}`;
    case "planned-closure":
      return `Planned Advisories, ${count}`;
  }
}
