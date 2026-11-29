import type {
  ActiveAlert,
  DelayAlert,
  ImpactKind,
  ImpactSelection,
  NetworkSegment,
  PlannedClosure,
  ReducedSpeedZone,
  StationNodeImpact,
} from "./linewatch-data.ts";

const IMPACT_KIND_ORDER: ImpactKind[] = [
  "suspension",
  "delay",
  "reduced-speed-zone",
  "planned-closure",
];

type StationImpactTypeData = {
  networkSegments: NetworkSegment[];
  stationNodeImpacts: StationNodeImpact[];
};

type StationImpactSelectionData = {
  activeAlerts: ActiveAlert[];
  delays: DelayAlert[];
  plannedClosures: PlannedClosure[];
  reducedSpeedZones: ReducedSpeedZone[];
};

type StationImpactRouteData = StationImpactTypeData & StationImpactSelectionData;

export function distinctStationImpacts<T extends { id: string }>(
  impacts: T[],
  data: StationImpactSelectionData,
): T[] {
  const impactsByCanonicalSelection = new Map<string, T>();
  for (const impact of impacts) {
    const selection = stationImpactSelection(impact.id, data);
    const identity = selection
      ? `${selection.kind}|${selection.id}`
      : `source-alert|${impact.id}`;
    if (!impactsByCanonicalSelection.has(identity)) {
      impactsByCanonicalSelection.set(identity, impact);
    }
  }
  return [...impactsByCanonicalSelection.values()];
}

export function stationImpactSelection(
  impactId: string,
  data: StationImpactSelectionData,
): NonNullable<ImpactSelection> | null {
  const reducedSpeedZone = data.reducedSpeedZones.find(
    (impact) => impact.id === impactId || impact.sourceAlertIds.includes(impactId),
  );
  if (reducedSpeedZone) return { kind: "reduced-speed-zone", id: reducedSpeedZone.id };

  const activeAlert = data.activeAlerts.find(
    (impact) => impact.id === impactId || impact.relatedPlannedClosureId === impactId,
  );
  if (activeAlert) {
    const kind = activeAlert.severity === "planned"
      ? "planned-closure"
      : activeAlert.severity === "suspension"
        ? "suspension"
        : "delay";
    return { kind, id: activeAlert.id };
  }

  const delay = data.delays.find((impact) => impact.id === impactId || impact.relatedPlannedClosureId === impactId);
  if (delay) return { kind: "delay", id: delay.id };

  const plannedClosure = data.plannedClosures.find((impact) => impact.id === impactId);
  if (plannedClosure) return { kind: "planned-closure", id: plannedClosure.id };

  return null;
}

export function stationImpactKindsByStation(data: StationImpactTypeData) {
  const kindsByStation = new Map<string, Set<ImpactKind>>();
  const add = (stationId: string | undefined, kind: ImpactKind) => {
    if (!stationId) return;
    const kinds = kindsByStation.get(stationId) ?? new Set<ImpactKind>();
    kinds.add(kind);
    kindsByStation.set(stationId, kinds);
  };

  for (const impact of data.stationNodeImpacts) {
    add(impact.stationId, impact.kind);
  }

  for (const segment of data.networkSegments) {
    for (const impact of segment.impacts ?? []) {
      add(segment.stationAId, impact.kind);
      add(segment.stationBId, impact.kind);
    }
  }

  return new Map(
    [...kindsByStation].map(([stationId, kinds]) => [
      stationId,
      IMPACT_KIND_ORDER.filter((kind) => kinds.has(kind)),
    ]),
  );
}

export function stationImpactSelectionsByStation(data: StationImpactRouteData) {
  const selectionsByStation = new Map<string, Map<string, NonNullable<ImpactSelection>>>();
  const add = (stationId: string | undefined, impactId: string) => {
    if (!stationId) return;
    const selection = stationImpactSelection(impactId, data);
    if (!selection) return;
    const selections = selectionsByStation.get(stationId) ?? new Map<string, NonNullable<ImpactSelection>>();
    selections.set(`${selection.kind}|${selection.id}`, selection);
    selectionsByStation.set(stationId, selections);
  };

  for (const impact of data.stationNodeImpacts) {
    add(impact.stationId, impact.cardId);
  }

  const segmentsById = new Map(data.networkSegments.map((segment) => [segment.id, segment]));
  for (const segment of data.networkSegments) {
    for (const impact of segment.impacts ?? []) {
      add(segment.stationAId, impact.cardId);
      add(segment.stationBId, impact.cardId);
    }
  }

  for (const closure of data.plannedClosures) {
    for (const segmentId of closure.previewSegmentIds) {
      const segment = segmentsById.get(segmentId);
      add(segment?.stationAId, closure.id);
      add(segment?.stationBId, closure.id);
    }
  }

  return new Map(
    [...selectionsByStation].map(([stationId, selections]) => [stationId, [...selections.values()]]),
  );
}

