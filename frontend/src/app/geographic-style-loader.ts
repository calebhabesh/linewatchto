/**
 * OpenFreeMap style + TileJSON loader and intent-triggered basemap prefetcher.
 *
 * Collapses MapLibre's 3-hop startup waterfall (style JSON → /planet TileJSON
 * → vector tiles) by fetching the style JSON and /planet TileJSON in parallel,
 * caching them in memory within their TTL, and inlining the versioned `tiles`
 * URLs + metadata directly into `sources.openmaptiles`.
 *
 * Stub/custom styles without `sources.openmaptiles.url` (used in tests) return
 * as-is without waiting on TileJSON, and any TileJSON/style fetch failure
 * falls back cleanly to the style URL string.
 */
import type { StyleSpecification } from "maplibre-gl";
import {
  getGeographicCenter,
  getGeographicDefaultZoom,
  MAP_LABEL_FONT_BOLD,
  MAP_LABEL_FONT_REGULAR,
  OPENFREEMAP_STYLES,
} from "./geographic-config.ts";
import { readGeographicMapViewport } from "./map-viewport-preference.ts";
import type { NetworkId } from "./regional-data.ts";
import { connectionAllowsPrefetch } from "../components/map-tile-prefetch.ts";

export const OPENFREEMAP_ORIGIN = "https://tiles.openfreemap.org";
export const OPENFREEMAP_PLANET_TILEJSON_URL = `${OPENFREEMAP_ORIGIN}/planet`;

/** Default in-memory TTLs when Cache-Control lacks max-age (capped at 1 hour). */
const DEFAULT_STYLE_TTL_MS = 30 * 60 * 1000;
const DEFAULT_TILEJSON_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_TTL_MS = 60 * 60 * 1000;

/** Maximum initial viewport vector tiles to prefetch on intent. */
const INTENT_MAX_VIEWPORT_TILES = 6;

export type TileJsonPayload = {
  tiles?: unknown;
  bounds?: unknown;
  minzoom?: unknown;
  maxzoom?: unknown;
  attribution?: unknown;
  scheme?: unknown;
  tileSize?: unknown;
  volatile?: unknown;
};

type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

const styleCache = new Map<string, CacheEntry<StyleSpecification>>();
const styleInflight = new Map<string, Promise<StyleSpecification>>();
const tileJsonCache = new Map<string, CacheEntry<TileJsonPayload>>();
const tileJsonInflight = new Map<string, Promise<TileJsonPayload>>();
const prefetchedUrls = new Set<string>();
let preconnectInjected = false;

type LoaderOptions = {
  fetchImpl?: typeof fetch;
  now?: () => number;
};

function isOpenFreeMapStyleUrl(url: string): boolean {
  return url.startsWith(`${OPENFREEMAP_ORIGIN}/styles/`);
}

function parseCacheTtlMs(cacheControl: string | null | undefined, fallbackMs: number): number {
  if (!cacheControl) return fallbackMs;
  if (/\bno-store\b/i.test(cacheControl)) return 0;
  const match = /\bmax-age=(\d+)\b/i.exec(cacheControl);
  if (!match) return fallbackMs;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds < 0) return fallbackMs;
  return Math.min(MAX_CACHE_TTL_MS, seconds * 1000);
}

function getFresh<T>(cache: Map<string, CacheEntry<T>>, key: string, now: number): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function openMapTilesUrlOf(style: StyleSpecification): string | null {
  const sources = style.sources as Record<string, Record<string, unknown>> | undefined;
  const openmaptiles = sources?.openmaptiles;
  if (
    openmaptiles
    && openmaptiles.type === "vector"
    && typeof openmaptiles.url === "string"
    && openmaptiles.url.length > 0
  ) {
    return openmaptiles.url;
  }
  return null;
}

function isValidTilesArray(tiles: unknown): tiles is string[] {
  return Array.isArray(tiles) && tiles.length > 0 && tiles.every((item) => typeof item === "string" && item.length > 0);
}

