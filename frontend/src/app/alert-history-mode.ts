import type { AlertHistoryPeriod } from "./alert-history-data.ts";
import { formatOperationalDateTime } from "./impact-time.ts";
import type { NetworkId } from "./regional-data.ts";

/**
 * Which records Alert History lists (plan 18): `rail` (subway and LRT alerts;
 * GO/UP rail alerts and train notices), `surface` (streetcar, bus and GO Bus
 * notices) or `all`.
 */
export type AlertHistoryMode = "rail" | "surface" | "all";

/** The selector's order: All, then trains, then surface. */
export const ALERT_HISTORY_MODES: readonly AlertHistoryMode[] = ["all", "rail", "surface"];
export const DEFAULT_ALERT_HISTORY_MODE: AlertHistoryMode = "rail";
export const ALERT_HISTORY_MODE_STORAGE_KEY = "linewatch-alert-history-mode-v1";

type ModeStorage = Pick<Storage, "getItem" | "setItem">;

export function isAlertHistoryMode(value: unknown): value is AlertHistoryMode {
  return value === "rail" || value === "surface" || value === "all";
}

export function alertHistoryModeName(network: NetworkId, mode: AlertHistoryMode): string {
  if (mode === "all") return "All";
  if (network === "regional") return mode === "rail" ? "GO/UP Rail" : "GO Bus";
  return mode === "rail" ? "Subway & LRT" : "Streetcar & Bus";
}

/**
 * GO/UP `rail` lists alerts or notices, never both: Metrolinx posts far more
 * general notices than disruptions, and they would bury the alerts (owner,
 * 2026-12-03). It opens on the alerts, as TTC's does; the Type menu has the notices.
 */
export function alertHistoryNoticesApart(network: NetworkId, mode: AlertHistoryMode) {
  return network === "regional" && mode === "rail";
}

/** TTC `rail` is alerts only; GO/UP `rail` lists notices once Type picks them (`notices`). */
export function alertHistoryModeIncludesNotices(network: NetworkId, mode: AlertHistoryMode, notices = false) {
  return mode !== "rail" || (alertHistoryNoticesApart(network, mode) && notices);
}

function browserStorage(): ModeStorage {
  return window.localStorage;
}

function readStoredModes(storage: () => ModeStorage): Partial<Record<NetworkId, unknown>> {
  const parsed: unknown = JSON.parse(storage().getItem(ALERT_HISTORY_MODE_STORAGE_KEY) ?? "null");
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
}

/** The network's saved mode on this device; null when unset or unreadable. */
export function readAlertHistoryModePreference(
  network: NetworkId,
  storage: () => ModeStorage = browserStorage,
): AlertHistoryMode | null {
  try {
    const saved = readStoredModes(storage)[network];
    return isAlertHistoryMode(saved) ? saved : null;
  } catch {
    return null;
  }
}

/** Saves the network's mode, keeping the other network's. Storage failures are ignored. */
export function saveAlertHistoryModePreference(
  network: NetworkId,
  mode: AlertHistoryMode,
  storage: () => ModeStorage = browserStorage,
) {
  let modes: Partial<Record<NetworkId, unknown>> = {};
  try {
    modes = readStoredModes(storage);
  } catch {
    // An unreadable value is replaced.
  }
  try {
    storage().setItem(ALERT_HISTORY_MODE_STORAGE_KEY, JSON.stringify({ ...modes, [network]: mode }));
  } catch {
    // Storage may be unavailable; the open panel keeps the choice.
  }
}

/**
 * The mode Alert History opens in: a notification tap's (never saved), then
 * the view being returned to, then the saved preference, then `rail`.
 */
export function initialAlertHistoryMode({ destinationMode = null, restoredMode = null, savedMode = null }: {
  destinationMode?: AlertHistoryMode | null;
  restoredMode?: AlertHistoryMode | null;
  savedMode?: AlertHistoryMode | null;
}): AlertHistoryMode {
  return destinationMode ?? restoredMode ?? savedMode ?? DEFAULT_ALERT_HISTORY_MODE;
}

/** What the mode lists, for summaries and empty states ("Streetcar & Bus notices"). */
export function alertHistoryModeSubject(network: NetworkId, mode: AlertHistoryMode, count: number, notices = false) {
  const one = count === 1;
  if (mode === "all") return one ? "alert or notice" : "alerts and notices";
  const name = alertHistoryModeName(network, mode);
  if (alertHistoryModeIncludesNotices(network, mode, notices)) return `${name} ${one ? "notice" : "notices"}`;
  return `${name} ${one ? "alert" : "alerts"}`;
}

const PERIOD_PHRASES: Record<AlertHistoryPeriod, string> = {
  "24h": "in the last 24 hours",
  "7d": "in the last 7 days",
  "30d": "in the last 30 days",
};

export function alertHistoryEmptyMessage(
  network: NetworkId,
  mode: AlertHistoryMode,
  period: AlertHistoryPeriod,
  filtered: boolean,
  notices = false,
) {
  const subject = mode === "all" ? "alerts or notices" : alertHistoryModeSubject(network, mode, 0, notices);
  return filtered
    ? `No ${subject} match the selected filters.`
    : `No ${subject} ${PERIOD_PHRASES[period]}.`;
}

/**
 * Notice history started recording at a known time, without backfill: while
 * the period reaches back before it, say so. Null when the mode lists no
 * recorded notices (GO/UP Rail on its alerts, too) or the history didn't come
 * from the backend.
 */
export function noticeHistoryStartNote({ network, mode, notices = false, since, noticeHistoryStartedAt, fromBackend, now }: {
  network: NetworkId;
  mode: AlertHistoryMode;
  notices?: boolean;
  since: string;
  noticeHistoryStartedAt: string | null | undefined;
  fromBackend: boolean;
  now?: Date;
}): string | null {
  if (!fromBackend || !alertHistoryModeIncludesNotices(network, mode, notices)) return null;
  if (!noticeHistoryStartedAt) return "Notice history hasn't started recording yet.";
  const started = Date.parse(noticeHistoryStartedAt);
  const periodStart = Date.parse(since);
  if (!Number.isFinite(started) || (Number.isFinite(periodStart) && periodStart >= started)) return null;
  return `Notice history starts ${formatOperationalDateTime(noticeHistoryStartedAt, { now })}; earlier notices aren't recorded.`;
}

/** The Line filter reads Line (Corr on GO/UP), Route or Line / Route, by what the mode lists. */
export function alertHistoryLineFilterCopy(network: NetworkId, mode: AlertHistoryMode) {
  const regional = network === "regional";
  const prefix = regional ? "Corr" : "Line";
  if (mode === "rail") {
    return { prefix, allLabel: regional ? "All Corridors" : "All Lines", ariaLabel: "Transit line" };
  }
  if (mode === "surface") return { prefix: "Route", allLabel: "All Routes", ariaLabel: "Route" };
  // The longer prefix leaves the trigger room for little more than "All".
  return { prefix: `${prefix} / Route`, allLabel: "All", ariaLabel: "Transit line or route" };
}
