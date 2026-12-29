/**
 * What a phone is showing over the map. The shell works this out once and every
 * phone map control follows it, so a new view has to say which one it is rather
 * than keep whatever the home map shows.
 *
 * - `off`: the closed screen or the rotated map, which bring their own controls.
 * - `away`: another page covers the map.
 * - `home`: the map with nothing open.
 * - `impact`, `station`, `surface`: a sheet over the map, for a live alert, a
 *   station, or a surface stop or route.
 * - `preview`: a card with Back above the bottom nav: a past alert or notice, or
 *   a commute's path.
 * - `strip`: a listed notice's strip, which takes the bottom nav's place.
 */
export type MobileMapView = "off" | "away" | "home" | "impact" | "station" | "surface" | "preview" | "strip";

export type MobileMapViewInput = {
  closedScreen: boolean;
  rotated: boolean;
  onMap: boolean;
  station: boolean;
  /** A surface stop's or route's panel. */
  surface: boolean;
  impact: boolean;
  strip: boolean;
  preview: boolean;
};

/** A sheet opened from a preview (a commute's alert, a notice's stop) wins over it. */
export function mobileMapView(input: MobileMapViewInput): MobileMapView {
  if (input.closedScreen || input.rotated) return "off";
  if (!input.onMap) return "away";
  if (input.station) return "station";
  if (input.surface) return "surface";
  if (input.impact) return "impact";
  if (input.strip) return "strip";
  if (input.preview) return "preview";
  return "home";
}

export type MobileMapChrome = {
  /** View Trains and Layers. The controls only the bare map has follow `home` itself. */
  mapTools: boolean;
  /**
   * The line legend shows today's service. It stays beside a live alert or a
   * station; next to a cleared alert, a notice or a bus route it would read as
   * part of what is shown.
   */
  legend: boolean;
  bottomNav: boolean;
};

const CHROME: Record<MobileMapView, MobileMapChrome> = {
  off: { mapTools: false, legend: true, bottomNav: false },
  away: { mapTools: true, legend: true, bottomNav: true },
  home: { mapTools: true, legend: true, bottomNav: true },
  impact: { mapTools: false, legend: true, bottomNav: false },
  station: { mapTools: false, legend: true, bottomNav: false },
  surface: { mapTools: false, legend: false, bottomNav: false },
  preview: { mapTools: false, legend: false, bottomNav: true },
  strip: { mapTools: false, legend: false, bottomNav: false },
};

export function mobileMapChrome(view: MobileMapView): MobileMapChrome {
  return CHROME[view];
}

export function isMobileMapSheet(view: MobileMapView): boolean {
  return view === "impact" || view === "station" || view === "surface";
}
