import type { CSSProperties } from "react";
import { TransitLineBadge } from "../../components/TransitLineBadge";
import preparedRegionalGeometry from "../map-geometry/regional.json";
import preparedTtcGeometry from "../map-geometry/ttc.json";
import { matrixTransform, type PreparedMapGeometry, type PreparedStationLabel } from "../map-geometry-data";
import {
  guideRouteStops,
  regionalGuideRoutes,
  regionalGuideStations,
  routeGuidePath,
  stationGuidePath,
  ttcGuideRoutes,
  ttcGuideStations,
  type TransitGuideNetworkSlug,
  type TransitGuideRoute,
  type TransitGuideStation,
} from "../transit-guide-data";
import styles from "./transit-guide.module.css";

type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };

/** Each network's System Map geometry, with the drawing sizes these smaller diagrams use, in map units. */
const DIAGRAMS = {
  ttc: {
    geometry: preparedTtcGeometry as unknown as PreparedMapGeometry,
    routes: ttcGuideRoutes,
    stations: ttcGuideStations,
    partSuffix: /-[12]$/,
    unit: 1,
    font: 80,
    locator: { width: 3300, height: 2200 },
  },
  "go-up": {
    geometry: preparedRegionalGeometry as unknown as PreparedMapGeometry,
    routes: regionalGuideRoutes,
    stations: regionalGuideStations,
    partSuffix: /-(ki|up)$/,
    unit: 2,
    font: 166.7,
    locator: { width: 6900, height: 4600 },
  },
} as const;

const round = (value: number) => Math.round(value);

/** Stations the map draws as an upright pill (Union on GO/UP), with how far it reaches above and below its centre. */
function pillStations(geometry: PreparedMapGeometry) {
  return geometry.stations.flatMap((station) => {
    const shape = station.shapes.length === 1 && station.shapes[0].tag === "rect" ? station.shapes[0] : null;
    return shape
      ? [{ id: station.id.replace("station-", ""), centre: geometry.anchors[station.id], halfWidth: shape.width / 2, reach: round((shape.height - shape.width) / 2) }]
      : [];
  });
}

/**
 * The map stops each line at the side of a pill, some short of it. The pill is
 * slimmer here, so those ends run on to its centre and meet underneath it.
 */
function joinPills(points: readonly number[], pills: ReturnType<typeof pillStations>) {
  const joined = [...points];
  for (const [end, next] of [[0, 2], [joined.length - 2, joined.length - 4]]) {
    const pill = pills.find(({ centre, halfWidth, reach }) =>
      Math.abs(joined[end] - centre.x) <= halfWidth && Math.abs(joined[end + 1] - centre.y) <= reach + halfWidth);
    if (!pill) continue;
    joined[end] = pill.centre.x;
    joined[end + 1] = joined[next + 1];
  }
  return joined;
}

function linePaths(networkSlug: TransitGuideNetworkSlug, route: TransitGuideRoute) {
  const prefix = `regional-route-${route.number.toLowerCase()}-`;
  const { geometry } = DIAGRAMS[networkSlug];
  const pills = pillStations(geometry);
  return geometry.lines
    .filter((line) => networkSlug === "ttc" ? line.id === route.id : line.id.startsWith(prefix) && line.id.endsWith("-path"))
    .map((line) => {
      const points = joinPills(line.points, pills);
      let path = "";
      for (let index = 0; index + 1 < points.length; index += 2) {
        path += `${index ? "L" : "M"}${round(points[index])} ${round(points[index + 1])}`;
      }
      return path;
    });
}

/**
 * Station dots by station id, as zero-length strokes: a round cap draws the dot,
 * and a station drawn as a pill (Union on GO/UP) or as linked platforms gets a longer one.
 */
function stationDots(networkSlug: TransitGuideNetworkSlug) {
  const { geometry, partSuffix } = DIAGRAMS[networkSlug];
  const parts = new Map<string, Point[]>();
  for (const [anchorId, point] of Object.entries(geometry.anchors)) {
    const id = anchorId.replace("station-", "");
    const base = id.replace(partSuffix, "");
    if (base !== id) parts.set(base, [...(parts.get(base) ?? []), point]);
  }
  const dots = new Map<string, string>();
  for (const [anchorId, point] of Object.entries(geometry.anchors)) {
    const id = anchorId.replace("station-", "");
    if (id !== id.replace(partSuffix, "")) continue;
    dots.set(id, `M${round(point.x)} ${round(point.y)}h0`);
  }
  for (const [id, points] of parts) {
    dots.set(id, points.map((point, index) => `${index ? "L" : "M"}${round(point.x)} ${round(point.y)}`).join("") + (points.length === 1 ? "h0" : ""));
  }
  for (const { id, centre, reach } of pillStations(geometry)) {
    dots.set(id, `M${round(centre.x)} ${round(centre.y) - reach}v${reach * 2}`);
  }
  return dots;
}

