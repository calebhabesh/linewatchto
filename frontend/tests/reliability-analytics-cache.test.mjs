import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, describe, it } from "node:test";

// Lightweight React hook runner so this test file can exercise the real
// `useAnalyticsResource` and `useReliabilityAnalytics` hooks in Node's fast suite.
let activeInstance = null;

function depsChanged(prev, next) {
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

const hookRuntime = {
  useState(initial) {
    const inst = activeInstance;
    const idx = inst.cursor++;
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = { kind: "state", value: typeof initial === "function" ? initial() : initial };
    }
    const slot = inst.hooks[idx];
    const setState = (updater) => {
      if (inst.unmounted) return;
      const next = typeof updater === "function" ? updater(slot.value) : updater;
      if (!Object.is(slot.value, next)) {
        slot.value = next;
        inst.render();
      }
    };
    return [slot.value, setState];
  },
  useRef(initial) {
    const inst = activeInstance;
    const idx = inst.cursor++;
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = { kind: "ref", value: { current: initial } };
    }
    return inst.hooks[idx].value;
  },
  useCallback(fn, deps) {
    const inst = activeInstance;
    const idx = inst.cursor++;
    const prev = inst.hooks[idx];
    if (!prev || depsChanged(prev.deps, deps)) {
      inst.hooks[idx] = { kind: "callback", value: fn, deps };
    }
    return inst.hooks[idx].value;
  },
  useMemo(factory, deps) {
    const inst = activeInstance;
    const idx = inst.cursor++;
    const prev = inst.hooks[idx];
    if (!prev || depsChanged(prev.deps, deps)) {
      inst.hooks[idx] = { kind: "memo", value: factory(), deps };
    }
    return inst.hooks[idx].value;
  },
  useEffect(effect, deps) {
    const inst = activeInstance;
    const idx = inst.cursor++;
    const prev = inst.hooks[idx];
    if (!prev || depsChanged(prev.deps, deps)) {
      inst.pendingEffects.push({ idx, effect, prevCleanup: prev?.cleanup });
      inst.hooks[idx] = { kind: "effect", deps, cleanup: prev?.cleanup };
    }
  },
  useSyncExternalStore(subscribe, getSnapshot) {
    const inst = activeInstance;
    const idx = inst.cursor++;
    const snapshot = getSnapshot();
    if (!(idx in inst.hooks)) {
      const slot = { kind: "store", value: snapshot, unsub: null };
      slot.unsub = subscribe(() => {
        if (inst.unmounted) return;
        const next = getSnapshot();
        if (!Object.is(slot.value, next)) {
          slot.value = next;
          inst.render();
        }
      });
      inst.hooks[idx] = slot;
    } else {
      inst.hooks[idx].value = snapshot;
    }
    return snapshot;
  },
};

const mountedHooks = new Set();

function mountHook(renderFn) {
  const inst = {
    hooks: [],
    cursor: 0,
    pendingEffects: [],
    unmounted: false,
    result: undefined,
    renderFn,
    render() {
      if (inst.unmounted) return inst.result;
      inst.cursor = 0;
      inst.pendingEffects = [];
      const prev = activeInstance;
      activeInstance = inst;
      try {
        inst.result = inst.renderFn();
      } finally {
        activeInstance = prev;
      }
      const effects = inst.pendingEffects;
      inst.pendingEffects = [];
      for (const item of effects) {
        if (typeof item.prevCleanup === "function") item.prevCleanup();
        if (inst.unmounted) break;
        const cleanup = item.effect();
        inst.hooks[item.idx].cleanup = typeof cleanup === "function" ? cleanup : undefined;
      }
      return inst.result;
    },
    rerender(nextRenderFn) {
      if (nextRenderFn) inst.renderFn = nextRenderFn;
      return inst.render();
    },
    unmount() {
      if (inst.unmounted) return;
      inst.unmounted = true;
      mountedHooks.delete(inst);
      for (const slot of inst.hooks) {
        if (slot?.kind === "effect" && typeof slot.cleanup === "function") slot.cleanup();
        if (slot?.kind === "store" && typeof slot.unsub === "function") slot.unsub();
      }
    },
  };
  mountedHooks.add(inst);
  inst.render();
  return inst;
}

