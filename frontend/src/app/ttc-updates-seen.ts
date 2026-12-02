import type { TtcAnnouncementResponse } from "./announcement-data";

/**
 * Which TTC.ca Updates posts this browser has shown in the TTC Related panel, so
 * the rail can mark new ones with an unread dot. Posts carry no publish time, so
 * this keeps their (URL-derived, stable) IDs. The first read stores the current
 * posts as seen without a dot: the dot means "new since you started using the
 * site", not "everything on TTC.ca".
 */
export const TTC_UPDATES_SEEN_STORAGE_KEY = "linewatch-ttc-updates-seen-v1";

/** The listing holds about 20 posts; the cap only bounds a malformed history. */
const MAX_SEEN_IDS = 100;

type SeenStorage = Pick<Storage, "getItem" | "setItem">;

export function ttcUpdateIds(response: TtcAnnouncementResponse): string[] {
  return response.announcements
    .filter((announcement) => announcement.scope === "update")
    .map((announcement) => announcement.id);
}

/**
 * The stored IDs, or null when there are none to trust (never stored, blocked
 * storage, or a malformed value): the caller then takes a fresh silent baseline
 * rather than dotting every post.
 */
export function readSeenTtcUpdateIds(storage: SeenStorage | null): string[] | null {
  try {
    const raw = storage?.getItem(TTC_UPDATES_SEEN_STORAGE_KEY);
    if (raw == null) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : null;
  } catch {
    return null;
  }
}

export function writeSeenTtcUpdateIds(storage: SeenStorage | null, ids: readonly string[]) {
  try {
    storage?.setItem(TTC_UPDATES_SEEN_STORAGE_KEY, JSON.stringify(ids.slice(0, MAX_SEEN_IDS)));
  } catch {
    // Storage full or blocked: the dot just stays until storage works again.
  }
}

/** Adds the posts the panel just showed, newest first, to what was already seen. */
export function withShownTtcUpdates(seen: readonly string[], shown: readonly string[]): string[] {
  return [...new Set([...shown, ...seen])].slice(0, MAX_SEEN_IDS);
}

/** The posts in `posts` that `seen` lacks; none without a baseline, since first sight is not news. */
export function newTtcUpdateIds(posts: readonly string[], seen: readonly string[] | null): string[] {
  if (!seen) return [];
  const seenIds = new Set(seen);
  return posts.filter((id) => !seenIds.has(id));
}

export function hasUnseenTtcUpdates(current: readonly string[] | null, seen: readonly string[] | null): boolean {
  return current !== null && newTtcUpdateIds(current, seen).length > 0;
}
