"use client";

import { FilterSearchRow } from "./FilterSearchRow";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SurfaceNoticesPanel } from "./SurfaceNoticesPanel";
import { getSurfaceNotices, type SurfaceNoticeResponse } from "../app/surface-notice-data";
import { matchesNoticeFilters } from "../app/notice-filters";
import { Info, Search, Megaphone } from "lucide-react";
import { lineAdvisoryNotices, lineServiceNotices } from "../app/line-advisories";
import { PanelHeader } from "./PanelHeader";
import type { ImpactSelection } from "../app/linewatch-data";
import type { ImpactListSort } from "../app/impact-list-controls";
import { useImpactListView } from "../hooks/useImpactListView";
import { impactDirectionLabel } from "../app/entire-line";
import { useDashboardData } from "../app/DataContext";
import { countReducedSpeedZones } from "../app/reduced-speed-zone-count";
import { ImpactListViewToggle, ToolbarSelectMenu } from "./ImpactListToolbar";
import { TransitLineBadge, transitLineName } from "./TransitLineBadge";
import { ImpactTypeIcon } from "./ImpactTypeIcon";
import { ActiveAlertsPanel } from "./ActiveAlertsPanel";
import { DelaysPanel } from "./DelaysPanel";
import { ReducedSpeedZonesPanel } from "./ReducedSpeedZonesPanel";
import { PlannedClosuresPanel } from "./PlannedClosuresPanel";
import { NotificationTapNotice } from "./NotificationTapNotice";
import type { NotificationTapNotice as TapNoticeValue } from "../app/notification-target";

/** "possible-impacts": a GO/UP line's advisories (line-advisories.ts), the notices its pill counts. */
export type LineImpactCategory = "all" | "alerts" | "delays" | "reduced-speed-zones" | "closures" | "possible-impacts" | "notices";
type LineImpactSort = "updated" | "type" | "location";

type Props = {
  lineId: string;
  /** The filter the panel opens on: a line's Possible Impacts and Service Notices pills open on theirs. */
  initialCategory?: LineImpactCategory;
  selection: ImpactSelection;
  onSelectImpact: (selection: ImpactSelection) => void;
  onSelectRelatedImpact?: (selection: ImpactSelection) => void;
  onReturnToMap?: () => void;
  returnToMapLabel?: string;
  onBack?: () => void;
  onClose?: () => void;
  onFocusMap?: () => void;
  /** Explains a notification tap that landed here because its advisory is no longer listed. */
  tapNotice?: TapNoticeValue | null;
};

const CATEGORY_LABELS: Record<Exclude<LineImpactCategory, "all">, string> = {
  alerts: "Suspensions",
  delays: "Delays",
  "reduced-speed-zones": "Reduced Speed Zones",
  closures: "Planned Advisories",
  "possible-impacts": "Possible Impacts",
  notices: "Service Notices",
};

/**
 * Whether the filter chips stay on one line only without their icons: then they drop them, and wrap
 * only when they would still overflow. `compact` says whether they show without icons now.
 */
function chipsFitOnlyWithoutIcons(row: HTMLElement, compact: boolean): boolean {
  const style = getComputedStyle(row);
  const available = row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const chips = [...row.children] as HTMLElement[];
  let width = (parseFloat(style.columnGap) || 0) * Math.max(0, chips.length - 1);
  let iconSpace = 0;
  for (const chip of chips) {
    width += chip.getBoundingClientRect().width;
    const icon = chip.querySelector(":scope > svg");
    if (icon) iconSpace += (Number(icon.getAttribute("width")) || 16) + (parseFloat(getComputedStyle(chip).columnGap) || 0);
  }
  const withIcons = compact ? width + iconSpace : width;
  return withIcons > available + 0.5 && withIcons - iconSpace <= available + 0.5;
}

function matchesQuery(item: { lineId: string; title: string; location: string; description?: string; displayDirection?: string | null; wholeLine?: boolean | null; cause?: string | null }, query: string) {
  if (!query) return true;
  return [item.title, item.location, item.description, item.displayDirection, impactDirectionLabel(item), item.cause]
    .filter(Boolean)
    .join(" ")
    .toLocaleLowerCase()
    .includes(query);
}

