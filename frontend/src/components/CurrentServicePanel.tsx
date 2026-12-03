"use client";

import { IncidentStationSpan } from "./IncidentStationSpan";
import { IncidentFacts, IncidentPostedTime } from "./IncidentDetails";
import { IncidentTiming } from "./IncidentTiming";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, BusFront, Info, TrainFront } from "lucide-react";
import type { DashboardData } from "../app/DataContext";
import type { ImpactSelection } from "../app/linewatch-data";
import { surfaceNoticeServiceLabel, type SurfaceNoticeResponse, type SurfaceNoticeDetail } from "../app/surface-notice-data";
import {
  currentServiceLineGroups,
  currentServiceSummary,
  currentSurfaceNotices,
  currentServiceIncidentPresentation,
  lineStatusDescription,
  relevantCurrentServiceImpactIds,
} from "../app/current-service";
import { LineBadge } from "./ImpactCardFields";
import { ImpactTypeIcon } from "./ImpactTypeIcon";
import { AdvisorySpine, LineAdvisorySummary, LineServiceNoticesButton, LineServiceStatus, lineGroupWash } from "./LineServiceStatus";
import { UpcomingAdvisoryCards } from "./UpcomingAdvisoryCards";
import { useAdvisoryTrunkEnds } from "../hooks/useAdvisoryTrunkEnds";
import { CardDetailsCue } from "./CardDetailsCue";
import type { ImpactCommute } from "../app/commute-data";
import { CommuteImpactTag } from "./CommuteImpactTag";
import { SurfaceCategoryIcon } from "./SurfaceCategoryIcon";
import { CurrentServiceRouteBadges } from "./CurrentServiceRouteBadges";
import { surfaceNoticePreviewLocation } from "../app/surface-notice-groups";


type Props = {
  data: DashboardData;
  notices: SurfaceNoticeResponse | null;
  onNotice: (notice: SurfaceNoticeDetail) => void;
  onImpact: (selection: NonNullable<ImpactSelection>) => void;
  onStatus: () => void;
  onCategory: (view: "closures" | "reduced-speed-zones" | "line-advisories", lineId?: string) => void;
  onNotices: () => void;
  /** Saved commutes each impact lies on, by impact id; their cards are tagged and promoted. */
  commutesByImpact?: Map<string, ImpactCommute[]>;
  /** Impact ids touching a signed-in rider's saved stations; their cards and lines are promoted. */
  savedStationImpactIds?: ReadonlySet<string>;
};

const noticeLabels: Record<string, string> = {
  "no-service": "No Service",
  detour: "Detour",
  bypass: "Bypass",
  "service-change": "Service Change",
  delay: "Delay",
  "trip-cancelled": "Cancelled Trip",
};

function ServiceList({ children, rail = false }: { children: ReactNode; rail?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // Each line's spine ends on its last advisory heading, or runs the length of its incident cards.
  useAdvisoryTrunkEnds(ref, '.current-service-line[data-has-spine="true"]');
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => {
      element.dataset.moreAbove = String(element.scrollTop > 1);
      element.dataset.moreBelow = String(element.scrollHeight - element.clientHeight - element.scrollTop > 1);
    };
    const resize = new ResizeObserver(update);
    const observeSizes = () => {
      resize.disconnect();
      resize.observe(element);
      for (const child of element.children) resize.observe(child);
      update();
    };
    const mutations = new MutationObserver(observeSizes);
    mutations.observe(element, { childList: true, subtree: true, characterData: true });
    element.addEventListener("scroll", update, { passive: true });
    observeSizes();
    return () => {
      resize.disconnect();
      mutations.disconnect();
      element.removeEventListener("scroll", update);
    };
  }, []);
  return <div ref={ref} className={`current-service-list${rail ? " current-service-rail-list" : ""}`}>{children}</div>;
}

export function GoodServiceCheckIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="current-service-good-service-icon shrink-0"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="7.25" fill="#16a34a" />
      <path
        d="M4.75 8.25L6.75 10.25L11.25 5.75"
        stroke="#ffffff"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const COLLAPSED_LIST_HEIGHT = 116;

