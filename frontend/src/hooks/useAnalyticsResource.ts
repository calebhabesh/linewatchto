"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { apiUrl } from "../app/api-client.ts";
import type { AnalyticsError } from "./useReliabilityAnalytics.ts";

/** Cached responses older than this are re-fetched on next read. */
export const ANALYTICS_RESOURCE_STALE_MS = 60_000;
/** Bounded LRU ceiling for in-memory analytics resource responses. */
export const ANALYTICS_RESOURCE_MAX_ENTRIES = 64;
const REQUEST_TIMEOUT_MS = 20_000;

export type FetchAnalyticsOptions = {
  /** Bypasses browser HTTP cache (`cache: "no-store"`). Use only for explicit retry/reload. */
  forceFresh?: boolean;
};

export type LoadAnalyticsOptions = FetchAnalyticsOptions & {
  /**
   * Passes `cache: "no-store"` when a network request is needed, while still
   * reusing a response already freshly loaded in the current invalidation generation.
   */
  bypassHttpCache?: boolean;
};

export type KeptAnalyticsResource<T> = {
  key: string;
  data: T;
  loadedAt: number;
  generation: number;
  seq: number;
};

type InFlightResource<T> = {
  promise: Promise<KeptAnalyticsResource<T>>;
  generation: number;
  forceFresh: boolean;
  seq: number;
};

class ResourceRequestError extends Error {
  readonly detail: AnalyticsError;

  constructor(detail: AnalyticsError) {
    super(detail.message);
    this.detail = detail;
  }
}

function isNavigatorOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

export async function fetchAnalyticsJson<T>(
  path: string,
  signal?: AbortSignal,
  options?: FetchAnalyticsOptions,
): Promise<T> {
  let response: Response;
  const request = new AbortController();
  const cancel = () => request.abort();
  const timeout = globalThis.setTimeout(cancel, REQUEST_TIMEOUT_MS);
  if (signal) {
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
  }
  try {
    const init: RequestInit = options?.forceFresh
      ? { cache: "no-store", signal: request.signal }
      : { signal: request.signal };
    response = await fetch(apiUrl(path), init);
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ResourceRequestError(isNavigatorOnline()
      ? { kind: "unavailable", message: "Reliability data could not be reached." }
      : { kind: "offline", message: "You are offline. Analytics needs a connection." });
  } finally {
    globalThis.clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
  }
  if (response.ok) return await response.json() as T;
  if (response.status === 429) {
    throw new ResourceRequestError({ kind: "rate-limited", message: "Too many ranges were requested. Wait a few minutes, then try again." });
  }
  if (response.status >= 400 && response.status < 500) {
    const body = await response.json().catch(() => null) as { message?: string } | null;
    throw new ResourceRequestError({ kind: "refused", message: body?.message ?? "This range could not be read." });
  }
  throw new ResourceRequestError({ kind: "unavailable", message: "Reliability data is unavailable right now." });
}

export type AnalyticsResourceStore = {
  peekFresh<T>(path: string | null): KeptAnalyticsResource<T> | null;
  load<T>(path: string, options?: LoadAnalyticsOptions): Promise<KeptAnalyticsResource<T>>;
  invalidate(): void;
  clear(): void;
  getGeneration(): number;
  subscribe(listener: () => void): () => void;
  size(): number;
  inFlightCount(): number;
};

