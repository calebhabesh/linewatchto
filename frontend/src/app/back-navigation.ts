/**
 * Unified Back (`popstate`) and Desktop Escape priority resolver (plan 21, H4).
 *
 * Single source of truth for how Browser Back and Desktop Escape arbitrate
 * across every shell owner:
 *
 * Browser Back (`popstate`) priority:
 *   1. Account dialog (`accountDialogOpen`)
 *   2. Phone Map Layers sheet (`mapLayersSheetOpen`)
 *   3. Surface navigation (`classifySurfaceBrowserBack`):
 *      - `"handle"` -> handled entirely by surface navigation
 *      - `"mark-and-fallthrough"` -> surface records return/cleanup, then primary handles view pop
 *   4. Primary navigation (`useNavigationTransitions`: impact trail -> station -> commute preview -> view -> impact)
 *
 * Desktop Escape (`keydown`, `!isMobile`, no open `aria-modal="true"` dialog) priority:
 *   1. Search panel or focused desktop search box (unless `defaultPrevented`)
 *   2. Surface navigation (`stopNoticeReturn` without `alertId`, or `surfaceNoticeView`)
 *   3. Open rail station detail panel
 *   4. Selected map impact
 *   5. Subview panel (`isDesktopEscapeSubView`)
 */

import { isStatusSubView, type ActiveView } from "./navigation-transitions.ts";
import type { SurfaceBrowserBackDisposition } from "./surface-navigation.ts";

export type BrowserBackTarget =
  | "account-dialog"
  | "map-layers-sheet"
  | "surface"
  | "surface-then-primary"
  | "primary";

export function resolveBrowserBackTarget(options: {
  accountDialogOpen: boolean;
  mapLayersSheetOpen: boolean;
  surfaceDisposition: SurfaceBrowserBackDisposition;
}): BrowserBackTarget {
  if (options.accountDialogOpen) return "account-dialog";
  if (options.mapLayersSheetOpen) return "map-layers-sheet";
  if (options.surfaceDisposition === "handle") return "surface";
  if (options.surfaceDisposition === "mark-and-fallthrough") return "surface-then-primary";
  return "primary";
}

export function isDesktopEscapeSubView(view: ActiveView): boolean {
  return (
    isStatusSubView(view)
    || view === "notifications"
    || view === "release-notes"
    || view === "alert-history"
    || view === "privacy-acknowledgements"
  );
}

export type DesktopEscapeTarget =
  | "none"
  | "search"
  | "surface"
  | "station"
  | "selection"
  | "submenu-back";

export function resolveDesktopEscapeTarget(options: {
  isMobile: boolean;
  modalDialogOpen: boolean;
  isSearchActive: boolean;
  defaultPrevented: boolean;
  surfaceEscapeActive: boolean;
  stationOpen: boolean;
  selectionOpen: boolean;
  activeView: ActiveView;
}): DesktopEscapeTarget {
  if (options.isMobile || options.modalDialogOpen) return "none";
  if (options.isSearchActive) {
    return options.defaultPrevented ? "none" : "search";
  }
  if (options.surfaceEscapeActive) return "surface";
  if (options.stationOpen) return "station";
  if (options.selectionOpen) return "selection";
  if (isDesktopEscapeSubView(options.activeView)) return "submenu-back";
  return "none";
}
