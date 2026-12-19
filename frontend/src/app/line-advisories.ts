import type { LineStatus } from "./linewatch-data.ts";
import { canonicalNoticeRoute } from "./notice-filters.ts";
import type { SurfaceNoticeDetail, SurfaceNoticeResponse } from "./surface-notice-data.ts";

/** A GO/UP line's Service Notices: what its pill counts and its panel lists under that name. */
export function lineServiceNotices(
  line: Pick<LineStatus, "number">,
  notices: SurfaceNoticeDetail[],
): SurfaceNoticeDetail[] {
  const code = canonicalNoticeRoute(line.number);
  return notices.filter((notice) => notice.routeIds.some((route) => canonicalNoticeRoute(route) === code));
}

export function serviceNoticeLabel(count: number): string {
  return `${count} Service ${count === 1 ? "Notice" : "Notices"}`;
}

/** Service Notices whose effect on trains Metrolinx did not state: "1 Unclear Notice". */
export function unclearNoticeLabel(count: number): string {
  return `${count} Unclear ${count === 1 ? "Notice" : "Notices"}`;
}

/**
 * Service Notices per GO/UP line id, for Current Service. Empty unless the notices are fresh, and on
 * TTC, whose notices are for streetcar and bus routes: route 5 is a bus, not Line 5.
 */
export function lineServiceNoticeCounts(
  networkId: string | undefined,
  lines: Pick<LineStatus, "id" | "number">[],
  response: Pick<SurfaceNoticeResponse, "fresh" | "notices"> | null | undefined,
): Map<string, number> {
  if (networkId !== "regional" || !response?.fresh) return new Map();
  return new Map(lines.map((line) => [line.id, lineServiceNotices(line, response.notices).length]));
}

/**
 * Per GO/UP line id, its Service Notices whose effect on trains Metrolinx did not state (`effectUnstated`).
 * They set no status, but the line is never shown as an all-clear while one is listed: Current Service
 * gives it the yellow "Normal Service" with an Unclear Notice qualifier, and Status counts them.
 */
export function lineUnclearNoticeCounts(
  networkId: string | undefined,
  lines: Pick<LineStatus, "id" | "number">[],
  response: Pick<SurfaceNoticeResponse, "fresh" | "notices"> | null | undefined,
): Map<string, number> {
  if (networkId !== "regional" || !response?.fresh) return new Map();
  return new Map(lines.map((line) => [line.id,
    lineServiceNotices(line, response.notices).filter((notice) => notice.effectUnstated).length]));
}