function desktopContentHeight(panel: HTMLElement): number {
  let height = COLLAPSED_LIST_HEIGHT;
  panel.querySelectorAll<HTMLElement>(".current-service-list").forEach(list => {
    // A fixed height inflates scrollHeight. Measure natural overflow with no height floor.
    const previousTransition = list.style.transition;
    list.style.transition = "none";
    const previousHeight = list.style.height;
    const previousMax = list.style.maxHeight;
    list.style.height = "0px";
    list.style.maxHeight = "none";
    height = Math.max(height, list.scrollHeight);
    list.style.height = previousHeight;
    list.style.maxHeight = previousMax;
    void list.offsetHeight;
    list.style.transition = previousTransition;
  });
  return Math.max(COLLAPSED_LIST_HEIGHT, Math.min(height, window.innerHeight - 200));
}

export function CurrentServicePanel({ data, notices, onNotice, onImpact, onStatus, onCategory, onNotices, commutesByImpact, savedStationImpactIds }: Props) {
  const [now, setNow] = useState(0);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const dragStartY = useRef<number | null>(null);
  const dragStartHeight = useRef<number>(COLLAPSED_LIST_HEIGHT);
  const currentHeightRef = useRef<number>(COLLAPSED_LIST_HEIGHT);
  const dragMoved = useRef(false);

  useEffect(() => {
    const update = () => setNow(Date.now());
    const frame = requestAnimationFrame(update);
    const timer = window.setInterval(update, 30_000);
    return () => { cancelAnimationFrame(frame); window.clearInterval(timer); };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    dragStartY.current = e.clientY;
    dragMoved.current = false;

    const listEl = sectionRef.current?.querySelector<HTMLElement>(".current-service-list");
    const currentH = listEl ? listEl.clientHeight : (isExpanded ? 400 : COLLAPSED_LIST_HEIGHT);
    dragStartHeight.current = currentH;
    currentHeightRef.current = currentH;

    const onPointerMove = (moveEvent: PointerEvent) => {
      if (dragStartY.current === null) return;
      const delta = dragStartY.current - moveEvent.clientY;

      if (!dragMoved.current && Math.abs(delta) > 3) {
        dragMoved.current = true;
        setIsDragging(true);
      }

      if (dragMoved.current) {
        const maxH = sectionRef.current ? desktopContentHeight(sectionRef.current) : COLLAPSED_LIST_HEIGHT;
        const minH = COLLAPSED_LIST_HEIGHT;
        const targetH = Math.max(minH, Math.min(maxH, dragStartHeight.current + delta));
        currentHeightRef.current = targetH;
        sectionRef.current?.style.setProperty("--custom-sheet-height", `${targetH}px`);
      }
    };

    const onPointerUp = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);

      dragStartY.current = null;
      setIsDragging(false);

      if (dragMoved.current) {
        const h = currentHeightRef.current;
        const expanded = h > COLLAPSED_LIST_HEIGHT;
        setIsExpanded(expanded);
      }
    };

    const onPointerCancel = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      dragStartY.current = null;
      setIsDragging(false);
      sectionRef.current?.style.removeProperty("--custom-sheet-height");
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
  };

  const handleToggleExpand = () => {
    if (dragMoved.current) {
      dragMoved.current = false;
      return;
    }
    sectionRef.current?.style.removeProperty("--custom-sheet-height");
    setIsExpanded(!isExpanded);
  };

  const summary = currentServiceSummary(data, now);
  const relevantImpactIds = relevantCurrentServiceImpactIds(commutesByImpact, savedStationImpactIds);
  const { affected: affectedLines, remaining: remainingLines } = currentServiceLineGroups(data, summary, relevantImpactIds);
  const selectUpcoming = (closureId: string) => onImpact({ kind: "planned-closure", id: closureId });
  const activeCount = summary.rows.length;
  const surfaceRows = notices?.fresh && now > 0
    ? currentSurfaceNotices(notices.notices, now, data.networkId ?? "ttc")
    : [];
  const visibleNoticeCount = Math.min(surfaceRows.length, 3);

  return <section
    ref={sectionRef}
    className="current-service"
    aria-label="Current Service"
    data-expanded={isExpanded ? "true" : "false"}
    data-dragging={isDragging ? "true" : undefined}
  >
    <div
      className="current-service-handle-container"
      data-dragging={isDragging ? "true" : undefined}
      data-expanded={isExpanded ? "true" : undefined}
    >
      <button
        type="button"
        className="current-service-handle"
        aria-label={isExpanded ? "Collapse current service sheet" : "Expand current service sheet"}
        aria-expanded={isExpanded}
        onClick={handleToggleExpand}
        onPointerDown={handlePointerDown}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp") {
            event.preventDefault();
            sectionRef.current?.style.removeProperty("--custom-sheet-height");
            setIsExpanded(true);
          }
          if (event.key === "ArrowDown") {
            event.preventDefault();
            sectionRef.current?.style.removeProperty("--custom-sheet-height");
            setIsExpanded(false);
          }
        }}
      >
        <span className="station-sheet-drag-ridges" aria-hidden="true">
          <span /><span /><span />
        </span>
      </button>
    </div>
    <header className="current-service-heading"><h2>Current Service</h2></header>
    {!summary.fresh && <p key={`avail-${data.networkId}`} className="current-service-availability">{data.availability === "fixture" ? "Demo Data · Current Status Unavailable" : "Current Status Unavailable"}</p>}
    <div key={data.networkId} className="current-service-columns">
      <section aria-label="Rail service status">
        <h3 className="current-service-section-heading">
          <span className="current-service-section-bar" aria-hidden="true" />
          <TrainFront size={13} aria-hidden="true" />
          {data.networkId === "ttc" ? "Subway & Light Rail" : "GO & UP Rail"}
          {summary.fresh && (
            <span
              className="current-service-active-count"
              data-count={activeCount > 0 ? "positive" : "zero"}
              data-single-digit={activeCount < 10 ? "true" : "false"}
              aria-label={`${activeCount} rail suspensions, delays, and planned advisories`}
            >
              {activeCount}
            </span>
          )}
        </h3>
        {data.snapshot && <p className="p-2 text-xs">Current status unknown.{data.snapshot?.savedAt != null ? " Saved reports follow; service may have changed." : " Connect for service information."}</p>}
        <ServiceList rail>
          {affectedLines.map((item) => (
            <div key={item.line.id} className="current-service-line current-service-line--affected" data-has-spine="true" {...lineGroupWash(item.line.id)}>
              <AdvisorySpine lineId={item.line.id} />
              {/* The line's badge and name head its group; its cards hang below on the spine. */}
              <div className="current-service-line-header">
                <div className="current-service-line-badge-wrap" data-spine-start="">
                  <LineBadge lineId={item.line.id} lineNumber={item.rows[0].lineNumber} size={32} />
                </div>
                <span className="current-service-line-name">{item.line.name}</span>
              </div>
              <div className="current-service-line-copy">
                <div className="current-service-line-copy-main" data-has-impacts="true" data-spine-end="">
                  {item.rows.map((row) => {
                    const incident = currentServiceIncidentPresentation(row, now);
                    const alertKind = row.iconKind || row.kind;
                    return (
                      <button
                        key={`${row.kind}:${row.id}`}
                        type="button"
                        className="current-service-impact current-service-impact--compact"
                        data-impact-kind={alertKind}
                        onClick={() => onImpact({ kind: row.kind, id: row.id })}
                      >
                        <CommuteImpactTag commutes={commutesByImpact?.get(row.id)} />
                        <span className="current-service-impact-heading">
                          <strong data-kind={alertKind}>
                            <ImpactTypeIcon kind={alertKind} size={16} />
                            {incident.title}
                          </strong>
                        </span>
                        <span className="current-service-impact-location"><IncidentStationSpan location={row.location} direction={row.direction} /></span>
                        {row.direction && <span className="current-service-impact-direction">{row.direction}</span>}
                        <IncidentFacts row={row} className="current-service-impact-timing" />
                        {(incident.timing || row.shuttle) && (
                          <span className="current-service-impact-timing">
                            <IncidentTiming timing={incident.timing} target={row.timingTarget} now={now} shuttle={row.shuttle} notStarted={row.notStarted} />
                          </span>
                        )}
                        <IncidentPostedTime row={row} className="current-service-impact-timing" now={now} saved={Boolean(data.snapshot)} />
                        <CardDetailsCue />
                      </button>
                    );
                  })}
                </div>
                <UpcomingAdvisoryCards
                  lineName={item.line.name}
                  closures={item.upcoming}
                  now={now}
                  commutesByImpact={commutesByImpact}
                  savedStationImpactIds={savedStationImpactIds}
                  onSelect={selectUpcoming}
                />
                {(item.rszCount > 0 || item.noticeCount > 0) && (
                  <div className="current-service-sub-badges">
                    <LineAdvisorySummary count={item.rszCount + item.noticeCount} />
                    {item.rszCount > 0 && (
                      <button
                        type="button"
                        className="current-service-badge-incident-button"
                        onClick={() => onCategory("reduced-speed-zones", item.line.id)}
                        title={`View ${item.line.name} Reduced Speed Zones`}
                        aria-label={`${item.line.name}: ${item.rszCount} Reduced Speed ${item.rszCount === 1 ? "Zone" : "Zones"}`}
                      >
                        <span className="current-service-rsz-pill">
                          <ImpactTypeIcon kind="reduced-speed-zone" size={11} />
                          <span>
                            {`${item.rszCount} Reduced Speed ${item.rszCount === 1 ? "Zone" : "Zones"}`}
                          </span>
                        </span>
                      </button>
                    )}
                    {item.noticeCount > 0 && (
                      <LineServiceNoticesButton
                        lineName={item.line.name}
                        count={item.noticeCount}
                        className="current-service-badge-incident-button"
                        onOpen={() => onCategory("line-advisories", item.line.id)}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}

          {remainingLines.map(({ line, presentation, upcoming }) => (
            <div
              key={line.id}
              className={`current-service-line current-service-line--${presentation.state}`}
              data-has-spine={upcoming.length > 0 || presentation.hasRsz || Boolean(presentation.noticeCount)}
              {...(upcoming.length > 0 ? lineGroupWash(line.id) : {})}
            >
              {(upcoming.length > 0 || presentation.hasRsz || Boolean(presentation.noticeCount)) && <AdvisorySpine lineId={line.id} />}
              <div className="current-service-line-badge-wrap" data-spine-start="">
                <LineBadge lineId={line.id} lineNumber={line.number} size={32} />
              </div>
              <div className="current-service-line-copy">
                <button
                  type="button"
                  className="current-service-clear-btn w-full text-left"
                  onClick={onStatus}
                  aria-label={`${line.name}: ${lineStatusDescription(presentation)}`}
                >
                  <div className="current-service-line-copy-main">
                    <span className="current-service-line-name">{line.name}</span>
                    <span className="current-service-line-state">
                    {presentation.qualifiers?.length ? (
                      <LineServiceStatus presentation={presentation} />
                    ) : presentation.isNormal ? (
                      <span className="current-service-normal-label">
                        <GoodServiceCheckIcon size={16} />
                        <strong>{presentation.label}</strong>
                      </span>
                    ) : presentation.state === "closed" ? (
                      <span className="desktop-status-remaining-status desktop-status-remaining-status--closed">
                        <Info size={16} aria-hidden="true" />
                        <strong>{presentation.label}</strong>
                      </span>
                    ) : (
                      <span className="desktop-status-remaining-status desktop-status-remaining-status--info">
                        <Info size={16} aria-hidden="true" />
                        <span>{presentation.label}</span>
                      </span>
                    )}
                    </span>
                  </div>
                </button>
                {upcoming.length > 0 && (
                  <div className="current-service-remaining-upcoming">
                    <UpcomingAdvisoryCards
                      lineName={line.name}
                      closures={upcoming}
                      now={now}
                      commutesByImpact={commutesByImpact}
                      savedStationImpactIds={savedStationImpactIds}
                      onSelect={selectUpcoming}
                    />
                  </div>
                )}
                {(presentation.hasRsz || Boolean(presentation.noticeCount)) && (
                  <div className="current-service-sub-badges current-service-remaining-sub-badges">
                    <LineAdvisorySummary count={(presentation.rszCount ?? 0) + (presentation.noticeCount ?? 0)} />
                    {presentation.hasRsz && (
                      <button
                        type="button"
                        className="current-service-badge-incident-button"
                        onClick={() => onCategory("reduced-speed-zones", line.id)}
                        title={`View ${line.name} Reduced Speed Zones`}
                        aria-label={`${line.name}: ${presentation.rszCount} Reduced Speed ${presentation.rszCount === 1 ? "Zone" : "Zones"}`}
                      >
                        <span className="current-service-rsz-pill">
                          <ImpactTypeIcon kind="reduced-speed-zone" size={11} />
                          <span>
                            {`${presentation.rszCount} Reduced Speed ${presentation.rszCount === 1 ? "Zone" : "Zones"}`}
                          </span>
                        </span>
                      </button>
                    )}
                    {Boolean(presentation.noticeCount) && (
                      <LineServiceNoticesButton
                        lineName={line.name}
                        count={presentation.noticeCount ?? 0}
                        className="current-service-badge-incident-button"
                        onOpen={() => onCategory("line-advisories", line.id)}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}

          {!affectedLines.length && !remainingLines.length && (
            <p className="current-service-clear">
              <GoodServiceCheckIcon size={14} />
              <span>No suspensions, delays, or upcoming advisories</span>
            </p>
          )}
        </ServiceList>
      </section>
      <section aria-label="Surface service notices">
        <h3 className="current-service-section-heading">
          <span className="current-service-section-bar" aria-hidden="true" />
          <BusFront size={13} aria-hidden="true" />
          {data.networkId === "ttc" ? "Streetcar / Bus Alerts" : "GO Bus Alerts"}
          {notices?.fresh && now > 0 && (
            <span
              className="current-service-active-count"
              data-count={surfaceRows.length > 0 ? "positive" : "zero"}
              data-single-digit={surfaceRows.length > 3 ? "false" : Math.min(surfaceRows.length, 3) < 10 ? "true" : "false"}
              aria-label={`${Math.min(surfaceRows.length, 3)} notices shown${surfaceRows.length > 3 ? ", more available in all notices" : ""}`}
            >
              {Math.min(surfaceRows.length, 3)}{surfaceRows.length > 3 ? "+" : ""}
            </span>
          )}
        </h3>
        <ServiceList>
          {surfaceRows.slice(0, visibleNoticeCount).map((notice) => <button type="button" className="current-service-notice" key={notice.id} onClick={() => onNotice(notice)}>
            <CurrentServiceRouteBadges routeIds={notice.routeIds} regional={data.networkId === "regional"} />
            <span className="current-service-notice-copy" data-category={notice.category}>
              <span className="current-service-notice-heading">
                <strong data-category={notice.category}>
                  <SurfaceCategoryIcon category={notice.category} size={12} className="shrink-0" />
                  {noticeLabels[notice.category] || "Notice"}
                </strong>
                {data.networkId === "ttc" && surfaceNoticeServiceLabel(notice) && <span className="current-service-notice-service">{surfaceNoticeServiceLabel(notice)}</span>}
              </span>
              <span className="current-service-notice-text">{surfaceNoticePreviewLocation(notice, data.networkId === "ttc")}</span>
            </span>
          </button>)}
          {!surfaceRows.length && <p className="current-service-empty">{!notices || notices.fresh && now === 0 ? "Loading notices…" : notices.fresh ? "No current notices reported" : "Current notices unavailable"}</p>}
        </ServiceList>
        <button type="button" className="current-service-all" onClick={onNotices}>{surfaceRows.length > visibleNoticeCount ? `${surfaceRows.length - visibleNoticeCount} more · ` : ""}All {data.networkId === "ttc" ? "streetcar and bus notices" : "GO Bus notices"}<ArrowRight size={12} aria-hidden="true" /></button>
      </section>
    </div>
  </section>;
}
