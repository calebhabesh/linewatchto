/**
 * What a press on an estimated train marker shows (2026-12-21), on both
 * System Maps and the Map View: its line and direction, the next station and
 * when the train is predicted there, how old the estimate is, and that the
 * marker is a schematic placement, never a GPS position. No crowding is
 * claimed: neither feed reports it for trains.
 */

import type { EstimatedTrainMarker } from "./train-markers.ts";

export type EstimatedTrainCardModel = {
  title: string;
  /** "Vehicle 422", when the feed names the vehicle. */
  vehicleLabel: string | null;
  /** The authored badge's id: "line-1", "go-lw", "up-express". */
  badgeLineId: string;
  lineName: string;
  heading: string;
  status: string;
  next: { stationId: string; stationName: string; label: string; timing: string | null };
  source: string;
};

const LINE_NAMES: Record<string, string> = {
  "line-1": "Line 1 Yonge-University",
  "line-2": "Line 2 Bloor-Danforth",
  "line-4": "Line 4 Sheppard",
  "line-5": "Line 5 Eglinton",
  "line-6": "Line 6 Finch West",
  "go-br": "Barrie",
  "go-ki": "Kitchener",
  "go-le": "Lakeshore East",
  "go-lw": "Lakeshore West",
  "go-mi": "Milton",
  "go-rh": "Richmond Hill",
  "go-st": "Stouffville",
  "up-express": "UP Express",
};

const HEADINGS: Record<string, string> = {
  n: "Northbound", nb: "Northbound", northbound: "Northbound",
  s: "Southbound", sb: "Southbound", southbound: "Southbound",
  e: "Eastbound", eb: "Eastbound", eastbound: "Eastbound",
  w: "Westbound", wb: "Westbound", westbound: "Westbound",
};

/** The authored badge for a marker's line: GO/UP lines are "regional-lw" in the feed. */
export function trainBadgeLineId(lineId: string): string {
  if (lineId === "regional-up") return "up-express";
  return lineId.startsWith("regional-") ? `go-${lineId.slice("regional-".length)}` : lineId;
}

/** "20 s ago", "3 min ago". */
function ago(seconds: number): string {
  if (seconds < 60) return `${Math.max(0, Math.round(seconds))} s ago`;
  return `${Math.round(seconds / 60)} min ago`;
}

export function estimatedTrainCardModel(
  marker: EstimatedTrainMarker,
  options: { regional: boolean; stationName: (stationId: string) => string | undefined; now: number },
): EstimatedTrainCardModel {
  const badgeLineId = trainBadgeLineId(marker.lineId);
  const lineName = LINE_NAMES[badgeLineId] ?? marker.lineId;
  const heading = HEADINGS[marker.direction?.trim().toLowerCase() ?? ""] ?? marker.direction ?? "";
  const stationName = options.stationName(marker.nextStationId) ?? marker.nextStationId;
  const stopped = marker.moving === false;
  const predicted = Date.parse(marker.predictedAt);
  const seconds = Number.isFinite(predicted) ? (predicted - options.now) / 1000 : null;
  // Only a prediction ahead of now is a time; one that has passed reads as arriving.
  const timing = stopped
    ? null
    : seconds === null
      ? null
      : seconds < 45 ? "Arriving" : `Due in ${Math.round(seconds / 60)} min`;
  const updated = Date.parse(marker.updatedAt ?? marker.feedCreatedAt ?? "");
  const status = Number.isFinite(updated)
    ? `Estimated · Updated ${ago((options.now - updated) / 1000)}`
    : "Estimated";
  return {
    title: "Estimated Train",
    vehicleLabel: marker.vehicleId ? `Vehicle ${marker.vehicleId}` : null,
    badgeLineId,
    lineName,
    heading,
    status,
    next: { stationId: marker.nextStationId, stationName, label: stopped ? "At Station" : "Next Station", timing },
    source: options.regional
      ? "Placed from Metrolinx train reports along the line. Not an exact location."
      : "Placed from TTC arrival predictions. Not GPS.",
  };
}
