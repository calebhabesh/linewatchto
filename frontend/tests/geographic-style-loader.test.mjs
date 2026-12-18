import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  getCachedGeographicStyle,
  initialViewportTileCoords,
  inlineTileJsonIntoStyle,
  loadGeographicStyle,
  OPENFREEMAP_PLANET_TILEJSON_URL,
  prefetchGeographicBasemap,
  resetGeographicStyleLoaderCache,
} from "../src/app/geographic-style-loader.ts";
import { OPENFREEMAP_STYLES } from "../src/app/geographic-config.ts";

const makeResponse = (body, { ok = true, status = 200, cacheControl = "max-age=3600, public" } = {}) => ({
  ok,
  status,
  headers: new Headers(cacheControl ? { "cache-control": cacheControl } : {}),
  async json() {
    return body;
  },
  async arrayBuffer() {
    return new ArrayBuffer(8);
  },
});

const openFreeMapStyle = {
  version: 8,
  sources: {
    ne2_shaded: { type: "raster", tileSize: 256, maxzoom: 6, tiles: ["https://tiles.openfreemap.org/natural_earth/ne2sr/{z}/{x}/{y}.png"] },
    openmaptiles: { type: "vector", url: OPENFREEMAP_PLANET_TILEJSON_URL },
  },
  sprite: "https://tiles.openfreemap.org/sprites/ofm_f384/ofm",
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  layers: [{ id: "background", type: "background" }],
};

const planetTileJson = {
  tilejson: "3.0.0",
  tiles: ["https://tiles.openfreemap.org/planet/20261214_190122_pt/{z}/{x}/{y}.pbf"],
  bounds: [-180, -85.05113, 180, 85.05113],
  minzoom: 0,
  maxzoom: 14,
  attribution: "OpenFreeMap",
};