function labelCorners({ box, matrix: [a, b, c, d, e, f] }: PreparedStationLabel): Point[] {
  return [
    [box.x, box.y],
    [box.x + box.width, box.y],
    [box.x + box.width, box.y + box.height],
    [box.x, box.y + box.height],
  ].map(([x, y]) => ({ x: a * x + c * y + e, y: b * x + d * y + f }));
}

function boundsOf(points: Point[], padding: number): Box {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const x = Math.min(...xs) - padding;
  const y = Math.min(...ys) - padding;
  return { x, y, width: Math.max(...xs) + padding - x, height: Math.max(...ys) + padding - y };
}

/** Keeps a view's start within a span, or centres it when the span is smaller. */
const clampStart = (start: number, size: number, from: number, span: number) =>
  span < size ? from + (span - size) / 2 : Math.min(Math.max(start, from), from + span - size);

function lineAndLabelPoints(geometry: PreparedMapGeometry): Point[] {
  const linePoints = geometry.lines.flatMap((line) =>
    line.points.flatMap((x, index) => (index % 2 ? [] : [{ x, y: line.points[index + 1] }])));
  return [...linePoints, ...geometry.labels.flatMap(labelCorners)];
}

const viewBoxOf = (box: Box) => [box.x, box.y, box.width, box.height].map(round).join(" ");

function StationDot({ path }: { path: string }) {
  return (
    <>
      <path className={styles.diagramDotEdge} d={path} />
      <path className={styles.diagramDot} d={path} />
    </>
  );
}

/** The map's name boxes are this many font sizes high per line of text. */
const LABEL_BOX_RATIO = 1.435;

/** A station's name where, and as large as, the System Map draws it. */
function StationLabel({ label, name, font: baseFont }: { label: PreparedStationLabel; name: string; font: number }) {
  const { box } = label;
  const words = name.split(/ |(?<=-)/);
  // Two-line names are the base size; a taller single line is a larger name (a terminal's).
  const lineCount = Math.min(words.length, box.height > baseFont * 2.45 ? Math.round(box.height / (baseFont * 1.35)) : 1);
  const font = lineCount > 1 ? baseFont : box.height / LABEL_BOX_RATIO;
  const perLine = Math.ceil(words.length / lineCount);
  const lines = Array.from({ length: Math.ceil(words.length / perLine) }, (_, index) =>
    words.slice(index * perLine, (index + 1) * perLine).join(" ").replace("- ", "-"));
  const step = box.height / lines.length;
  return (
    <text
      transform={matrixTransform(label.matrix.map((value) => Number(value.toFixed(3))))}
      fontSize={round(font)}
      fontWeight={font > baseFont * 1.1 ? 700 : 400}
    >
      {lines.map((line, index) => (
        <tspan key={line} x={round(box.x)} y={round(box.y + step * (index + 0.5) + font * 0.35)}>{line}</tspan>
      ))}
    </text>
  );
}

/** The whole network: each line opens its guide, and with `labelled` each station does too. */
export function NetworkDiagram({
  networkSlug,
  labelled = false,
  highlightRouteId,
}: {
  networkSlug: TransitGuideNetworkSlug;
  labelled?: boolean;
  highlightRouteId?: string;
}) {
  const { geometry, routes, stations, unit, font } = DIAGRAMS[networkSlug];
  const dots = stationDots(networkSlug);
  const highlighted = routes.find((route) => route.id === highlightRouteId);
  const bounds = labelled
    ? boundsOf(lineAndLabelPoints(geometry), 60 * unit)
    : boundsOf(lineAndLabelPoints({ ...geometry, labels: [] }), 130 * unit);
  // Drawn small, a dot per stop reads as a dashed line, so only ends and connections keep one.
  const landmarks = new Set((highlighted ? [highlighted] : routes).flatMap((route) => {
    const stops = guideRouteStops(route);
    return stops
      .filter(({ station, branchFrom }, index) => index === 0 || index === stops.length - 1 || branchFrom || station.routes.length > 1)
      .map(({ station }) => station.id);
  }));
  const plainDots = [...dots]
    .filter(([id]) => landmarks.has(id))
    .map(([, path]) => path)
    .join("");

  // Pointer shortcuts only: every link here is also in the page's own lists.
  return (
    <svg
      className={styles.diagram}
      viewBox={viewBoxOf(bounds)}
      style={{ "--map-unit": unit } as CSSProperties}
      aria-hidden="true"
      data-diagram={networkSlug}
    >
      <g className={styles.diagramLines}>
        {routes.map((route) => (
          <a
            key={route.id}
            href={routeGuidePath(route)}
            tabIndex={-1}
            className={highlighted && highlighted !== route ? styles.diagramLineDimmed : undefined}
          >
            <title>{route.name}</title>
            {linePaths(networkSlug, route).map((path) => (
              <g key={path}>
                <path className={styles.diagramHit} d={path} />
                <path className={styles.diagramLine} d={path} pathLength={1} stroke={route.color} />
              </g>
            ))}
          </a>
        ))}
      </g>
      {labelled ? stations.map((station) => {
        const label = geometry.labels.find((candidate) => candidate.stationId === station.id);
        const dot = dots.get(station.id);
        return (
          <a key={station.id} href={stationGuidePath(station)} tabIndex={-1} className={styles.diagramStation} data-landmark={landmarks.has(station.id) || undefined}>
            {dot ? <StationDot path={dot} /> : null}
            {label ? <StationLabel label={label} name={station.name} font={font} /> : null}
          </a>
        );
      }) : <g className={styles.diagramDotsPlain}><StationDot path={plainDots} /></g>}
    </svg>
  );
}

