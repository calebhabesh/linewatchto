import { apiUrl } from "./api-client.ts";
import type { NetworkId } from "./regional-data.ts";
import { SNAPSHOT_RETENTION_MS } from "./dashboard-snapshot.ts";

export type SurfaceNoticeCategory = "service-change" | "bypass" | "detour" | "no-service" | "notice"
  // GO Bus only.
  | "delay" | "trip-cancelled";

/**
 * What the GO/UP notices panel shows: Service Notices' Train & Station or GO Bus list (one entry,
 * a slider between them), or Trip Changes (its own entry, no slider).
 */
export type RegionalNoticeContent = "bus" | "notices" | "trip-changes";

/** Each view is titled as the entry that opens it. */
export const REGIONAL_NOTICE_TITLES: Record<RegionalNoticeContent, string> = {
  bus: "Service Notices",
  notices: "Service Notices",
  "trip-changes": "Trip Changes",
};

/** A side of the Service Notices slider. */
export type ServiceNoticesList = Exclude<RegionalNoticeContent, "trip-changes">;

export const SERVICE_NOTICES_LIST_STORAGE_KEY = "linewatch-service-notices-list-v1";

type ListStorage = Pick<Storage, "getItem" | "setItem">;

/**
 * The side Service Notices opens on from its own entry: the one last picked on this device, as
 * Alert History keeps its mode; Train & Station until one is. Links to a GO Bus notice ignore it.
 */
export function readServiceNoticesList(storage: () => ListStorage = () => window.localStorage): ServiceNoticesList {
  try {
    return storage().getItem(SERVICE_NOTICES_LIST_STORAGE_KEY) === "bus" ? "bus" : "notices";
  } catch {
    return "notices";
  }
}

/** Saves a side the rider picked. Storage failures are ignored: the open panel keeps the choice. */
export function saveServiceNoticesList(list: ServiceNoticesList, storage: () => ListStorage = () => window.localStorage) {
  try {
    storage().setItem(SERVICE_NOTICES_LIST_STORAGE_KEY, list);
  } catch {
    // Unavailable storage: nothing to remember.
  }
}

export type SurfaceNoticeCategorySummary = {
  category: string;
  label: string;
  count: number;
};

export type SurfaceNoticeDetail = {
  id: string;
  category: string;
  routeType: string;
  routeIds: string[];
  title: string;
  description: string;
  location?: string | null;
  stopIds: string[];
  direction?: string | null;
  cause?: string | null;
  startAt?: string | null;
  endAt?: string | null;
  updatedAt: string;
  url?: string | null;
  source: string;
  stops?: SurfaceNoticeStopDetail[];
  scheduleAnnouncement?: boolean;
  /** Metrolinx posted the notice without stating how it affects trains; sorted to the top of Service Notices. */
  effectUnstated?: boolean;
  alertClass?: "service-alert" | "service-advisory" | null;
  /** A rail alert copy's GO/UP rail alert (railAlertCopies): opening the notice shows that alert. */
  railAlertId?: string;
};

export function surfaceNoticeServiceLabel(notice: SurfaceNoticeDetail) {
  if (notice.routeType === "Bus" || notice.routeType === "GO Bus") return "Bus";
  if (notice.routeType === "Streetcar") return "Streetcar";
  if (notice.routeType === "GO / UP") return "GO / UP";
  return null;
}

/**
 * A GO/UP notice about buses: typed GO Bus, or naming only numbered routes. Alert History's GO Bus
 * mode splits notices the same way (`RegionalSurfaceServiceNoticeService.isBusNotice`).
 */
export function isGoBusNotice(notice: Pick<SurfaceNoticeDetail, "routeType" | "routeIds">): boolean {
  return notice.routeType === "GO Bus"
    || notice.routeType === "GO / UP" && notice.routeIds.length > 0
      && notice.routeIds.every(isGoBusRoute);
}

function isGoBusRoute(route: string) {
  return /^\d{1,3}[A-Za-z]?$/.test(route);
}

/**
 * A schedule announcement's corridor tags, split for its card. Metrolinx posts a line's retimed
 * timetable again for that corridor's buses (Dec. 2026: Stouffville for 70 and 71, Lakeshore East for
 * 88-96), and the copies fold into one train notice: the lines are what it announces, the bus routes
 * only who else it was posted for. With no line, the bus routes are what it was published for.
 */
export function scheduleAnnouncementRoutes(routeIds: readonly string[]): { published: string[]; alsoForGoBus: string[] } {
  const lines = routeIds.filter((route) => !isGoBusRoute(route));
  return lines.length
    ? { published: lines, alsoForGoBus: routeIds.filter(isGoBusRoute) }
    : { published: [...routeIds], alsoForGoBus: [] };
}

export function regionalNoticeContent(notice: Pick<SurfaceNoticeDetail, "routeType" | "routeIds">): RegionalNoticeContent {
  return isGoBusNotice(notice) ? "bus" : "notices";
}

