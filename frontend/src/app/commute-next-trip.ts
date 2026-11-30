import type { AccountCommuteNextTrip } from "./commute-data.ts";

const TORONTO = "America/Toronto";
const DAY_MS = 24 * 60 * 60 * 1000;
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
 * When the leg's next trip is, in Toronto time: "Until 9:30 AM" while it is under way, else "Today 3 PM",
 * "Tomorrow 6:30 AM", "Mon 6:30 AM" within the week, or "Mon, Dec 7 · 6:30 AM". Null for trip
 * times covering whole days, or a trip already over (the response is due a refresh).
 */
export function formatNextTrip(trip: AccountCommuteNextTrip | null | undefined, now: number = Date.now()) {
  if (!trip || trip.allDay) return null;
  const start = Date.parse(trip.startsAt);
  const end = Date.parse(trip.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= now) return null;
  if (start <= now) return { underway: true, when: `Until ${clock(end)}` };
  const days = torontoDayNumber(start) - torontoDayNumber(now);
  const day = days === 0 ? "Today" : days === 1 ? "Tomorrow" : days < 7 ? weekdayFormat.format(start) : `${dateFormat.format(start)} ·`;
  return { underway: false, when: `${day} ${clock(start)}` };
}
