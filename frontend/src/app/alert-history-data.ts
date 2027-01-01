import { boundedRead } from "./api-read.ts";
import type { AlertHistoryMode } from "./alert-history-mode.ts";
import type { PlannedScheduledWindow } from "./linewatch-data.ts";
import type { NetworkId } from "./regional-data";

export type AlertHistoryPeriod = "today" | "7d" | "30d";
type AlertHistorySource = "backend" | "fallback";

export type AlertHistoryEvent = {
  id: number;
  state: "opened" | "updated" | "cleared" | string;
  label: string;
  happenedAt: string;
  title: string;
  description: string;
  location: string;
  displayDirection: string | null;
  cause: string | null;
  source: string;
};

export type AlertHistoryIncident = {
  incidentId?: string;
  alertId: string;
  sourceId: string | null;
  lineId: string | null;
  lineNumber: string | null;
  lineName: string | null;
  eventType: string;
  title: string;
  location: string;
  displayDirection: string | null;
  source: string;
  cause: string | null;
  status: "active" | "cleared" | string;
  latestState: "opened" | "updated" | "cleared" | string;
  latestEventAt: string;
  firstSeenAt: string | null;
  lastUpdatedAt: string | null;
  clearedAt: string | null;
  durationMinutes: number | null;
  events: AlertHistoryEvent[];
  /** Stations the alert named along its line (GO/UP: every one listed; TTC: its ends). */
  stationIds?: string[];
  /** `rail` or `surface` (plan 18). */
  mode?: "rail" | "surface" | string;
  /** `alert` (a rail alert) or `notice` (a recorded Service Notice). */
  kind?: "alert" | "notice" | string;
  // Notice fields, null on alerts.
  routeIds?: string[] | null;
  stops?: AlertHistoryStop[] | null;
  routeType?: string | null;
  category?: string | null;
  /** `live` or `planned` (TTC); null when the source doesn't say. */
  timing?: string | null;
  url?: string | null;
  /** Listed when recording began: no opening time or duration is known. */
  beforeHistory?: boolean | null;
  /**
   * A TTC planned advisory, one record for every alert telling it: its events are the advisory's
   * (`opened`, `updated`, `cleared`) and its closures' (`closure-started`, `-updated`, `-ended`).
   */
  plannedAdvisory?: boolean | null;
  /** Kinds a planned advisory also counts as once a closure has run: `suspension`, `limited-service`. */
  alsoEventTypes?: string[] | null;
  /** The closure nights and weekends that have run or are running, newest first. */
  closures?: AlertHistoryClosure[] | null;
  /** Every alert a planned advisory tells, those in effect first. */
  alertIds?: string[] | null;
  /** Structured planned schedule (TTC exact windows or GO/UP service days) for progress indicators. */
  plannedSchedule?: AlertHistoryPlannedSchedule | null;
};

export type AlertHistoryPlannedSchedule = {
  /** "exact" (TTC clock windows) or "service-days" (GO/UP stated dates). */
  windowPrecision: "exact" | "service-days" | string;
  nightly: boolean;
  serviceEffect?: string | null;
  windowDates?: string | null;
  windowHours?: string | null;
  lastWindowEnd?: string | null;
  windows: PlannedScheduledWindow[];
};

/** One closure of a planned advisory; no end or length while it is in effect. */
export type AlertHistoryClosure = {
  alertId: string;
  eventType: string;
  startedAt: string;
  endedAt: string | null;
  durationMinutes: number | null;
};

export type AlertHistoryStop = { stopId: string | null; stopName: string | null };

type AlertHistoryResponse = {
  generatedAt: string;
  period: AlertHistoryPeriod;
  since: string;
  until: string;
  incidents: AlertHistoryIncident[];
  mode?: AlertHistoryMode | "alerts" | string;
  /** When this network's notice history began; null before its first recorded poll. */
  noticeHistoryStartedAt?: string | null;
};

type AlertHistoryResult = {
  source: AlertHistorySource;
  data: AlertHistoryResponse;
};

export const emptyAlertHistory: AlertHistoryResponse = {
  generatedAt: "",
  period: "today",
  since: "",
  until: "",
  incidents: [],
};

export async function getAlertHistory(
  period: AlertHistoryPeriod = "today",
  network: NetworkId = "ttc",
  // Always sent: without a mode the API answers rail alerts only ("alerts").
  mode: AlertHistoryMode = "rail",
  limit = 5000,
): Promise<AlertHistoryResult> {
  const params = new URLSearchParams({
    period,
    network,
    mode,
    limit: String(limit),
  });

  try {
    const data = await boundedRead(async (signal) => {
      const response = await fetch(`/api/alert-history?${params.toString()}`, {
        credentials: "include",
        signal,
      });
      if (!response.ok) {
        throw new Error(`Alert history request failed: ${response.status}`);
      }
      return await response.json() as AlertHistoryResponse;
    });
    return { source: "backend", data };
  } catch {
    return {
      source: "fallback",
      data: {
        ...emptyAlertHistory,
        period,
        mode,
      },
    };
  }
}
