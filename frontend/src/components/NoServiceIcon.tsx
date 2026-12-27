/** Yellow circle, black x: no trains are scheduled. Drawn on the green check's grid (GoodServiceCheckIcon). */
export function NoServiceIcon({ size = 16, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={`no-service-icon shrink-0${className ? ` ${className}` : ""}`} aria-hidden="true">
      <circle cx="8" cy="8" r="7.25" fill="#fbbf24" />
      <path d="M5.5 5.5L10.5 10.5M10.5 5.5L5.5 10.5" stroke="#000000" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
