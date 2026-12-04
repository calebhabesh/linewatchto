import { plannedAdvisoryEffect } from "./alert-categories.ts";
import type { PlannedClosure } from "./linewatch-data.ts";

/** `moment` values are already laid out (each date and time kept on one line); text values are source labels. */
export type PlannedScheduleRow = { label: string; value: string; moment?: boolean };

/**
 * The "when" of a planned advisory, worded so nobody mistakes one window for the
 * whole advisory.
 *
 * - One window: "Next Closure" with Starts / Regular Service Resumes, led by the
 *   days it covers when it runs across more than one ("Closed: All day, Sat,
 *   Nov 14 – Sun, Nov 15").
 * - A series: the whole series first (Nights, Each Night), then the next or
 *   current window as one self-contained row, then when regular service returns
 *   after the last window.
 *
 * - Service days (GO/UP dates a notice states): the days it covers, then the
 *   day regular service returns when nothing else on the line follows. Never a
 *   time: the window is stored from midnight to midnight, and trains run past
 *   midnight on either side. The one exception is an end time the notice states
 *   ("until 12:00 on Dec. 1"): the last day is named with that time, and service
 *   resumes then (not "regular" service: such notices go on to adjust it).
 *
 * Null when the source gives no exact window (or only GO/UP's posted period,
 * which is not a service window), so callers keep the published labels instead.
 */
export type PlannedScheduleView = {
  heading: string;
  /** Names the current or next window ("Next Closure"), for compact list facts. */
  windowLabel: string;
  rows: PlannedScheduleRow[];
};

type ScheduleInput = Pick<
  PlannedClosure,
  | "serviceEffect"
  | "activeNow"
  | "nightly"
  | "activeWindowStart"
  | "activeWindowEnd"
  | "nextWindowStart"
  | "nextWindowEnd"
  | "windowDates"
  | "windowHours"
  | "windowCount"
  | "lastWindowEnd"
  | "windowPrecision"
>;

