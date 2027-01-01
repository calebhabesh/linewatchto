"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { apiUrl } from "../app/api-client.ts";
import type { AnalyticsAvailability, AnalyticsNetworkId, AnalyticsSummary } from "../app/reliability-analytics.ts";
import { resolveAnalyticsRange, type AnalyticsLineOption, type AnalyticsQuery } from "../app/reliability-range.ts";
import {
  invalidateAnalyticsResources,
  resetAnalyticsResourceCache,
  type FetchAnalyticsOptions,
} from "./useAnalyticsResource.ts";

export type AnalyticsErrorKind = "offline" | "rate-limited" | "refused" | "unavailable";
export type AnalyticsError = { kind: AnalyticsErrorKind; message: string };

/** Data this old is fetched again when the page is looked at again. */
const STALE_AFTER_MS = 60_000;
const MAX_KEPT_ENTRIES = 64;
const REQUEST_TIMEOUT_MS = 20_000;

class AnalyticsRequestError extends Error {
  readonly detail: AnalyticsError;

  constructor(detail: AnalyticsError) {
    super(detail.message);
    this.detail = detail;
  }
}

function isNavigatorOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

async function readJson<T>(path: string, signal?: AbortSignal, options?: FetchAnalyticsOptions): Promise<T> {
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
    throw new AnalyticsRequestError(isNavigatorOnline()
      ? { kind: "unavailable", message: "Reliability data could not be reached." }
      : { kind: "offline", message: "You are offline. Analytics needs a connection." });
  } finally {
    globalThis.clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
  }
  if (response.ok) return await response.json() as T;
  if (response.status === 429) {
    throw new AnalyticsRequestError({ kind: "rate-limited", message: "Too many ranges were requested. Wait a few minutes, then try again." });
  }
  if (response.status >= 400 && response.status < 500) {
    const body = await response.json().catch(() => null) as { message?: string } | null;
    throw new AnalyticsRequestError({ kind: "refused", message: body?.message ?? "This range could not be read." });
  }
  throw new AnalyticsRequestError({ kind: "unavailable", message: "Reliability data is unavailable right now." });
}

function errorDetail(error: unknown): AnalyticsError {
  return error instanceof AnalyticsRequestError
    ? error.detail
    : { kind: "unavailable", message: "Reliability data is unavailable right now." };
}

function subscribeOnline(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, isNavigatorOnline, () => true);
}

type Loaded<T> = { key: string; data: T; loadedAt: number; generation: number; seq: number };
type InFlight<T> = { promise: Promise<Loaded<T>>; generation: number; forceFresh: boolean; seq: number };
type Failed = { key: string; attempt: number; error: AnalyticsError };

/** Answers kept while the page is open, so a network already loaded or warmed shows at once. */
const kept = new Map<string, Loaded<unknown>>();
const inFlight = new Map<string, InFlight<unknown>>();
const needsNetworkBypass = new Set<string>();
/** Answers from before the last reload are shown, but asked for again. */
let reloadGeneration = 0;
let nextRequestSeq = 0;

function recordNetworkBypass(key: string) {
  needsNetworkBypass.delete(key);
  needsNetworkBypass.add(key);
  while (needsNetworkBypass.size > MAX_KEPT_ENTRIES) {
    const oldest = needsNetworkBypass.values().next().value;
    if (oldest === undefined) break;
    needsNetworkBypass.delete(oldest);
  }
}

function storeKept<T>(path: string, loaded: Loaded<T>) {
  const existing = kept.get(path);
  if (existing && existing.generation === reloadGeneration && existing.seq > loaded.seq) return;
  kept.delete(path);
  kept.set(path, loaded);
  while (kept.size > MAX_KEPT_ENTRIES) {
    const oldest = kept.keys().next().value;
    if (oldest === undefined) break;
    kept.delete(oldest);
  }
}

function keptAnswer<T>(path: string | null): Loaded<T> | null {
  return path ? (kept.get(path) as Loaded<T> | undefined) ?? null : null;
}

