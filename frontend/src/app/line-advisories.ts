import type { LineAdvisory, LineStatus } from "./linewatch-data.ts";
import type { SurfaceNoticeDetail } from "./surface-notice-data.ts";

/**
 * A GO/UP line's advisories (`LineStatus.advisories`): Metrolinx notices whose timing, scope or effect
 * is not verified, so they claim no impact. The line's pill, legend and status chip count them as
 * "Unverified Notices", and the line's panel lists exactly those under the same name.
 */
export const UNVERIFIED_NOTICE_CAUSE = "Timing or scope unverified";

export function lineAdvisoryCount(line: Pick<LineStatus, "advisories"> | null | undefined): number {
  return line?.advisories?.length ?? 0;
}

export function unverifiedNoticeLabel(count: number): string {
  return `${count} Unverified ${count === 1 ? "Notice" : "Notices"}`;
}

/** The line's advisories as notice cards, for its panel's Unverified Notices list. */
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
    cause: UNVERIFIED_NOTICE_CAUSE,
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
 * for a notice's unverified clauses is titled "Advisory — " and the notice's title. The panel lists the
 * advisory once, under Unverified Notices.
 */
export function repeatsLineAdvisory(notice: SurfaceNoticeDetail, advisories: LineAdvisory[] | undefined): boolean {
  return (advisories ?? []).some((advisory) => notice.title === `Advisory — ${advisory.title}`);
}
