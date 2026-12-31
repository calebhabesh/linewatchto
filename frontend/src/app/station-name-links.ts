import { formatImpactLocation } from "./impact-location.ts";

type NamedStation = { id: string; name: string };

const stationNameKey = (name: string) => name.trim().toLowerCase().replace(/[.’']/g, "").replace(/\s+/g, " ");

/**
 * Finds a station by the name an alert gives it. Only a whole name that belongs to one station
 * matches, so a link never opens a different station than the one written.
 */
export function stationNameLookup(stations: readonly NamedStation[]): (name: string) => string | null {
  const ids = new Map<string, string | null>();
  for (const { id, name } of stations) {
    const key = stationNameKey(name);
    ids.set(key, ids.has(key) && ids.get(key) !== id ? null : id);
  }
  return (name) => ids.get(stationNameKey(name)) ?? null;
}

export type StationTextPart = { text: string; stationId: string | null };

/**
 * A location that is not a span, split where it names stations: one ("Kennedy") or a list of them
 * ("Clarkson, Oakville & Burlington"). Null unless every name is a station.
 */
export function stationListParts(location: string, stationIdFor: (name: string) => string | null): StationTextPart[] | null {
  const text = formatImpactLocation(location).trim();
  const whole = text ? stationIdFor(text) : null;
  if (whole) return [{ text, stationId: whole }];
  const pieces = text.split(/(\s*,\s+(?:and\s+)?|\s+(?:and|&)\s+)/);
  if (pieces.length < 3) return null;
  const parts = pieces.map((piece, index) => ({ text: piece, stationId: index % 2 === 0 ? stationIdFor(piece) : null }));
  return parts.every((part, index) => index % 2 === 1 || part.stationId) ? parts : null;
}
