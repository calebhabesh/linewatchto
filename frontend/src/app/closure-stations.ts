import type { NetworkSegment, Station } from "./linewatch-data.ts";
import { ENTIRE_LINE_LABEL, parseStationSections } from "./station-span.ts";

export type ClosureStop = { id: string; name: string };

type Closure = {
  kind: string;
  serviceEffect?: string | null;
  lineId: string;
  location: string;
  displayDirection?: string | null;
  segmentIds: string[];
};
type Segment = Pick<NetworkSegment, "id" | "lineId" | "stationAId" | "stationBId">;

/** Unbroken runs of stations along the segments; null where they fork (Aldershot) or loop. */
function stationRuns(segments: Segment[]): string[][] | null {
  const neighbours = new Map<string, string[]>();
  for (const { stationAId: a, stationBId: b } of segments) {
    if (!a || !b) return null;
    neighbours.set(a, [...(neighbours.get(a) ?? []), b]);
    neighbours.set(b, [...(neighbours.get(b) ?? []), a]);
  }
  if ([...neighbours.values()].some((ids) => ids.length > 2)) return null;
  const seen = new Set<string>();
  const runs: string[][] = [];
  for (const [start, ids] of neighbours) {
    if (ids.length !== 1 || seen.has(start)) continue;
    const run: string[] = [];
    for (let at: string | undefined = start; at; at = neighbours.get(at)?.find((id) => !seen.has(id))) {
      seen.add(at);
      run.push(at);
    }
    runs.push(run);
  }
  return seen.size === neighbours.size ? runs : null;
}

/**
 * The stations a closure covers, one run per section of its heading, in the heading's order.
 * Null when there is no list to give: not a closure (trains still run through a delay), stations
 * without a stretch of track (the line between them may be open), a whole line (the heading says
 * so), or a stretch that forks, is only partly known here, or does not match the heading.
 */
export function closureStationRuns(closure: Closure, segments: Segment[], stations: Pick<Station, "id" | "name">[]): ClosureStop[][] | null {
  const closed = closure.kind === "suspension"
    || (closure.kind === "planned-closure" && closure.serviceEffect === "suspension");
  if (!closed || closure.segmentIds.length === 0) return null;
  const line = segments.filter((segment) => segment.lineId === closure.lineId);
  const ids = new Set(closure.segmentIds);
  const affected = line.filter((segment) => ids.has(segment.id));
  if (affected.length !== ids.size) return null;
  if (affected.length === line.length || closure.displayDirection?.startsWith(ENTIRE_LINE_LABEL)) return null;

  const sections = parseStationSections(closure.location, closure.displayDirection);
  const runs = stationRuns(affected);
  if (!sections || !runs || sections.length !== runs.length) return null;
  const names = new Map(stations.map(({ id, name }) => [id, name]));
  const named = runs.map((run) => run.map((id) => ({ id, name: names.get(id) ?? "" })));
  if (named.flat().some((stop) => !stop.name)) return null;

  const ordered = sections.map(({ from, to }) => {
    const run = named.find((stops) => {
      const ends = [stops[0].name, stops[stops.length - 1].name];
      return ends.includes(from) && ends.includes(to);
    });
    return run && run[0].name !== from ? [...run].reverse() : run;
  });
  return ordered.every((run) => run !== undefined) ? ordered : null;
}

/** A station name on at most two lines, split where the longer line is shortest. */
export function stationLabelLines(name: string): string[] {
  const words = name.split(" ");
  const longest = (lines: string[]) => Math.max(...lines.map((line) => line.length));
  return words.slice(1)
    .map((_, index) => [words.slice(0, index + 1).join(" "), words.slice(index + 1).join(" ")])
    .reduce((best, lines) => (longest(lines) < longest(best) ? lines : best), [name]);
}
