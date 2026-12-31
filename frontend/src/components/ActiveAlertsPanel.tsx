"use client";

import { useMemo } from "react";
import { impactDirectionLabel } from "../app/entire-line";
import { unplannedIncidentAge } from "../app/incident-age";
import { useDashboardData } from "../app/DataContext";
import { AlertTriangle, Bus } from "lucide-react";
import { PanelHeader } from "./PanelHeader";
import type { ActiveAlert, ImpactKind, ImpactSelection } from "../app/linewatch-data";
import { useScrollSelectedImpactCard } from "../hooks/useScrollSelectedImpactCard";
import { MetadataGrid, CardSource, RelatedPlannedClosureButton, ImpactCardShell, plannedAdvisoryWindowRows, replacementServiceRows } from "./ImpactCardFields";
import { getOverlappingImpactRefs, OverlappingImpactRefs } from "./ImpactOverlapRefs";
import { filterAndSortImpacts, type ImpactListSort } from "../app/impact-list-controls";
import { ImpactListToolbar } from "./ImpactListToolbar";
import { dashboardImpactSourcesLabel } from "../app/dashboard-source-label";
import { CompactImpactListItem, CompactImpactTimeValue } from "./CompactImpactListItem";
import { useImpactListState } from "../hooks/useImpactListState";
import { useImpactListView } from "../hooks/useImpactListView";
import { ImpactTypeIcon } from "./ImpactTypeIcon";
import { PlannedAdvisoryProgress } from "./PlannedAdvisoryProgress";
import { relatedPlannedClosureId } from "../app/related-planned-closure";
import { alertCauseReason } from "../app/alert-cause";

interface Props {
  selection: ImpactSelection;
  onSelectImpact: (selection: ImpactSelection) => void;
  onSelectRelatedImpact?: (selection: ImpactSelection) => void;
  onReturnToMap?: () => void;
  /** Where an active card's Back action returns, e.g. "Back to Search Results". */
  returnToMapLabel?: string;
  onBack?: () => void;
  onClose?: () => void;
  onFocusMap?: () => void;
  initialLineId?: string | null;
  embedded?: boolean;
  externalQuery?: string;
  externalSort?: ImpactListSort;
  showImpactTypeIndicator?: boolean;
  mapActionVariant?: "icon-only" | "labeled";
}

function impactKindForAlert(alert: ActiveAlert): ImpactKind {
  switch (alert.severity) {
    case "delay":
      return "delay";
    default:
      return "suspension";
  }
}

