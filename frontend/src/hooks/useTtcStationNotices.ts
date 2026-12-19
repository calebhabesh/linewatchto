"use client";

import { useEffect, useState } from "react";

import type { StationDataResult, StationDetail, StationNotice } from "../app/station-data";
import {
  fetchSavedTtcStationDetails,
  recentTtcStationDetails,
  rememberTtcStationDetail,
  ttcStationDetailKey,
} from "../app/station-request-lifecycle";

type NoticesByStation = Record<string, StationNotice[]>;

/** A station's notices only from the backend: fallback fixtures carry none and know nothing. */
function noticesFrom(result: StationDataResult<StationDetail | null> | undefined): StationNotice[] | null {
  return result?.source === "backend" ? result.data?.notices ?? [] : null;
}

function cachedNotices(stationIds: readonly string[]): NoticesByStation {
  const found: NoticesByStation = {};
  for (const stationId of stationIds) {
    const notices = noticesFrom(recentTtcStationDetails.get(ttcStationDetailKey(stationId)));
    if (notices) found[stationId] = notices;
  }
  return found;
}

/**
 * The TTC station-page notices at these stations, read once when the list changes. The TTC's pages
 * are read daily, so nothing here refreshes on a timer. A recent station read (My Stations, the
 * station panel) is used as it is.
 */
export function useTtcStationNotices(stationIds: readonly string[]): NoticesByStation {
  const key = [...new Set(stationIds)].sort().join("|");
  const [notices, setNotices] = useState<{ key: string; byStation: NoticesByStation }>(() => ({
    key,
    byStation: cachedNotices(key ? key.split("|") : []),
  }));

  useEffect(() => {
    const ids = key ? key.split("|") : [];
    const cached = cachedNotices(ids);
    const missing = ids.filter((stationId) => !(stationId in cached));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNotices({ key, byStation: cached });
    if (missing.length === 0) return;
    const controller = new AbortController();
    fetchSavedTtcStationDetails(missing, { signal: controller.signal })
      .then((results) => {
        const read: NoticesByStation = {};
        for (const [resultKey, result] of results) {
          rememberTtcStationDetail(resultKey, result);
          const found = noticesFrom(result);
          if (found) read[resultKey.replace(/^ttc:/, "")] = found;
        }
        if (!controller.signal.aborted) {
          setNotices((current) => (current.key === key ? { key, byStation: { ...current.byStation, ...read } } : current));
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [key]);

  return notices.key === key ? notices.byStation : {};
}
