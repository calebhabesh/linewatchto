/**
 * Building the Map View before it is opened: its first open otherwise waits
 * for MapLibre, the transit layers and the first full view to be made
 * (NetworkMap mounts it out of sight, then parks it, so that open is as quick
 * as any later one). Desktop only; phones keep their GPU memory and battery.
 *
 * A build contacts the basemap's provider (OpenFreeMap), so it is asked for
 * only where the rider has shown they want that map: they are on a way into
 * it (hover, focus or press: warmGeographicViewIntent), or this device has
 * opened it before, in which case it is built once the page is idle
 * (useNetworkMapSwitch). A device that has never opened it makes no request to
 * OpenFreeMap by loading the app.
 */
export const MAP_VIEW_OPENED_KEY = "linewatch-map-view-opened-v1";

type OpenedStorage = Pick<Storage, "getItem" | "setItem">;

/** Whether this device has opened the Map View before. */
export function mapViewOpenedBefore(storage: () => OpenedStorage = () => window.localStorage): boolean {
  try {
    return storage().getItem(MAP_VIEW_OPENED_KEY) === "true";
  } catch {
    return false;
  }
}

export function rememberMapViewOpened(storage: () => OpenedStorage = () => window.localStorage): void {
  try {
    storage().setItem(MAP_VIEW_OPENED_KEY, "true");
  } catch {
    // Without storage the map is built ahead on intent only.
  }
}

const requestListeners = new Set<() => void>();

/** Asks for the Map View to be built out of sight. NetworkMap ignores it where it is built, showing, or not wanted (phones). */
export function requestMapViewBuild(): void {
  requestListeners.forEach((listener) => listener());
}

export function subscribeMapViewBuildRequests(listener: () => void): () => void {
  requestListeners.add(listener);
  return () => requestListeners.delete(listener);
}
