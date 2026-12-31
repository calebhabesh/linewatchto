const DEFAULT_TIME_ZONE = "America/Toronto";
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const MONTH_MS = 30 * DAY_MS;
const YEAR_MS = 365 * DAY_MS;

type ImpactTimestampOptions = {
  now?: Date;
  timeZone?: string;
  includeWeekday?: boolean;
};

function parseImpactDate(timestamp: string): Date | null {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

function normalizeIntlSpacing(value: string): string {
  return value.replace(/\u202f/g, " ").replace(/\s+/g, " ").trim();
}

// Constructing a formatter costs far more than using one, and panels format
// many timestamps per render, so formatters are reused per locale and options.
const dateTimeFormats = new Map<string, Intl.DateTimeFormat>();

function dateTimeFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let format = dateTimeFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, options);
    dateTimeFormats.set(key, format);
  }
  return format;
}

function zonedDateParts(date: Date, timeZone: string) {
  const parts = dateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(date);
  const partValue = (type: string) => Number(parts.find((part) => part.type === type)?.value);

  return {
    day: partValue("day"),
    month: partValue("month"),
    year: partValue("year"),
  };
}

function isSameZonedDay(a: Date, b: Date, timeZone: string): boolean {
  const first = zonedDateParts(a, timeZone);
  const second = zonedDateParts(b, timeZone);
  return first.year === second.year && first.month === second.month && first.day === second.day;
}

function isSameZonedYear(a: Date, b: Date, timeZone: string): boolean {
  return zonedDateParts(a, timeZone).year === zonedDateParts(b, timeZone).year;
}

function formatClockTime(date: Date, timeZone: string): string {
  return normalizeIntlSpacing(
    dateTimeFormat("en-US", {
      hour: "numeric",
      hour12: true,
      minute: "2-digit",
      timeZone,
    }).format(date),
  );
}

function formatDateAnchor(date: Date, now: Date, timeZone: string, includeWeekday = false): string {
  const options: Intl.DateTimeFormatOptions = isSameZonedYear(date, now, timeZone)
    ? { day: "numeric", month: "short", timeZone, ...(includeWeekday ? { weekday: "short" } : {}) }
    : { day: "numeric", month: "short", timeZone, year: "numeric", ...(includeWeekday ? { weekday: "short" } : {}) };

  return normalizeIntlSpacing(dateTimeFormat("en-US", options).format(date));
}

function formatShortWeekday(date: Date, timeZone: string): string {
  return normalizeIntlSpacing(
    dateTimeFormat("en-US", { timeZone, weekday: "short" }).format(date),
  );
}

function formatCompactAge(timestamp: Date, now: Date): string {
  const diffMs = timestamp.getTime() - now.getTime();
  const elapsedMs = Math.abs(diffMs);
  const isFuture = diffMs > 0;
  const wrap = (value: number, unit: string) => (
    isFuture ? `in ${value}${unit}` : `${value}${unit} ago`
  );

  if (elapsedMs < MINUTE_MS) {
    return isFuture ? "now" : "Just Now";
  }

  if (elapsedMs < HOUR_MS) {
    return wrap(Math.max(1, Math.floor(elapsedMs / MINUTE_MS)), "m");
  }

  if (elapsedMs < DAY_MS) {
    return wrap(Math.max(1, Math.floor(elapsedMs / HOUR_MS)), "h");
  }

  if (elapsedMs < WEEK_MS) {
    return wrap(Math.max(1, Math.floor(elapsedMs / DAY_MS)), "d");
  }

  if (elapsedMs < MONTH_MS) {
    return wrap(Math.max(1, Math.floor(elapsedMs / WEEK_MS)), "w");
  }

  if (elapsedMs < YEAR_MS) {
    return wrap(Math.max(1, Math.floor(elapsedMs / MONTH_MS)), "mo");
  }

  return wrap(Math.max(1, Math.floor(elapsedMs / YEAR_MS)), "y");
}

/** A timestamp and the age shown in brackets after it, for callers that style the age. */
export type TimestampParts = { anchor: string; age?: string };

function joinTimestampParts({ anchor, age }: TimestampParts): string {
  return age ? `${anchor} (${age})` : anchor;
}

export function formatImpactTimestamp(
  timestamp: string,
  nowOrOptions: Date | ImpactTimestampOptions = new Date(),
): string {
  return joinTimestampParts(impactTimestampParts(timestamp, nowOrOptions));
}

export function impactTimestampParts(
  timestamp: string,
  nowOrOptions: Date | ImpactTimestampOptions = new Date(),
): TimestampParts {
  const date = parseImpactDate(timestamp);
  if (!date) return { anchor: timestamp };

  const options = nowOrOptions instanceof Date ? { now: nowOrOptions } : nowOrOptions;
  const now = options.now ?? new Date();
  const timeZone = options.timeZone ?? DEFAULT_TIME_ZONE;
  const includeWeekday = Boolean(options.includeWeekday);
  const anchor = isSameZonedDay(date, now, timeZone)
    ? includeWeekday
      ? `${formatShortWeekday(date, timeZone)}, ${formatClockTime(date, timeZone)}`
      : formatClockTime(date, timeZone)
    : `${formatDateAnchor(date, now, timeZone, includeWeekday)}, ${formatClockTime(date, timeZone)}`;

  return { anchor, age: formatCompactAge(date, now) };
}

/** Two-unit span shared by window countdowns and elapsed incident ages. */
export function formatCompactDuration(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / MINUTE_MS);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) {
    const remainder = minutes % 60;
    return `${Math.floor(minutes / 60)}h${remainder ? ` ${remainder}m` : ""}`;
  }
  const hours = Math.floor((minutes % (24 * 60)) / 60);
  return `${Math.floor(minutes / (24 * 60))}d${hours ? ` ${hours}h` : ""}`;
}

