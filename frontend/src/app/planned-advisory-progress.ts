import { plannedAdvisoryEffect } from "./alert-categories.ts";
import type { AlertHistoryClosure, AlertHistoryIncident } from "./alert-history-data.ts";
import { formatAlertHistoryDuration } from "./alert-history-time.ts";
import type { PlannedClosure, PlannedScheduledWindow } from "./linewatch-data.ts";
import { formatScheduleMoment, formatServiceDay, serviceEndTime } from "./planned-advisory-schedule.ts";

export type PlannedProgressTone = "closure" | "limited-service" | "planned" | "overdue" | "ended";

export type PlannedProgressStepState =
  | "completed"
  | "ended-early"
  | "past"
  | "active"
  | "overdue"
  | "next"
  | "upcoming";

export type PlannedProgressStep = {
  key: string;
  /** Compact slot label, e.g. "Mon" or "Nov 30". */
  shortLabel: string;
  /** Accessible and tooltip description of the step's state. */
  detailLabel: string;
  state: PlannedProgressStepState;
  serviceEffect?: string | null;
};

export type PlannedProgressActiveBar = {
  /** 0..100 fill percentage; clamped to 100 when overdue. */
  percent: number;
  overdue: boolean;
  statusText: string;
  startLabel: string;
  endLabel: string;
};

export type PlannedProgressView = {
  /**
   * - `stepper`: discrete windows/nights/service days (multi-window series or GO/UP service days).
   * - `bar`: active single exact-time window with continuous elapsed progress.
   * - `summary`: concise schedule or completion note (upcoming single window or ended advisory in Alert History).
   */
  kind: "stepper" | "bar" | "summary";
  tone: PlannedProgressTone;
  headline: string;
  sublabel?: string | null;
  footer?: string | null;
  steps?: PlannedProgressStep[];
  /** Edge date labels when a stepper has many steps and hides per-step captions. */
  rangeBounds?: { start: string; end: string } | null;
  activeBar?: PlannedProgressActiveBar | null;
  ariaLabel: string;
  /** True when rendered progress depends on current clock minutes. */
  liveClock: boolean;
};

export type PlannedProgressInput = {
  windowPrecision?: "exact" | "service-days" | "source-period" | string | null;
  nightly?: boolean;
  serviceEffect?: string | null;
  windowDates?: string | null;
  windowHours?: string | null;
  lastWindowEnd?: string | null;
  windows?: PlannedScheduledWindow[] | null;
  listed: boolean;
  inEffect: boolean;
  clearedAt?: string | null;
  closures?: AlertHistoryClosure[] | null;
  offline?: boolean;
  surface: "card" | "history";
};

const TORONTO_TIME_ZONE = "America/Toronto";
const NBSP = "\u00A0";
const MAX_SERVICE_DAYS = 60;
const START_SKEW_MS = 30 * 60 * 1000;

const dayKeyFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: TORONTO_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const weekdayShortFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TORONTO_TIME_ZONE,
  weekday: "short",
});
const monthDayFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TORONTO_TIME_ZONE,
  month: "short",
  day: "numeric",
});
const timeFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TORONTO_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function parseMs(timestamp: string | null | undefined): number | null {
  if (!timestamp) return null;
  const ms = Date.parse(timestamp);
  return Number.isFinite(ms) ? ms : null;
}

function torontoDayKey(ms: number): string {
  return dayKeyFormat.format(ms);
}

function formatClock(ms: number): string {
  return timeFormat.format(ms).replace(/[\s\u202F]+/g, NBSP);
}

function formatMonthDay(ms: number): string {
  return monthDayFormat.format(ms).replace(/\s+/g, NBSP);
}

function formatWeekday(ms: number): string {
  return weekdayShortFormat.format(ms);
}

function utcNoonForDayKey(dayKey: string): number {
  const [year, month, day] = dayKey.split("-").map(Number);
  return Date.UTC(year, month - 1, day, 12, 0, 0);
}

function enumerateDayKeys(firstKey: string, lastKey: string): string[] {
  if (lastKey < firstKey) return [firstKey];
  const [fy, fm, fd] = firstKey.split("-").map(Number);
  const keys: string[] = [];
  for (let offset = 0; offset < MAX_SERVICE_DAYS; offset++) {
    const noon = Date.UTC(fy, fm - 1, fd + offset, 12, 0, 0);
    const key = torontoDayKey(noon);
    keys.push(key);
    if (key >= lastKey) break;
  }
  return keys;
}