export function ActiveAlertsPanel({
  selection,
  onSelectImpact,
  onSelectRelatedImpact = onSelectImpact,
  onReturnToMap,
  returnToMapLabel,
  onBack,
  onClose,
  onFocusMap,
  initialLineId,
  embedded = false,
  externalQuery,
  externalSort,
  showImpactTypeIndicator = false,
  mapActionVariant,
}: Props) {
  const dashboard = useDashboardData();
  const { activeAlerts, reducedSpeedZones, delays, plannedClosures, networkSegments, stationNodeImpacts } = dashboard;
  const [lineId, setLineId] = useImpactListState("alerts:line", initialLineId ?? "all");
  const [query, setQuery] = useImpactListState("alerts:query", "");
  const [sort, setSort] = useImpactListState<ImpactListSort>("alerts:sort", "updated");
  const { viewMode, setViewMode } = useImpactListView();
  const effectiveQuery = externalQuery ?? query;
  const effectiveSort = externalSort ?? sort;
  const visibleAlerts = useMemo(() => filterAndSortImpacts(activeAlerts, { lineId, query: effectiveQuery, sort: effectiveSort }), [activeAlerts, lineId, effectiveQuery, effectiveSort]);
  const lineIds = useMemo(() => [...new Set(activeAlerts.map((alert) => alert.lineId))].sort(), [activeAlerts]);
  useScrollSelectedImpactCard(selection, "suspension");

  if (embedded && visibleAlerts.length === 0) return null;

  const handleAlertClick = (alert: ActiveAlert) => {
    const alertImpactKind = impactKindForAlert(alert);
    onSelectImpact({ kind: alertImpactKind, id: alert.id });
    onFocusMap?.();
  };

  return (
    <section className={`panel min-w-0 border border-transparent rounded-2xl ${embedded ? "embedded-impact-panel" : ""}`}>
      <PanelHeader
        title="Suspensions"
        icon={<AlertTriangle className="w-5 h-5 text-red-500 shrink-0" aria-hidden="true" />}
        onBack={onBack}
        onClose={onClose}
        metadata={
          <>
            <span className="panel-header-badge alert-count-badge shrink-0">
              {activeAlerts.length} {activeAlerts.length === 1 ? "Alert" : "Alerts"}
            </span>
            <CardSource source={dashboardImpactSourcesLabel(dashboard, activeAlerts.map((alert) => alert.source))} />
          </>
        }
      />
      {activeAlerts.length > 0 ? (
        <ImpactListToolbar
          noun="suspensions"
          totalCount={activeAlerts.length}
          visibleCount={visibleAlerts.length}
          lineIds={lineIds}
          lineCounts={Object.fromEntries(lineIds.map((id) => [id, filterAndSortImpacts(activeAlerts, { lineId: id, query: effectiveQuery, sort: effectiveSort }).length]))}
          lineId={lineId}
          onLineIdChange={setLineId}
          query={query}
          onQueryChange={setQuery}
          sort={sort}
          onSortChange={setSort}
          sortOptions={[
            { value: "updated", label: "Updated" },
            { value: "line", label: "Line" },
            { value: "location", label: "Location" },
          ]}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
        />
      ) : null}
      <div className={`alert-stack min-w-0 p-3 flex flex-col gap-2 ${viewMode === "list" ? "is-list-view" : ""} ${visibleAlerts.length === 0 ? "is-empty" : ""}`}>
        {visibleAlerts.length === 0 ? (
          <div className="text-center py-4 text-sm text-slate-500 dark:text-slate-400 font-medium">
            {activeAlerts.length === 0 ? "No Suspensions" : "No suspensions match these filters"}
          </div>
        ) : (
          visibleAlerts.map((alert) => {
            const cause = alertCauseReason(alert.cause);
            const alertImpactKind = impactKindForAlert(alert);
            const closureId = relatedPlannedClosureId(alert, plannedClosures);
            const isActive = selection?.id === alert.id && selection?.kind === alertImpactKind;
            // A GO/UP closure naming no place ("Exact location not given") has nothing to show on the map.
            const hasMapTarget = (alert.affectedSegmentIds?.length ?? 0) > 0
              || stationNodeImpacts.some((impact) => impact.cardId === alert.id);
            const overlappingImpacts = getOverlappingImpactRefs(
              { kind: alertImpactKind, id: alert.id, segmentIds: alert.affectedSegmentIds ?? [] },
              { networkSegments, activeAlerts, delays, reducedSpeedZones, plannedClosures, stationNodeImpacts },
            );

            if (viewMode === "list") {
              return (
                <CompactImpactListItem
                  hideTypeLabel={!showImpactTypeIndicator}
                  key={alert.id}
                  impactId={alert.id}
                  lineId={alert.lineId}
                  lineNumber={alert.lineNumber}
                  title={alert.title}
                  location={alert.location}
                  direction={impactDirectionLabel(alert)}
                  facts={[
                    ...(cause ? [{ column: 1 as const, label: "Cause", value: cause }] : []),
                    { column: 2, label: "Started", value: <CompactImpactTimeValue timestamp={alert.startedAt} age={unplannedIncidentAge(alert, dashboard, closureId)} /> },
                    { column: 3, label: "Updated", value: <CompactImpactTimeValue timestamp={alert.updatedAt} fallback={alert.updatedAgo} /> },
                    ...(alert.resolution ? [{ column: 4 as const, label: "Est. Resolution", value: alert.resolution }] : []),
                  ]}
                  status={alert.shuttle ? <><Bus size={11} /> Shuttle</> : null}
                  mapUnavailable={!hasMapTarget}
                  mapActionLabel={isActive && onReturnToMap ? "Back" : "View"}
                  mapBackLabel={returnToMapLabel}
                  active={isActive}
                  toneClassName="suspension-card-border"
                  details={closureId ? (
                    <RelatedPlannedClosureButton closureId={closureId} onSelectImpact={onSelectRelatedImpact} />
                  ) : undefined}
                  onShowOnMap={isActive && onReturnToMap ? onReturnToMap : () => handleAlertClick(alert)}
                />
              );
            }

            return (
              <div
                key={alert.id}
                data-impact-card-id={alert.id}
                className={`alert-card min-w-0 w-full text-left p-3 rounded-lg suspension-card-border transition-all ${
                  isActive ? "!bg-blue-50 dark:!bg-blue-950 is-active" : ""
                }`}
              >
                <ImpactCardShell
                  impactId={alert.id}
                  lineId={alert.lineId}
                  lineNumber={alert.lineNumber}
                  title={alert.title}
                  description={alert.description}
                  location={alert.location}
                  direction={impactDirectionLabel(alert)}
                  isMapActive={isActive}
                  mapUnavailable={!hasMapTarget}
                  onReturnToMap={onReturnToMap}
                  mapBackLabel={returnToMapLabel}
                  onMapAction={() => handleAlertClick(alert)}
                  onFocusMap={onFocusMap}
                  mapActionVariant={mapActionVariant}
                  badges={closureId || showImpactTypeIndicator || alert.shuttle ? (
                    <>
                      {closureId ? (
                        <RelatedPlannedClosureButton closureId={closureId} onSelectImpact={onSelectRelatedImpact} />
                      ) : null}
                      {showImpactTypeIndicator ? (
                        <span className={`impact-card-type-badge ${impactKindForAlert(alert)}`}>
                          <ImpactTypeIcon kind={impactKindForAlert(alert)} size={13} />
                          {impactKindForAlert(alert) === "delay" ? "Delay" : "Active Alert"}
                        </span>
                      ) : null}
                      {alert.shuttle ? (
                        <span className="impact-card-service-badge shuttle">
                          <Bus size={11} />
                          Shuttle
                        </span>
                      ) : null}
                    </>
                  ) : undefined}
                  overlaps={(
                    <OverlappingImpactRefs
                      overlaps={overlappingImpacts}
                      onSelectImpact={onSelectRelatedImpact}
                      label="Overlapping Impacts"
                    />
                  )}
                />
                
                <div className="divider-seam-top mt-3 w-full min-w-0">
                  {closureId ? (
                    <PlannedAdvisoryProgress
                      closure={plannedClosures.find((item) => item.id === closureId)}
                      offline={Boolean(dashboard.snapshot)}
                    />
                  ) : null}
                  <MetadataGrid
                    className="no-border"
                    cause={alert.cause}
                    resolution={alert.resolution}
                    reason={alert.reason}
                    targetRemoval={alert.targetRemoval}
                    startedAt={alert.startedAt}
                    startedAge={unplannedIncidentAge(alert, dashboard, closureId)}
                    updatedAt={alert.updatedAt}
                    updatedAgo={alert.updatedAgo}
                    leadingRows={plannedAdvisoryWindowRows(closureId, plannedClosures)}
                    extraRows={replacementServiceRows(alert)}
                  />
                </div>
                
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