globalThis.__LINEWATCH_TEST_REACT__ = hookRuntime;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "react") {
      return { url: "linewatch-test:react", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "linewatch-test:react") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          const R = globalThis.__LINEWATCH_TEST_REACT__;
          export const useState = R.useState;
          export const useRef = R.useRef;
          export const useCallback = R.useCallback;
          export const useMemo = R.useMemo;
          export const useEffect = R.useEffect;
          export const useSyncExternalStore = R.useSyncExternalStore;
          export default R;
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const {
  ANALYTICS_RESOURCE_MAX_ENTRIES,
  ANALYTICS_RESOURCE_STALE_MS,
  createAnalyticsResourceStore,
  fetchAnalyticsJson,
  invalidateAnalyticsResources,
  resetAnalyticsResourceCache,
  useAnalyticsResource,
} = await import("../src/hooks/useAnalyticsResource.ts");
const {
  resetReliabilityAnalyticsCache,
  useReliabilityAnalytics,
  warmReliabilityAnalytics,
} = await import("../src/hooks/useReliabilityAnalytics.ts");
const { defaultAnalyticsQuery } = await import("../src/app/reliability-range.ts");

const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
const originalDateNow = Date.now;
const originalOnLineDescriptor = Object.getOwnPropertyDescriptor(globalThis.navigator, "onLine");

function installBrowserEnv() {
  const windowListeners = new Map();
  const documentListeners = new Map();
  let online = true;
  globalThis.window = {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn);
    },
  };
  globalThis.document = {
    visibilityState: "visible",
    addEventListener(type, fn) {
      if (!documentListeners.has(type)) documentListeners.set(type, new Set());
      documentListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      documentListeners.get(type)?.delete(fn);
    },
  };
  Object.defineProperty(globalThis.navigator, "onLine", {
    get: () => online,
    configurable: true,
  });
  return {
    setOnline(value) {
      online = value;
    },
    dispatchWindow(type) {
      for (const fn of windowListeners.get(type) ?? []) fn();
    },
  };
}

function createFetchMock() {
  const calls = [];
  const deferred = [];
  let defer = false;
  let status = 200;
  let networkError = false;
  let responseCounter = 0;

  function buildResponse(url) {
    responseCounter += 1;
    if (status !== 200) {
      return new Response(JSON.stringify({ message: `HTTP ${status}` }), { status });
    }
    if (url.includes("/availability")) {
      return new Response(JSON.stringify({
        networkId: url.includes("regional") ? "regional" : "ttc",
        methodologyVersion: 2,
        firstAnalyzableDate: "2026-07-08",
        today: "2026-11-24",
        derivedThrough: "2026-11-23",
        derivationStatus: "ready",
        days: [],
        seq: responseCounter,
      }), { status: 200, headers: { "content-type": "application/json", "cache-control": "public, max-age=60" } });
    }
    return new Response(JSON.stringify({
      url,
      seq: responseCounter,
      buckets: [{ from: "2026-11-24", to: "2026-11-24" }],
      cells: [],
      stations: [],
      totals: { incidents: responseCounter },
      range: { from: "2026-10-26", to: "2026-11-24", days: 30, firstAnalyzableDate: "2026-07-08", includesToday: true },
    }), { status: 200, headers: { "content-type": "application/json", "cache-control": "public, max-age=300" } });
  }

  globalThis.fetch = (url, init = {}) => {
    const record = {
      url: String(url),
      cache: init.cache,
      aborted: false,
    };
    calls.push(record);
    if (init.signal) {
      init.signal.addEventListener("abort", () => {
        record.aborted = true;
      });
    }
    if (!defer) {
      if (networkError) return Promise.reject(new TypeError("Failed to fetch"));
      return Promise.resolve(buildResponse(record.url));
    }
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
      if (init.signal?.aborted) {
        onAbort();
        return;
      }
      init.signal?.addEventListener("abort", onAbort, { once: true });
      deferred.push({
        url: record.url,
        resolve: () => {
          init.signal?.removeEventListener("abort", onAbort);
          if (networkError) reject(new TypeError("Failed to fetch"));
          else resolve(buildResponse(record.url));
        },
        reject: (err) => {
          init.signal?.removeEventListener("abort", onAbort);
          reject(err);
        },
      });
    });
  };

  return {
    calls,
    deferred,
    setDefer(value) { defer = value; },
    setStatus(value) { status = value; },
    setNetworkError(value) { networkError = value; },
    flushNext() {
      const batch = deferred.splice(0);
      for (const item of batch) item.resolve();
    },
  };
}