const TORONTO_TIME_ZONE = "America/Toronto";
const dateFormat = new Intl.DateTimeFormat("en-US", { timeZone: TORONTO_TIME_ZONE, weekday: "short", month: "short", day: "numeric" });
const timeFormat = new Intl.DateTimeFormat("en-US", { timeZone: TORONTO_TIME_ZONE, hour: "numeric", minute: "2-digit", hour12: true });
const hourMinuteFormat = new Intl.DateTimeFormat("en-US", { timeZone: TORONTO_TIME_ZONE, hour: "numeric", minute: "2-digit", hourCycle: "h23" });
const dayKeyFormat = new Intl.DateTimeFormat("en-CA", { timeZone: TORONTO_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
const NBSP = " ";

function parseTimestamp(timestamp: string | null | undefined): Date | null {
  if (!timestamp) return null;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * True when an exact TTC end timestamp falls in the overnight subway shutdown
 * (2:00 AM – 5:29 AM Toronto time, such as TTC Live Alerts' 3:30 AM cutoff),
 * where the scheduled window ends while trains are still stopped for the night.
 */
export function isOvernightShutdownEnd(timestamp: string | null | undefined): boolean {
  const date = parseTimestamp(timestamp);
  if (!date) return false;
  const parts = hourMinuteFormat.formatToParts(date);
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return false;
  const totalMinutes = hour * 60 + minute;
  return totalMinutes >= 2 * 60 && totalMinutes < 5 * 60 + 30;
}

/** "Mon, Nov 9 · 11:59 PM" in Toronto time, kept on one line. */
export function formatScheduleMoment(timestamp: string | null | undefined): string | null {
  const date = parseTimestamp(timestamp);
  if (!date) return null;
  const day = dateFormat.format(date).replace(/\s+/g, NBSP);
  const time = timeFormat.format(date).replace(/[\s ]+/g, NBSP);
  return `${day}${NBSP}·${NBSP}${time}`;
}

function effectNoun(input: ScheduleInput): string {
  const effect = plannedAdvisoryEffect(input);
  if (effect === "closure") return "Closure";
  if (effect === "limited-service") return "Limited Service";
  return "Window";
}

function isSeries(input: ScheduleInput): boolean {
  // Without a window count (older payloads, GO/UP notices) a nightly flag is the only evidence of a series.
  return typeof input.windowCount === "number" ? input.windowCount > 1 : Boolean(input.nightly);
}

/** "11:59 PM – 3:30 AM the next morning" when the window crosses midnight. */
function hoursValue(hours: string, start: Date | null, end: Date | null): string {
  const crossesMidnight = start && end && dayKeyFormat.format(start) !== dayKeyFormat.format(end);
  if (!crossesMidnight || /^all day/i.test(hours) || !/\s[–—-]\s/.test(hours)) return hours;
  return `${hours} the next morning`;
}

const DATE_RANGE = /^([^;]+?)\s[–—-]\s([^;]+)$/;

/**
 * The service days one continuous window covers, when it covers more than one:
 * "All day, Sat, Nov 14 – Sun, Nov 15".
 */
function spanValue(dates: string | undefined, hours: string | undefined): string | null {
  if (!dates) return null;
  const match = dates.match(DATE_RANGE);
  if (!match || match[1].trim() === match[2].trim()) return null;
  return hours && /^all day/i.test(hours) ? `All day, ${dates}` : `Continuously, ${dates}`;
}

function spanLabel(input: ScheduleInput): string {
  const effect = plannedAdvisoryEffect(input);
  if (effect === "closure") return "Closed";
  if (effect === "limited-service") return "Limited Service";
  return "Dates";
}

/** "Sat, Nov 28" in Toronto, kept on one line. */
export function formatServiceDay(timestamp: string | number | null | undefined): string | null {
  const date = typeof timestamp === "number" ? new Date(timestamp) : parseTimestamp(timestamp);
  if (!date || Number.isNaN(date.getTime())) return null;
  return dateFormat.format(date).replace(/\s+/g, NBSP);
}

/**
 * The last service day of a window stored as midnight to midnight: the day before it ends. Noon
 * before the end lands on that day whatever the daylight-saving shift.
 */
export function lastServiceDay(endExclusive: string | null | undefined): number | null {
  const end = parseTimestamp(endExclusive);
  return end ? end.getTime() - 12 * 60 * 60 * 1000 : null;
}

/**
 * The time a service-day window ends on its last day when the notice states one
 * ("until 12:00 on Dec. 1" → "12:00 PM"); null for a window that ends at midnight.
 */
export function serviceEndTime(endExclusive: string | number | null | undefined): string | null {
  const end = typeof endExclusive === "number" ? new Date(endExclusive) : parseTimestamp(endExclusive);
  if (!end || Number.isNaN(end.getTime())) return null;
  const time = timeFormat.format(end).replace(/[\s ]+/g, NBSP);
  return time === `12:00${NBSP}AM` ? null : time;
}

/** "Sat, Nov 28 – Sun, Nov 29" (or one day) for a service-day window. */
export function serviceDayRange(input: Pick<ScheduleInput, "windowDates">, start: string | null | undefined, end: string | null | undefined): string | null {
  const dates = input.windowDates?.trim();
  if (dates) return dates;
  const first = formatServiceDay(start);
  const last = formatServiceDay(lastServiceDay(end));
  if (!first) return null;
  return !last || last === first ? first : `${first} – ${last}`;
}

function serviceDaySchedule(input: ScheduleInput): PlannedScheduleView | null {
  const current = Boolean(input.activeNow);
  const start = current ? input.activeWindowStart : input.nextWindowStart;
  const end = current ? input.activeWindowEnd : input.nextWindowEnd;
  const days = serviceDayRange(input, start, end);
  if (!days) return null;
  const windowLabel = `${current ? "Current" : "Next"} ${effectNoun(input)}`;
  const endTime = serviceEndTime(end);
  const resumesTimed = Boolean(serviceEndTime(input.lastWindowEnd));
  const resumes = !plannedAdvisoryEffect(input) ? null
    : resumesTimed ? formatScheduleMoment(input.lastWindowEnd) : formatServiceDay(input.lastWindowEnd);
  return {
    heading: windowLabel,
    windowLabel,
    rows: [
      { label: spanLabel(input), value: endTime ? `${days}, until ${endTime}` : `All day, ${days}` },
      ...(resumes ? [{ label: resumesTimed ? "Service Resumes" : "Regular Service Resumes", value: resumes, moment: true }] : []),
    ],
  };
}

export function plannedAdvisorySchedule(input: ScheduleInput): PlannedScheduleView | null {
  if (input.windowPrecision === "source-period") return null;
  if (input.windowPrecision === "service-days") return serviceDaySchedule(input);
  const current = Boolean(input.activeNow);
  const endRaw = current ? input.activeWindowEnd : input.nextWindowEnd;
  const startDate = parseTimestamp(current ? input.activeWindowStart : input.nextWindowStart);
  const endDate = parseTimestamp(endRaw);
  const start = formatScheduleMoment(current ? input.activeWindowStart : input.nextWindowStart);
  if (!start) return null;
  const end = formatScheduleMoment(endRaw);
  const noun = effectNoun(input);
  const windowLabel = `${current ? "Current" : "Next"} ${noun}`;
  // Only an established closure or limited service ending during operating hours may promise regular service afterwards.
  const knownEffect = Boolean(plannedAdvisoryEffect(input));
  const returnLabel = !knownEffect
    ? "Ends"
    : isOvernightShutdownEnd(endRaw)
      ? "Window Ends"
      : "Regular Service Resumes";
  const dates = input.windowDates?.trim();

  if (!isSeries(input) || !dates) {
    const span = spanValue(dates, input.windowHours?.trim());
    return {
      heading: windowLabel,
      windowLabel,
      rows: [
        ...(span ? [{ label: spanLabel(input), value: span }] : []),
        { label: current ? "Started" : "Starts", value: start, moment: true },
        ...(end ? [{ label: returnLabel, value: end, moment: true }] : []),
      ],
    };
  }

  const nightly = Boolean(input.nightly);
  const hours = input.windowHours?.trim();
  const finalReturn = formatScheduleMoment(input.lastWindowEnd);
  const seriesReturnLabel = knownEffect && !isOvernightShutdownEnd(input.lastWindowEnd)
    ? "Regular Service Resumes"
    : "Final Window Ends";
  return {
    heading: knownEffect ? `${noun} Schedule` : "Advisory Schedule",
    windowLabel,
    rows: [
      { label: nightly ? "Nights" : "Dates", value: dates },
      ...(hours ? [{ label: nightly ? "Each Night" : "Each Day", value: hoursValue(hours, startDate, endDate) }] : []),
      { label: windowLabel, value: end ? `${start} – ${end}` : `From ${start}`, moment: true },
      ...(finalReturn ? [{ label: seriesReturnLabel, value: finalReturn, moment: true }] : []),
    ],
  };
}
