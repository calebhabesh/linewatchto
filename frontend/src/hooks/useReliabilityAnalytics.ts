"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { apiUrl } from "../app/api-client";
import type { AnalyticsAvailability, AnalyticsNetworkId, AnalyticsSummary } from "../app/reliability-analytics";
import { resolveAnalyticsRange, type AnalyticsLineOption, type AnalyticsQuery } from "../app/reliability-range";

export type AnalyticsErrorKind = "offline" | "rate-limited" | "refused" | "unavailable";
export type AnalyticsError = { kind: AnalyticsErrorKind; message: string };

/** Data this old is fetched again when the page is looked at again. */
const STALE_AFTER_MS = 60_000;
const REQUEST_TIMEOUT_MS = 20_000;

class AnalyticsRequestError extends Error {
  constructor(readonly detail: AnalyticsError) {
    super(detail.message);
  }
}

async function readJson<T>(path: string, signal: AbortSignal): Promise<T> {
  let response: Response;
  const request = new AbortController();
  const cancel = () => request.abort();
  const timeout = window.setTimeout(cancel, REQUEST_TIMEOUT_MS);
  signal.addEventListener("abort", cancel);
  try {
    response = await fetch(apiUrl(path), { cache: "no-store", signal: request.signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new AnalyticsRequestError(navigator.onLine
      ? { kind: "unavailable", message: "Reliability data could not be reached." }
      : { kind: "offline", message: "You are offline. Analytics needs a connection." });
  } finally {
    window.clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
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
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}

type Loaded<T> = { key: string; data: T; loadedAt: number };
type Failed = { key: string; attempt: number; error: AnalyticsError };

/** Answers kept while the page is open, so a network already loaded or warmed shows at once. */
const kept = new Map<string, Loaded<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();
/** Answers from before the last reload are shown, but asked for again. */
let reloadedAt = 0;

function keptAnswer<T>(path: string | null): Loaded<T> | null {
  return path ? (kept.get(path) as Loaded<T> | undefined) ?? null : null;
}

async function loadKept<T>(path: string, signal: AbortSignal): Promise<Loaded<T>> {
  const answer = keptAnswer<T>(path);
  if (answer && answer.loadedAt > reloadedAt && Date.now() - answer.loadedAt < STALE_AFTER_MS) return answer;
  const loaded = { key: path, data: await readJson<T>(path, signal), loadedAt: Date.now() };
  kept.set(path, loaded);
  return loaded;
}

function warm<T>(path: string): Promise<Loaded<T>> {
  const running = inFlight.get(path) as Promise<Loaded<T>> | undefined;
  if (running) return running;
  const request = loadKept<T>(path, new AbortController().signal).finally(() => inFlight.delete(path));
  inFlight.set(path, request);
  return request;
}

const availabilityPath = (networkId: AnalyticsNetworkId) => `/api/reliability/availability?network=${networkId}`;

/** Loads what a network's page opens with, before it is shown. A failure is left for the page to report. */
export async function warmReliabilityAnalytics(networkId: AnalyticsNetworkId, query: AnalyticsQuery): Promise<void> {
  try {
    const { data } = await warm<AnalyticsAvailability>(availabilityPath(networkId));
    const range = resolveAnalyticsRange(query, data);
    if (range.from && range.to) await warm<AnalyticsSummary>(summaryPath(networkId, range.from, range.to, query));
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

  const reload = useCallback(() => {
    reloadedAt = Date.now();
    setAttempt((value) => value + 1);
  }, []);
  const availabilityKey = availabilityPath(networkId);
  const availability = loadedAvailability?.key === availabilityKey
    ? loadedAvailability
    : keptAnswer<AnalyticsAvailability>(availabilityKey);

  useEffect(() => {
    if (demo) return;
    const controller = new AbortController();
    loadKept<AnalyticsAvailability>(availabilityKey, controller.signal).then(
      (loaded) => {
        if (controller.signal.aborted) return;
        setAvailability(loaded);
        setAvailabilityError(null);
      },
      (error) => {
        if (!controller.signal.aborted) setAvailabilityError({ key: availabilityKey, attempt, error: errorDetail(error) });
      },
    );
    return () => controller.abort();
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
    const controller = new AbortController();
    loadKept<AnalyticsSummary>(path, controller.signal).then(
      (loaded) => {
        if (controller.signal.aborted) return;
        setSummary(loaded);
        setSummaryError(null);
      },
      (error) => {
        if (!controller.signal.aborted) setSummaryError({ key: path, attempt, error: errorDetail(error) });
      },
    );
    return () => controller.abort();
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