async function flushMicrotasks() {
  for (let pass = 0; pass < 4; pass += 1) {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    await new Promise((resolve) => setImmediate(resolve));
  }
}

afterEach(() => {
  for (const inst of [...mountedHooks]) inst.unmount();
  globalThis.fetch = originalFetch;
  globalThis.window = originalWindow;
  globalThis.document = originalDocument;
  Date.now = originalDateNow;
  if (originalOnLineDescriptor) {
    Object.defineProperty(globalThis.navigator, "onLine", originalOnLineDescriptor);
  } else {
    delete globalThis.navigator.onLine;
  }
  resetReliabilityAnalyticsCache();
  resetAnalyticsResourceCache();
});

describe("createAnalyticsResourceStore bounded cache and deduplication", () => {
  it("enforces the 64-entry LRU cap and 60-second expiry", async () => {
    let clock = 10_000;
    const requested = [];
    const store = createAnalyticsResourceStore({
      now: () => clock,
      fetcher: async (path, _signal, options) => {
        requested.push({ path, forceFresh: options?.forceFresh === true });
        return { path, at: clock };
      },
    });

    assert.equal(ANALYTICS_RESOURCE_MAX_ENTRIES, 64);
    assert.equal(ANALYTICS_RESOURCE_STALE_MS, 60_000);

    for (let i = 0; i < 64; i += 1) {
      await store.load(`/api/reliability/series?idx=${i}`);
    }
    assert.equal(store.size(), 64);

    // Touch idx=0 so idx=1 becomes the least recently used entry.
    const hit = await store.load("/api/reliability/series?idx=0");
    assert.equal(hit.data.path, "/api/reliability/series?idx=0");
    assert.equal(requested.length, 64);

    // Loading entry 65 evicts idx=1, keeping idx=0.
    await store.load("/api/reliability/series?idx=64");
    assert.equal(store.size(), 64);
    assert.ok(store.peekFresh("/api/reliability/series?idx=0"));
    assert.equal(store.peekFresh("/api/reliability/series?idx=1"), null);

    // Still fresh at 59,999ms, expired at 60,000ms.
    clock += 59_999;
    assert.ok(store.peekFresh("/api/reliability/series?idx=64"));
    clock += 1;
    assert.equal(store.peekFresh("/api/reliability/series?idx=64"), null);

    await store.load("/api/reliability/series?idx=64");
    assert.equal(requested.length, 66);
    assert.equal(requested.at(-1).forceFresh, false);
  });

  it("never caches failed responses and cleans up inFlight on rejection", async () => {
    let calls = 0;
    const store = createAnalyticsResourceStore({
      fetcher: async (path) => {
        calls += 1;
        if (calls === 1) throw new Error("boom");
        return { path, recovered: true };
      },
    });

    await assert.rejects(() => store.load("/api/reliability/series?range=30d"), /boom/);
    assert.equal(store.inFlightCount(), 0);
    assert.equal(store.size(), 0);

    const recovered = await store.load("/api/reliability/series?range=30d");
    assert.equal(recovered.data.recovered, true);
    assert.equal(calls, 2);
  });

  it("prevents an older in-flight response from overwriting a newer forceFresh response", async () => {
    const resolvers = [];
    const store = createAnalyticsResourceStore({
      fetcher: (_path, _signal, options) => new Promise((resolve) => {
        resolvers.push({ forceFresh: options?.forceFresh === true, resolve });
      }),
    });

    const older = store.load("/api/reliability/series?range=30d");
    const newer = store.load("/api/reliability/series?range=30d", { forceFresh: true });
    assert.equal(resolvers.length, 2);
    assert.equal(resolvers[0].forceFresh, false);
    assert.equal(resolvers[1].forceFresh, true);

    // Newer forceFresh finishes first; older finishes later and must not overwrite cache.
    resolvers[1].resolve({ version: "fresh" });
    await newer;
    resolvers[0].resolve({ version: "stale" });
    await older;

    assert.deepEqual(store.peekFresh("/api/reliability/series?range=30d")?.data, { version: "fresh" });
  });

  it("keys cache strictly by full path including network, dates, line, station, and granularity", async () => {
    const store = createAnalyticsResourceStore({
      fetcher: async (path) => ({ path }),
    });
    const pathA = "/api/reliability/series?network=ttc&from=2026-10-26&to=2026-11-24&granularity=day";
    const pathB = "/api/reliability/series?network=ttc&from=2026-08-27&to=2026-11-24&granularity=day";
    const pathC = "/api/reliability/series?network=ttc&from=2026-10-26&to=2026-11-24&granularity=week";

    await store.load(pathA);
    assert.equal(store.peekFresh(pathB), null);
    assert.equal(store.peekFresh(pathC), null);
    assert.equal(store.peekFresh(pathA)?.data.path, pathA);
  });
});