/**
 * Clones a style specification shallowly at the top level and `sources` map so
 * MapLibre internal mutations cannot corrupt the cached entry.
 */
function cloneStyle(style: StyleSpecification): StyleSpecification {
  const sources = style.sources
    ? Object.fromEntries(
      Object.entries(style.sources).map(([id, source]) => [id, source && typeof source === "object" ? { ...source } : source]),
    )
    : {};
  return {
    ...style,
    sources: sources as StyleSpecification["sources"],
  };
}

/**
 * Inlines a fetched TileJSON payload into `sources.openmaptiles` (removing `url`
 * so MapLibre requests vector tiles immediately without a TileJSON round-trip).
 * Returns null if the TileJSON does not carry a valid `tiles` array.
 */
export function inlineTileJsonIntoStyle(
  style: StyleSpecification,
  tileJson: TileJsonPayload,
): StyleSpecification | null {
  if (!isValidTilesArray(tileJson.tiles)) return null;
  const sources = style.sources as Record<string, Record<string, unknown>> | undefined;
  const openmaptiles = sources?.openmaptiles;
  if (!openmaptiles || openmaptiles.type !== "vector") return null;

  const rest = { ...openmaptiles };
  delete rest.url;
  const inlined: Record<string, unknown> = {
    ...rest,
    tiles: [...tileJson.tiles],
  };

  if (
    Array.isArray(tileJson.bounds)
    && tileJson.bounds.length === 4
    && tileJson.bounds.every((coord) => typeof coord === "number" && Number.isFinite(coord))
  ) {
    inlined.bounds = [...tileJson.bounds];
  }
  if (typeof tileJson.minzoom === "number" && Number.isFinite(tileJson.minzoom)) {
    inlined.minzoom = tileJson.minzoom;
  }
  if (typeof tileJson.maxzoom === "number" && Number.isFinite(tileJson.maxzoom)) {
    inlined.maxzoom = tileJson.maxzoom;
  }
  if (typeof tileJson.attribution === "string") {
    inlined.attribution = tileJson.attribution;
  }
  if (tileJson.scheme === "xyz" || tileJson.scheme === "tms") {
    inlined.scheme = tileJson.scheme;
  }
  if (typeof tileJson.tileSize === "number" && Number.isFinite(tileJson.tileSize)) {
    inlined.tileSize = tileJson.tileSize;
  }
  if (typeof tileJson.volatile === "boolean") {
    inlined.volatile = tileJson.volatile;
  }

  const cloned = cloneStyle(style);
  return {
    ...cloned,
    sources: {
      ...(cloned.sources as Record<string, unknown>),
      openmaptiles: inlined,
    } as unknown as StyleSpecification["sources"],
  };
}

async function fetchStyleJson(styleUrl: string, fetchImpl: typeof fetch, now: () => number): Promise<StyleSpecification> {
  const cached = getFresh(styleCache, styleUrl, now());
  if (cached) return cached;

  const inflight = styleInflight.get(styleUrl);
  if (inflight) return inflight;

  const request = fetchImpl(styleUrl)
    .then(async (response) => {
      if (!response.ok) throw new Error(`Style fetch failed (${response.status})`);
      const json = (await response.json()) as StyleSpecification;
      if (!json || typeof json !== "object" || json.version !== 8 || !Array.isArray(json.layers)) {
        throw new Error("Invalid MapLibre style specification");
      }
      const ttl = parseCacheTtlMs(response.headers?.get("cache-control"), DEFAULT_STYLE_TTL_MS);
      if (ttl > 0) {
        styleCache.set(styleUrl, { value: json, expiresAt: now() + ttl });
      }
      return json;
    })
    .finally(() => {
      styleInflight.delete(styleUrl);
    });

  styleInflight.set(styleUrl, request);
  return request;
}

