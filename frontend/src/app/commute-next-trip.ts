import { NO_SCHEDULED_SERVICE, nextTrainsLabel } from "./line-schedule.ts";
import { stationName as regionalStationName } from "./regional-data.ts";
import type { FewerTrainsNote } from "./fewer-trains.ts";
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
 * "Mon 6:30–9:30 AM" within the week, or "Mon, Dec 7 · 6:30–9:30 AM". It stays under way until a
 * rider who set off at the end of it would be there (`lastArrivalAt`). Null for trip times covering
 * whole days, or a trip already over (the response is due a refresh).
 */
export function formatNextTrip(trip: AccountCommuteNextTrip | null | undefined, now: number = Date.now()) {
  if (!trip || trip.allDay) return null;
  const start = Date.parse(trip.startsAt);
  const end = Date.parse(trip.endsAt);
  const over = Date.parse(trip.lastArrivalAt ?? trip.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(over) || over <= now) return null;
  const times = clockRange(start, end);
  if (start <= now) return { underway: true, when: times };
  const days = torontoDayNumber(start) - torontoDayNumber(now);
  return { underway: false, when: `${tripDay(start, days)} ${times}` };
}

/** "Today", "Tomorrow", "Mon" within the week, else "Mon, Dec 7 ·" (a time follows). */
function tripDay(start: number, days: number) {
  return days === 0 ? "Today" : days === 1 ? "Tomorrow" : days < 7 ? weekdayFormat.format(start) : `${dateFormat.format(start)} ·`;
}

/**
 * Set when the timetable plans no trains on the day of the leg's next trip: "No Scheduled Service Tomorrow",
 * "No Scheduled Service Mon, Dec 28", and when they are back. A plan, never a disruption. Null for a trip already
 * over (the response is due a refresh).
 */
export function tripWithoutTrains(
  trip: Pick<AccountCommuteNextTrip, "startsAt" | "endsAt" | "noTrains"> | null | undefined,
  now: number = Date.now(),
): { label: string; next: string | null } | null {
  const day = trip?.noTrains ? upcomingTripDay(trip, now) : null;
  if (!trip?.noTrains || !day) return null;
  return {
    label: `${NO_SCHEDULED_SERVICE} ${day}`,
    next: nextTrainsLabel(dayKeyFormat.format(now), trip.noTrains.nextServiceDate),
  };
}

/** "Today", "Tomorrow", "Mon, Dec 28"; null for a trip already over. */
function upcomingTripDay(trip: Pick<AccountCommuteNextTrip, "startsAt" | "endsAt">, now: number): string | null {
  const start = Date.parse(trip.startsAt);
  if (!Number.isFinite(start) || !(Date.parse(trip.endsAt) > now)) return null;
  const days = torontoDayNumber(start) - torontoDayNumber(now);
  return days <= 0 ? "Today" : days === 1 ? "Tomorrow" : dateFormat.format(start);
}

/**
 * How few trains the timetable plans on the day of the leg's next trip: "1 Direct Train Tomorrow", "Scheduled
 * from Union to Niagara Falls". The whole day's, not only those in the trip times. A plan, never a disruption.
 */
export function tripFewTrains(
  trip: Pick<AccountCommuteNextTrip, "startsAt" | "endsAt" | "fewTrains"> | null | undefined,
  now: number = Date.now(),
): FewerTrainsNote | null {
  const few = trip?.fewTrains;
  const day = trip && few ? upcomingTripDay(trip, now) : null;
  if (!few || !day) return null;
  return {
    label: `${few.trains} Direct ${few.trains === 1 ? "Train" : "Trains"} ${day}`,
    detail: `Scheduled from ${regionalStationName(few.fromStationId)} to ${regionalStationName(few.toStationId)}`,
  };
}

export type FirstAffectedTripText = {
  /** Toronto days until the trip (0 today). */
  days: number;
  /** Which of the rider's trips it is, as its alert box is headed: "Affects Your Trip on Sat, Dec 5". */
  standing: string;
  /** How soon, beside that: "Today", "Tomorrow", "In 3 Days". Null for the trip under way. */
  when: string | null;
  /** The trip's day, for the direction's tab: "Today", "Sat, Dec 5". */
  day: string;
};

const monthDayFormat = new Intl.DateTimeFormat("en-US", { timeZone: TORONTO, month: "short", day: "numeric" });

/**
 * When upcoming planned work first reaches the leg's trips (the backend's firstAffectedTrips), in
 * Toronto time: "Affects Your Trip on Sat, Dec 5", "In 3 Days". Today's trip needs no day ("Affects
 * Your Trip", "Today"). The weekday and the date both: riders know some days by their date (an exam,
 * a shift), others by their weekday. The one under way is
 * "Affects This Trip". Trip times covering whole days say "Trips". Days are Toronto calendar days, so
 * a trip the next day is "Tomorrow" however few hours off. Null for a trip already over or none sent.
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
  if (!trip.allDay && start <= now) return { days, standing: "Affects This Trip", when: null, day: "Today" };
  // No-break spaces: a narrow box wraps before the date, never inside it.
  const date = monthDayFormat.format(start).replace(" ", "\u00a0");
  const named = days === 0 ? null : `${weekdayFormat.format(start)},\u00a0${date}`;
  return {
    days,
    standing: `Affects Your ${trip.allDay ? "Trips" : "Trip"}${named ? ` on ${named}` : ""}`,
    when: days === 0 ? "Today" : days === 1 ? "Tomorrow" : `In ${days} Days`,
    day: named ?? "Today",
  };
}