describe("useAnalyticsResource caching, deduplication, and cache-mode safeguards", () => {
  const SERIES_30D = "/api/reliability/series?network=ttc&from=2026-10-26&to=2026-11-24&granularity=day";
  const SERIES_90D = "/api/reliability/series?network=ttc&from=2026-08-27&to=2026-11-24&granularity=week";
  const PATTERNS_30D = "/api/reliability/patterns?network=ttc&from=2026-10-26&to=2026-11-24";
  const HOTSPOTS_30D = "/api/reliability/hotspots?network=ttc&from=2026-10-26&to=2026-11-24&sort=minutes&limit=5&class=service-stopped";

  it("deduplicates concurrent callers for the same URL and never aborts caller #2 when caller #1 unmounts", async () => {
    installBrowserEnv();
    const mock = createFetchMock();
    mock.setDefer(true);

    // Simulates TrendModule + SlowZonesModule requesting the same 30-day daily series URL concurrently.
    const trend = mountHook(() => useAnalyticsResource(SERIES_30D, true, null, false));
    const slowZones = mountHook(() => useAnalyticsResource(SERIES_30D, true, null, false));

    assert.equal(mock.calls.length, 1, "two concurrent callers must share 1 HTTP fetch");
    assert.equal(mock.calls[0].cache, undefined, "normal read must honor browser HTTP Cache-Control");

    // Unmounting caller #1 must NOT abort the shared in-flight fetch for caller #2.
    trend.unmount();
    assert.equal(mock.calls[0].aborted, false);

    mock.flushNext();
    await flushMicrotasks();

    assert.equal(slowZones.result.loading, false);
    assert.equal(slowZones.result.error, null);
    assert.equal(slowZones.result.data.url, SERIES_30D);
    slowZones.unmount();
  });

  it("serves sidebar tab revisits (Trend -> When -> Where -> Trend -> When -> Where) from cache with 0 re-fetches and 0 loading flashes", async () => {
    installBrowserEnv();
    const mock = createFetchMock();
    const sequence = [SERIES_30D, PATTERNS_30D, HOTSPOTS_30D, SERIES_30D, PATTERNS_30D, HOTSPOTS_30D];

    let revisitLoadingFlashes = 0;
    for (let i = 0; i < sequence.length; i += 1) {
      const path = sequence[i];
      const tab = mountHook(() => useAnalyticsResource(path, true, null, false));
      if (i >= 3) {
        if (tab.result.loading) revisitLoadingFlashes += 1;
        assert.equal(tab.result.data?.url, path);
      }
      await flushMicrotasks();
      tab.unmount();
    }

    assert.equal(mock.calls.length, 3, "6 tab mounts across 3 tabs must only perform 3 network fetches");
    assert.equal(revisitLoadingFlashes, 0, "revisited tabs within 60s must render immediately without loading flashes");
  });

  it("never flashes loading or loses data when a mounted component re-renders past 60s, and never displays one range under another", async () => {
    installBrowserEnv();
    const mock = createFetchMock();
    let clock = 100_000;
    Date.now = () => clock;

    // Warm SERIES_30D first so the mounted hook initializes from cache.
    const primer = mountHook(() => useAnalyticsResource(SERIES_30D, true, null, false));
    await flushMicrotasks();
    primer.unmount();
    assert.equal(mock.calls.length, 1);

    let activePath = SERIES_30D;
    const chart = mountHook(() => useAnalyticsResource(activePath, true, null, false));
    assert.equal(chart.result.loading, false);
    assert.equal(chart.result.data.url, SERIES_30D);
    await flushMicrotasks();
    assert.equal(mock.calls.length, 1);

    // 61s later, an unrelated re-render (e.g. chart bar hover) must keep the loaded chart visible.
    clock += 61_000;
    chart.rerender();
    assert.equal(chart.result.loading, false);
    assert.equal(chart.result.data.url, SERIES_30D);

    // Switching to an uncached range must never display the old range's numbers.
    mock.setDefer(true);
    activePath = SERIES_90D;
    chart.rerender();
    assert.equal(chart.result.data, null);
    assert.equal(chart.result.loading, true);

    mock.flushNext();
    await flushMicrotasks();
    assert.equal(chart.result.data.url, SERIES_90D);
    chart.unmount();
  });

  it("uses browser cache mode on normal reads and bypasses both memory and HTTP cache on explicit retry()", async () => {
    installBrowserEnv();
    const mock = createFetchMock();

    let activePath = SERIES_30D;
    const hook = mountHook(() => useAnalyticsResource(activePath, true, null, false));
    await flushMicrotasks();
    assert.equal(mock.calls.length, 1);
    assert.equal(mock.calls[0].cache, undefined);
    const firstSeq = hook.result.data.seq;

    // Explicit retry() bypasses in-memory cache AND sends cache: "no-store".
    hook.result.retry();
    await flushMicrotasks();
    assert.equal(mock.calls.length, 2);
    assert.equal(mock.calls[1].cache, "no-store");
    assert.notEqual(hook.result.data.seq, firstSeq);

    // Subsequent navigation to a new path must return to normal browser cache mode.
    activePath = SERIES_90D;
    hook.rerender();
    await flushMicrotasks();
    assert.equal(mock.calls.length, 3);
    assert.equal(mock.calls[2].cache, undefined);
    hook.unmount();
  });

  it("fetchAnalyticsJson preserves backward-compatible signature and honors optional forceFresh", async () => {
    installBrowserEnv();
    const mock = createFetchMock();

    const controller = new AbortController();
    await fetchAnalyticsJson("/api/reliability/episodes?network=ttc&limit=10", controller.signal);
    await fetchAnalyticsJson("/api/reliability/episodes?network=ttc&limit=10", controller.signal, { forceFresh: true });

    assert.equal(mock.calls.length, 2);
    assert.equal(mock.calls[0].cache, undefined);
    assert.equal(mock.calls[1].cache, "no-store");
  });
});