function formatRemainingDuration(remainingMs: number): string {
  const totalMinutes = Math.max(1, Math.round(remainingMs / 60_000));
  if (totalMinutes < 60) {
    return `${totalMinutes} min Left`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours < 24) {
    return minutes > 0 ? `${hours} hr ${minutes} min Left` : `${hours} hr Left`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  if (days >= 2) {
    return remHours > 0 ? `${days} Days ${remHours} hr Left` : `${days} Days Left`;
  }
  return remHours > 0 ? `1 Day ${remHours} hr Left` : "1 Day Left";
}

function asServiceEffect(value: string | null | undefined): "suspension" | "delay" | "limited-service" | null {
  if (value === "suspension" || value === "delay" || value === "limited-service") return value;
  return null;
}

function activeToneForEffect(serviceEffect: string | null | undefined): PlannedProgressTone {
  const effect = plannedAdvisoryEffect({ serviceEffect: asServiceEffect(serviceEffect) });
  if (effect === "limited-service") return "limited-service";
  if (effect === "closure") return "closure";
  return "planned";
}

function effectDisplayNoun(serviceEffect: string | null | undefined): string {
  const effect = plannedAdvisoryEffect({ serviceEffect: asServiceEffect(serviceEffect) });
  if (effect === "limited-service") return "Limited Service";
  if (effect === "closure") return "Closure";
  return "Window";
}

function unitNouns(nightly: boolean, serviceDays: boolean, windows?: ParsedWindow[]): { singular: string; plural: string } {
  if (serviceDays) return { singular: "Day", plural: "Days" };
  if (nightly) return { singular: "Night", plural: "Nights" };
  if (windows && windows.length > 0 && windows.every((w) => torontoDayKey(w.startMs) === torontoDayKey(w.endMs - 1))) {
    return { singular: "Day", plural: "Days" };
  }
  return { singular: "Window", plural: "Windows" };
}

function resumptionFooter(
  lastWindowEnd: string | null | undefined,
  serviceEffect: string | null | undefined,
  serviceDays: boolean,
): string | null {
  if (!lastWindowEnd) return null;
  const knownEffect = Boolean(plannedAdvisoryEffect({ serviceEffect: asServiceEffect(serviceEffect) }));
  if (serviceDays) {
    const timed = Boolean(serviceEndTime(lastWindowEnd));
    if (!knownEffect) return null;
    if (timed) {
      const moment = formatScheduleMoment(lastWindowEnd);
      return moment ? `Service Resumes ${moment}` : null;
    }
    const day = formatServiceDay(lastWindowEnd);
    return day ? `Regular Service Resumes ${day}` : null;
  }
  const moment = formatScheduleMoment(lastWindowEnd);
  if (!moment) return null;
  return knownEffect ? `Regular Service Resumes ${moment}` : `Last Window Ends ${moment}`;
}

type ParsedWindow = {
  raw: PlannedScheduledWindow;
  startMs: number;
  endMs: number;
  dateOnly: boolean;
  endedEarly: boolean;
  serviceEffect: string | null;
  startDayKey: string;
};

function parseWindows(windows: PlannedScheduledWindow[] | null | undefined): ParsedWindow[] {
  if (!windows || windows.length === 0) return [];
  const parsed: ParsedWindow[] = [];
  for (const raw of windows) {
    const startMs = parseMs(raw.startsAt);
    const endMs = parseMs(raw.endsAt);
    if (startMs === null || endMs === null || endMs <= startMs) continue;
    parsed.push({
      raw,
      startMs,
      endMs,
      dateOnly: Boolean(raw.dateOnly),
      endedEarly: Boolean(raw.endedEarly),
      serviceEffect: raw.serviceEffect ?? null,
      startDayKey: torontoDayKey(startMs),
    });
  }
  parsed.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  return parsed;
}

/**
 * Matches a scheduled window to a recorded Alert History closure.
 * Overnight alerts may start slightly before or after midnight relative to their scheduled date.
 */
function findMatchingClosure(
  window: ParsedWindow,
  closures: AlertHistoryClosure[] | null | undefined,
): AlertHistoryClosure | null {
  if (!closures || closures.length === 0) return null;
  for (const closure of closures) {
    const cStart = parseMs(closure.startedAt);
    if (cStart === null) continue;
    if (window.dateOnly) {
      const cDay = torontoDayKey(cStart);
      if (cDay === window.startDayKey) return closure;
      // An overnight 11:59 PM closure that actually posted at 12:05 AM belongs to the prior night.
      const shiftedDay = torontoDayKey(cStart - 3 * 60 * 60 * 1000);
      if (shiftedDay === window.startDayKey) return closure;
      continue;
    }
    const cEnd = parseMs(closure.endedAt) ?? cStart;
    if (cStart <= window.endMs && cEnd >= window.startMs - 2 * 60 * 60 * 1000) {
      return closure;
    }
  }
  return null;
}

function chooseStepLabels(timestamps: number[]): string[] {
  const weekdays = timestamps.map((ms) => formatWeekday(ms));
  const uniqueWeekdays = new Set(weekdays);
  if (timestamps.length <= 7 && uniqueWeekdays.size === timestamps.length) {
    return weekdays;
  }
  return timestamps.map((ms) => formatMonthDay(ms));
}

function nextTimingSublabel(
  nextStartMs: number,
  nowMs: number,
  nightly: boolean,
  isFinal: boolean,
  unitSingular: string,
): string {
  const todayKey = torontoDayKey(nowMs);
  const nextKey = torontoDayKey(nextStartMs);
  const clock = formatClock(nextStartMs);
  const prefix = isFinal ? `Final ${unitSingular}` : "Next";
  if (nextKey === todayKey) {
    const hour = Number(
      new Intl.DateTimeFormat("en-US", {
        timeZone: TORONTO_TIME_ZONE,
        hour: "numeric",
        hourCycle: "h23",
      }).format(nextStartMs),
    );
    const when = nightly || hour >= 17 ? "Tonight" : "Today";
    return `${prefix} ${when} · ${clock}`;
  }
  const tomorrowKey = torontoDayKey(utcNoonForDayKey(todayKey) + 24 * 60 * 60 * 1000);
  if (nextKey === tomorrowKey) {
    return `${prefix} Tomorrow · ${clock}`;
  }
  return `${prefix}: ${formatServiceDay(nextStartMs) ?? formatMonthDay(nextStartMs)} · ${clock}`;
}

function buildActiveExactBar(
  window: ParsedWindow,
  nowMs: number,
  isFinalWindow: boolean,
  lastWindowEnd: string | null | undefined,
  serviceEffect: string | null | undefined,
  compactClockOnly: boolean,
): PlannedProgressActiveBar {
  const total = Math.max(1, window.endMs - window.startMs);
  const elapsed = nowMs - window.startMs;
  const overdue = nowMs >= window.endMs;
  const percent = overdue ? 100 : Math.max(0, Math.min(100, Math.round((elapsed / total) * 100)));
  const statusText = overdue
    ? "Past Scheduled End · Still Active"
    : formatRemainingDuration(window.endMs - nowMs);
  const knownEffect = Boolean(plannedAdvisoryEffect({ serviceEffect: asServiceEffect(serviceEffect) }));
  const sameDay = torontoDayKey(window.startMs) === torontoDayKey(window.endMs);
  const startMoment = compactClockOnly
    ? formatClock(window.startMs)
    : formatScheduleMoment(window.raw.startsAt) ?? formatClock(window.startMs);
  const endMoment = compactClockOnly && sameDay
    ? formatClock(window.endMs)
    : compactClockOnly
      ? `${formatClock(window.endMs)}`
      : formatScheduleMoment(window.raw.endsAt) ?? formatClock(window.endMs);
  const isResumption = isFinalWindow && Boolean(lastWindowEnd) && knownEffect;
  const startLabel = compactClockOnly ? `Started ${startMoment}` : `Started ${startMoment}`;
  const endLabel = isResumption
    ? `Regular Service Resumes ${endMoment}`
    : `Scheduled End ${endMoment}`;
  return { percent, overdue, statusText, startLabel, endLabel };
}

function computeServiceDayProgress(
  input: PlannedProgressInput,
  window: ParsedWindow,
  nowMs: number,
): PlannedProgressView | null {
  const firstKey = torontoDayKey(window.startMs);
  const lastKey = torontoDayKey(window.endMs - 1);
  const dayKeys = enumerateDayKeys(firstKey, lastKey);
  const totalDays = dayKeys.length;
  const endTimeText = serviceEndTime(window.raw.endsAt);
  const dayNoons = dayKeys.map(utcNoonForDayKey);
  const labels = chooseStepLabels(dayNoons);
  const todayKey = torontoDayKey(nowMs);
  const footer = resumptionFooter(input.lastWindowEnd, input.serviceEffect, true);
  const rangeBounds = totalDays > 7
    ? { start: formatMonthDay(dayNoons[0]), end: formatMonthDay(dayNoons[totalDays - 1]) }
    : null;

  // Completed GO/UP planned closure in Alert History: compact summary, no 100% bar.
  if (!input.listed) {
    if (input.surface !== "history") return null;
    const datesText = input.windowDates?.trim()
      || (totalDays === 1
        ? formatServiceDay(dayNoons[0]) ?? firstKey
        : `${formatServiceDay(dayNoons[0]) ?? firstKey} – ${formatServiceDay(dayNoons[totalDays - 1]) ?? lastKey}`);
    const unit = totalDays === 1 ? "Service Day" : "Service Days";
    return {
      kind: "summary",
      tone: "ended",
      headline: `${totalDays} ${unit}`,
      sublabel: endTimeText ? `${datesText} · Until ${endTimeText}` : datesText,
      footer: null,
      ariaLabel: `Scheduled for ${totalDays} ${unit.toLowerCase()}, ${datesText}.`,
      liveClock: false,
    };
  }

  // Upcoming (before first service day).
  if (!input.inEffect && todayKey < firstKey) {
    if (input.surface === "card") return null;
    const firstDayText = formatServiceDay(dayNoons[0]) ?? firstKey;
    if (totalDays === 1) {
      return {
        kind: "summary",
        tone: "planned",
        headline: `Starts ${firstDayText}`,
        sublabel: endTimeText ? `Until ${endTimeText}` : "All Day",
        footer,
        ariaLabel: `Upcoming planned advisory starting ${firstDayText}.`,
        liveClock: false,
      };
    }
    const steps: PlannedProgressStep[] = dayKeys.map((key, index) => ({
      key,
      shortLabel: labels[index],
      detailLabel: `${formatServiceDay(dayNoons[index]) ?? key} · ${index === 0 ? "Starts First" : "Scheduled"}`,
      state: index === 0 ? "next" : "upcoming",
      serviceEffect: input.serviceEffect ?? null,
    }));
    return {
      kind: "stepper",
      tone: "planned",
      headline: `Upcoming · ${totalDays} Service Days`,
      sublabel: `Starts ${firstDayText}`,
      footer,
      steps,
      rangeBounds,
      ariaLabel: `Upcoming ${totalDays}-day planned advisory starting ${firstDayText}.`,
      liveClock: false,
    };
  }

  // Overrunning past last service day (or past an explicit stated end time on the last day) while still active.
  const pastTimedEnd = Boolean(endTimeText) && nowMs >= window.endMs;
  if (input.inEffect && (todayKey > lastKey || pastTimedEnd)) {
    const steps: PlannedProgressStep[] = dayKeys.map((key, index) => ({
      key,
      shortLabel: labels[index],
      detailLabel: `${formatServiceDay(dayNoons[index]) ?? key} · ${index === totalDays - 1 ? "Past Scheduled End · Still Active" : "Completed"}`,
      state: index === totalDays - 1 ? "overdue" : "completed",
      serviceEffect: input.serviceEffect ?? null,
    }));
    return {
      kind: "stepper",
      tone: "overdue",
      headline: pastTimedEnd ? "Past Scheduled End · Still Active" : "Past Scheduled Dates · Still Active",
      sublabel: pastTimedEnd && endTimeText
        ? `Scheduled Until ${endTimeText}`
        : totalDays === 1
          ? "Day 1 of 1"
          : `After Day ${totalDays} of ${totalDays}`,
      footer: null,
      steps,
      rangeBounds,
      ariaLabel: "Closure is still active past its scheduled end.",
      liveClock: Boolean(endTimeText),
    };
  }

  // Active inside the service-day window (or between/active on one of the days).
  const activeIndex = Math.max(0, Math.min(totalDays - 1, dayKeys.findIndex((key) => key >= todayKey)));
  const isFinalDay = activeIndex === totalDays - 1;
  const remainingDays = totalDays - activeIndex - 1;
  const steps: PlannedProgressStep[] = dayKeys.map((key, index) => {
    const dayLabel = formatServiceDay(dayNoons[index]) ?? key;
    if (index < activeIndex) {
      return {
        key,
        shortLabel: labels[index],
        detailLabel: `${dayLabel} · Completed`,
        state: "completed",
        serviceEffect: input.serviceEffect ?? null,
      };
    }
    if (index === activeIndex) {
      return {
        key,
        shortLabel: labels[index],
        detailLabel: `${dayLabel} · ${input.inEffect ? "In Effect" : "Scheduled Today"}${isFinalDay && endTimeText ? ` (Until ${endTimeText})` : ""}`,
        state: input.inEffect ? "active" : "next",
        serviceEffect: input.serviceEffect ?? null,
      };
    }
    return {
      key,
      shortLabel: labels[index],
      detailLabel: `${dayLabel} · Upcoming`,
      state: "upcoming",
      serviceEffect: input.serviceEffect ?? null,
    };
  });

  const activeDayLabel = formatServiceDay(dayNoons[activeIndex]) ?? dayKeys[activeIndex];
  const tone = input.inEffect ? activeToneForEffect(input.serviceEffect) : "planned";
  const headline = totalDays === 1
    ? `Day 1 of 1 · ${input.inEffect ? "In Effect" : "Today"}`
    : isFinalDay
      ? `Day ${totalDays} of ${totalDays} · Final Day`
      : `Day ${activeIndex + 1} of ${totalDays} · ${input.inEffect ? "In Effect" : "Today"}`;
  const sublabel = isFinalDay && endTimeText
    ? `${activeDayLabel} · Until ${endTimeText}`
    : remainingDays > 0
      ? `${activeDayLabel} · ${remainingDays} ${remainingDays === 1 ? "Day" : "Days"} Left`
      : `${activeDayLabel} · All Day`;

  return {
    kind: "stepper",
    tone,
    headline,
    sublabel,
    footer,
    steps,
    rangeBounds,
    ariaLabel: `${headline}. ${sublabel}.${footer ? ` ${footer}.` : ""}`,
    liveClock: false,
  };
}

function computeSingleExactProgress(
  input: PlannedProgressInput,
  window: ParsedWindow,
  nowMs: number,
): PlannedProgressView | null {
  const effectiveServiceEffect = window.serviceEffect ?? input.serviceEffect ?? null;
  const noun = effectDisplayNoun(effectiveServiceEffect);
  const footer = resumptionFooter(input.lastWindowEnd, effectiveServiceEffect, false);

  // Ended single-window advisory in Alert History.
  if (!input.listed) {
    if (input.surface !== "history") return null;
    if (window.endedEarly) {
      return {
        kind: "summary",
        tone: "ended",
        headline: "Ended Early",
        sublabel: input.windowDates?.trim() ?? formatScheduleMoment(window.raw.startsAt),
        footer: null,
        ariaLabel: `Planned ${noun.toLowerCase()} ended early.`,
        liveClock: false,
      };
    }
    const startText = formatScheduleMoment(window.raw.startsAt);
    const endText = formatScheduleMoment(window.raw.endsAt);
    if (!startText) return null;
    return {
      kind: "summary",
      tone: "ended",
      headline: "Scheduled Window",
      sublabel: endText ? `${startText} – ${endText}` : startText,
      footer: null,
      ariaLabel: `Scheduled window was ${startText}${endText ? ` to ${endText}` : ""}.`,
      liveClock: false,
    };
  }

  // Upcoming single-window advisory.
  if (!input.inEffect && nowMs < window.startMs) {
    if (input.surface === "card") return null;
    const startText = formatScheduleMoment(window.raw.startsAt);
    if (!startText) return null;
    return {
      kind: "summary",
      tone: "planned",
      headline: `Starts ${startText}`,
      sublabel: input.windowDates?.trim() && input.windowDates.includes("–")
        ? input.windowDates.trim()
        : null,
      footer,
      ariaLabel: `Upcoming planned ${noun.toLowerCase()} starting ${startText}.`,
      liveClock: false,
    };
  }

  // Active single-window advisory (continuous bar).
  if (input.inEffect) {
    const activeBar = buildActiveExactBar(
      window,
      nowMs,
      true,
      input.lastWindowEnd,
      effectiveServiceEffect,
      false,
    );
    const tone = activeBar.overdue ? "overdue" : activeToneForEffect(effectiveServiceEffect);
    const headline = activeBar.overdue
      ? `${noun} Past Scheduled End`
      : `${noun} In Progress`;
    return {
      kind: "bar",
      tone,
      headline,
      sublabel: activeBar.overdue ? "Still Active" : `${activeBar.percent}% · ${activeBar.statusText}`,
      footer: null,
      activeBar,
      ariaLabel: activeBar.overdue
        ? `${noun} is still active past its scheduled end.`
        : `${noun} in progress, ${activeBar.percent}% elapsed, ${activeBar.statusText}.`,
      liveClock: true,
    };
  }

  // Not in effect, window started or passed (e.g. overnight alert cleared early before scheduled end).
  if (input.surface === "history") {
    const matching = findMatchingClosure(window, input.closures);
    if (matching?.endedAt || window.endedEarly || nowMs >= window.endMs) {
      return {
        kind: "summary",
        tone: "ended",
        headline: window.endedEarly ? "Ended Early" : `${noun} Ended`,
        sublabel: matching?.durationMinutes != null
          ? formatAlertHistoryDuration(matching.durationMinutes)
          : input.windowDates?.trim() ?? null,
        footer: null,
        ariaLabel: `${noun} ended.`,
        liveClock: false,
      };
    }
  }
  return null;
}

function computeSeriesProgress(
  input: PlannedProgressInput,
  windows: ParsedWindow[],
  nowMs: number,
): PlannedProgressView | null {
  const total = windows.length;
  const units = unitNouns(Boolean(input.nightly), false, windows);
  const labels = chooseStepLabels(windows.map((w) => w.startMs));
  const todayKey = torontoDayKey(nowMs);
  const clearedMs = parseMs(input.clearedAt);
  const rangeBounds = total > 7
    ? { start: formatMonthDay(windows[0].startMs), end: formatMonthDay(windows[total - 1].startMs) }
    : null;

  // Classify each window into its honest step state.
  let activeIndex = -1;
  if (input.listed && input.inEffect) {
    activeIndex = windows.findIndex(
      (w) => !w.dateOnly && !w.endedEarly && nowMs >= w.startMs && nowMs < w.endMs,
    );
    if (activeIndex < 0) {
      // Check for an overrunning window: the latest exact window that already started without a recorded end.
      for (let i = total - 1; i >= 0; i--) {
        const w = windows[i];
        if (!w.dateOnly && !w.endedEarly && nowMs >= w.startMs) {
          const matching = findMatchingClosure(w, input.closures);
          if (!matching?.endedAt) {
            activeIndex = i;
            break;
          }
        }
      }
    }
  }

  let nextIndex = -1;
  if (input.listed && activeIndex < 0) {
    nextIndex = windows.findIndex((w) => {
      if (w.endedEarly) return false;
      const matching = findMatchingClosure(w, input.closures);
      if (matching?.endedAt) return false;
      if (w.dateOnly) return w.startDayKey >= todayKey;
      if (nowMs < w.startMs) return true;
      return !input.inEffect && nowMs < w.endMs && nowMs - w.startMs < START_SKEW_MS;
    });
  }

  const steps: PlannedProgressStep[] = windows.map((w, index) => {
    const dayLabel = formatServiceDay(w.startMs) ?? w.startDayKey;
    const matching = findMatchingClosure(w, input.closures);
    let state: PlannedProgressStepState;
    let detailStatus: string;

    if (w.endedEarly) {
      state = "ended-early";
      detailStatus = "Ended Early";
    } else if (index === activeIndex) {
      const overdue = nowMs >= w.endMs;
      state = overdue ? "overdue" : "active";
      detailStatus = overdue
        ? "Past Scheduled End · Still Active"
        : `In Effect (${formatClock(w.startMs)} – ${formatClock(w.endMs)})`;
    } else if (!input.listed) {
      if (matching?.endedAt) {
        state = "completed";
        detailStatus = matching.durationMinutes != null
          ? `Completed (${formatAlertHistoryDuration(matching.durationMinutes)})`
          : "Completed";
      } else if (clearedMs !== null ? w.startMs < clearedMs : w.endMs <= nowMs) {
        state = "past";
        detailStatus = `Past Scheduled ${units.singular}`;
      } else {
        state = "upcoming";
        detailStatus = "Did Not Run";
      }
    } else if (matching?.endedAt) {
      state = "completed";
      detailStatus = matching.durationMinutes != null
        ? `Completed (${formatAlertHistoryDuration(matching.durationMinutes)})`
        : "Completed";
    } else if (index === nextIndex) {
      state = "next";
      detailStatus = w.dateOnly ? "Next Scheduled" : `Next (${formatClock(w.startMs)} – ${formatClock(w.endMs)})`;
    } else if (w.dateOnly ? w.startDayKey < todayKey : w.endMs <= nowMs) {
      state = input.surface === "history" && input.closures !== undefined ? "past" : "completed";
      detailStatus = state === "past" ? `Past Scheduled ${units.singular}` : "Completed";
    } else if (!w.dateOnly && nowMs >= w.startMs && nowMs < w.endMs) {
      // Clock is inside window but feed reports it inactive (e.g., alert cleared overnight before 6 AM).
      state = "past";
      detailStatus = `Not Active (${formatClock(w.startMs)} – ${formatClock(w.endMs)})`;
    } else {
      state = "upcoming";
      detailStatus = w.dateOnly ? "Scheduled" : `Scheduled (${formatClock(w.startMs)} – ${formatClock(w.endMs)})`;
    }

    return {
      key: `${w.startDayKey}-${index}`,
      shortLabel: labels[index],
      detailLabel: `${dayLabel} · ${detailStatus}`,
      state,
      serviceEffect: w.serviceEffect ?? input.serviceEffect ?? null,
    };
  });

  const endedEarlyCount = steps.filter((s) => s.state === "ended-early").length;
  const doneCount = steps.filter((s) => s.state === "completed" || s.state === "ended-early" || s.state === "past").length;
  const recordedCount = (input.closures ?? []).filter((c) => c.endedAt != null).length;

  // Completed series in Alert History: compact summary, no noisy full bar.
  if (!input.listed) {
    if (input.surface !== "history") return null;
    const headline = endedEarlyCount > 0
      ? `Ended Early · ${doneCount} of ${total} ${units.plural}`
      : recordedCount > 0 && recordedCount < total
        ? `${recordedCount} of ${total} ${units.plural} Recorded`
        : `${doneCount} of ${total} ${units.plural}`;
    return {
      kind: "summary",
      tone: "ended",
      headline,
      sublabel: input.windowDates?.trim() ?? null,
      footer: null,
      ariaLabel: `${headline}.`,
      liveClock: false,
    };
  }

  const footerBase = resumptionFooter(input.lastWindowEnd, input.serviceEffect, false);
  const earlyNote = endedEarlyCount > 0
    ? `${endedEarlyCount} ${endedEarlyCount === 1 ? units.singular : units.plural} Ended Early`
    : null;

  // 1. Active night/window inside the series.
  if (activeIndex >= 0) {
    const activeWindow = windows[activeIndex];
    const windowEffect = activeWindow.serviceEffect ?? input.serviceEffect ?? null;
    const isFinal = activeIndex === total - 1;
    const remainingAfter = total - activeIndex - 1;
    const activeBar = buildActiveExactBar(
      activeWindow,
      nowMs,
      isFinal,
      input.lastWindowEnd,
      windowEffect,
      true,
    );
    const tone = activeBar.overdue ? "overdue" : activeToneForEffect(windowEffect);
    const effectTag = plannedAdvisoryEffect({ serviceEffect: asServiceEffect(windowEffect) }) === "limited-service"
      ? "Limited Service"
      : "In Effect";
    const headline = activeBar.overdue
      ? `${units.singular} ${activeIndex + 1} of ${total} · Past Scheduled End`
      : `${units.singular} ${activeIndex + 1} of ${total} · ${effectTag}`;
    const sublabel = activeBar.overdue
      ? "Still Active"
      : isFinal
        ? `Final ${units.singular} · ${activeBar.statusText}`
        : `${remainingAfter} ${remainingAfter === 1 ? units.singular : units.plural} Left After · ${activeBar.statusText}`;

    return {
      kind: "stepper",
      tone,
      headline,
      sublabel,
      footer: earlyNote ?? (isFinal ? null : footerBase),
      steps,
      rangeBounds,
      activeBar,
      ariaLabel: `${headline}. ${sublabel}.`,
      liveClock: true,
    };
  }

  // 2. Upcoming before the first window has started.
  if (doneCount === 0) {
    if (input.surface === "card") return null;
    const firstExact = windows.find((w) => !w.dateOnly);
    const sublabel = firstExact
      ? nextTimingSublabel(firstExact.startMs, nowMs, Boolean(input.nightly), false, units.singular)
      : input.windowDates?.trim() ?? null;
    return {
      kind: "stepper",
      tone: "planned",
      headline: `Upcoming · ${total} ${units.plural}`,
      sublabel,
      footer: footerBase,
      steps,
      rangeBounds,
      ariaLabel: `Upcoming series of ${total} ${units.plural.toLowerCase()}.${sublabel ? ` ${sublabel}.` : ""}`,
      liveClock: false,
    };
  }

  // 3. Mid-series between windows (at least one done/passed, at least one remaining).
  const remaining = total - doneCount;
  if (remaining > 0 && nextIndex >= 0) {
    const nextWindow = windows[nextIndex];
    const isFinal = remaining === 1;
    const sublabel = nextWindow.dateOnly
      ? `${isFinal ? `Final ${units.singular}` : "Next"}: ${formatServiceDay(nextWindow.startMs) ?? nextWindow.startDayKey}`
      : nextTimingSublabel(nextWindow.startMs, nowMs, Boolean(input.nightly), isFinal, units.singular);
    const headline = `${doneCount} of ${total} ${units.plural}`;
    const footer = [earlyNote, footerBase].filter(Boolean).join(" · ") || null;

    return {
      kind: "stepper",
      tone: "planned",
      headline,
      sublabel,
      footer,
      steps,
      rangeBounds,
      ariaLabel: `${headline} passed. ${sublabel}.${footer ? ` ${footer}.` : ""}`,
      liveClock: false,
    };
  }

  // 4. All scheduled windows have passed, though the advisory is still listed.
  return {
    kind: "stepper",
    tone: "ended",
    headline: `${doneCount} of ${total} ${units.plural}`,
    sublabel: earlyNote ?? "All Scheduled Windows Passed",
    footer: null,
    steps,
    rangeBounds,
    ariaLabel: `${doneCount} of ${total} scheduled ${units.plural.toLowerCase()} passed.`,
    liveClock: false,
  };
}

/**
 * Computes an honest progress indicator for a planned advisory on either a live card or Alert History.
 * Returns null when offline, source-period, or lacking reliable scheduled windows.
 */
export function computePlannedProgress(
  input: PlannedProgressInput,
  nowMs: number | null,
): PlannedProgressView | null {
  if (input.offline || nowMs === null || !Number.isFinite(nowMs)) return null;
  if (input.windowPrecision === "source-period") return null;

  const windows = parseWindows(input.windows);
  if (windows.length === 0) return null;

  if (input.windowPrecision === "service-days") {
    return computeServiceDayProgress(input, windows[0], nowMs);
  }
  if (windows.length === 1 && !windows[0].dateOnly) {
    return computeSingleExactProgress(input, windows[0], nowMs);
  }
  return computeSeriesProgress(input, windows, nowMs);
}

/** Adapter for a live Planned Advisory card (or active Suspension/Delay card linked to one). */
export function plannedProgressFromClosure(
  closure: Pick<
    PlannedClosure,
    | "windowPrecision"
    | "nightly"
    | "serviceEffect"
    | "windowDates"
    | "windowHours"
    | "lastWindowEnd"
    | "scheduledWindows"
    | "activeNow"
    | "timingStatus"
    | "activeWindowStart"
    | "activeWindowEnd"
    | "nextWindowStart"
    | "nextWindowEnd"
  >,
  nowMs: number | null,
  options: { offline?: boolean } = {},
): PlannedProgressView | null {
  if (closure.timingStatus === "unknown" || closure.windowPrecision === "source-period") {
    return null;
  }
  let windows = closure.scheduledWindows ?? null;
  // Backwards-compatible fallback when older fixture/cached payloads lack scheduledWindows.
  if (!windows || windows.length === 0) {
    const start = closure.activeNow ? closure.activeWindowStart : closure.nextWindowStart;
    const end = closure.activeNow ? closure.activeWindowEnd : closure.nextWindowEnd;
    if (start && end) {
      windows = [{ startsAt: start, endsAt: end, serviceEffect: closure.serviceEffect ?? null }];
    }
  }
  return computePlannedProgress(
    {
      windowPrecision: closure.windowPrecision,
      nightly: closure.nightly,
      serviceEffect: closure.serviceEffect,
      windowDates: closure.windowDates,
      windowHours: closure.windowHours,
      lastWindowEnd: closure.lastWindowEnd,
      windows,
      listed: true,
      inEffect: Boolean(closure.activeNow),
      offline: options.offline,
      surface: "card",
    },
    nowMs,
  );
}

/** Whether a planned advisory in Alert History currently has an active window in effect. */
export function plannedHistoryInEffect(
  incident: Pick<AlertHistoryIncident, "status" | "eventType" | "closures" | "plannedSchedule">,
  nowMs: number | null,
): boolean {
  if (incident.status === "cleared") return false;
  if ((incident.closures ?? []).some((closure) => !closure.endedAt)) {
    return true;
  }
  const schedule = incident.plannedSchedule;
  if (!schedule || schedule.windowPrecision !== "service-days" || nowMs === null) {
    return false;
  }
  const windows = parseWindows(schedule.windows);
  if (windows.length === 0) return false;
  const firstKey = torontoDayKey(windows[0].startMs);
  const lastKey = torontoDayKey(windows[0].endMs - 1);
  const todayKey = torontoDayKey(nowMs);
  if (todayKey >= firstKey && todayKey <= lastKey) return true;
  return incident.eventType === "suspension" && todayKey >= firstKey;
}

/**
 * Refined status label for a planned advisory in Alert History:
 * - `In Effect`: a closure/limited-service window or service-day closure is running now.
 * - `In Progress`: a multi-window series is underway and currently between windows.
 * - `Upcoming`: scheduled in the future, with no windows started yet.
 * - `Ended` / `No Longer Listed`: no longer listed, depending on whether any window ran.
 * - `Scheduled`: fallback when the schedule timing is unknown.
 */
export function plannedHistoryStatusLabel(
  incident: Pick<
    AlertHistoryIncident,
    "status" | "eventType" | "plannedAdvisory" | "closures" | "plannedSchedule" | "clearedAt"
  >,
  state: string,
  nowMs: number | null,
): "In Effect" | "In Progress" | "Upcoming" | "Scheduled" | "Ended" | "No Longer Listed" {
  const schedule = incident.plannedSchedule;
  const windows = parseWindows(schedule?.windows);

  if (state === "cleared") {
    if ((incident.closures?.length ?? 0) > 0) return "Ended";
    if (schedule?.windowPrecision === "service-days" && windows.length > 0) {
      const clearedMs = parseMs(incident.clearedAt) ?? nowMs;
      if (incident.eventType === "suspension" || (clearedMs !== null && clearedMs >= windows[0].startMs)) {
        return "Ended";
      }
    }
    return "No Longer Listed";
  }

  if (plannedHistoryInEffect(incident, nowMs)) return "In Effect";

  const hasEndedClosure = (incident.closures ?? []).some((c) => c.endedAt != null);
  if (windows.length === 0) {
    return hasEndedClosure ? "In Progress" : "Scheduled";
  }

  if (nowMs === null) {
    return hasEndedClosure ? "In Progress" : "Upcoming";
  }

  if (schedule?.windowPrecision === "service-days") {
    const firstKey = torontoDayKey(windows[0].startMs);
    const todayKey = torontoDayKey(nowMs);
    return todayKey < firstKey ? "Upcoming" : "In Progress";
  }

  const todayKey = torontoDayKey(nowMs);
  const anyStartedOrEnded = hasEndedClosure || windows.some((w) => (
    w.endedEarly || (w.dateOnly ? w.startDayKey < todayKey : w.startMs <= nowMs)
  ));
  if (!anyStartedOrEnded) return "Upcoming";
  return "In Progress";
}

/** Adapter for a planned advisory card in Alert History (TTC or GO/UP). */
export function plannedProgressFromHistory(
  incident: Pick<
    AlertHistoryIncident,
    "status" | "eventType" | "plannedAdvisory" | "closures" | "clearedAt" | "plannedSchedule"
  >,
  nowMs: number | null,
  options: { offline?: boolean } = {},
): PlannedProgressView | null {
  if (!incident.plannedAdvisory || !incident.plannedSchedule) return null;
  const schedule = incident.plannedSchedule;
  const listed = incident.status !== "cleared";
  return computePlannedProgress(
    {
      windowPrecision: schedule.windowPrecision,
      nightly: schedule.nightly,
      serviceEffect: schedule.serviceEffect,
      windowDates: schedule.windowDates,
      windowHours: schedule.windowHours,
      lastWindowEnd: schedule.lastWindowEnd,
      windows: schedule.windows,
      listed,
      inEffect: plannedHistoryInEffect(incident, nowMs),
      clearedAt: incident.clearedAt,
      closures: incident.closures,
      offline: options.offline,
      surface: "history",
    },
    nowMs,
  );
}
