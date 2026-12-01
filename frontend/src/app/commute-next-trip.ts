import type { AccountCommuteFirstAffectedTrip, AccountCommuteNextTrip } from "./commute-data.ts";

const TORONTO = "America/Toronto";
const DAY_MS = 24 * 60 * 60 * 1000;
const NBSP = "\u00a0";
const WORD_JOINER = "\u2060";
const dayKeyFormat = new Intl.DateTimeFormat("en-CA", { timeZone: TORONTO, year: "numeric", month: "2-digit", day: "2-digit" });
const weekdayFormat = new Intl.DateTimeFormat("en-US", { timeZone: TORONTO, weekday: "short" });
const dateFormat = new Intl.DateTimeFormat("en-US", { timeZone: TORONTO, weekday: "short", month: "short", day: "numeric" });
const timeFormat = new Intl.DateTimeFormat("en-US", { timeZone: TORONTO, hour: "numeric", minute: "2-digit", hour12: true });

function torontoDayNumber(time: number) {
  const [year, month, day] = dayKeyFormat.format(time).split("-").map(Number);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

/** "6:30 AM", "3 PM": on the hour drops its minutes, as the alerts row's trip times do. */
function clock(time: number) {
  return timeFormat.format(time).replace(":00", "").replace(/ /g, " ");
}

/**
 * A trip's times as the card's trip-times line names them ("6:30–9:30 AM", "3–7 PM", "11 AM–1 PM"),
 * held on one line: no-break spaces, and a word joiner after the dash.
 */
function clockRange(start: number, end: number) {
  const [startTime, startPeriod] = clock(start).split(" ");
  const [endTime, endPeriod] = clock(end).split(" ");
  const range = startPeriod === endPeriod
    ? `${startTime}–${endTime} ${endPeriod}`
    : `${startTime} ${startPeriod}–${endTime} ${endPeriod}`;
  return range.replace(/ /g, NBSP).replace("–", `–${WORD_JOINER}`);
}

/**
 * When the leg's next trip is, in Toronto time, as its window (a trip is one day's window, not one
 * train): "3–7 PM" while it is under way, else "Today 3–7 PM", "Tomorrow 6:30–9:30 AM",
 * "Mon 6:30–9:30 AM" within the week, or "Mon, Dec 7 · 6:30–9:30 AM". Null for trip times covering
 * whole days, or a trip already over (the response is due a refresh).
 */
export function formatNextTrip(trip: AccountCommuteNextTrip | null | undefined, now: number = Date.now()) {
  if (!trip || trip.allDay) return null;
  const start = Date.parse(trip.startsAt);
  const end = Date.parse(trip.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= now) return null;
  const times = clockRange(start, end);
  if (start <= now) return { underway: true, when: times };
  const days = torontoDayNumber(start) - torontoDayNumber(now);
  return { underway: false, when: `${tripDay(start, days)} ${times}` };
}

/** "Today", "Tomorrow", "Mon" within the week, else "Mon, Dec 7 ·" (a time follows). */
function tripDay(start: number, days: number) {
  return days === 0 ? "Today" : days === 1 ? "Tomorrow" : days < 7 ? weekdayFormat.format(start) : `${dateFormat.format(start)} ·`;
}

export type FirstAffectedTripText = {
  /** The row's label: "First Trip Affected", or "First Day Affected" for whole-day trip times. */
  label: string;
  /** The row's value: "Fri 6:30–9:30 AM · In 4 Days". */
  when: string;
  /** Toronto days until the trip (0 today). */
  days: number;
  /** How soon, after the notice's "… in Effect": "Today", "Tomorrow", "in 4 Days", "During This Trip". */
  countdown: string;
  /** The notice's sentence: "Your Fri 6:30–9:30 AM trip will be affected". */
  headline: string;
};

/**
 * When upcoming planned work first reaches the leg's trips (the backend's firstAffectedTrips), in
 * Toronto time: the day, as the next trip names it, and the trip's times (its window, start to end,
 * as the trip-times line shows them: a trip is one day's window, not one train), with how many
 * days off it is from two days out: "Tomorrow 6:30–9:30 AM", "Fri 6:30–9:30 AM · In 4 Days",
 * "Mon, Dec 14 · 6:30–9:30 AM · In 14 Days", or "Current Trip" when it reaches the trip under way.
 * Trip times covering whole days name the day ("First Day Affected": "Fri, Dec 4 · In 4 Days").
 * Days are Toronto calendar days, so a trip the next day is "Tomorrow" however few hours off.
 * Null for a trip already over or none sent.
 */
export function formatFirstAffectedTrip(
  trip: AccountCommuteFirstAffectedTrip | null | undefined,
  now: number = Date.now(),
): FirstAffectedTripText | null {
  if (!trip) return null;
  const start = Date.parse(trip.startsAt);
  const end = Date.parse(trip.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= now) return null;
  const days = Math.max(0, torontoDayNumber(start) - torontoDayNumber(now));
  const inDays = days >= 2 ? ` · In ${days} Days` : "";
  const countdown = days === 0 ? "Today" : days === 1 ? "Tomorrow" : `in ${days} Days`;
  if (trip.allDay) {
    const day = days === 0 ? "Today" : days === 1 ? "Tomorrow" : dateFormat.format(start);
    const on = days === 0 ? "today" : days === 1 ? "tomorrow" : `on ${dateFormat.format(start)}`;
    return { label: "First Day Affected", when: `${day}${inDays}`, days, countdown, headline: `Your trips ${on} will be affected` };
  }
  if (start <= now) {
    return {
      label: "First Trip Affected",
      when: "Current Trip",
      days,
      countdown: "During This Trip",
      headline: "Your trip under way will be affected",
    };
  }
  const times = clockRange(start, end);
  const yourTrip = days === 0 ? `Your ${times} trip today`
    : days === 1 ? `Your ${times} trip tomorrow`
      : days < 7 ? `Your ${weekdayFormat.format(start)} ${times} trip`
        : `Your ${times} trip on ${dateFormat.format(start)}`;
  return {
    label: "First Trip Affected",
    when: `${tripDay(start, days)} ${times}${inDays}`,
    days,
    countdown,
    headline: `${yourTrip} will be affected`,
  };
}