async function fetchTileJson(tileJsonUrl: string, fetchImpl: typeof fetch, now: () => number): Promise<TileJsonPayload> {
  const cached = getFresh(tileJsonCache, tileJsonUrl, now());
  if (cached) return cached;

  const inflight = tileJsonInflight.get(tileJsonUrl);
  if (inflight) return inflight;

  const request = fetchImpl(tileJsonUrl)
    .then(async (response) => {
      if (!response.ok) throw new Error(`TileJSON fetch failed (${response.status})`);
      const json = (await response.json()) as TileJsonPayload;
      if (!json || typeof json !== "object" || !isValidTilesArray(json.tiles)) {
        throw new Error("Invalid TileJSON payload");
      }
      const ttl = parseCacheTtlMs(response.headers?.get("cache-control"), DEFAULT_TILEJSON_TTL_MS);
      if (ttl > 0) {
        tileJsonCache.set(tileJsonUrl, { value: json, expiresAt: now() + ttl });
      }
      return json;
    })
    .finally(() => {
      tileJsonInflight.delete(tileJsonUrl);
    });

  tileJsonInflight.set(tileJsonUrl, request);
  return request;
}

/**
 * Synchronously returns a ready-to-pass `StyleSpecification` clone when both
 * the style JSON and (if needed) its `openmaptiles` TileJSON are fresh in cache.
 */
export function getCachedGeographicStyle(
  styleUrl: string,
  now: () => number = () => Date.now(),
): StyleSpecification | null {
  const current = now();
  const style = getFresh(styleCache, styleUrl, current);
  if (!style) return null;

  const tileJsonUrl = openMapTilesUrlOf(style);
  if (!tileJsonUrl) return cloneStyle(style);

  const tileJson = getFresh(tileJsonCache, tileJsonUrl, current);
  if (!tileJson) return null;

  return inlineTileJsonIntoStyle(style, tileJson);
}

/**
 * Fetches the style JSON and (speculatively for OpenFreeMap styles) `/planet`
 * TileJSON in parallel, inlining the TileJSON when `sources.openmaptiles.url`
 * is present.
 *
 * - Stub/custom styles without `sources.openmaptiles.url` return the parsed
 *   `StyleSpecification` object immediately without waiting on `/planet`.
 * - If fetching the style or TileJSON fails, falls back cleanly to `styleUrl`
 *   so MapLibre uses its native URL loading and error reporting.
 */
export async function loadGeographicStyle(
  styleUrl: string,
  options: LoaderOptions = {},
): Promise<StyleSpecification | string> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => Date.now());

  const cached = getCachedGeographicStyle(styleUrl, now);
  if (cached) return cached;

  const stylePromise = fetchStyleJson(styleUrl, fetchImpl, now);
  // Start `/planet` TileJSON fetch concurrently with OpenFreeMap style JSON so
  // both complete in one RTT. Errors are caught here because stubbed/custom
  // styles may omit `sources.openmaptiles.url` and ignore this speculative call.
  const speculativeTileJsonPromise = isOpenFreeMapStyleUrl(styleUrl)
    ? fetchTileJson(OPENFREEMAP_PLANET_TILEJSON_URL, fetchImpl, now).catch(() => null)
    : null;

  let style: StyleSpecification;
  try {
    style = await stylePromise;
  } catch {
    return styleUrl;
  }

  const tileJsonUrl = openMapTilesUrlOf(style);
  if (!tileJsonUrl) {
    return cloneStyle(style);
  }

  const tileJson = tileJsonUrl === OPENFREEMAP_PLANET_TILEJSON_URL && speculativeTileJsonPromise
    ? await speculativeTileJsonPromise
    : await fetchTileJson(tileJsonUrl, fetchImpl, now).catch(() => null);

  if (!tileJson) {
    return styleUrl;
  }

  return inlineTileJsonIntoStyle(style, tileJson) ?? styleUrl;
}

