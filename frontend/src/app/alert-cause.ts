/** A missing source value says nothing about what the operator knows. */
export function suppliedAlertCause(cause: string | null | undefined): string | null {
  const value = cause?.trim();
  if (!value) return null;
  const key = value.replace(/_/g, " ").replace(/\s+/g, " ").toLowerCase();
  return key === "unknown" || key === "unknown cause" ? null : value;
}

/**
 * TTC files planned work under a "CLOSURE - <reason>" cause even when trains keep
 * running (limited nightly service). The effect badge already states the effect, so
 * cause rows show only the reason.
 */
export function alertCauseReason(cause: string | null | undefined): string | null {
  const value = suppliedAlertCause(cause);
  if (!value) return null;
  return value.replace(/^closure\s*[-–—:]\s*/i, "").trim() || value;
}

const CAUSE_WORDS = new Set(["CLOSURE", "DELAY", "SUSPENSION", "EMERGENCY", "ALARM", "SIGNAL", "PROBLEM", "TRACK", "WORK", "PLANNED", "ROUTE", "SERVICE", "ADVISORY"]);
const JOINING_WORDS = new Set(["AND", "OR", "FOR", "THE", "BUT", "NOR", "YET", "SO", "A", "AN", "OF", "IN", "ON", "AT", "TO", "BY", "WITH", "FROM"]);

/** Title Case for a cause row: "Person Struck by a Train". Short all-capital words are acronyms ("CN", "VIA"). */
export function causeTitleCase(cause: string): string {
  return cause.replace(/\b[A-Za-z0-9']+\b/g, (word, index: number) => {
    const upper = word.toUpperCase();
    if (index > 0 && JOINING_WORDS.has(upper)) return word.toLowerCase();
    if (word === upper && word.length >= 2 && word.length <= 4 && !CAUSE_WORDS.has(upper) && !JOINING_WORDS.has(upper)) return upper;
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  });
}