describe("useReliabilityAnalytics warm deduplication, reload invalidation, and online recovery", () => {
  const SERIES_30D = "/api/reliability/series?network=ttc&from=2026-10-26&to=2026-11-24&granularity=day";
  const PATTERNS_30D = "/api/reliability/patterns?network=ttc&from=2026-10-26&to=2026-11-24";

  it("shares in-flight /availability and /summary fetches between warmReliabilityAnalytics and immediate mount", async () => {
    installBrowserEnv();
    const mock = createFetchMock();
    mock.setDefer(true);

    const warmPromise = warmReliabilityAnalytics("regional", defaultAnalyticsQuery);
    const analytics = mountHook(() => useReliabilityAnalytics("regional", defaultAnalyticsQuery, []));

    // Only ONE /availability fetch should be in flight (not 2).
    assert.equal(mock.calls.filter((c) => c.url.includes("/availability")).length, 1);
    assert.equal(mock.calls[0].cache, undefined);

    mock.flushNext();
    await flushMicrotasks();

    // Only ONE /summary fetch should be in flight (not 2).
    assert.equal(mock.calls.filter((c) => c.url.includes("/summary")).length, 1);
    assert.equal(mock.calls.find((c) => c.url.includes("/summary")).cache, undefined);

    // Unmounting the hook mid-flight must not abort warmReliabilityAnalytics's shared request.
    analytics.unmount();
    assert.equal(mock.calls.some((c) => c.aborted), false);

    mock.flushNext();
    await warmPromise;
    await flushMicrotasks();

    // Mounting again immediately after warm completes uses cached availability & summary (0 new fetches).
    const reopened = mountHook(() => useReliabilityAnalytics("regional", defaultAnalyticsQuery, []));
    assert.equal(reopened.result.loading, false);
    assert.ok(reopened.result.summary);
    await flushMicrotasks();
    assert.equal(mock.calls.length, 2);
    reopened.unmount();
  });

  it("invalidates both summary and resource caches on reload() and deduplicates concurrent reloaded modules", async () => {
    installBrowserEnv();
    const mock = createFetchMock();

    // Load dashboard analytics + Trend + SlowZones (same URL) + previously visited When tab.
    const analytics = mountHook(() => useReliabilityAnalytics("ttc", defaultAnalyticsQuery, []));
    await flushMicrotasks();
    const trend = mountHook(() => useAnalyticsResource(SERIES_30D, true, null, false));
    const slowZones = mountHook(() => useAnalyticsResource(SERIES_30D, true, null, false));
    const whenTab = mountHook(() => useAnalyticsResource(PATTERNS_30D, true, null, false));
    await flushMicrotasks();
    whenTab.unmount();

    // Initial load: availability + summary + 1 shared series + 1 patterns = 4 normal reads.
    assert.equal(mock.calls.length, 4);
    assert.ok(mock.calls.every((c) => c.cache === undefined));

    const beforeReloadCalls = mock.calls.length;
    mock.setDefer(true);
    analytics.result.reload();

    // Reload triggers 1 availability + 1 summary + 1 SHARED series (Trend + SlowZones deduplicated), all no-store.
    const reloadCalls = mock.calls.slice(beforeReloadCalls);
    assert.equal(reloadCalls.filter((c) => c.url.includes("/availability")).length, 1);
    assert.equal(reloadCalls.filter((c) => c.url.includes("/summary")).length, 1);
    assert.equal(reloadCalls.filter((c) => c.url.includes("/series")).length, 1);
    assert.ok(reloadCalls.every((c) => c.cache === "no-store"), "explicit reload must bypass HTTP cache");

    // Pre-reload summary stays visible while reloading (existing UX invariant).
    assert.ok(analytics.result.summary);

    mock.flushNext();
    await flushMicrotasks();

    // Revisiting When tab after reload() must also re-fetch with cache: "no-store" instead of serving stale data.
    mock.setDefer(false);
    const whenReopened = mountHook(() => useAnalyticsResource(PATTERNS_30D, true, null, false));
    await flushMicrotasks();
    const patternsReload = mock.calls.filter((c) => c.url === PATTERNS_30D).at(-1);
    assert.equal(patternsReload.cache, "no-store");

    whenReopened.unmount();
    trend.unmount();
    slowZones.unmount();
    analytics.unmount();
  });

  it("recovers failed resources with cache: no-store when the browser comes back online", async () => {
    const env = installBrowserEnv();
    const mock = createFetchMock();

    env.setOnline(false);
    mock.setNetworkError(true);
    const analytics = mountHook(() => useReliabilityAnalytics("ttc", defaultAnalyticsQuery, []));
    const trend = mountHook(() => useAnalyticsResource(SERIES_30D, true, null, false));
    await flushMicrotasks();

    assert.equal(analytics.result.error?.kind, "offline");
    assert.equal(trend.result.error?.kind, "offline");

    // Reconnect: browser fires window "online" event -> reload() -> both hooks recover with cache: "no-store".
    const failedCount = mock.calls.length;
    env.setOnline(true);
    mock.setNetworkError(false);
    env.dispatchWindow("online");
    await flushMicrotasks();

    const recoveryCalls = mock.calls.slice(failedCount);
    assert.ok(recoveryCalls.some((c) => c.url.includes("/availability") && c.cache === "no-store"));
    assert.ok(recoveryCalls.some((c) => c.url.includes("/summary") && c.cache === "no-store"));
    assert.ok(recoveryCalls.some((c) => c.url === SERIES_30D && c.cache === "no-store"));
    assert.equal(analytics.result.error, null);
    assert.ok(analytics.result.summary);
    assert.equal(trend.result.error, null);
    assert.equal(trend.result.data?.url, SERIES_30D);

    trend.unmount();
    analytics.unmount();
  });

  it("invalidateAnalyticsResources bumps generation even when called standalone", async () => {
    installBrowserEnv();
    const mock = createFetchMock();

    const trend = mountHook(() => useAnalyticsResource(SERIES_30D, true, null, false));
    await flushMicrotasks();
    assert.equal(mock.calls.length, 1);

    invalidateAnalyticsResources();
    await flushMicrotasks();
    assert.equal(mock.calls.length, 2);
    assert.equal(mock.calls[1].cache, "no-store");
    trend.unmount();
  });

  it("bounds useReliabilityAnalytics kept cache to 64 entries with LRU eviction and 60s expiry", async () => {
    installBrowserEnv();
    const mock = createFetchMock();
    let clock = 50_000;
    Date.now = () => clock;

    // 1 availability entry + 63 distinct summary entries = 64 total entries in kept.
    const queryFor = (idx) => ({
      ...defaultAnalyticsQuery,
      line: `line-${idx}`,
    });

    for (let i = 0; i < 63; i += 1) {
      await warmReliabilityAnalytics("ttc", queryFor(i));
    }
    const callsAtCap = mock.calls.length;
    assert.equal(callsAtCap, 64, "1 availability + 63 summaries should fill the 64-entry cache");

    // Re-reading queryFor(0) hits cache (0 new fetches) and refreshes it to MRU.
    await warmReliabilityAnalytics("ttc", queryFor(0));
    assert.equal(mock.calls.length, callsAtCap);

    // Adding a 64th distinct summary (65th total entry) evicts the oldest summary (queryFor(1)).
    await warmReliabilityAnalytics("ttc", queryFor(63));
    assert.equal(mock.calls.length, callsAtCap + 1);

    // queryFor(0) is still cached (0 new fetches), whereas queryFor(1) was evicted (1 new fetch).
    const beforeCheck = mock.calls.length;
    await warmReliabilityAnalytics("ttc", queryFor(0));
    assert.equal(mock.calls.length, beforeCheck);
    await warmReliabilityAnalytics("ttc", queryFor(1));
    assert.equal(mock.calls.length, beforeCheck + 1);

    // Advancing past 60s expires both availability and summary entries.
    clock += 60_000;
    const beforeExpiry = mock.calls.length;
    await warmReliabilityAnalytics("ttc", queryFor(0));
    assert.equal(mock.calls.length, beforeExpiry + 2, "expired availability + summary must re-fetch after 60s");
  });
});
