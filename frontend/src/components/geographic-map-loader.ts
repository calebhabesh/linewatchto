import type { GeographicNetworkMapProps } from "./GeographicNetworkMap";
import { preloadablePanel } from "./preloadable-panel";
import { loadGeographicCatalog } from "../app/geographic-catalog-loader";
import { loadStreetcarCatalog } from "../app/geographic-surface-catalog";
import { prefetchGeographicBasemap } from "../app/geographic-style-loader";
import type { NetworkId } from "../app/regional-data";

let enginePrewarmPromise: Promise<void> | null = null;

/** The Map View, its code (MapLibre with it) loaded apart from the app's and preloaded when a switch to it is likely. */
export const PreloadableGeographicMap = preloadablePanel<GeographicNetworkMapProps>(
  () => import("./GeographicNetworkMap").then((mod) => mod.GeographicNetworkMap),
);

/**
 * Loads the Map View chunk and pre-warms MapLibre's Web Worker pool.
 * Strictly first-party: zero WebGL2 context and zero third-party OpenFreeMap requests.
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
 * First-party idle warm: preloads the Map View JS chunk + worker pool and the
 * active network's first-party geographic catalogs. Makes zero external requests.
 */
export function warmGeographicFirstPartyAssets(network: NetworkId): void {
  void prewarmGeographicMapEngine();
  void loadGeographicCatalog(network).catch(() => undefined);
  if (network === "ttc") {
    void loadStreetcarCatalog().catch(() => undefined);
  }
}

/**
 * Intent-triggered warm (hover, pointerdown, focus on a Map View trigger):
 * warms first-party assets AND prefetches OpenFreeMap style + TileJSON +
 * sprites + glyphs + initial viewport tiles into cache.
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
}
