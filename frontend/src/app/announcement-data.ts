import { apiUrl } from "./api-client.ts";
import { boundedRead, isTimeoutError } from "./api-read.ts";

export type TtcAnnouncementDetail = {
  id: string;
  scope: "site-wide" | "general" | "update";
  title: string;
  description: string;
  url?: string | null;
  startAt?: string | null;
  endAt?: string | null;
  updatedAt?: string | null;
  source: string;
};

export type TtcAnnouncementResponse = {
  generatedAt: string;
  fresh: boolean;
  source: string;
  announcements: TtcAnnouncementDetail[];
};

type TtcAnnouncementResult = {
  source: "backend" | "fallback";
  data: TtcAnnouncementResponse;
  /** The read hit its time limit, rather than failing. */
  timedOut?: boolean;
};

export const fallbackTtcAnnouncements: TtcAnnouncementResponse = {
  generatedAt: new Date().toISOString(),
  fresh: false,
  source: "LineWatchTO fixture",
  announcements: [],
};

/**
 * Active TTC Live Alerts system messages (system-wide and general scopes), the
 * count the TTC Related rail badge shows. TTC.ca Updates posts are standing
 * news rather than current service, so they never count.
 */
export function countActiveTtcSystemMessages(response: TtcAnnouncementResponse): number {
  return response.announcements.filter((announcement) => announcement.scope !== "update").length;
}

export async function getTtcAnnouncements(options: {
  fetcher?: typeof fetch;
  apiBaseUrl?: string;
  query?: string;
  limit?: number;
  signal?: AbortSignal;
} = {}): Promise<TtcAnnouncementResult> {
  const params = new URLSearchParams();
  if (options.query?.trim()) params.set("query", options.query.trim());
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  const queryString = params.toString();
  const path = queryString ? `/api/announcements?${queryString}` : "/api/announcements";

  try {
    const data = await boundedRead(async (signal) => {
      const response = await (options.fetcher ?? fetch)(apiUrl(path, options.apiBaseUrl), { signal });
      if (!response.ok) {
        throw new Error(`Announcements request failed with ${response.status}`);
      }
      return (await response.json()) as TtcAnnouncementResponse;
    }, options.signal);
    return { source: "backend", data };
  } catch (error) {
    return { source: "fallback", timedOut: isTimeoutError(error), data: fallbackTtcAnnouncements };
  }
}