/**
 * Injects a single `<link rel="preconnect" href="https://tiles.openfreemap.org" crossorigin="anonymous">`
 * once the rider shows intent to open Map View (zero third-party handshakes on
 * System Map-only sessions).
 */
export function ensureOpenFreeMapPreconnect(): void {
  if (preconnectInjected || typeof document === "undefined" || !document.head) return;
  preconnectInjected = true;
  if (document.head.querySelector(`link[rel="preconnect"][href="${OPENFREEMAP_ORIGIN}"]`)) return;
  const link = document.createElement("link");
  link.rel = "preconnect";
  link.href = OPENFREEMAP_ORIGIN;
  link.crossOrigin = "anonymous";
  document.head.appendChild(link);
}

/** Computes the nearest initial viewport vector tiles for `(center, zoom)`. */
export function initialViewportTileCoords(
  center: [number, number],
  zoom: number,
  viewport: { width: number; height: number },
  source: { minzoom?: number; maxzoom?: number; maxTiles?: number } = {},
): Array<{ z: number; x: number; y: number }> {
  const minzoom = source.minzoom ?? 0;
  const maxzoom = source.maxzoom ?? 14;
  const maxTiles = source.maxTiles ?? INTENT_MAX_VIEWPORT_TILES;
  const z = Math.max(minzoom, Math.min(maxzoom, Math.floor(zoom)));
  const n = 2 ** z;
  const worldPx = 512 * 2 ** zoom;

  const [lng, lat] = center;
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const cx = (lng + 180) / 360;
  const cy = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2;

  const halfW = Math.max(1, viewport.width) / (2 * worldPx);
  const halfH = Math.max(1, viewport.height) / (2 * worldPx);
  const clampTile = (value: number) => Math.max(0, Math.min(n - 1, Math.floor(value)));

  const minX = clampTile((cx - halfW) * n);
  const maxX = clampTile((cx + halfW) * n);
  const minY = clampTile((cy - halfH) * n);
  const maxY = clampTile((cy + halfH) * n);

  const centerTileX = cx * n - 0.5;
  const centerTileY = cy * n - 0.5;
  const tiles: Array<{ z: number; x: number; y: number; d: number }> = [];
  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) {
      tiles.push({ z, x, y, d: Math.hypot(x - centerTileX, y - centerTileY) });
    }
  }
  return tiles
    .sort((a, b) => a.d - b.d)
    .slice(0, maxTiles)
    .map(({ z: tz, x, y }) => ({ z: tz, x, y }));
}

function prefetchUrlOnce(url: string, fetchImpl: typeof fetch): Promise<void> {
  if (prefetchedUrls.has(url)) return Promise.resolve();
  prefetchedUrls.add(url);
  return fetchImpl(url)
    .then((response) => {
      if (!response.ok) {
        prefetchedUrls.delete(url);
        return;
      }
      return response.arrayBuffer().then(() => undefined);
    })
    .catch(() => {
      prefetchedUrls.delete(url);
    });
}

function spriteUrlsFromStyle(style: StyleSpecification, pixelRatio: number): string[] {
  const sprite = style.sprite;
  if (!sprite) return [];
  const format = pixelRatio > 1 ? "@2x" : "";
  const bases = typeof sprite === "string"
    ? [sprite]
    : Array.isArray(sprite)
      ? sprite.map((entry) => entry?.url).filter((url): url is string => typeof url === "string" && url.length > 0)
      : [];
  const urls: string[] = [];
  for (const base of bases) {
    try {
      const jsonUrl = new URL(base);
      jsonUrl.pathname += `${format}.json`;
      const pngUrl = new URL(base);
      pngUrl.pathname += `${format}.png`;
      urls.push(jsonUrl.toString(), pngUrl.toString());
    } catch {
      // Ignore malformed/relative sprite URLs
    }
  }
  return urls;
}

