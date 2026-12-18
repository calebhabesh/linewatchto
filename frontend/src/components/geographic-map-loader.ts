import type { GeographicNetworkMapProps } from "./GeographicNetworkMap";
import { preloadablePanel } from "./preloadable-panel";
import { loadGeographicCatalog } from "../app/geographic-catalog-loader";
import { requestMapViewBuild } from "../app/map-view-build-ahead";
import { loadStreetcarCatalog } from "../app/geographic-surface-catalog";
import { prefetchGeographicBasemap } from "../app/geographic-style-loader";
import type { NetworkId } from "../app/regional-data";
import { warmWebGL2Context } from "./webgl-context-warmup";

let enginePrewarmPromise: Promise<void> | null = null;

/** The Map View, its code (MapLibre with it) loaded apart from the app's and preloaded when a switch to it is likely. */
export const PreloadableGeographicMap = preloadablePanel<GeographicNetworkMapProps>(
  () => import("./GeographicNetworkMap").then((mod) => mod.GeographicNetworkMap),
);

/**
 * Loads the Map View chunk and pre-warms MapLibre's Web Worker pool.
 * Strictly first-party: no third-party OpenFreeMap requests, and no WebGL
 * context on the main thread (warmGeographicFirstPartyAssets warms one in a worker).
 */
export function prewarmGeographicMapEngine(): Promise<void> {
  if (enginePrewarmPromise) return enginePrewarmPromise;
  enginePrewarmPromise = PreloadableGeographicMap.preload()
    .then(() => import("./GeographicNetworkMap"))
    .then((mod) => {
      mod.prewarmMapLibreWorkerPool();
    })
    .catch(() => {
      enginePrewarmPromise = null;
    });
  return enginePrewarmPromise;
}

/**
 * First-party warm: preloads the Map View JS chunk + worker pool and the
 * active network's first-party geographic catalogs, and (unless `webgl` is
 * false) pays the page's first WebGL2 context in a worker
 * (webgl-context-warmup.ts), so MapLibre's own context costs milliseconds on
 * the press instead of about 250. Makes zero external requests.
 */
export function warmGeographicFirstPartyAssets(network: NetworkId, { webgl = true }: { webgl?: boolean } = {}): void {
  void prewarmGeographicMapEngine();
  if (webgl) void warmWebGL2Context();
  void loadGeographicCatalog(network).catch(() => undefined);
  if (network === "ttc") {
    void loadStreetcarCatalog().catch(() => undefined);
  }
}

/**
 * Resolves to whether the Map View can be built ahead of its first open
 * (map-view-build-ahead.ts): its code, worker pool and catalog are in, and the
 * page's first WebGL2 context has been paid in a worker, not left for the
 * build to pay on the main thread. False if any is missing.
 */
export async function geographicMapReadyToBuild(network: NetworkId): Promise<boolean> {
  try {
    const [webgl] = await Promise.all([
      warmWebGL2Context(),
      PreloadableGeographicMap.preload(),
      prewarmGeographicMapEngine(),
      loadGeographicCatalog(network),
    ]);
    return webgl;
  } catch {
    return false;
  }
}

/**
 * Intent-triggered warm (hover, pointerdown, focus on a Map View trigger):
 * warms first-party assets (the worker WebGL2 context included, on phones too) AND prefetches OpenFreeMap style + TileJSON +
 * sprites + glyphs + initial viewport tiles into cache, then (on desktop) asks for the map to be built ahead.
 */
export function warmGeographicViewIntent({
  network,
  isDark,
}: {
  network?: NetworkId;
  isDark?: boolean;
} = {}): void {
  const resolvedNetwork: NetworkId = network
    ?? (typeof document !== "undefined" && document.querySelector(".linewatch-shell")?.getAttribute("data-network") === "regional"
      ? "regional"
      : "ttc");
  const resolvedDark = isDark
    ?? (typeof document !== "undefined"
      && (document.querySelector(".linewatch-shell")?.classList.contains("dark")
        || document.documentElement.classList.contains("dark")));

  warmGeographicFirstPartyAssets(resolvedNetwork);
  void prefetchGeographicBasemap({ network: resolvedNetwork, isDark: resolvedDark }).catch(() => undefined);
  requestMapViewBuild();
}