export function createAnalyticsResourceStore({
  fetcher = fetchAnalyticsJson,
  now = () => Date.now(),
  staleAfterMs = ANALYTICS_RESOURCE_STALE_MS,
  maxEntries = ANALYTICS_RESOURCE_MAX_ENTRIES,
}: {
  fetcher?: <T>(path: string, signal?: AbortSignal, options?: FetchAnalyticsOptions) => Promise<T>;
  now?: () => number;
  staleAfterMs?: number;
  maxEntries?: number;
} = {}): AnalyticsResourceStore {
  const kept = new Map<string, KeptAnalyticsResource<unknown>>();
  const inFlight = new Map<string, InFlightResource<unknown>>();
  const needsNetworkBypass = new Set<string>();
  const listeners = new Set<() => void>();
  let generation = 0;
  let nextRequestSeq = 0;

  function recordBypass(key: string) {
    needsNetworkBypass.delete(key);
    needsNetworkBypass.add(key);
    while (needsNetworkBypass.size > maxEntries) {
      const oldest = needsNetworkBypass.values().next().value;
      if (oldest === undefined) break;
      needsNetworkBypass.delete(oldest);
    }
  }

  function isFresh(entry: KeptAnalyticsResource<unknown>): boolean {
    return entry.generation === generation && now() - entry.loadedAt < staleAfterMs;
  }

  function storeEntry<T>(path: string, entry: KeptAnalyticsResource<T>) {
    const existing = kept.get(path);
    if (existing && existing.generation === generation && existing.seq > entry.seq) return;
    kept.delete(path);
    kept.set(path, entry);
    while (kept.size > maxEntries) {
      const oldest = kept.keys().next().value;
      if (oldest === undefined) break;
      kept.delete(oldest);
    }
  }

  function peekFresh<T>(path: string | null): KeptAnalyticsResource<T> | null {
    if (!path) return null;
    const entry = kept.get(path);
    if (!entry || !isFresh(entry)) return null;
    return entry as KeptAnalyticsResource<T>;
  }

  function load<T>(path: string, options?: LoadAnalyticsOptions): Promise<KeptAnalyticsResource<T>> {
    const bypassMemory = options?.forceFresh === true;
    const bypassHttpCache = bypassMemory || options?.bypassHttpCache === true || needsNetworkBypass.has(path);

    if (!bypassMemory) {
      const entry = kept.get(path);
      if (entry) {
        if (isFresh(entry)) {
          kept.delete(path);
          kept.set(path, entry);
          return Promise.resolve(entry as KeptAnalyticsResource<T>);
        }
        kept.delete(path);
      }
    }

    const running = inFlight.get(path) as InFlightResource<T> | undefined;
    if (running && running.generation === generation && (!bypassHttpCache || running.forceFresh)) {
      return running.promise;
    }

    const requestGeneration = generation;
    const seq = ++nextRequestSeq;
    // Never bind an individual caller's AbortSignal to the shared in-flight fetch:
    // unmounting caller #1 must not abort caller #2 waiting on the same path.
    const promise = fetcher<T>(path, undefined, bypassHttpCache ? { forceFresh: true } : undefined)
      .then((data) => {
        const loaded: KeptAnalyticsResource<T> = {
          key: path,
          data,
          loadedAt: now(),
          generation: requestGeneration,
          seq,
        };
        if (requestGeneration === generation) {
          needsNetworkBypass.delete(path);
          storeEntry(path, loaded);
        }
        return loaded;
      })
      .finally(() => {
        if (inFlight.get(path)?.seq === seq) {
          inFlight.delete(path);
        }
      });
    inFlight.set(path, { promise, generation: requestGeneration, forceFresh: bypassHttpCache, seq });
    return promise;
  }

  function invalidate() {
    for (const key of kept.keys()) recordBypass(key);
    for (const key of inFlight.keys()) recordBypass(key);
    generation += 1;
    kept.clear();
    inFlight.clear();
    for (const listener of listeners) listener();
  }

  function clear() {
    generation = 0;
    nextRequestSeq = 0;
    kept.clear();
    inFlight.clear();
    needsNetworkBypass.clear();
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  return {
    peekFresh,
    load,
    invalidate,
    clear,
    getGeneration: () => generation,
    subscribe,
    size: () => kept.size,
    inFlightCount: () => inFlight.size,
  };
}

const resourceStore = createAnalyticsResourceStore();

/** Invalidates cached analytics resources so active and subsequent reads re-fetch fresh data. */
export function invalidateAnalyticsResources(): void {
  resourceStore.invalidate();
}

/** Resets module-scoped analytics resource cache state (intended for tests). */
export function resetAnalyticsResourceCache(): void {
  resourceStore.clear();
}

type Failed = { key: string; attempt: number; generation: number; error: AnalyticsError };

/**
 * Lazy-loaded analytics resource hook with bounded in-memory caching and
 * in-flight request deduplication.
 * Never returns data for a previous path/range; stays idle until `enabled` is true.
 */
export function useAnalyticsResource<T>(
  path: string | null,
  enabled: boolean,
  demoData: T | null,
  isDemo: boolean,
): {
  data: T | null;
  loading: boolean;
  error: AnalyticsError | null;
  retry: () => void;
} {
  const generation = useSyncExternalStore(
    resourceStore.subscribe,
    resourceStore.getGeneration,
    resourceStore.getGeneration,
  );
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<KeptAnalyticsResource<T> | null>(() =>
    !isDemo && enabled ? resourceStore.peekFresh<T>(path) : null,
  );
  const [failed, setFailed] = useState<Failed | null>(null);
  const lastAttemptRef = useRef(0);
  const lastGenerationRef = useRef(generation);

  const retry = useCallback(() => setAttempt((v) => v + 1), []);

  useEffect(() => {
    if (isDemo || !enabled || !path) return;
    const isRetry = attempt !== lastAttemptRef.current;
    const isInvalidated = generation !== lastGenerationRef.current;
    lastAttemptRef.current = attempt;
    lastGenerationRef.current = generation;

    let cancelled = false;
    const options: LoadAnalyticsOptions | undefined = isRetry
      ? { forceFresh: true }
      : isInvalidated
        ? { bypassHttpCache: true }
        : undefined;
    resourceStore.load<T>(path, options).then(
      (entry) => {
        if (cancelled) return;
        setLoaded((prev) => (prev === entry ? prev : entry));
        setFailed(null);
      },
      (error) => {
        if (cancelled) return;
        const detail: AnalyticsError = error instanceof ResourceRequestError
          ? error.detail
          : { kind: "unavailable", message: "Reliability data is unavailable right now." };
        setFailed({ key: path, attempt, generation, error: detail });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [path, enabled, isDemo, attempt, generation]);

  if (isDemo) {
    return { data: demoData, loading: false, error: null, retry };
  }
  if (!enabled || !path) {
    return { data: null, loading: false, error: null, retry };
  }
  const current = loaded?.key === path
    ? loaded.data
    : resourceStore.peekFresh<T>(path)?.data ?? null;
  const error = failed && failed.key === path && failed.attempt === attempt && failed.generation === generation
    ? failed.error
    : null;
  return {
    data: current,
    loading: !current && !error,
    error,
    retry,
  };
}
