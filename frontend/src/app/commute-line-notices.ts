import type { AccountCommuteLeg, AccountLineNotice } from "./commute-data.ts";
import { formatNoticeStart, formatNoticeWindow } from "./impact-time.ts";
import { possibleImpactLabel } from "./line-advisories.ts";

/** One kind of notice on a direction's GO/UP lines, as the line that opens it and what it counts. */
export type CommuteLineNoticeFold = {
  key: AccountLineNotice["kind"];
  /** "2 Possible Impacts on Lakeshore West". */
  label: string;
  /** Each with only the lines this direction rides. */
  notices: AccountLineNotice[];
};

const KINDS: Array<{ key: AccountLineNotice["kind"]; count: (count: number) => string }> = [
  { key: "possible-impact", count: possibleImpactLabel },
  // Service Notices' own name for them.
  { key: "schedule-announcement", count: (count) => `${count} Schedule ${count === 1 ? "Announcement" : "Announcements"}` },
];

/**
 * What the rider's GO/UP lines have posted that is no alert. Information only: it is never part of a
 * direction's status, its check, its trip time or a push (RegionalCommuteLineNotices).
 */
export function commuteLineNoticeFolds(
  leg: Pick<AccountCommuteLeg, "path">,
  notices: readonly AccountLineNotice[],
  lineName: (lineId: string) => string | undefined,
): CommuteLineNoticeFold[] {
  if (leg.path.status !== "available") return [];
  return KINDS.flatMap(({ key, count }) => {
    const listed = notices.filter((notice) => notice.kind === key)
      .map((notice) => ({ ...notice, lineIds: leg.path.lineIds.filter((lineId) => notice.lineIds.includes(lineId)) }))
      .filter((notice) => notice.lineIds.length > 0);
    if (listed.length === 0) return [];
    const lineIds = [...new Set(listed.flatMap((notice) => notice.lineIds))];
    const place = lineIds.length === 1 ? lineName(lineIds[0]) ?? "Your Line" : "Your Lines";
    return [{ key, label: `${count(listed.length)} on ${place}`, notices: listed }];
  });
}

/** The notice's dates, or when it was posted if it states none. */
export function lineNoticeWhen(
  notice: Pick<AccountLineNotice, "startAt" | "endAt" | "updatedAt">,
  now = new Date(),
): { label: string; text: string } | null {
  if (notice.startAt && notice.endAt) return { label: "Dates", text: formatNoticeWindow(notice.startAt, notice.endAt, { now }) };
  if (notice.startAt) {
    return { label: Date.parse(notice.startAt) > now.getTime() ? "Starts" : "Started", text: formatNoticeStart(notice.startAt, { now }) };
  }
  return notice.updatedAt ? { label: "Posted", text: formatNoticeStart(notice.updatedAt, { now }) } : null;
}
