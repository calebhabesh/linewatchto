import { RUSH_HOUR_ONLY, stationScheduleGap } from "./line-schedule.ts";
import type { LineSchedule, LineStatus, StationWithFewerTrains } from "./linewatch-data.ts";
import { REGIONAL_ROUTE_LINKS, stationName, type RegionalRouteCode } from "./regional-data.ts";

/**
 * Where a GO line has far fewer trains today than the rest of it, and how many, from the timetable. The plan,
 * never a disruption: "Limited Service" is what alerts call a restriction, so these notes do not say it.
 */
export type FewerTrainsNote = { label: string; detail: string | null };

const RUSH_HOUR_DETAIL = "To Union mornings, from Union afternoons";

/** A line's stations out from Union, one list per terminal, so a branch is never read as a stop on the way. */
function pathsFromUnion(routeCode: RegionalRouteCode): string[][] {
  const next = (stationId: string) => REGIONAL_ROUTE_LINKS[routeCode].filter(([from]) => from === stationId).map(([, to]) => to);
  const extend = (path: string[]): string[][] => {
    const onward = next(path[path.length - 1]);
    return onward.length === 0 ? [path] : onward.flatMap((stationId) => extend([...path, stationId]));
  };
  return extend(["union"]);
}

/** "4", or "1–5" when the stations or the two ways differ. */
function countRange(stations: readonly StationWithFewerTrains[]): string {
  const counts = stations.flatMap((station) => [station.trainsToUnion, station.trainsFromUnion]);
  const least = Math.min(...counts);
  const most = Math.max(...counts);
  return least === most ? String(most) : `${least}–${most}`;
}

function stretchPlace(path: readonly string[], start: number, end: number): string {
  if (start === end) return `at ${stationName(path[start])}`;
  if (end === path.length - 1) return `Past ${stationName(path[start - 1])}`;
  return `from ${stationName(path[start])} to ${stationName(path[end])}`;
}

/**
 * A line panel's notes: "Rush Hour Only" for a whole line, else one for each stretch with fewer trains
 * ("Fewer Trains Past Aurora", "Rush Hour Only at Hamilton"). None on a day the line has no trains.
 */
export function lineFewerTrainsNotes(line: Pick<LineStatus, "number" | "schedule"> | null | undefined): FewerTrainsNote[] {
  const schedule = line?.schedule;
  if (!line || !schedule?.runsToday) return [];
  if (schedule.rushHourOnly) return [{ label: RUSH_HOUR_ONLY, detail: RUSH_HOUR_DETAIL }];
  const fewer = new Map((schedule.stationsWithFewerTrains ?? []).map((station) => [station.stationId, station]));
  const routeCode = line.number as RegionalRouteCode;
  if (fewer.size === 0 || !REGIONAL_ROUTE_LINKS[routeCode]) return [];
  const notes = new Map<string, FewerTrainsNote>();
  for (const path of pathsFromUnion(routeCode)) {
    for (let start = 0; start < path.length; start += 1) {
      const first = fewer.get(path[start]);
      if (!first) continue;
      let end = start;
      while (fewer.get(path[end + 1])?.rushHourOnly === first.rushHourOnly) end += 1;
      const label = `${first.rushHourOnly ? RUSH_HOUR_ONLY : "Fewer Trains"} ${stretchPlace(path, start, end)}`;
      const stations = path.slice(start, end + 1).map((stationId) => fewer.get(stationId)!);
      // Paths share the trunk, so a stretch on it is met once per branch.
      notes.set(label, { label, detail: `${countRange(stations)} scheduled each way today` });
      start = end;
    }
  }
  return [...notes.values()];
}

/** "1 Train Each Way", "5 Trains to Union, 4 From Union". */
function stationCount({ trainsToUnion, trainsFromUnion }: StationWithFewerTrains): string {
  const trains = (count: number) => `${count} ${count === 1 ? "Train" : "Trains"}`;
  if (trainsToUnion === trainsFromUnion) return `${trains(trainsToUnion)} Each Way`;
  if (trainsToUnion === 0) return `${trains(trainsFromUnion)} From Union, None to Union`;
  return `${trains(trainsToUnion)} to Union, ${trainsFromUnion || "None"} From Union`;
}

type StationTrain = { lineId: string; direction: string; predictedAt: string };

const TORONTO_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" });
/** GO/UP days turn over at 3 AM. */
const DAY_STARTS_AFTER_MS = 3 * 60 * 60 * 1000;

/**
 * "No More Trains to Union Today" once the last one's time has passed. A late train still listed keeps the
 * day's count, so the note never contradicts the times beside it.
 */
function finishedToday(
  station: StationWithFewerTrains, serviceDate: string, trains: readonly StationTrain[], now: number,
): string | null {
  const gone = (toUnion: boolean) => {
    const last = Date.parse((toUnion ? station.lastToUnionAt : station.lastFromUnionAt) ?? "");
    return last <= now && !trains.some((train) => /\bUnion\b/.test(train.direction) === toUnion
      && TORONTO_DAY.format(Date.parse(train.predictedAt) - DAY_STARTS_AFTER_MS) === serviceDate);
  };
  const toUnion = station.trainsToUnion === 0 || gone(true);
  const fromUnion = station.trainsFromUnion === 0 || gone(false);
  if (toUnion && fromUnion) return "No More Trains Today";
  if (toUnion && station.trainsToUnion > 0) return "No More Trains to Union Today";
  if (fromUnion && station.trainsFromUnion > 0) return "No More Trains From Union Today";
  return null;
}

function stationFewerTrainsNote(
  schedule: LineSchedule | null | undefined, stationId: string, trains: readonly StationTrain[], now: number,
): FewerTrainsNote | null {
  if (!schedule?.runsToday || stationScheduleGap(schedule, stationId)) return null;
  if (schedule.rushHourOnly) return { label: RUSH_HOUR_ONLY, detail: RUSH_HOUR_DETAIL };
  const fewer = (schedule.stationsWithFewerTrains ?? []).find((station) => station.stationId === stationId);
  if (!fewer) return null;
  const finished = finishedToday(fewer, schedule.serviceDate, trains, now);
  if (fewer.rushHourOnly) return { label: RUSH_HOUR_ONLY, detail: finished ?? `${countRange([fewer])} scheduled each way today` };
  return finished ? { label: finished, detail: null } : { label: stationCount(fewer), detail: "Scheduled today" };
}

/** Each of the station's lines with fewer trains there today, by line id, given the times listed beside them. */
export function stationFewerTrainsNotes(
  lines: readonly LineStatus[], stationId: string, trains: readonly StationTrain[] = [], now: number = Date.now(),
): Map<string, FewerTrainsNote> {
  return new Map(lines.flatMap((line) => {
    const note = stationFewerTrainsNote(line.schedule, stationId, trains.filter((train) => train.lineId === line.id), now);
    return note ? [[line.id, note] as const] : [];
  }));
}