function loadKept<T>(path: string, options?: FetchAnalyticsOptions): Promise<Loaded<T>> {
  const forceFresh = options?.forceFresh === true;
  const bypassHttpCache = forceFresh || needsNetworkBypass.has(path);
  if (!forceFresh) {
    const answer = keptAnswer<T>(path);
    if (answer && answer.generation === reloadGeneration && Date.now() - answer.loadedAt < STALE_AFTER_MS) {
      kept.delete(path);
      kept.set(path, answer);
      return Promise.resolve(answer);
    }
  }

  const running = inFlight.get(path) as InFlight<T> | undefined;
  if (running && running.generation === reloadGeneration && (!bypassHttpCache || running.forceFresh)) {
    return running.promise;
  }

  const requestGeneration = reloadGeneration;
  const seq = ++nextRequestSeq;
  // Shared in-flight fetches use only the internal request timeout, never an individual
  // caller's AbortSignal, so unmounting one caller cannot abort another caller or warm().
  const promise = readJson<T>(path, undefined, bypassHttpCache ? { forceFresh: true } : undefined)
    .then((data) => {
      const loaded: Loaded<T> = { key: path, data, loadedAt: Date.now(), generation: requestGeneration, seq };
      if (requestGeneration === reloadGeneration) {
        needsNetworkBypass.delete(path);
        storeKept(path, loaded);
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

function invalidateReliabilityCache() {
  for (const key of kept.keys()) recordNetworkBypass(key);
  for (const key of inFlight.keys()) recordNetworkBypass(key);
  reloadGeneration += 1;
  inFlight.clear();
  invalidateAnalyticsResources();
}

/** Resets module-scoped reliability analytics caches (intended for tests). */
export function resetReliabilityAnalyticsCache(): void {
  reloadGeneration = 0;
  nextRequestSeq = 0;
  kept.clear();
  inFlight.clear();
  needsNetworkBypass.clear();
  resetAnalyticsResourceCache();
}

const availabilityPath = (networkId: AnalyticsNetworkId) => `/api/reliability/availability?network=${networkId}`;

/** Loads what a network's page opens with, before it is shown. A failure is left for the page to report. */
export async function warmReliabilityAnalytics(networkId: AnalyticsNetworkId, query: AnalyticsQuery): Promise<void> {
  try {
    const { data } = await loadKept<AnalyticsAvailability>(availabilityPath(networkId));
    const range = resolveAnalyticsRange(query, data);
    if (range.from && range.to) await loadKept<AnalyticsSummary>(summaryPath(networkId, range.from, range.to, query));
  } catch {
    // The page asks again and shows the error.
  }
}

function summaryPath(networkId: AnalyticsNetworkId, from: string, to: string, query: AnalyticsQuery) {
  const params = new URLSearchParams({ network: networkId, from, to });
  if (query.line) params.set("line", query.line);
  if (query.line && query.station) params.set("station", query.station);
  return `/api/reliability/summary?${params.toString()}`;
}

/**
 * Availability, then the summary for the resolved range. `query` is null until the URL is
 * known. The last summary stays available while another range loads; a failure never
 * shows one range's numbers under another range's dates.
 */
export function useReliabilityAnalytics(
  networkId: AnalyticsNetworkId,
  query: AnalyticsQuery | null,
  lines: readonly AnalyticsLineOption[],
) {
  const online = useOnline();
  const [attempt, setAttempt] = useState(0);
  const [loadedAvailability, setAvailability] = useState<Loaded<AnalyticsAvailability> | null>(null);
  const [availabilityError, setAvailabilityError] = useState<Failed | null>(null);
  const [loadedSummary, setSummary] = useState<Loaded<AnalyticsSummary> | null>(null);
  const [summaryError, setSummaryError] = useState<Failed | null>(null);
  const [demo, setDemo] = useState<{ today: string; module: typeof import("../app/reliability-analytics-fixture") } | null>(null);
  const lastAvailabilityAttemptRef = useRef(0);
  const lastSummaryAttemptRef = useRef(0);

  const reload = useCallback(() => {
    invalidateReliabilityCache();
    setAttempt((value) => value + 1);
  }, []);
  const availabilityKey = availabilityPath(networkId);
  const availability = loadedAvailability?.key === availabilityKey
    ? loadedAvailability
    : keptAnswer<AnalyticsAvailability>(availabilityKey);

  useEffect(() => {
    if (demo) return;
    const forceFresh = attempt !== lastAvailabilityAttemptRef.current;
    lastAvailabilityAttemptRef.current = attempt;
    let cancelled = false;
    loadKept<AnalyticsAvailability>(availabilityKey, forceFresh ? { forceFresh: true } : undefined).then(
      (loaded) => {
        if (cancelled) return;
        setAvailability(loaded);
        setAvailabilityError(null);
      },
      (error) => {
        if (!cancelled) setAvailabilityError({ key: availabilityKey, attempt, error: errorDetail(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [availabilityKey, attempt, demo]);

  const shownAvailability = useMemo(
    () => demo ? demo.module.demoAvailability(networkId, demo.today) : availability?.data ?? null,
    [demo, networkId, availability],
  );
  const range = useMemo(
    () => query && shownAvailability ? resolveAnalyticsRange(query, shownAvailability) : null,
    [query, shownAvailability],
  );
  const path = query && range?.from && range.to ? summaryPath(networkId, range.from, range.to, query) : null;
  // Another network's numbers are never shown while this one's load.
  const summary = loadedSummary?.key === path
    ? loadedSummary
    : keptAnswer<AnalyticsSummary>(path)
      ?? (loadedSummary?.key.startsWith(`/api/reliability/summary?network=${networkId}&`) ? loadedSummary : null);

  useEffect(() => {
    if (!path || demo) return;
    const forceFresh = attempt !== lastSummaryAttemptRef.current;
    lastSummaryAttemptRef.current = attempt;
    let cancelled = false;
    loadKept<AnalyticsSummary>(path, forceFresh ? { forceFresh: true } : undefined).then(
      (loaded) => {
        if (cancelled) return;
        setSummary(loaded);
        setSummaryError(null);
      },
      (error) => {
        if (!cancelled) setSummaryError({ key: path, attempt, error: errorDetail(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [path, attempt, demo]);

  const loadedAt = summary?.loadedAt ?? null;
  useEffect(() => {
    if (demo) return;
    const refreshIfStale = () => {
      if (document.visibilityState === "visible" && navigator.onLine
        && (loadedAt === null || Date.now() - loadedAt > STALE_AFTER_MS)) reload();
    };
    window.addEventListener("online", reload);
    document.addEventListener("visibilitychange", refreshIfStale);
    return () => {
      window.removeEventListener("online", reload);
      document.removeEventListener("visibilitychange", refreshIfStale);
    };
  }, [demo, loadedAt, reload]);

  const demoSummary = useMemo(
    () => demo && query && range && shownAvailability
      ? demo.module.demoSummary(networkId, lines, query, range, shownAvailability)
      : null,
    [demo, lines, networkId, query, range, shownAvailability],
  );

  const showDemo = useCallback(async () => {
    const demoModule = await import("../app/reliability-analytics-fixture");
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date());
    setDemo({ today, module: demoModule });
  }, []);
  const hideDemo = useCallback(() => {
    setDemo(null);
    reload();
  }, [reload]);

  const isCurrent = Boolean(summary && summary.key === path);
  const availabilityFailure = availabilityError?.key === availabilityKey ? availabilityError.error : null;
  const failure = demo ? null : path && summaryError?.key === path ? summaryError.error : availabilityFailure;
  const waiting = !demo && (!shownAvailability || (path !== null && !isCurrent)) && !failure;

  return {
    availability: shownAvailability,
    range,
    /** The summary for the current range, or while that loads, the one before it. */
    summary: demo ? demoSummary : isCurrent || waiting ? summary?.data ?? null : null,
    loadedAt: demo ? null : loadedAt,
    /** The first load, or another range loading over the last one. */
    loading: waiting,
    error: failure,
    online,
    demo: demo !== null,
    demoModule: demo?.module ?? null,
    reload,
    showDemo,
    hideDemo,
  };
}