export function plannedClosuresForStation<T extends Pick<PlannedClosure, "id" | "previewSegmentIds" | "previewStationIds">>(
  stationId: string,
  plannedClosures: T[],
  networkSegments: Pick<NetworkSegment, "id" | "stationAId" | "stationBId">[],
): T[] {
  const stationSegmentIds = new Set(
    networkSegments
      .filter((segment) => segment.stationAId === stationId || segment.stationBId === stationId)
      .map((segment) => segment.id),
  );

  return plannedClosures.filter((closure) =>
    closure.previewStationIds?.includes(stationId)
    || closure.previewSegmentIds.some((segmentId) => stationSegmentIds.has(segmentId)),
  );
}

/**
 * Canonical impact IDs (active alerts, delays, planned closures, and Reduced Speed Zones)
 * involving any station in `savedStationIds`, via station node impacts, adjacent segments,
 * or planned closure station/segment previews.
 */
export function savedStationImpactIds(
  data: {
    networkSegments?: Pick<NetworkSegment, "id" | "stationAId" | "stationBId" | "impacts" | "alertId" | "reducedSpeedZoneIds">[];
    stationNodeImpacts?: Pick<StationNodeImpact, "stationId" | "cardId">[];
    activeAlerts?: Pick<ActiveAlert, "id" | "severity" | "affectedSegmentIds" | "relatedPlannedClosureId">[];
    delays?: Pick<DelayAlert, "id" | "affectedSegmentIds" | "relatedPlannedClosureId">[];
    plannedClosures?: Pick<PlannedClosure, "id" | "previewSegmentIds" | "previewStationIds">[];
    reducedSpeedZones?: Pick<ReducedSpeedZone, "id" | "affectedSegmentIds" | "sourceAlertIds">[];
  },
  savedStationIds: ReadonlySet<string>,
): Set<string> {
  const ids = new Set<string>();
  if (savedStationIds.size === 0) return ids;

  const selectionData: StationImpactSelectionData = {
    activeAlerts: (data.activeAlerts ?? []) as ActiveAlert[],
    delays: (data.delays ?? []) as DelayAlert[],
    plannedClosures: (data.plannedClosures ?? []) as PlannedClosure[],
    reducedSpeedZones: (data.reducedSpeedZones ?? []) as ReducedSpeedZone[],
  };
  const addImpact = (impactId: string | null | undefined) => {
    if (!impactId) return;
    ids.add(impactId);
    const resolved = stationImpactSelection(impactId, selectionData);
    if (resolved) ids.add(resolved.id);
  };

  const savedSegmentIds = new Set<string>();
  for (const segment of data.networkSegments ?? []) {
    if (
      (segment.stationAId && savedStationIds.has(segment.stationAId))
      || (segment.stationBId && savedStationIds.has(segment.stationBId))
    ) {
      savedSegmentIds.add(segment.id);
      for (const impact of segment.impacts ?? []) {
        addImpact(impact.cardId);
      }
      addImpact(segment.alertId);
      for (const rszId of segment.reducedSpeedZoneIds ?? []) {
        addImpact(rszId);
      }
    }
  }

  for (const impact of data.stationNodeImpacts ?? []) {
    if (savedStationIds.has(impact.stationId)) {
      addImpact(impact.cardId);
    }
  }

  const savedClosureIds = new Set<string>();
  for (const closure of data.plannedClosures ?? []) {
    if (
      (closure.previewStationIds ?? []).some((stationId) => savedStationIds.has(stationId))
      || (closure.previewSegmentIds ?? []).some((segmentId) => savedSegmentIds.has(segmentId))
    ) {
      savedClosureIds.add(closure.id);
      addImpact(closure.id);
    }
  }

  for (const alert of data.activeAlerts ?? []) {
    if (
      (alert.affectedSegmentIds ?? []).some((segmentId) => savedSegmentIds.has(segmentId))
      || (alert.relatedPlannedClosureId && savedClosureIds.has(alert.relatedPlannedClosureId))
    ) {
      ids.add(alert.id);
    }
  }

  for (const delay of data.delays ?? []) {
    if (
      (delay.affectedSegmentIds ?? []).some((segmentId) => savedSegmentIds.has(segmentId))
      || (delay.relatedPlannedClosureId && savedClosureIds.has(delay.relatedPlannedClosureId))
    ) {
      ids.add(delay.id);
    }
  }

  for (const rsz of data.reducedSpeedZones ?? []) {
    if ((rsz.affectedSegmentIds ?? []).some((segmentId) => savedSegmentIds.has(segmentId))) {
      ids.add(rsz.id);
    }
  }

  return ids;
}
