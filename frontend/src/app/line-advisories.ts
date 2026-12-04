import type { LineAdvisory, LineStatus } from "./linewatch-data.ts";
import { canonicalNoticeRoute } from "./notice-filters.ts";
import type { SurfaceNoticeDetail, SurfaceNoticeResponse } from "./surface-notice-data.ts";

/**
 * A GO/UP line's advisories (`LineStatus.advisories`): Metrolinx notices of a closure, delay or
 * recovery whose stations or dates LineWatch could not read from the text, so they claim no impact
 * (no status, map overlay, commute impact or push). The line's pill, legend and status chip count
 * them as "Possible Impacts", and the line's panel lists exactly those under the same name.
 */
export const POSSIBLE_IMPACT_CAUSE = "Where or when unclear";

export function lineAdvisoryCount(line: Pick<LineStatus, "advisories"> | null | undefined): number {
  return line?.advisories?.length ?? 0;
}

export function possibleImpactLabel(count: number): string {
  return `${count} Possible ${count === 1 ? "Impact" : "Impacts"}`;
}

/** The line's advisories as notice cards, for its panel's Possible Impacts list. */
export function lineAdvisoryNotices(line: Pick<LineStatus, "number" | "advisories">): SurfaceNoticeDetail[] {
  return (line.advisories ?? []).map((advisory) => ({
    id: advisory.id,
    category: "notice",
    routeType: "GO / UP",
    routeIds: [line.number],
    title: advisory.title,
    description: advisory.description,
    location: "",
    stopIds: [],
    stops: [],
    direction: null,
    cause: POSSIBLE_IMPACT_CAUSE,
    startAt: advisory.startAt ?? null,
    endAt: advisory.endAt ?? null,
    updatedAt: advisory.updatedAt ?? "",
    url: null,
    source: "Metrolinx GO service notices",
    scheduleAnnouncement: false,
    alertClass: null,
  }));
}

/**
 * Whether a Service Notices card repeats one of the line's advisories: the card the notice list makes
 * for a notice's unclear clauses is titled "Advisory — " and the notice's title. The panel lists the
 * advisory once, under Possible Impacts.
 */
export function repeatsLineAdvisory(notice: SurfaceNoticeDetail, advisories: LineAdvisory[] | undefined): boolean {
  return (advisories ?? []).some((advisory) => notice.title === `Advisory — ${advisory.title}`);
}

/** A GO/UP line's Service Notices: what its pill counts and its panel lists under that name. */
export function lineServiceNotices(
  line: Pick<LineStatus, "number" | "advisories">,
  notices: SurfaceNoticeDetail[],
): SurfaceNoticeDetail[] {
  const code = canonicalNoticeRoute(line.number);
  return notices.filter((notice) => notice.routeIds.some((route) => canonicalNoticeRoute(route) === code)
    && !repeatsLineAdvisory(notice, line.advisories));
}

export function serviceNoticeLabel(count: number): string {
  return `${count} Service ${count === 1 ? "Notice" : "Notices"}`;
}

/**
 * Service Notices per GO/UP line id, for Current Service. Empty unless the notices are fresh, and on
 * TTC, whose notices are for streetcar and bus routes: route 5 is a bus, not Line 5.
 */
export function lineServiceNoticeCounts(
  networkId: string | undefined,
  lines: Pick<LineStatus, "id" | "number" | "advisories">[],
  response: Pick<SurfaceNoticeResponse, "fresh" | "notices"> | null | undefined,
): Map<string, number> {
  if (networkId !== "regional" || !response?.fresh) return new Map();
  return new Map(lines.map((line) => [line.id, lineServiceNotices(line, response.notices).length]));
}
