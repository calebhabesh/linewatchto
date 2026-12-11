import type { MapImpact, NetworkSegment } from "./linewatch-data.ts";
import type { MapOverlapBadgeInput } from "./map-content.ts";
import { overlapStretchLabel } from "./map-content-rules.ts";
import type { MapOverlapIndicatorSize } from "../components/map-overlap-badges.ts";
import type { MapPoint } from "./map-geometry.ts";

/*
 * One overlap badge per place where alerts overlap, instead of one per exact
 * set of alerts. Overlap badges that share at least one alert and are
 * neighbours (their stretches or stations touch, or their overlays come within
 * `reach` map units) become one badge listing all their alerts, so a run of
 * construction notices inside a planned advisory reads as one badge, not four
 * repeating the advisory. Only overlap badges join: stretches with a single
 * alert have none, so a long closure cannot chain overlaps far apart on it.
 */

/** How near two overlap badges' overlays come to be neighbours, in badge heights. */
export const OVERLAP_BADGE_NEIGHBOUR_BADGE_HEIGHTS = 3;

type ClusterSegment = Pick<NetworkSegment, "id" | "label" | "stationAId" | "stationBId">;

export type OverlapBadgeClusterEntry = {
  badge: MapOverlapBadgeInput;
  /** Stations the badge's stretch touches, or its own station. */
  stationIds: readonly (string | undefined)[];
  /** The stretch's segments; none for a station badge. */
  segments: readonly ClusterSegment[];
};

const impactKey = (impact: Pick<MapImpact, "kind" | "cardId">) => `${impact.kind}:${impact.cardId}`;

const intersects = (first: ReadonlySet<string>, second: ReadonlySet<string>) => {
  for (const item of first) if (second.has(item)) return true;
  return false;
};

const within = (first: readonly MapPoint[], second: readonly MapPoint[], reach: number) => (
  first.some((a) => second.some((b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= reach * reach))
);

/**
 * Index clusters: entries are linked when they share an alert and either touch
 * a common station or come within `reach` of each other; links chain.
 */
export function overlapBadgeClusters(
  entries: readonly (Pick<OverlapBadgeClusterEntry, "stationIds"> & {
    impacts: readonly Pick<MapImpact, "kind" | "cardId">[];
    targets: readonly MapPoint[];
  })[],
  reach: number,
): number[][] {
  const parent = entries.map((_, index) => index);
  const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index])));
  const stations = entries.map((entry) => new Set(entry.stationIds.filter((id): id is string => Boolean(id))));
  const alerts = entries.map((entry) => new Set(entry.impacts.map(impactKey)));
  for (let first = 0; first < entries.length; first += 1) {
    for (let second = first + 1; second < entries.length; second += 1) {
      if (!intersects(alerts[first], alerts[second])) continue;
      if (intersects(stations[first], stations[second]) || within(entries[first].targets, entries[second].targets, reach)) {
        parent[find(second)] = find(first);
      }
    }
  }
  const clusters = new Map<number, number[]>();
  entries.forEach((_, index) => {
    const root = find(index);
    clusters.set(root, [...(clusters.get(root) ?? []), index]);
  });
  return [...clusters.values()];
}

const touches = (first: ClusterSegment, second: ClusterSegment) => (
  first.stationAId === second.stationAId || first.stationAId === second.stationBId
  || first.stationBId === second.stationAId || first.stationBId === second.stationBId
);

/** "St Patrick to King" for one unbranched run, read the way its segments run. */
function runLabel(run: readonly ClusterSegment[], names: ReadonlyMap<string, string>): string {
  const degree = new Map<string, number>();
  for (const segment of run) {
    for (const stationId of [segment.stationAId!, segment.stationBId!]) degree.set(stationId, (degree.get(stationId) ?? 0) + 1);
  }
  const ends = [...degree].filter(([, count]) => count === 1).map(([stationId]) => stationId);
  if (ends.length !== 2) return overlapStretchLabel([...run]);
  const start = ends.find((stationId) => run.some((segment) => segment.stationAId === stationId)) ?? ends[0];
  const end = ends.find((stationId) => stationId !== start)!;
  return names.get(start) && names.get(end) ? `${names.get(start)} to ${names.get(end)}` : overlapStretchLabel([...run]);
}

