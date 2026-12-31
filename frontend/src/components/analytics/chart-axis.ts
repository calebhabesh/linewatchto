/** Whether a period gets a date under it: evenly spaced, always the last, and never crowding it. */
export function showsAxisLabel(index: number, count: number, plotWidth: number): boolean {
  const last = count - 1;
  if (index === last) return true;
  const stride = Math.max(1, Math.ceil(count / Math.max(3, Math.floor(plotWidth / 76))));
  return index % stride === 0 && (last - index) * (plotWidth / count) >= 60;
}

/** Dates sit under their mark, except at the ends when the marks are too narrow to hold one. */
export function axisAnchor(index: number, count: number, step: number): "start" | "middle" | "end" {
  if (step >= 44) return "middle";
  return index === 0 ? "start" : index === count - 1 ? "end" : "middle";
}
