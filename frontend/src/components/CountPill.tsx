/**
 * Named for what the count says. "affected" is amber: saved commutes or stations with a problem,
 * and upcoming trip changes. A section whose count is zero is "neutral".
 */
export type CountPillTone = "neutral" | "impact" | "notice" | "access" | "delay" | "clear" | "affected";

/**
 * The count beside a section heading, panel title or menu row (badges.css): 28px, wider for two
 * digits. "wide" is the Accessibility Outages tiles', with more room at each side.
 */
export function CountPill({ count, tone, label, size }: {
  count: number;
  tone: CountPillTone;
  /** Read in place of the bare number, where no heading beside it says what it counts. */
  label?: string;
  size?: "wide";
}) {
  const room = count < 10
    ? size === "wide" ? "w-7" : ""
    : size === "wide" ? "px-2" : "px-1.5";
  return (
    <span className={`count-pill ${room}`.trim()} data-tone={tone} aria-label={label}>
      {count}
    </span>
  );
}
