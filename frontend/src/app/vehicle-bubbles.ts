/**
 * Live vehicle bubbles on the Map View (owner decision, 2026-12-20): every
 * live streetcar, TTC bus and GO bus is a light disc whose point turns to the
 * reported heading, with the mode icon upright inside in the route's colour,
 * the route number on a badge at its top corner, and, where the TTC reports
 * it, an occupancy pill of three figures under it.
 *
 * Pure inputs for the bubble layers (`geographic-vehicle-bubbles.ts`): the
 * properties each vehicle feature carries, the images they name, and what a
 * card says about occupancy. Bubbles never carry service status.
 */

/** How busy the TTC reports a vehicle (EMPTY, FEW_SEATS_AVAILABLE, FULL in its feed). */
export type VehicleOccupancy = "not-busy" | "few-seats" | "full";

/** Filled figures in the pill: one Not Busy, two Few Seats, three Full. */
export const VEHICLE_OCCUPANCY_FIGURES: Record<VehicleOccupancy, 1 | 2 | 3> = {
  "not-busy": 1,
  "few-seats": 2,
  full: 3,
};

export const VEHICLE_OCCUPANCY_LABELS: Record<VehicleOccupancy, string> = {
  "not-busy": "Not Busy",
  "few-seats": "Few Seats",
  full: "Full",
};

/** A served occupancy, or null for none or a value this client does not know. */
export function vehicleOccupancy(value: unknown): VehicleOccupancy | null {
  return value === "not-busy" || value === "few-seats" || value === "full" ? value : null;
}

/**
 * The route row's note: the heading the trip's sign names and where it goes
 * ("Eastbound to Distillery Loop"), or just where it goes.
 */
export function vehicleHeadingNote(direction: string, destination: string): string {
  if (!direction) return destination;
  const heading = `${direction}bound`;
  if (!destination) return heading;
  return /^to\s/i.test(destination) ? `${heading} to ${destination.slice(3)}` : `${heading} · ${destination}`;
}

/** The icon and badge colour of a report that is no longer current. */
export const VEHICLE_BUBBLE_STALE_COLOR = "#94a3b8";

export type VehicleBubbleMode = "streetcar" | "bus";

/** What each vehicle feature carries for the bubble layers. */
export type VehicleBubbleProperties = {
  key: string;
  route: string;
  state: "live" | "stale";
  /** Clockwise from north; -1 without a heading (a round bubble, no point). */
  bearing: number;
  mode: VehicleBubbleMode;
  /** The mode icon's colour (#rrggbb); grey when stale. */
  color: string;
  /** The route badge's image id. */
  badge: string;
  /** Filled figures, only on a live report that has one. */
  occupancy?: 1 | 2 | 3;
  /** The badge sits left of the bubble when it heads east, so the point never runs into it. */
  badgeLeft: boolean;
  /** The pill drops below the point when the vehicle heads south. */
  pillLow: boolean;
  /** Drawn while its route's panel is open: larger from the route's own zoom. */
  focused: boolean;
  selected: boolean;
};

export type VehicleBubbleColors = { fill: string; text: string; edge: string | null };

export const VEHICLE_BUBBLE_IMAGE_PREFIX = "vehicle-bubble:";

/** A badge's image id: its fill, number colour, edge ("-" for none) and the route number. */
export function vehicleBadgeImageId(route: string, colors: VehicleBubbleColors): string {
  return `${VEHICLE_BUBBLE_IMAGE_PREFIX}badge:${colors.fill}:${colors.text}:${colors.edge ?? "-"}:${route}`;
}