/**
 * Provider publication time with a compact elapsed age, never a poll timestamp.
 * Saved reports pass `elapsed: false`: an age measured from an old snapshot
 * would keep counting toward a present the reader cannot see.
 */
export function formatPublicationTimestamp(
  timestamp: string,
  now = new Date(),
  options: { elapsed?: boolean } = {},
): string {
  return joinTimestampParts(publicationTimestampParts(timestamp, now, options));
}

export function publicationTimestampParts(
  timestamp: string,
  now = new Date(),
  { elapsed = true }: { elapsed?: boolean } = {},
): TimestampParts {
  const date = parseImpactDate(timestamp);
  if (!date) return { anchor: timestamp };
  const anchor = formatOperationalDateTime(timestamp, { now });
  if (!elapsed || date.getTime() > now.getTime()) return { anchor };
  const ageMs = now.getTime() - date.getTime();
  return { anchor, age: ageMs < MINUTE_MS ? "just now" : formatCompactDuration(ageMs) };
}

export function formatOperationalDateTime(
  timestamp: string,
  options: ImpactTimestampOptions = {},
): string {
  const date = parseImpactDate(timestamp);
  if (!date) return timestamp;

  const now = options.now ?? new Date();
  const timeZone = options.timeZone ?? DEFAULT_TIME_ZONE;
  const dateAnchor = formatDateAnchor(date, now, timeZone);
  return `${dateAnchor}, ${formatClockTime(date, timeZone)}`;
}

function startsDay(date: Date, timeZone: string): boolean {
  return formatClockTime(date, timeZone) === "12:00 AM";
}

/**
 * When a notice starts: a bound at midnight is a day the notice states ("Dec 5"), not a time.
 */
export function formatNoticeStart(startAt: string, options: ImpactTimestampOptions = {}): string {
  const start = parseImpactDate(startAt);
  if (!start || !startsDay(start, options.timeZone ?? DEFAULT_TIME_ZONE)) return formatOperationalDateTime(startAt, options);
  return formatDateAnchor(start, options.now ?? new Date(), options.timeZone ?? DEFAULT_TIME_ZONE);
}

/** A notice's dates: "Dec 5", "Dec 5 to Dec 6", "Dec 4, 11:00 PM to Dec 5, 5:00 AM". An end at midnight is the day before. */
export function formatNoticeWindow(startAt: string, endAt: string, options: ImpactTimestampOptions = {}): string {
  const now = options.now ?? new Date();
  const timeZone = options.timeZone ?? DEFAULT_TIME_ZONE;
  const start = parseImpactDate(startAt);
  const end = parseImpactDate(endAt);
  const from = formatNoticeStart(startAt, options);
  if (!start || !end) return `${from} to ${formatOperationalDateTime(endAt, options)}`;
  const lastMoment = new Date(end.getTime() - MINUTE_MS);
  const endsDay = startsDay(end, timeZone);
  if (isSameZonedDay(start, lastMoment, timeZone)) {
    // Part of one day needs both times: "Dec 5, 12:00 AM to Dec 5, 5:00 AM".
    return endsDay && startsDay(start, timeZone)
      ? from : `${formatOperationalDateTime(startAt, options)} to ${formatOperationalDateTime(endAt, options)}`;
  }
  return `${from} to ${endsDay ? formatDateAnchor(lastMoment, now, timeZone) : formatOperationalDateTime(endAt, options)}`;
}

export function formatFullImpactTimestamp(
  timestamp: string,
  options: ImpactTimestampOptions = {},
): string {
  const date = parseImpactDate(timestamp);
  if (!date) return timestamp;

  return normalizeIntlSpacing(
    dateTimeFormat("en-US", {
      day: "numeric",
      hour: "numeric",
      hour12: true,
      minute: "2-digit",
      month: "short",
      timeZone: options.timeZone ?? DEFAULT_TIME_ZONE,
      timeZoneName: "short",
      weekday: "short",
      year: "numeric",
    }).format(date),
  );
}

export function formatRelativeImpactTime(
  timestamp: string,
  now = new Date(),
): string {
  const date = parseImpactDate(timestamp);
  if (!date) return timestamp;

  const elapsedMs = Math.max(0, now.getTime() - date.getTime());
  const elapsedMinutes = Math.floor(elapsedMs / 60_000);
  if (elapsedMinutes < 1) return "Just Now";
  if (elapsedMinutes < 60) {
    return `${elapsedMinutes} min${elapsedMinutes === 1 ? "" : "s"} ago`;
  }

  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) {
    const remainingMinutes = elapsedMinutes % 60;
    const minuteSuffix = remainingMinutes === 1 ? "" : "s";
    const minutePart = remainingMinutes > 0
      ? ` ${remainingMinutes} min${minuteSuffix}`
      : "";
    return `${elapsedHours} hr${elapsedHours === 1 ? "" : "s"}${minutePart} ago`;
  }

  const elapsedDays = Math.floor(elapsedHours / 24);
  if (elapsedDays < 7) {
    const remainingHours = elapsedHours % 24;
    const hourSuffix = remainingHours === 1 ? "" : "s";
    const hourPart = remainingHours > 0
      ? ` ${remainingHours} hr${hourSuffix}`
      : "";
    return `${elapsedDays} day${elapsedDays === 1 ? "" : "s"}${hourPart} ago`;
  }

  const elapsedMonths = Math.floor(elapsedDays / 30);
  if (elapsedMonths < 1) {
    const elapsedWeeks = Math.floor(elapsedDays / 7);
    return `${elapsedWeeks} week${elapsedWeeks === 1 ? "" : "s"} ago`;
  }

  return `${elapsedMonths} month${elapsedMonths === 1 ? "" : "s"} ago`;
}