describe("geographic style & TileJSON loader", () => {
  beforeEach(() => {
    resetGeographicStyleLoaderCache();
  });

  it("fetches style JSON and /planet TileJSON in parallel and inlines versioned tiles", async () => {
    const requested = [];
    let releaseStyle;
    let releasePlanet;

    const fetchImpl = (url) => {
      requested.push(url);
      if (url === OPENFREEMAP_STYLES.light) {
        return new Promise((resolve) => {
          releaseStyle = () => resolve(makeResponse(openFreeMapStyle, { cacheControl: "max-age=86400" }));
        });
      }
      if (url === OPENFREEMAP_PLANET_TILEJSON_URL) {
        return new Promise((resolve) => {
          releasePlanet = () => resolve(makeResponse(planetTileJson, { cacheControl: "max-age=3600" }));
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const pending = loadGeographicStyle(OPENFREEMAP_STYLES.light, { fetchImpl, now: () => 1000 });

    // Both requests must be fired concurrently before either resolves.
    assert.deepEqual(requested, [OPENFREEMAP_STYLES.light, OPENFREEMAP_PLANET_TILEJSON_URL]);

    releasePlanet();
    releaseStyle();
    const resolved = await pending;

    assert.equal(typeof resolved, "object");
    assert.equal(resolved.sources.openmaptiles.url, undefined);
    assert.deepEqual(resolved.sources.openmaptiles.tiles, planetTileJson.tiles);
    assert.deepEqual(resolved.sources.openmaptiles.bounds, planetTileJson.bounds);
    assert.equal(resolved.sources.openmaptiles.minzoom, 0);
    assert.equal(resolved.sources.openmaptiles.maxzoom, 14);
    assert.equal(resolved.sources.openmaptiles.attribution, "OpenFreeMap");
  });

  it("caches resolved style in memory within TTL, returns cloned objects, and refreshes after expiry", async () => {
    let clock = 10_000;
    let calls = 0;
    const fetchImpl = async (url) => {
      calls += 1;
      if (url === OPENFREEMAP_STYLES.dark) {
        return makeResponse(openFreeMapStyle, { cacheControl: "max-age=60" });
      }
      if (url === OPENFREEMAP_PLANET_TILEJSON_URL) {
        return makeResponse(planetTileJson, { cacheControl: "max-age=60" });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const first = await loadGeographicStyle(OPENFREEMAP_STYLES.dark, { fetchImpl, now: () => clock });
    assert.equal(calls, 2);

    const syncHit = getCachedGeographicStyle(OPENFREEMAP_STYLES.dark, () => clock + 30_000);
    assert.ok(syncHit);
    assert.notEqual(syncHit, first);
    assert.notEqual(syncHit.sources, first.sources);

    const second = await loadGeographicStyle(OPENFREEMAP_STYLES.dark, { fetchImpl, now: () => clock + 30_000 });
    assert.equal(calls, 2, "must reuse cached style and TileJSON within TTL");
    assert.notEqual(second, first);

    // Advance past 60s TTL -> synchronous cache misses and load refetches.
    clock += 61_000;
    assert.equal(getCachedGeographicStyle(OPENFREEMAP_STYLES.dark, () => clock), null);
    await loadGeographicStyle(OPENFREEMAP_STYLES.dark, { fetchImpl, now: () => clock });
    assert.equal(calls, 4);
  });

  it("handles stub/custom styles without sources.openmaptiles.url without waiting on /planet", async () => {
    const stubStyle = {
      version: 8,
      sources: {},
      glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
      layers: [{ id: "fixture-base", type: "background", paint: { "background-color": "#e5edf0" } }],
    };

    const fetchImpl = (url) => {
      if (url === OPENFREEMAP_STYLES.light) {
        return Promise.resolve(makeResponse(stubStyle));
      }
      if (url === OPENFREEMAP_PLANET_TILEJSON_URL) {
        // Deliberately never resolves — stub style must not block on it.
        return new Promise(() => {});
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const resolved = await loadGeographicStyle(OPENFREEMAP_STYLES.light, { fetchImpl });
    assert.equal(typeof resolved, "object");
    assert.deepEqual(resolved.sources, {});
    assert.equal(resolved.layers[0].id, "fixture-base");
  });

  it("falls back cleanly to the style URL when TileJSON fetch fails", async () => {
    let planetCalls = 0;
    const fetchImpl = async (url) => {
      if (url === OPENFREEMAP_STYLES.light) {
        return makeResponse(openFreeMapStyle);
      }
      if (url === OPENFREEMAP_PLANET_TILEJSON_URL) {
        planetCalls += 1;
        return makeResponse({ error: "unavailable" }, { ok: false, status: 503 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const resolved = await loadGeographicStyle(OPENFREEMAP_STYLES.light, { fetchImpl });
    assert.equal(resolved, OPENFREEMAP_STYLES.light);
    assert.equal(planetCalls, 1);

    // Failed TileJSON must not be cached so a subsequent retry can succeed.
    assert.equal(getCachedGeographicStyle(OPENFREEMAP_STYLES.light), null);
  });

  it("falls back cleanly to the style URL when style fetch fails", async () => {
    const fetchImpl = async () => Promise.reject(new Error("offline"));
    const resolved = await loadGeographicStyle(OPENFREEMAP_STYLES.light, { fetchImpl });
    assert.equal(resolved, OPENFREEMAP_STYLES.light);
  });

  it("inlineTileJsonIntoStyle rejects payloads without valid tiles arrays", () => {
    assert.equal(inlineTileJsonIntoStyle(openFreeMapStyle, {}), null);
    assert.equal(inlineTileJsonIntoStyle(openFreeMapStyle, { tiles: [] }), null);
  });

  it("computes bounded initial viewport tile coordinates centered on the active network", () => {
    const ttcTiles = initialViewportTileCoords([-79.3832, 43.68], 11.2, { width: 1440, height: 900 }, { maxTiles: 6 });
    assert.ok(ttcTiles.length >= 2 && ttcTiles.length <= 6);
    assert.ok(ttcTiles.every((tile) => tile.z === 11 && tile.x >= 0 && tile.y >= 0));

    const goTiles = initialViewportTileCoords([-79.6, 43.68], 9.0, { width: 1440, height: 900 }, { maxTiles: 6 });
    assert.ok(goTiles.length >= 2 && goTiles.length <= 6);
    assert.ok(goTiles.every((tile) => tile.z === 9));
  });

  it("prefetchGeographicBasemap warms style, TileJSON, sprites, Noto Sans glyphs, and initial tiles, respecting saveData", async () => {
    const previous = {
      window: globalThis.window,
      document: globalThis.document,
      navigator: globalThis.navigator,
    };
    const fetched = [];
    const fetchImpl = async (url) => {
      fetched.push(url);
      if (url === OPENFREEMAP_STYLES.light) return makeResponse(openFreeMapStyle);
      if (url === OPENFREEMAP_PLANET_TILEJSON_URL) return makeResponse(planetTileJson);
      return makeResponse({});
    };

    try {
      const appendedLinks = [];
      globalThis.document = {
        head: {
          querySelector: () => null,
          appendChild: (node) => appendedLinks.push(node),
        },
        createElement: () => ({ rel: "", href: "", crossOrigin: "" }),
      };
      globalThis.window = {
        devicePixelRatio: 2,
        innerWidth: 1440,
        innerHeight: 900,
        matchMedia: () => ({ matches: false }),
        localStorage: { getItem: () => null },
      };

      // Respects saveData: injects preconnect only, fetches nothing.
      Object.defineProperty(globalThis, "navigator", {
        value: { connection: { saveData: true, effectiveType: "4g" } },
        configurable: true,
      });
      await prefetchGeographicBasemap({ isDark: false, network: "ttc", fetchImpl });
      assert.equal(fetched.length, 0);
      assert.equal(appendedLinks.length, 1);
      assert.equal(appendedLinks[0].rel, "preconnect");

      // With normal connection: prefetches style, TileJSON, @2x sprites, Noto Sans glyphs, and viewport tiles.
      Object.defineProperty(globalThis, "navigator", {
        value: { connection: { saveData: false, effectiveType: "4g" } },
        configurable: true,
      });
      await prefetchGeographicBasemap({ isDark: false, network: "ttc", fetchImpl });
      assert.ok(fetched.includes(OPENFREEMAP_STYLES.light));
      assert.ok(fetched.includes(OPENFREEMAP_PLANET_TILEJSON_URL));
      assert.ok(fetched.includes("https://tiles.openfreemap.org/sprites/ofm_f384/ofm@2x.json"));
      assert.ok(fetched.includes("https://tiles.openfreemap.org/sprites/ofm_f384/ofm@2x.png"));
      assert.ok(fetched.includes("https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/0-255.pbf"));
      assert.ok(fetched.includes("https://tiles.openfreemap.org/fonts/Noto%20Sans%20Bold/0-255.pbf"));
      const tileFetches = fetched.filter((url) => url.startsWith("https://tiles.openfreemap.org/planet/20261214_190122_pt/11/"));
      assert.ok(tileFetches.length >= 2 && tileFetches.length <= 6);

      // Repeat call deduplicates every request.
      const countAfterFirst = fetched.length;
      await prefetchGeographicBasemap({ isDark: false, network: "ttc", fetchImpl });
      assert.equal(fetched.length, countAfterFirst);
    } finally {
      globalThis.window = previous.window;
      globalThis.document = previous.document;
      Object.defineProperty(globalThis, "navigator", {
        value: previous.navigator,
        configurable: true,
      });
    }
  });
});