export function vehicleBubbleProperties(input: {
  key: string;
  route: string;
  state: "live" | "stale";
  bearing: number | null | undefined;
  mode: VehicleBubbleMode;
  colors: VehicleBubbleColors;
  occupancy?: VehicleOccupancy | null;
  focused?: boolean;
  selected?: boolean;
}): VehicleBubbleProperties {
  const bearing = typeof input.bearing === "number" && Number.isFinite(input.bearing)
    ? ((input.bearing % 360) + 360) % 360
    : -1;
  const live = input.state === "live";
  // A white badge (night routes) takes its edge colour for the icon.
  const accent = input.colors.fill.toUpperCase() === "#FFFFFF" && input.colors.edge ? input.colors.edge : input.colors.fill;
  const badgeColors = live ? input.colors : { fill: VEHICLE_BUBBLE_STALE_COLOR, text: "#FFFFFF", edge: null };
  const radians = (bearing * Math.PI) / 180;
  const properties: VehicleBubbleProperties = {
    key: input.key,
    route: input.route,
    state: input.state,
    bearing,
    mode: input.mode,
    color: live ? accent : VEHICLE_BUBBLE_STALE_COLOR,
    badge: vehicleBadgeImageId(input.route, badgeColors),
    badgeLeft: bearing >= 0 && Math.sin(radians) > 0.05,
    pillLow: bearing >= 0 && Math.cos(radians) < -0.6,
    focused: Boolean(input.focused),
    selected: Boolean(input.selected),
  };
  const occupancy = live ? vehicleOccupancy(input.occupancy) : null;
  if (occupancy) properties.occupancy = VEHICLE_OCCUPANCY_FIGURES[occupancy];
  return properties;
}

/**
 * What the map draws of a feature set: each vehicle's place, heading and look.
 * Ages grow every few seconds; a tick that changes none of these skips the map
 * update, but a read that moves a vehicle does not.
 */
export function vehicleBubblesSignature(
  data: GeoJSON.FeatureCollection<GeoJSON.Point, VehicleBubbleProperties>,
): string {
  return data.features.map((feature) => {
    const p = feature.properties;
    const [lng, lat] = feature.geometry.coordinates;
    return `${p.key}:${p.state[0]}${p.selected ? "*" : ""}${p.focused ? "f" : ""}${p.occupancy ?? 0}@${lng},${lat},${p.bearing}`;
  }).join("|");
}

export type VehicleBubbleImage =
  | { kind: "body"; heading: boolean }
  | { kind: "icon"; mode: VehicleBubbleMode; color: string }
  | { kind: "dot"; color: string }
  | { kind: "badge"; route: string; colors: VehicleBubbleColors }
  | { kind: "pill"; figures: 1 | 2 | 3 };

const HEX = /^#[0-9A-Fa-f]{6}$/;

/** What a bubble image id asks for, or null when it is not one (or not well formed). */
export function parseVehicleBubbleImageId(id: string): VehicleBubbleImage | null {
  if (!id.startsWith(VEHICLE_BUBBLE_IMAGE_PREFIX)) return null;
  const parts = id.slice(VEHICLE_BUBBLE_IMAGE_PREFIX.length).split(":");
  switch (parts[0]) {
    case "body":
      return parts.length === 2 && (parts[1] === "point" || parts[1] === "round")
        ? { kind: "body", heading: parts[1] === "point" }
        : null;
    case "icon":
      return parts.length === 3 && (parts[1] === "bus" || parts[1] === "streetcar") && HEX.test(parts[2])
        ? { kind: "icon", mode: parts[1], color: parts[2] }
        : null;
    case "dot":
      return parts.length === 2 && HEX.test(parts[1]) ? { kind: "dot", color: parts[1] } : null;
    case "badge": {
      if (parts.length !== 5) return null;
      const [, fill, text, edge, route] = parts;
      if (!HEX.test(fill) || !HEX.test(text) || (edge !== "-" && !HEX.test(edge))) return null;
      if (!/^[A-Za-z0-9]{1,8}$/.test(route)) return null;
      return { kind: "badge", route, colors: { fill, text, edge: edge === "-" ? null : edge } };
    }
    case "pill":
      return parts.length === 2 && (parts[1] === "1" || parts[1] === "2" || parts[1] === "3")
        ? { kind: "pill", figures: Number(parts[1]) as 1 | 2 | 3 }
        : null;
    default:
      return null;
  }
}
