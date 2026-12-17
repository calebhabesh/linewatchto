import type { ImpactCategoryView } from "./navigation-transitions.ts";

/** What a line's notice pill opens: its panel on Possible Impacts, or on Service Notices. */
export type LineNoticeView = "line-advisories" | "line-service-notices";

/**
 * An entry on Status or in Current Service that opens what it counts: a line, an impact category,
 * a line's notices, or a list of its own (DesktopStatusOverview, MobileStatusSheet, CurrentServicePanel).
 */
export type StatusCategoryView =
  | "line-impacts"
  | LineNoticeView
  | ImpactCategoryView
  | "accessibility-outages"
  | "surface-notices"
  | "go-bus-notices"
  | "announcements"
  | "trip-changes";

/** Where a status entry leads; the shell opens it. */
export type StatusCategoryTarget =
  | { kind: "line"; lineId: string; section?: "possible-impacts" | "notices" }
  | { kind: "impact-category"; view: ImpactCategoryView; lineId?: string }
  | { kind: "trip-changes" }
  | { kind: "service-notices"; view: "go-bus-notices" | "surface-notices" }
  | { kind: "view"; view: "line-impacts" | "accessibility-outages" | "announcements" }
  /** A line's notice pill with no line: nothing to open. */
  | { kind: "none" };

const IMPACT_CATEGORY_VIEWS = new Set<StatusCategoryView>(["alerts", "delays", "reduced-speed-zones", "closures"]);

export function statusCategoryTarget(view: StatusCategoryView, lineId?: string): StatusCategoryTarget {
  if (view === "line-impacts" && lineId) return { kind: "line", lineId };
  if (view === "line-advisories" || view === "line-service-notices") {
    return lineId
      ? { kind: "line", lineId, section: view === "line-advisories" ? "possible-impacts" : "notices" }
      : { kind: "none" };
  }
  if (IMPACT_CATEGORY_VIEWS.has(view)) return { kind: "impact-category", view: view as ImpactCategoryView, lineId };
  if (view === "trip-changes") return { kind: "trip-changes" };
  if (view === "go-bus-notices" || view === "surface-notices") return { kind: "service-notices", view };
  return { kind: "view", view: view as "line-impacts" | "accessibility-outages" | "announcements" };
}

/** Which panel the desktop sidebar shows. */
export type DesktopSidebarPanel = "surface" | "station" | "search" | "status" | "source-status" | "more" | "view";

/**
 * A stop or route shows over everything but a station; a station over any view; otherwise the
 * active view's panel, with the Map View showing Status beside the map.
 */
export function desktopSidebarPanel({ surfaceOpen, stationOpen, activeView }: {
  surfaceOpen: boolean;
  stationOpen: boolean;
  activeView: string;
}): DesktopSidebarPanel {
  if (surfaceOpen && !stationOpen) return "surface";
  if (stationOpen) return "station";
  if (activeView === "search") return "search";
  if (activeView === "status" || activeView === "map") return "status";
  if (activeView === "source-status") return "source-status";
  if (activeView === "more") return "more";
  return "view";
}

/** The sidebar content's key: a new station, stop or view remounts it; the Map View and Status share one. */
export function desktopSidebarKey({ selectedStationId, selectedSurfaceStopCode, activeView }: {
  selectedStationId: string | null;
  selectedSurfaceStopCode: string | null;
  activeView: string;
}): string {
  if (selectedStationId) return `station-${selectedStationId}`;
  if (selectedSurfaceStopCode) return `surface-stop-${selectedSurfaceStopCode}`;
  return activeView === "map" ? "status" : activeView;
}