export function LineImpactsPanel({ lineId, initialCategory, selection, onSelectImpact, onSelectRelatedImpact, onReturnToMap, returnToMapLabel, onBack, onClose, onFocusMap, tapNotice = null }: Props) {
  const dashboard = useDashboardData();
  const [tapNoticeDismissed, setTapNoticeDismissed] = useState(false);
  const { viewMode, setViewMode } = useImpactListView();
  const line = dashboard.lineStatuses.find((candidate) => candidate.id === lineId);
  const [noticesResponse, setNoticesResponse] = useState<SurfaceNoticeResponse | null>(null);
  useEffect(() => {
    if (dashboard.networkId !== "regional") return;
    let active = true;
    const load = async () => {
      const result = await getSurfaceNotices({ networkId: "regional" });
      if (active) setNoticesResponse(result.data);
    };
    void load();
    const interval = window.setInterval(load, 30_000);
    window.addEventListener("online", load);
    return () => { active = false; window.clearInterval(interval); window.removeEventListener("online", load); };
  }, [dashboard.networkId]);
  // The line's advisories, listed once under Possible Impacts: never again among its Service Notices.
  const advisoryNotices = useMemo(() => dashboard.networkId === "regional" && line ? lineAdvisoryNotices(line) : [],
    [dashboard.networkId, line]);
  const lineNotices = useMemo(() => lineServiceNotices(
    { number: line?.number ?? lineId.replace("regional-", ""), advisories: line?.advisories },
    noticesResponse?.fresh || noticesResponse?.savedAt ? noticesResponse.notices : [],
  ), [noticesResponse, line?.number, line?.advisories, lineId]);
  const [category, setCategory] = useState<LineImpactCategory>(initialCategory ?? "all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<LineImpactSort>("updated");

  const lineAlerts = useMemo(() => dashboard.activeAlerts.filter((item) => item.lineId === lineId), [dashboard.activeAlerts, lineId]);
  const lineDelays = useMemo(() => dashboard.delays.filter((item) => item.lineId === lineId), [dashboard.delays, lineId]);
  const lineZones = useMemo(() => dashboard.reducedSpeedZones.filter((item) => item.lineId === lineId), [dashboard.reducedSpeedZones, lineId]);
  const lineClosures = useMemo(() => dashboard.plannedClosures.filter((item) => item.lineId === lineId), [dashboard.plannedClosures, lineId]);
  const counts = {
    alerts: lineAlerts.length,
    delays: lineDelays.length,
    "reduced-speed-zones": countReducedSpeedZones(lineZones),
    closures: lineClosures.length,
    "possible-impacts": advisoryNotices.length,
    notices: lineNotices.length,
  };
  const totalCount = counts.alerts + counts.delays + counts["reduced-speed-zones"] + counts.closures;
  const noticeTotal = counts["possible-impacts"] + counts.notices;
  const totalEntries = totalCount + noticeTotal;
  const lineName = line?.name ?? transitLineName(lineId) ?? "Transit Line";
  const visibleCategories = (Object.keys(CATEGORY_LABELS) as Array<Exclude<LineImpactCategory, "all">>)
    .filter((key) => dashboard.networkId === "ttc" ? key !== "notices" && key !== "possible-impacts" : key !== "reduced-speed-zones");
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const categoryCounts = {
    alerts: lineAlerts.filter(item => matchesQuery(item, normalizedQuery)).length,
    delays: lineDelays.filter(item => matchesQuery(item, normalizedQuery)).length,
    "reduced-speed-zones": countReducedSpeedZones(lineZones.filter(item => matchesQuery(item, normalizedQuery))),
    closures: lineClosures.filter(item => matchesQuery(item, normalizedQuery)).length,
    "possible-impacts": advisoryNotices.filter(notice => matchesNoticeFilters(notice, { query }, Date.parse(noticesResponse?.generatedAt ?? ""))).length,
    notices: lineNotices.filter(notice => matchesNoticeFilters(notice, { query }, Date.parse(noticesResponse?.generatedAt ?? ""))).length,
  };
  const searchableItems = category === "alerts" ? lineAlerts
    : category === "delays" ? lineDelays
    : category === "reduced-speed-zones" ? lineZones
    : category === "closures" ? lineClosures
    : category === "notices" || category === "possible-impacts" ? []
    : [...lineAlerts, ...lineDelays, ...lineZones, ...lineClosures];
  const visiblePossibleImpactCount = category === "all" || category === "possible-impacts" ? categoryCounts["possible-impacts"] : 0;
  const visibleNoticeCount = (category === "all" || category === "notices" ? categoryCounts.notices : 0) + visiblePossibleImpactCount;
  const visibleItemCount = searchableItems.filter((item) => matchesQuery(item, normalizedQuery)).length + visibleNoticeCount;
  const filtersRef = useRef<HTMLDivElement>(null);
  const [compactFilters, setCompactFilters] = useState(false);
  const chipKey = visibleCategories.filter(key => categoryCounts[key] > 0 || key === category)
    .map(key => `${key}:${categoryCounts[key]}`).join(",");
  useLayoutEffect(() => {
    const row = filtersRef.current;
    if (!row) return;
    let active = true;
    const fit = () => { if (active) setCompactFilters(chipsFitOnlyWithoutIcons(row, row.hasAttribute("data-compact-chips"))); };
    fit();
    void document.fonts?.ready.then(fit);
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    return () => { active = false; observer.disconnect(); };
  }, [chipKey]);
  const sharedProps = { selection, onSelectImpact, onSelectRelatedImpact, onReturnToMap, returnToMapLabel, onFocusMap, initialLineId: lineId, embedded: true, showImpactTypeIndicator: true, externalQuery: query };
  const standardSort: ImpactListSort = sort === "location" ? "location" : "updated";

  return (
    <section className="panel line-impacts-panel min-w-0 border border-transparent rounded-2xl" data-line-impacts="true">
      <PanelHeader
        title={lineName}
        icon={<TransitLineBadge lineId={lineId} lineNumber={line?.number} lineName={line?.name} size={28} className="shrink-0" />}
        onBack={onBack}
        onClose={onClose}
        metadata={
          <span className="line-impact-total-badge shrink-0 rounded-full px-2 py-0.5 text-xs font-bold">
            {totalCount} {totalCount === 1 ? "Service Impact" : "Service Impacts"}{noticeTotal > 0 ? ` · ${noticeTotal} ${noticeTotal === 1 ? "Notice" : "Notices"}` : ""}
          </span>
        }
      />

      {tapNotice && !tapNoticeDismissed ? (
        <NotificationTapNotice notice={tapNotice} onDismiss={() => setTapNoticeDismissed(true)} />
      ) : null}

      <div ref={filtersRef} className="line-impact-category-filters" data-compact-chips={compactFilters ? "" : undefined} role="group" aria-label={`Filter ${lineName} impacts by alert type`}>
        <button type="button" data-category="all" aria-pressed={category === "all"} onClick={() => setCategory("all")}>
          <span>All</span><strong>{Object.values(categoryCounts).reduce((sum, count) => sum + count, 0)}</strong>
        </button>
        {visibleCategories.filter(key => categoryCounts[key] > 0 || key === category).map((key) => (
          <button key={key} type="button" data-category={key} aria-pressed={category === key} onClick={() => setCategory(key)}>
            {key === "notices" ? <Megaphone size={16} /> : key === "possible-impacts" ? <Info size={16} aria-hidden="true" /> : <ImpactTypeIcon kind={key === "alerts" ? "suspension" : key === "delays" ? "delay" : key === "reduced-speed-zones" ? "reduced-speed-zone" : "planned-closure"} size={16} />}
            <span>{CATEGORY_LABELS[key]}</span><strong>{categoryCounts[key]}</strong>
          </button>
        ))}
      </div>

      {totalEntries > 0 ? (
        <div className="impact-list-toolbar" aria-label={`Filter and sort ${lineName} impacts`}>
          <FilterSearchRow active={Boolean(query || category !== "all")} onReset={() => { setQuery(""); setCategory("all"); }}>
          <label className="impact-list-search">
            <Search size={14} aria-hidden="true" />
            <span className="sr-only">Search {lineName} impacts</span>
            <input type="search" className="submenu-search-input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={dashboard.networkId === "regional" ? "Search impacts and notices..." : "Search impacts..."} aria-label={`Search ${lineName} impacts`} />
          </label>
          </FilterSearchRow>
          <div className="impact-list-selects">
            <ToolbarSelectMenu
              ariaLabel={`Sort ${lineName} impacts`}
              prefix="Sort"
              value={sort}
              options={[
                { value: "updated", label: dashboard.networkId === "regional" ? "Impacts first · Updated" : "Updated" },
                { value: "type", label: "Alert Type" },
                { value: "location", label: "Location" },
              ]}
              onChange={setSort}
            />
            <ImpactListViewToggle noun={`${lineName} impacts`} viewMode={viewMode} onViewModeChange={setViewMode} />
          </div>
          <span className="sr-only" role="status">{visibleItemCount} matching impact cards</span>
        </div>
      ) : null}



      <div className={`line-impact-panel-stack ${visibleItemCount === 0 ? "is-empty" : ""}`}>
        {visibleItemCount === 0 ? (
          <div className="text-center py-6 text-sm text-slate-500 dark:text-slate-400 font-medium">
            {totalEntries === 0 ? `No current impacts or notices on ${lineName}` : "No items match these filters"}
          </div>
        ) : (
          <>
            {(category === "all" || category === "alerts") && counts.alerts > 0 ? <ActiveAlertsPanel {...sharedProps} externalSort={standardSort} /> : null}
            {(category === "all" || category === "delays") && counts.delays > 0 ? <DelaysPanel {...sharedProps} externalSort={standardSort} /> : null}
            {(category === "all" || category === "reduced-speed-zones") && lineZones.length > 0 ? <ReducedSpeedZonesPanel {...sharedProps} externalSort={standardSort} /> : null}
            {(category === "all" || category === "closures") && counts.closures > 0 ? <PlannedClosuresPanel {...sharedProps} externalSort={sort === "type" ? "soonest" : standardSort} /> : null}
            {visiblePossibleImpactCount > 0 ? (
              <div className="line-notice-section" data-possible-impacts="">
                <p className="line-notice-section-heading">Possible Impacts · Where or when is unclear; does not change line status</p>
                <SurfaceNoticesPanel networkId="regional" embeddedNotices={advisoryNotices} externalQuery={query}
                  externalSort={sort} savedAt={noticesResponse?.savedAt} onBack={() => {}} onClose={() => {}} />
              </div>
            ) : null}
            {(category === "all" || category === "notices") && categoryCounts.notices > 0 ? (
              <div className="line-notice-section">
                <p className="line-notice-section-heading">Service Notices · Additional information; does not change line status</p>
                <SurfaceNoticesPanel networkId="regional" embeddedNotices={lineNotices} externalQuery={query}
                  externalSort={sort} savedAt={noticesResponse?.savedAt} onBack={() => {}} onClose={() => {}} />
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
