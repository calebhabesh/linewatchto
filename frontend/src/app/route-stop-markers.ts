/**
 * The stops an open route draws on the Map View (2026-12-21): every stop the
 * shown branch visits, or the whole route's when it has one way of running,
 * from the route-stop file the route panel reads. Positions and names come
 * from the network's search index; a stop it lacks is left out.
 */

import { routeVariants, type RouteStopPattern } from "./surface-route-stops.ts";

export type RouteStopMarker = {
  code: string;
  name: string;
  lon: number;
  lat: number;
  /** First or last stop of one of the drawn stop lists. */
  terminal: boolean;
};

type StopPoint = { name: string; lon: number; lat: number };

export function routeStopMarkers(
  patterns: readonly RouteStopPattern[] | null | undefined,
  route: string,
  branchId: string | null,
  stopPoint: (code: string) => StopPoint | null,
): RouteStopMarker[] {
  if (!patterns || patterns.length === 0) return [];
  // The same lists the panel draws for this branch: each direction's first.
  const lists: (readonly string[])[] = branchId
    ? routeVariants(patterns, route, (code) => stopPoint(code)?.name ?? null, stopPoint)
      .find((variant) => variant.id === branchId)?.directions
      .flatMap((direction) => (direction.branches[0] ? [direction.branches[0].stops] : [])) ?? []
    : patterns.map((pattern) => pattern.stops);
  const terminals = new Set(lists.flatMap((stops) => (stops.length > 0 ? [stops[0], stops[stops.length - 1]] : [])));
  const seen = new Set<string>();
  const markers: RouteStopMarker[] = [];
  for (const stops of lists) {
    for (const code of stops) {
      if (seen.has(code)) continue;
      seen.add(code);
      const point = stopPoint(code);
      if (point) markers.push({ code, name: point.name, lon: point.lon, lat: point.lat, terminal: terminals.has(code) });
    }
  }
  return markers;
}
