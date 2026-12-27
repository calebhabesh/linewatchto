import type { LineSchedule, LineStatus } from "./linewatch-data.ts";

/** A GO/UP line or station the timetable plans no trains for today. The plan, never a disruption. */
export const NO_SCHEDULED_SERVICE = "No Scheduled Service";
/** The same on a weekend, for a line or station the timetable gives no weekend trains at all. */
export const NO_WEEKEND_SERVICE = "No Weekend Service";
export const RUSH_HOUR_ONLY = "Rush Hour Only";

const DAY_MS = 24 * 60 * 60 * 1000;
const serviceDayFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });

/** Days are calendar dates ("2026-12-29"), so they are read and written in UTC and never shift. */
function serviceDay(date: string | null | undefined): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const time = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(time) ? null : time;
}

/** "Next Trains Tomorrow", "Next Trains Tue, Dec 29"; null when the next day is not known. */
export function nextTrainsLabel(from: string | null | undefined, next: string | null | undefined): string | null {
  const start = serviceDay(from);
  const day = serviceDay(next);
  if (day === null) return null;
  return `Next Trains ${start !== null && day - start === DAY_MS ? "Tomorrow" : serviceDayFormat.format(day)}`;
}

export type ScheduleGap = { label: string; next: string | null };

function gapLabel(noWeekendService: boolean | undefined): string {
  return noWeekendService ? NO_WEEKEND_SERVICE : NO_SCHEDULED_SERVICE;
}

/** Set when the line has no trains today. */
export function lineScheduleGap(schedule: LineSchedule | null | undefined): ScheduleGap | null {
  if (!schedule || schedule.runsToday) return null;
  return { label: gapLabel(schedule.noWeekendService), next: nextTrainsLabel(schedule.serviceDate, schedule.nextServiceDate) };
}

/** Set when the line has no trains at this station today: it does not run, or its trains skip the station. */
export function stationScheduleGap(schedule: LineSchedule | null | undefined, stationId: string): ScheduleGap | null {
  const lineGap = lineScheduleGap(schedule);
  if (lineGap || !schedule) return lineGap;
  const skipped = (schedule.stationsWithoutTrains ?? []).find((station) => station.stationId === stationId);
  return skipped
    ? { label: gapLabel(skipped.noWeekendService), next: nextTrainsLabel(schedule.serviceDate, skipped.nextServiceDate) }
    : null;
}

/**
 * Each of the station's lines with no trains there today, by line id. A line with a live train at the
 * station is running, whatever the timetable says (an extra train), so it is left out.
 */
export function stationScheduleGaps(
  lines: readonly LineStatus[],
  stationId: string,
  arrivals: readonly { lineId: string; status: string }[] = [],
): Map<string, ScheduleGap> {
  const live = new Set(arrivals.filter((arrival) => arrival.status === "live").map((arrival) => arrival.lineId));
  return new Map(lines.flatMap((line) => {
    const gap = live.has(line.id) ? null : stationScheduleGap(line.schedule, stationId);
    return gap ? [[line.id, gap] as const] : [];
  }));
}