/** The part of the map around one station, with the lines that serve it at full strength. */
export function StationLocator({ station }: { station: TransitGuideStation }) {
  const { geometry, routes, stations, unit, font, locator } = DIAGRAMS[station.networkSlug];
  const dots = stationDots(station.networkSlug);
  const ownDot = dots.get(station.id);
  const label = geometry.labels.find((candidate) => candidate.stationId === station.id);
  const partIds = Object.keys(geometry.anchors).filter((id) =>
    id.replace("station-", "").replace(DIAGRAMS[station.networkSlug].partSuffix, "") === station.id);
  const centre = partIds.map((id) => geometry.anchors[id]);
  // The name belongs to the station, so the view centres on both.
  const focus = boundsOf([...centre, ...(label ? labelCorners(label) : [])], 0);
  const map = boundsOf(lineAndLabelPoints(geometry), 120 * unit);
  const view: Box = {
    x: clampStart(focus.x + focus.width / 2 - locator.width / 2, locator.width, map.x, map.width),
    y: clampStart(focus.y + focus.height / 2 - locator.height / 2, locator.height, map.y, map.height),
    ...locator,
  };
  const margin = 50 * unit;
  const inView = (point: Point) =>
    point.x > view.x + margin && point.x < view.x + view.width - margin &&
    point.y > view.y + margin && point.y < view.y + view.height - margin;

  return (
    <svg
      className={`${styles.diagram} ${styles.locator}`}
      viewBox={viewBoxOf(view)}
      style={{ "--map-unit": unit } as CSSProperties}
      aria-hidden="true"
      data-diagram="locator"
    >
      <g>
        {routes.map((route) => (
          <g
            key={route.id}
            className={station.routes.some((candidate) => candidate.id === route.id) ? undefined : styles.diagramLineDimmed}
          >
            {linePaths(station.networkSlug, route).map((path) => (
              <path key={path} className={styles.diagramLine} d={path} stroke={route.color} />
            ))}
          </g>
        ))}
      </g>
      {ownDot ? <path className={styles.diagramHalo} d={ownDot} /> : null}
      {stations.map((candidate) => {
        const candidateLabel = geometry.labels.find((entry) => entry.stationId === candidate.id);
        const dot = dots.get(candidate.id);
        if (!candidateLabel || !dot || (candidate !== station && !labelCorners(candidateLabel).every(inView))) return null;
        return (
          <a
            key={candidate.id}
            href={candidate === station ? undefined : stationGuidePath(candidate)}
            tabIndex={-1}
            className={candidate === station ? `${styles.diagramStation} ${styles.diagramStationCurrent}` : styles.diagramStation}
          >
            <StationDot path={dot} />
            <StationLabel label={candidateLabel} name={candidate.name} font={font} />
          </a>
        );
      })}
    </svg>
  );
}

/** A line as the strip map above a train door: one dot per stop, larger where riders can change lines. */
export function LineStrip({ route, detailed = false }: { route: TransitGuideRoute; detailed?: boolean }) {
  const stops = guideRouteStops(route);
  const main = stops.filter((stop) => !stop.branchFrom);
  return (
    <span
      className={detailed ? `${styles.strip} ${styles.stripDetailed}` : styles.strip}
      style={{ "--line-color": route.color } as CSSProperties}
      aria-hidden="true"
    >
      {main.map(({ station }) => {
        const transfers = station.routes.filter((candidate) => candidate.id !== route.id);
        const branch = detailed ? stops.find((stop) => stop.branchFrom === station)?.station : undefined;
        return (
          <span
            key={station.id}
            className={styles.stripStop}
            data-transfer={transfers.length > 0 || undefined}
            title={detailed ? station.name : undefined}
          >
            {detailed && transfers.length > 0 && transfers.length < 3 ? (
              <span className={styles.stripTransfers}>
                {transfers.map((transfer) => (
                  <TransitLineBadge key={transfer.id} lineId={transfer.id} size={20} decorative />
                ))}
              </span>
            ) : null}
            {branch ? <span className={styles.stripBranch}>{branch.name}</span> : null}
          </span>
        );
      })}
    </span>
  );
}