export type SurfaceNoticeStopDetail = {
  stopId: string;
  stopName: string;
};

export type SurfaceNoticeResponse = {
  savedAt?: number;
  generatedAt: string;
  fresh: boolean;
  source: string;
  categories: SurfaceNoticeCategorySummary[];
  notices: SurfaceNoticeDetail[];
  /**
   * GO/UP: GO Bus notices whose text a GO/UP rail alert already tells (a weekend
   * closure posted again for the buses that replace its trains). Left out of
   * `notices`, so the Service Notices list and search tell them once, as the
   * alert; route and stop panels, which show no rail alert, add them back
   * (routeAndStopNotices).
   */
  railAlertCopies?: Array<{ notice: SurfaceNoticeDetail; railAlertId: string }>;
};

/**
 * The notices route and stop panels match against: the list and the rail alert
 * copies, each naming the alert that opening it shows.
 */
export function routeAndStopNotices(data: SurfaceNoticeResponse): SurfaceNoticeDetail[] {
  if (!Array.isArray(data.railAlertCopies)) return data.notices;
  return [...data.notices, ...data.railAlertCopies.map(({ notice, railAlertId }) => ({ ...notice, railAlertId }))];
}

type SurfaceNoticeResult = {
  source: "backend" | "fallback";
  data: SurfaceNoticeResponse;
};

type SurfaceNoticeFetchOptions = {
  fetcher?: typeof fetch;
  apiBaseUrl?: string;
  category?: SurfaceNoticeCategory | "all";
  query?: string;
  limit?: number;
  networkId?: NetworkId;
};

export const fallbackSurfaceNotices: SurfaceNoticeResponse = {
  generatedAt: new Date().toISOString(),
  fresh: false,
  source: "LineWatchTO fixture",
  categories: [],
  notices: [],
};

export async function getSurfaceNotices(
  options: SurfaceNoticeFetchOptions = {}
): Promise<SurfaceNoticeResult> {
  const fetcher = options.fetcher ?? fetch;

  const params = new URLSearchParams();
  if (options.networkId === "regional") {
    params.append("network", "regional");
  }
  if (options.category && options.category !== "all") {
    params.append("category", options.category);
  }
  if (options.query && options.query.trim()) {
    params.append("query", options.query.trim());
  }
  if (options.limit !== undefined) {
    params.append("limit", options.limit.toString());
  }

  const queryString = params.toString();
  const path = queryString ? `/api/surface-notices?${queryString}` : "/api/surface-notices";
  const key = `linewatch-service-notices-v1:${options.networkId ?? "ttc"}`;
  const readSaved = (): SurfaceNoticeResult | null => {
    try {
      const stored = JSON.parse(window.localStorage.getItem(key) || "null") as { savedAt: number; data: SurfaceNoticeResponse } | null;
      if (!stored || !Number.isFinite(stored.savedAt) || stored.savedAt > Date.now()
        || Date.now() - stored.savedAt > SNAPSHOT_RETENTION_MS || !validNotices(stored.data)) return null;
      const query = options.query?.trim().toLowerCase();
      const notices = stored.data.notices.filter((notice) =>
        (!options.category || options.category === "all" || notice.category === options.category)
        && (!query || `${notice.title} ${notice.description} ${notice.routeIds.join(" ")}`.toLowerCase().includes(query)));
      return { source: "fallback", data: { ...stored.data, fresh: false, savedAt: stored.savedAt,
        notices: options.limit === undefined ? notices : notices.slice(0, options.limit) } };
    } catch { return null; }
  };

  try {
    const response = await fetcher(apiUrl(path, options.apiBaseUrl), { cache: "no-store", signal: AbortSignal.timeout(5_000) });
    if (!response.ok) {
      throw new Error(`Surface notices request failed with ${response.status}`);
    }

    const data: unknown = await response.json();
    if (!validNotices(data)) throw new Error("Incomplete service notices");
    if (!data.fresh) return readSaved() ?? { source: "backend", data };
    // Keep one complete unfiltered public collection per network, not search history.
    if (!options.query?.trim() && (!options.category || options.category === "all") && options.limit === undefined) {
      try { window.localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data })); } catch { /* Optional browser storage. */ }
    }
    return { source: "backend", data };
  } catch {
    return readSaved() ?? {
      source: "fallback",
      data: fallbackSurfaceNotices,
    };
  }
}

function validNotices(value: unknown): value is SurfaceNoticeResponse {
  if (!value || typeof value !== "object") return false;
  const data = value as SurfaceNoticeResponse;
  return typeof data.generatedAt === "string" && typeof data.fresh === "boolean"
    && typeof data.source === "string" && Array.isArray(data.categories)
    && Array.isArray(data.notices) && data.notices.every((notice) => notice
      && typeof notice.id === "string" && typeof notice.title === "string"
      && typeof notice.description === "string" && typeof notice.category === "string"
      && Array.isArray(notice.routeIds) && Array.isArray(notice.stopIds));
}