/**
 * Intent-triggered OpenFreeMap prefetch: warms the connection, resolves &
 * caches style + `/planet` TileJSON, and primes browser HTTP cache with the
 * style's sprites, Noto Sans 0-255 glyphs, and ~4–6 initial viewport vector
 * tiles for the active network.
 *
 * Respects `connectionAllowsPrefetch()` and deduplicates every asset URL.
 */
export async function prefetchGeographicBasemap({
  isDark,
  network,
  fetchImpl = fetch,
  now = () => Date.now(),
}: {
  isDark: boolean;
  network: NetworkId;
  fetchImpl?: typeof fetch;
  now?: () => number;
}): Promise<void> {
  ensureOpenFreeMapPreconnect();
  if (typeof window === "undefined" || !connectionAllowsPrefetch()) return;

  const styleUrl = isDark ? OPENFREEMAP_STYLES.dark : OPENFREEMAP_STYLES.light;
  const resolved = await loadGeographicStyle(styleUrl, { fetchImpl, now });
  if (typeof resolved === "string") return;

  const fetches: Promise<void>[] = [];

  // 1. Sprite JSON + PNG matching MapLibre's DPR selection
  const pixelRatio = typeof window.devicePixelRatio === "number" ? window.devicePixelRatio : 1;
  for (const spriteUrl of spriteUrlsFromStyle(resolved, pixelRatio)) {
    fetches.push(prefetchUrlOnce(spriteUrl, fetchImpl));
  }

  // 2. Noto Sans Regular & Bold ASCII glyph ranges (0-255.pbf)
  if (typeof resolved.glyphs === "string" && resolved.glyphs.includes("{fontstack}") && resolved.glyphs.includes("{range}")) {
    for (const font of [MAP_LABEL_FONT_REGULAR, MAP_LABEL_FONT_BOLD]) {
      const glyphUrl = resolved.glyphs
        .replace("{fontstack}", encodeURIComponent(font))
        .replace("{range}", "0-255");
      fetches.push(prefetchUrlOnce(glyphUrl, fetchImpl));
    }
  }

  // 3. Initial viewport vector tiles (~4–6 .pbf tiles)
  const sources = resolved.sources as Record<string, Record<string, unknown>> | undefined;
  const openmaptiles = sources?.openmaptiles;
  const tileTemplate = openmaptiles && isValidTilesArray(openmaptiles.tiles) ? openmaptiles.tiles[0] : null;
  if (openmaptiles && tileTemplate) {
    const mobile = typeof window.matchMedia === "function" && window.matchMedia("(max-width: 767px)").matches;
    const saved = mobile ? readGeographicMapViewport(window.localStorage, network) : null;
    const center: [number, number] = saved ? [saved.lng, saved.lat] : getGeographicCenter(network);
    const zoom = saved ? saved.zoom : getGeographicDefaultZoom(network);
    const viewport = {
      width: window.innerWidth || 1280,
      height: window.innerHeight || 800,
    };
    const tiles = initialViewportTileCoords(center, zoom, viewport, {
      minzoom: typeof openmaptiles.minzoom === "number" ? openmaptiles.minzoom : 0,
      maxzoom: typeof openmaptiles.maxzoom === "number" ? openmaptiles.maxzoom : 14,
      maxTiles: INTENT_MAX_VIEWPORT_TILES,
    });
    for (const { z, x, y } of tiles) {
      const url = tileTemplate
        .replace("{z}", String(z))
        .replace("{x}", String(x))
        .replace("{y}", String(y));
      fetches.push(prefetchUrlOnce(url, fetchImpl));
    }
  }

  await Promise.all(fetches);
}

/** Clears module caches (unit tests only). */
export function resetGeographicStyleLoaderCache(): void {
  styleCache.clear();
  styleInflight.clear();
  tileJsonCache.clear();
  tileJsonInflight.clear();
  prefetchedUrls.clear();
  preconnectInjected = false;
}
