"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { AnalyticsNetworkId } from "../../app/reliability-analytics";
import {
  parseAnalyticsQuery,
  serializeAnalyticsQuery,
  type AnalyticsLineOption,
  type AnalyticsQuery,
} from "../../app/reliability-range";

const QUERY_CHANGE_EVENT = "linewatch-analytics-query";

function subscribe(listener: () => void) {
  window.addEventListener("popstate", listener);
  window.addEventListener(QUERY_CHANGE_EVENT, listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener(QUERY_CHANGE_EVENT, listener);
  };
}

function showUrl(url: string) {
  if (url === `${window.location.pathname}${window.location.search}`) return;
  window.history.pushState(null, "", url);
  window.dispatchEvent(new Event(QUERY_CHANGE_EVENT));
}

/** The network in the URL. Both networks share one page, so switching never reloads it. */
export function useAnalyticsNetwork(initial: AnalyticsNetworkId) {
  const networkId = useSyncExternalStore<AnalyticsNetworkId>(
    subscribe,
    () => window.location.pathname.startsWith("/go-up") ? "regional" : "ttc",
    () => initial,
  );
  return [networkId, showUrl] as const;
}

/** The page's filters, kept in the URL. Null in the prerendered page, which has no query. */
export function useAnalyticsQuery(lines: readonly AnalyticsLineOption[]) {
  const search = useSyncExternalStore<string | null>(subscribe, () => window.location.search, () => null);
  const query = useMemo(() => search === null ? null : parseAnalyticsQuery(search, lines), [search, lines]);
  const setQuery = useCallback((next: AnalyticsQuery) => {
    showUrl(`${window.location.pathname}${serializeAnalyticsQuery(next)}`);
  }, []);
  return [query, setQuery] as const;
}