/** Each run of touching segments, runs apart joined by commas, and the station names the segments name. */
function clusterStretchLabel(segments: readonly ClusterSegment[]): { label: string; stationNames: Set<string> } {
  const names = new Map<string, string>();
  for (const segment of segments) {
    const parts = segment.label.split(" to ");
    if (segment.stationAId && !names.has(segment.stationAId)) names.set(segment.stationAId, parts[0]);
    if (segment.stationBId && !names.has(segment.stationBId)) names.set(segment.stationBId, parts.at(-1) ?? parts[0]);
  }
  const stationNames = new Set(names.values());
  if (segments.some((segment) => !segment.stationAId || !segment.stationBId)) {
    return { label: overlapStretchLabel([...segments]), stationNames };
  }
  const runs: ClusterSegment[][] = [];
  for (const segment of segments) {
    const touching = runs.filter((run) => run.some((other) => touches(other, segment)));
    if (touching.length === 0) {
      runs.push([segment]);
      continue;
    }
    touching[0].push(segment, ...touching.slice(1).flat());
    for (const run of touching.slice(1)) runs.splice(runs.indexOf(run), 1);
  }
  return { label: runs.map((run) => runLabel(run, names)).join(", "), stationNames };
}

/** The stretches, then any station badges' stations off them: "College to King, St Andrew, Union". */
function mergedLabel(members: readonly OverlapBadgeClusterEntry[], segments: readonly ClusterSegment[]): string {
  const stations = members.filter((member) => member.segments.length === 0).map((member) => member.badge.label);
  if (segments.length === 0) return stations.join(", ");
  const stretch = clusterStretchLabel(segments);
  return [stretch.label, ...stations.filter((name) => !stretch.stationNames.has(name))].join(", ");
}

export function mergeTouchingOverlapBadges(
  entries: readonly OverlapBadgeClusterEntry[],
  sizeFor: (impacts: MapImpact[]) => MapOverlapIndicatorSize,
  /** How near two badges' overlays come to count as neighbours, in map units. */
  reach: number,
): MapOverlapBadgeInput[] {
  const clusters = overlapBadgeClusters(entries.map((entry) => ({
    stationIds: entry.stationIds,
    impacts: entry.badge.impacts,
    targets: entry.badge.placementTargets,
  })), reach);
  return clusters.map((indices) => {
    const members = indices.map((index) => entries[index]);
    if (members.length === 1) return members[0].badge;
    const impacts = new Map<string, MapImpact>();
    for (const impact of members.flatMap((member) => member.badge.impacts)) {
      if (!impacts.has(impactKey(impact))) impacts.set(impactKey(impact), impact);
    }
    const segments = new Map<string, ClusterSegment>();
    for (const segment of members.flatMap((member) => member.segments)) segments.set(segment.id, segment);
    // The densest overlap names the badge and its fallback spot, so its
    // chooser stays open while neighbours join or leave it.
    const core = members.reduce((best, member) => (
      member.badge.impacts.length > best.badge.impacts.length ? member : best
    ));
    const merged = [...impacts.values()];
    // A station drawn as one mark (GO/UP's Union pill) keeps its connector,
    // and stays an obstacle to the other badges.
    const stationMark = members.find((member) => member.badge.stationMark)?.badge.stationMark;
    return {
      markerId: core.badge.markerId,
      layoutId: `merged:${members.map((member) => member.badge.layoutId).sort().join("+")}`,
      label: mergedLabel(members, [...segments.values()]),
      impacts: merged,
      anchor: core.badge.anchor,
      position: core.badge.position,
      placementTargets: members.flatMap((member) => member.badge.placementTargets),
      ...(stationMark ? { stationMark } : {}),
      size: sizeFor(merged),
    };
  });
}
