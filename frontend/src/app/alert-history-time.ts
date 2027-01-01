export function formatAlertHistoryDuration(durationMinutes: number): string {
  const totalMinutes = Math.max(0, Math.round(durationMinutes));
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];

  if (days > 0) {
    parts.push(`${days} ${days === 1 ? "day" : "days"}`);
  }
  if (hours > 0) {
    parts.push(`${hours} hr`);
  }
  if (minutes > 0 || parts.length === 0) {
    parts.push(`${minutes} min`);
  }

  return parts.join(" ");
}

const DAY_KEY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" });
const DAY_NAME = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", weekday: "long", month: "short", day: "numeric" });

/**
 * The heading over each record that starts a new Toronto day ("Today", "Yesterday",
 * "Wednesday, Dec 30"), null over the rest. `times` are in the order listed.
 */
export function historyDayHeadings(times: readonly number[], nowMs: number): Array<string | null> {
  const today = DAY_KEY.format(nowMs);
  // Noon, so a daylight-saving change can't land on the wrong day.
  const yesterday = DAY_KEY.format(Date.parse(`${today}T12:00:00Z`) - 86_400_000);
  let previous: string | null = null;
  return times.map((time) => {
    if (!Number.isFinite(time)) return null;
    const day = DAY_KEY.format(time);
    if (day === previous) return null;
    previous = day;
    return day === today ? "Today" : day === yesterday ? "Yesterday" : DAY_NAME.format(time).replace(/\./g, "");
  });
}
