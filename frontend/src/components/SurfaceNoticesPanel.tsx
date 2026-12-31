"use client";

import { FilterSearchRow, FilterResultCount } from "./FilterSearchRow";

import { availableFilterOptions } from "../app/filter-options";
import { canonicalNoticeRoute, matchesNoticeFilters, noticeFacetRows, noticeRouteLabel } from "../app/notice-filters";
import { FilterOptionCount } from "./FilterOptionCount";

import React, { useState, useEffect, useLayoutEffect, useRef, useId } from "react";
import { ArrowRight, ArrowUpDown, CalendarClock, ChevronDown, CircleAlert, ExternalLink, MapPin, Megaphone, Search, Bus, TrainFront } from "lucide-react";
import { PanelHeader } from "./PanelHeader";
import {
  getSurfaceNotices,
  isGoBusNotice,
  REGIONAL_NOTICE_TITLES,
  RegionalNoticeContent,
  saveServiceNoticesList,
  scheduleAnnouncementRoutes,
  SurfaceNoticeResponse,
  SurfaceNoticeCategory,
  SurfaceNoticeDetail,
} from "../app/surface-notice-data";
import { groupSurfaceNoticesByRoute, compareSurfaceNotices, surfaceNoticeCategoryLabel, surfaceNoticeEmphasis, SurfaceNoticeGroupItem } from "../app/surface-notice-groups";
import { formatImpactTimestamp, formatNoticeStart, formatNoticeWindow } from "../app/impact-time";
import { surfaceNoticeTiming } from "../app/surface-route-stops";
import type { NetworkId } from "../app/regional-data";
import { REGIONAL_STATION_SEARCH_LINES } from "../app/station-search";
import { getRegionalTripChanges, type RegionalTripChangeResponse } from "../app/regional-trip-changes";
import { RegionalTripChangesList } from "./RegionalTripChangesList";
import { NotificationTapNotice } from "./NotificationTapNotice";
import { DropdownMenuPortal } from "./DropdownMenuPortal";
import { SurfaceCategoryIcon } from "./SurfaceCategoryIcon";
import { warmGeographicViewIntent } from "./geographic-map-loader";
import { ImpactCardMapButton } from "./ImpactCardFields";
import { InlineCount } from "./InlineCount";
import { NoticeRouteIdentity } from "./SurfaceNoticeMapStrip";
import { useOverflowFade } from "../hooks/useOverflowFade";
import { noticeHasSurfaceTarget, surfaceNoticeMapTarget, type SurfaceNoticeMapTarget } from "../app/surface-notice-target";
import { useSurfaceSearchIndex } from "../hooks/useSurfaceSearchIndexes";
import { pollWhileVisible } from "../app/visible-polling";

function NoticeFilter({ label, prefix, value, options, onChange }: {
  label: string;
  prefix: string;
  value: string;
  options: { value: string; label: string; icon?: React.ReactNode; badgeOnly?: boolean; count?: number }[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const selectedOption = options.find((option) => option.value === value);
  const valueRef = useOverflowFade<HTMLSpanElement>([value, selectedOption?.label]);

  return (
    <div className="alert-history-line-filter relative" ref={root}>
      <span className="alert-history-control-prefix">{prefix}</span>
      <button
        ref={trigger}
        type="button"
        className="alert-history-line-filter-trigger"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="filter-trigger-value" ref={valueRef}>
          <span className="inline-flex shrink-0 items-center" aria-hidden="true">{selectedOption?.icon}</span>
          <span className={selectedOption?.badgeOnly ? "sr-only" : undefined}>{selectedOption?.label}</span>
        </span>
        <FilterOptionCount count={selectedOption?.count} />
        <ChevronDown size={13} className="shrink-0 ml-1.5" aria-hidden="true" />
      </button>
      <DropdownMenuPortal
        open={open}
        onClose={() => setOpen(false)}
        triggerRef={trigger}
        anchorRef={root}
        matchAnchorWidth
        align="left"
        as="ul"
        id={menuId}
        role="menu"
        aria-label={label}
        className="alert-history-line-filter-options"
      >
        {availableFilterOptions(options, value).map((option) => (
          <li key={option.value} role="none">
            <button
              type="button"
              role="menuitemradio"
              aria-checked={option.value === value}
              className={`alert-history-line-filter-option inline-flex items-center gap-1.5 ${option.value === value ? "selected" : ""}`}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <span className="inline-flex min-w-0 items-center" aria-hidden="true">{option.icon}</span>
              <span className={option.badgeOnly ? "sr-only" : undefined}>{option.label}</span>
              <FilterOptionCount count={option.count} />
            </button>
          </li>
        ))}
      </DropdownMenuPortal>
    </div>
  );
}

interface Props {
  onBack: () => void;
  onClose: () => void;
  initialQuery?: string;
  initialNoticeId?: string | null;
  scopedRoute?: string;
  embeddedNotices?: SurfaceNoticeDetail[];
  externalQuery?: string;
  externalSort?: "updated" | "type" | "location";
  savedAt?: number;
  initialRegionalContent?: RegionalNoticeContent;
  /** The tab the rider picked, so the rail marks the same one. */
  onRegionalContentChange?: (content: RegionalNoticeContent) => void;
  networkId?: NetworkId;
  /** Trip change named by a notification tap; highlighted, or explained when no longer listed. */
  focusTripChangeId?: string | null;
  /** A card's View (plan 15, L4): shows the notice's stops or route on the Map View. */
  onViewOnMap?: (notice: SurfaceNoticeDetail, target: SurfaceNoticeMapTarget, place: SurfaceNoticePlace) => void;
  /** The card whose notice is on the map shows Back instead. */
  mapNoticeId?: string | null;
  onReturnFromMap?: () => void;
  /** Names where that Back goes, for its accessible name and tooltip. */
  mapBackLabel?: string;
  /** Where the list was when a View left it; Back from the map puts it back. */
  initialPlace?: SurfaceNoticePlace | null;
}

/** Filters, scroll and rows as they were when a card's View was pressed. */
export type SurfaceNoticePlace = {
  noticeId: string;
  category: SurfaceNoticeCategory | "all";
  serviceType: string;
  route: string;
  timing: string;
  query: string;
  sortOrder: "importance" | "recent" | "route" | "location" | "start";
  regionalContent: RegionalNoticeContent;
  scrollTop: number;
  data: SurfaceNoticeResponse | null;
};

/** Service Notices' two lists, in Alert History's order: trains, then buses. Trip Changes has its own entry. */
const REGIONAL_TABS = [
  { value: "notices", label: "Train & Station", Icon: TrainFront },
  { value: "bus", label: "GO Bus", Icon: Bus },
] as const;

const TRIP_NO_LONGER_LISTED_NOTICE = {
  tone: "unlisted",
  title: "This trip is no longer listed",
  message: "It may have already run or been reinstated. Check GO Transit before travelling.",
} as const;

export function SurfaceNoticesPanel({
  onBack,
  onClose,
  initialQuery = "",
  initialNoticeId = null,
  scopedRoute,
  embeddedNotices,
  externalQuery,
  externalSort,
  savedAt,
  initialRegionalContent = "notices",
  onRegionalContentChange,
  networkId = "ttc",
  focusTripChangeId = null,
  onViewOnMap,
  mapNoticeId = null,
  onReturnFromMap,
  mapBackLabel,
  initialPlace = null,
}: Props) {
  const regional = networkId === "regional";
  const [category, setCategory] = useState<SurfaceNoticeCategory | "all">(initialPlace?.category ?? "all");
  const [serviceType, setServiceType] = useState(initialPlace?.serviceType ?? "all");
  const [route, setRoute] = useState(initialPlace?.route ?? "all");
  const [timing, setTiming] = useState(initialPlace?.timing ?? "all");
  const [regionalContent, setRegionalContent] = useState<RegionalNoticeContent>(initialPlace?.regionalContent ?? initialRegionalContent);
  const [launchedContent, setLaunchedContent] = useState(initialRegionalContent);
  const [searchQuery, setSearchQuery] = useState(initialPlace?.query ?? initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialPlace?.query ?? initialQuery);
  const [data, setData] = useState<SurfaceNoticeResponse | null>(initialPlace?.data ?? null);
  const [loading, setLoading] = useState(false);
  const [sortOrder, setSortOrder] = useState<"importance" | "recent" | "route" | "location" | "start">(initialPlace?.sortOrder ?? "importance");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // A refresh of a list already showing keeps its rows, so a card and the scroll stay put.
  const shownNetworkRef = useRef<NetworkId | null>(initialPlace?.data ? networkId : null);
  const { index: surfaceIndex, failed: surfaceIndexFailed } = useSurfaceSearchIndex(networkId, Boolean(onViewOnMap));
  const [tripChangesState, setTripChangesState] = useState<{
    query: string;
    response: RegionalTripChangeResponse;
  } | null>(null);
  const tripChanges = tripChangesState?.query === debouncedQuery ? tripChangesState.response : null;
  const tripChangesShown = regional && regionalContent === "trip-changes";
  const goBusShown = regional && regionalContent === "bus";
  const tripChangesLoading = tripChangesShown
    && tripChangesState?.query !== debouncedQuery;
  const selectedNoticeRef = useRef<HTMLElement | null>(null);
  const [tripTapNoticeDismissed, setTripTapNoticeDismissed] = useState(false);
  // Only an unfiltered, fresh feed can say a trip is gone; a stale feed explains itself below.
  const tripNoLongerListed = Boolean(focusTripChangeId)
    && !tripChangesLoading
    && debouncedQuery === ""
    && tripChanges?.fresh === true
    && !tripChanges.changes.some((change) => change.id === focusTripChangeId);

  const resetFilters = () => {
    setRoute("all"); setServiceType("all"); setCategory("all"); setTiming("all");
    setSearchQuery(""); setDebouncedQuery(""); setSortOrder("importance");
  };
  // Each tab lists its own routes or lines, so a filter never follows to another tab.
  const showRegionalContent = (content: RegionalNoticeContent) => {
    if (content === regionalContent) return;
    setRegionalContent(content);
    resetFilters();
  };
  // The rail or a shortcut opened another tab while this panel was open.
  if (launchedContent !== initialRegionalContent) {
    setLaunchedContent(initialRegionalContent);
    showRegionalContent(initialRegionalContent);
  }

  useLayoutEffect(() => {
    // Back from the map: the same rows are in place on this first render.
    if (!initialPlace) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    scroller.scrollTop = initialPlace.scrollTop;
    scroller.querySelector<HTMLElement>(`[data-notice-map-action="${CSS.escape(initialPlace.noticeId)}"] button`)?.focus({ preventScroll: true });
    // On a phone the sheet is still settling here and can clamp a row near the end; set it again once it has.
    let secondFrame: number | null = null;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        scroller.scrollTop = initialPlace.scrollTop;
      });
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame !== null) window.cancelAnimationFrame(secondFrame);
    };
    // Only the place this panel opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shownContentRef = useRef(regionalContent);
  useLayoutEffect(() => {
    if (shownContentRef.current === regionalContent) return;
    shownContentRef.current = regionalContent;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [regionalContent]);

  useEffect(() => {
    if (!initialNoticeId || !selectedNoticeRef.current) return;
    // A card taller than the list starts at its top, where its Back button is.
    const card = selectedNoticeRef.current;
    const fits = !scrollRef.current || card.offsetHeight <= scrollRef.current.clientHeight;
    card.scrollIntoView({ block: fits ? "center" : "start", behavior: "smooth" });
  }, [initialNoticeId, data]);

  useEffect(() => {
    if (!initialQuery) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSearchQuery(initialQuery);
    setDebouncedQuery(initialQuery);
  }, [initialQuery]);

  // Debounce query
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedQuery(searchQuery);
    }, 200);

    return () => {
      clearTimeout(handler);
    };
  }, [searchQuery]);

  // Fetch data
  useEffect(() => {
    if (embeddedNotices) return;
    let active = true;
    async function load() {
      if (tripChangesShown) return;
      if (shownNetworkRef.current !== networkId) setLoading(true);
      const res = await getSurfaceNotices({
        networkId,
      });
      if (active) {
        shownNetworkRef.current = networkId;
        setData(res.data);
        setLoading(false);
      }
    }
    load();
    const stopPolling = pollWhileVisible(load, 30_000);
    window.addEventListener("online", load);
    return () => {
      stopPolling();
      window.removeEventListener("online", load);
      active = false;
    };
  }, [networkId, tripChangesShown, embeddedNotices]);

  useEffect(() => {
    if (!tripChangesShown) return;
    let active = true;
    void getRegionalTripChanges({ query: debouncedQuery }).then((result) => {
      if (active) {
        setTripChangesState({ query: debouncedQuery, response: result.data });
      }
    });
    return () => { active = false; };
  }, [debouncedQuery, tripChangesShown]);

  useEffect(() => {
    // The notice on the map has gone from the source: nothing is left to go back from.
    if (mapNoticeId && data && !embeddedNotices && !data.notices.some((notice) => notice.id === mapNoticeId)) {
      onReturnFromMap?.();
    }
  }, [data, embeddedNotices, mapNoticeId, onReturnFromMap]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setDebouncedQuery(searchQuery);
  };

  const getCategoryBadgeColor = (cat: string) => {
    switch (cat.toLowerCase()) {
      case "delay":
        return "bg-yellow-500/20 text-yellow-800 dark:bg-yellow-400/15 dark:text-yellow-200 border border-yellow-600/40 dark:border-yellow-400/30";
      case "bypass":
        return "bg-amber-500/20 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300 border border-amber-500/40 dark:border-amber-500/30";
      case "trip-cancelled":
      case "no-service":
        return "bg-red-500/20 text-red-700 dark:bg-red-500/20 dark:text-red-300 border border-red-500/40 dark:border-red-500/30";
      case "detour":
        return "bg-purple-500/20 text-purple-700 dark:bg-purple-500/20 dark:text-purple-300 border border-purple-500/40 dark:border-purple-500/30";
      case "service-change":
        return "bg-blue-500/20 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300 border border-blue-500/40 dark:border-blue-500/30";
      default:
        return "bg-slate-500/20 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300 border border-slate-500/40 dark:border-slate-500/30";
    }
  };

  const renderCategoryBadge = (category: string, className = "") => (
    <span className={`${className} inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${getCategoryBadgeColor(category)}`}>
      <SurfaceCategoryIcon category={category} size={11} className="shrink-0" />
      {surfaceNoticeCategoryLabel(category)}
    </span>
  );

  const isFallback = data?.source?.toLowerCase().includes("fixture") || false;
  const sourceNotices = embeddedNotices ?? (data?.fresh || data?.savedAt ? data.notices : []);
  const goBusNoticeCount = regional ? sourceNotices.filter(isGoBusNotice).length : 0;
  const regionalTabCounts = { notices: sourceNotices.length - goBusNoticeCount, bus: goBusNoticeCount };
  const availableNotices = sourceNotices.filter(notice =>
    scopedRoute ? notice.routeIds.some(id => canonicalNoticeRoute(id) === canonicalNoticeRoute(scopedRoute))
      : !regional || Boolean(embeddedNotices) || isGoBusNotice(notice) === goBusShown);
  const query = (externalQuery ?? debouncedQuery).toLocaleLowerCase();
  const expandedQuery = regional ? REGIONAL_STATION_SEARCH_LINES.reduce((text, line) =>
    text.replaceAll(line.name.toLocaleLowerCase(), line.number.toLocaleLowerCase()), query) : query;
  const now = Date.parse(data?.generatedAt ?? "");
  const filters = { route, service: serviceType, category, timing, query: expandedQuery };
  const serviceRows = noticeFacetRows(availableNotices, filters, "service", now);
  const routeRows = noticeFacetRows(availableNotices, filters, "route", now);
  const categoryRows = noticeFacetRows(availableNotices, filters, "category", now);
  const timingRows = noticeFacetRows(availableNotices, filters, "timing", now);
  const getCategoryCount = (cat: string) => categoryRows.filter(notice => notice.category === cat).length;
  const totalCount = categoryRows.length;
  const visibleCategories: SurfaceNoticeCategory[] = [
    ...(goBusShown ? ["delay", "trip-cancelled"] as const : []), "service-change", "bypass", "detour", "no-service", "notice"];
  // Retain a selected zero-result value so search/polling never silently clears a filter.
  const routeOptions = [...new Set([...routeRows.flatMap(notice => notice.routeIds.map(canonicalNoticeRoute)),
    ...(route !== "all" && route !== "unspecified" ? [route] : [])])]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const serviceOptions = [...new Set([...serviceRows.map(notice => notice.routeType),
    ...(serviceType !== "all" ? [serviceType] : [])])].sort();
  const routeLabel = (code: string) => noticeRouteLabel(code, regional);
  const serviceFilteredNotices = availableNotices.filter(notice => matchesNoticeFilters(notice, filters, now));
  const routeGroups = groupSurfaceNoticesByRoute(serviceFilteredNotices);
  const displayRouteGroups = (regional
    ? routeGroups.flatMap((group) => group.notices.map((notice) => ({
        ...group,
        key: `${group.key}:${notice.id}`,
        notices: [notice],
      })))
    : routeGroups).map((group) => ({ ...group, notices: [...group.notices].sort((a, b) => compareSurfaceNotices(a, b, externalSort === "location" ? "location" : externalSort ? "recent" : sortOrder, externalQuery ?? debouncedQuery, !regional)) }))
    .sort((a, b) => compareSurfaceNotices(a.notices[0], b.notices[0], externalSort === "location" ? "location" : externalSort ? "recent" : sortOrder, externalQuery ?? debouncedQuery, !regional));

  // GO Bus lists what affects a trip now apart from what is announced: most of its notices are for a
  // later day. Other sort orders are one list.
  const upcomingGroups = goBusShown && sortOrder === "importance"
    ? displayRouteGroups.filter((group) => surfaceNoticeTiming(group.notices[0], now) === "upcoming")
      .sort((a, b) => compareSurfaceNotices(a.notices[0], b.notices[0], "start"))
    : [];
  const currentGroups = displayRouteGroups.filter((group) => !upcomingGroups.includes(group));
  const noticeSections = goBusShown && sortOrder === "importance"
    ? [{ heading: "In Effect", groups: currentGroups }, { heading: "Upcoming", groups: upcomingGroups }]
      .filter((section) => section.groups.length > 0)
    : [{ heading: null, groups: displayRouteGroups }];

  const renderCompactField = (
    label: string,
    value: string | null | undefined,
    icon: React.ReactNode
  ) => {
    if (!value) {
      return null;
    }
    return (
      <div className="min-w-0 flex items-start gap-2">
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-600 dark:bg-white/10 dark:text-slate-300">
          {icon}
        </span>
        <div className="min-w-0">
          <dt className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
            {label}
          </dt>
          <dd className="text-xs font-semibold leading-snug text-slate-800 dark:text-slate-100">
            {value}
          </dd>
        </div>
      </div>
    );
  };

  const renderActiveTime = (notice: SurfaceNoticeGroupItem) => {
    // A GO Bus notice stating no day starts when it was posted, which Updated already says.
    if (!notice.startAt || (!notice.endAt && notice.startAt === notice.updatedAt)) return null;
    const label = notice.endAt ? "Active" : surfaceNoticeTiming(notice, now) === "upcoming" ? "Starts" : "Started";
    return renderCompactField(
      label,
      notice.endAt ? formatNoticeWindow(notice.startAt, notice.endAt) : formatNoticeStart(notice.startAt),
      <CalendarClock size={13} className="text-blue-500 dark:text-blue-400" />,
    );
  };

  const stopFieldLabel = (notice: SurfaceNoticeGroupItem) => {
    if (!notice.displayStops.length) {
      return notice.displayLocation || "Route-wide Notice";
    }

    return notice.displayStops
      .map((stop) => stop.stopId ? `${stop.stopId} ${stop.stopName}` : stop.stopName)
      .join(" to ");
  };

  const stopFieldHeading = (notice: SurfaceNoticeGroupItem) => (
    notice.displayStops.length > 1 ? "Stops" : "Stop"
  );

  const renderStopDisplay = (notice: SurfaceNoticeGroupItem) => {
    if (!notice.displayStops.length) {
      return (
        <span className="truncate text-xs font-semibold text-slate-900 dark:text-white">
          {notice.displayLocation || "Route-wide Notice"}
        </span>
      );
    }

    return (
      <span className="min-w-0 flex flex-wrap items-center gap-1.5">
        {notice.displayStops.map((stop, index) => (
          <React.Fragment key={`${stop.stopId ?? stop.stopName}-${index}`}>
            {index > 0 ? (
              <ArrowRight className="h-3 w-3 shrink-0 text-slate-500 dark:text-slate-400" />
            ) : null}
            <span className="min-w-0 inline-flex items-center gap-1.5">
              {stop.stopId ? (
                <span className="shrink-0 rounded border border-slate-400 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 dark:border-slate-500 dark:text-slate-200">
                  {stop.stopId}
                </span>
              ) : null}
              <span className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                {stop.stopName}
              </span>
            </span>
          </React.Fragment>
        ))}
      </span>
    );
  };

  const renderRouteBadge = (routeId: string) => (
    <NoticeRouteIdentity key={routeId} routeId={routeId} regional={regional} />
  );

  const renderMapAction = (notice: SurfaceNoticeGroupItem) => {
    if (!onViewOnMap) return null;
    const onMap = mapNoticeId === notice.id;
    const target: SurfaceNoticeMapTarget | null = !noticeHasSurfaceTarget(notice, networkId) || surfaceIndexFailed
      ? { kind: "none" }
      : surfaceIndex ? surfaceNoticeMapTarget(notice, networkId, surfaceIndex) : null;
    // Nothing to frame (GO/UP train notices, undrawn routes): no View. It waits, disabled, while the stop index loads.
    if (!onMap && target?.kind === "none") return null;
    const warmMap = () => {
      if (!onMap && target) warmGeographicViewIntent({ network: networkId });
    };
    return (
      <div
        className="surface-notice-map-action"
        data-notice-map-action={notice.id}
        onPointerEnter={warmMap}
        onPointerDown={warmMap}
        onFocus={warmMap}
      >
        <ImpactCardMapButton
          title={notice.title}
          disabled={!onMap && !target}
          actionLabel={onMap ? "Back" : "View"}
          backLabel={mapBackLabel}
          onClick={() => {
            if (onMap) onReturnFromMap?.();
            else if (target) onViewOnMap(notice, target, {
              noticeId: notice.id,
              category,
              serviceType,
              route,
              timing,
              query: searchQuery,
              sortOrder,
              regionalContent,
              scrollTop: scrollRef.current?.scrollTop ?? 0,
              data,
            });
          }}
        />
      </div>
    );
  };

  const renderRegionalRouteList = (routeIds: string[]) => (
    routeIds.map((routeId) => (
      <span key={routeId} className="regional-notice-route">{renderRouteBadge(routeId)}</span>
    ))
  );

  // A schedule announcement names the lines it was published for; corridor buses it was also posted
  // for sit apart, their badges small, so they do not read as routes it changes.
  const renderRegionalRoutes = (routeIds: string[], scheduleAnnouncement: boolean) => {
    if (!scheduleAnnouncement) return <div className="regional-notice-routes">{renderRegionalRouteList(routeIds)}</div>;
    const { published, alsoForGoBus } = scheduleAnnouncementRoutes(routeIds);
    return (
      <>
        <div className="regional-notice-routes">
          <span className="regional-notice-routes-label text-xs font-semibold text-slate-500 dark:text-slate-400">Published for:</span>
          {renderRegionalRouteList(published)}
        </div>
        {alsoForGoBus.length ? (
          <p className="regional-notice-also-posted text-xs font-semibold text-slate-500 dark:text-slate-400">
            Also Posted for GO Bus:
            {alsoForGoBus.map(renderRouteBadge)}
          </p>
        ) : null}
      </>
    );
  };

  return (
    <section className={embeddedNotices ? "surface-notices-panel embedded-line-notices" : "panel surface-notices-panel min-w-0 border border-transparent rounded-2xl flex flex-col h-full bg-white dark:bg-[#0a0c10]"}>
      {/* Panel Header */}
      {!embeddedNotices && <PanelHeader
        title={scopedRoute ? `${routeLabel(canonicalNoticeRoute(scopedRoute))} Notices` : regional ? REGIONAL_NOTICE_TITLES[regionalContent] : "Streetcar & Bus Notices"}
        titleCompact
        icon={
          tripChangesShown ? (
            <TrainFront className="trip-change-tone w-4 h-4 sm:w-6 sm:h-6 shrink-0" />
          ) : regional ? (
            <Megaphone className="w-4 h-4 sm:w-6 sm:h-6 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <Bus className="w-4 h-4 sm:w-6 sm:h-6 shrink-0 text-emerald-600 dark:text-emerald-400" />
          )
        }
        onBack={onBack}
        onClose={onClose}
        metadata={
          <>
            <span className="surface-notices-count-badge panel-header-badge font-bold shrink-0" data-content={tripChangesShown ? "trip-changes" : undefined}>
              {tripChangesShown
                ? `${tripChanges?.changes.length ?? 0} ${(tripChanges?.changes.length ?? 0) === 1 ? "Trip Change" : "Trip Changes"}`
                : `${serviceFilteredNotices?.length ?? (data?.notices.length ?? 0)} ${
                    (serviceFilteredNotices?.length ?? (data?.notices.length ?? 0)) === 1 ? "Notice" : "Notices"
                  }`}
            </span>
            {data?.source ? (
              <span className="surface-notices-source-tag text-[11px] text-slate-400 dark:text-slate-500 uppercase tracking-wider font-semibold whitespace-nowrap">
                {regional ? "Metrolinx notices" : data.source}
              </span>
            ) : null}
          </>
        }
      />}

      {/* Panel Body (Opaque Container) */}
      {(savedAt ?? data?.savedAt) && <p className="px-4 py-2 text-xs" role="status">Saved notices from {new Date((savedAt ?? data?.savedAt)!).toLocaleString("en-CA", { timeZone: "America/Toronto" })} (Toronto). These reports may have changed; current notice coverage is unknown.</p>}
      <div className="surface-notices-body flex-1 flex flex-col min-h-0 min-w-0">
        {!embeddedNotices && <div className="surface-notices-controls flex flex-col gap-2 px-3 pt-2.5 pb-2.5 sm:px-4 sm:pt-2.5 sm:pb-2.5 shrink-0">
          {/* Search Bar */}
          <div className="surface-notices-search-row">
            <FilterSearchRow active={Boolean(searchQuery || route !== "all" || serviceType !== "all" || category !== "all" || timing !== "all" || sortOrder !== "importance")} onReset={resetFilters}>
            <form onSubmit={handleSearchSubmit} className="relative w-full flex items-center">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 pointer-events-none text-slate-400 dark:text-slate-500" />
              <input
                type="text"
                className="submenu-search-input w-full pl-9 pr-4 h-10 rounded-lg border border-transparent bg-slate-50 dark:bg-[#12151c] text-sm text-slate-950 dark:text-white focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-colors"
                placeholder={tripChangesShown
                  ? "Search train, corridor, or station"
                  : goBusShown ? "Search route, stop, or notice" : regional ? "Search line, station, or notice" : "Search route, stop, or notice"}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </form>
            </FilterSearchRow>
          </div>

          {regional && !scopedRoute && !tripChangesShown ? (
            <div role="group" aria-label="GO / UP notice content">
              <div
                className="account-network-filter regional-notices-filter"
                data-options-count={REGIONAL_TABS.length}
                data-content={regionalContent}
              >
                <div className="account-network-glider regional-notices-glider" aria-hidden="true" />
                {REGIONAL_TABS.map(({ value, label, Icon }) => (
                  <button
                    key={value}
                    type="button"
                    data-content={value}
                    onClick={() => {
                      showRegionalContent(value);
                      saveServiceNoticesList(value);
                      onRegionalContentChange?.(value);
                    }}
                    aria-pressed={regionalContent === value}
                    aria-label={data ? `${label}, ${regionalTabCounts[value]} ${regionalTabCounts[value] === 1 ? "notice" : "notices"}` : undefined}
                  >
                    <Icon size={15} aria-hidden="true" />
                    <span className="regional-notices-tab-name">{label}</span>
                    {data ? <InlineCount count={regionalTabCounts[value]} hidden /> : null}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {!tripChangesShown ? (
            <div className="alert-history-selects-row surface-notice-filters">
              {!regional ? <NoticeFilter label="Filter notices by service" prefix="Service" value={serviceType}
                onChange={setServiceType} options={[{ value: "all", label: "All Services", count: serviceRows.length },
                  ...serviceOptions.map(value => ({ value, label: value, count: serviceRows.filter(notice => notice.routeType === value).length }))]} /> : null}
              {!scopedRoute ? <NoticeFilter label="Filter notices by route or line" prefix={regional && !goBusShown ? "Line / route" : "Route"}
                value={route} onChange={setRoute} options={[{ value: "all", label: "All Routes", count: routeRows.length },
                  ...routeOptions.map(value => ({ value, label: routeLabel(value), icon: renderRouteBadge(value), badgeOnly: true, count: routeRows.filter(notice => notice.routeIds.some(id => canonicalNoticeRoute(id) === value)).length })),
                  { value: "unspecified", label: "No Route Specified", count: routeRows.filter(notice => !notice.routeIds.length).length }]} /> : null}
              <NoticeFilter label="Filter notices by timing" prefix="Timing" value={timing} onChange={setTiming}
                options={[{ value: "all", label: "Any Time" }, { value: "ongoing", label: "Started" },
                  { value: "upcoming", label: "Upcoming" }, { value: "unknown", label: "Start Not Supplied" }].map(option => ({ ...option, count: timingRows.filter(notice => matchesNoticeFilters(notice, { timing: option.value }, now)).length }))}  />
              <NoticeFilter label="Notice Type" prefix="Type" value={category}
                onChange={(value) => setCategory(value as typeof category)}
                options={[{ value: "all", label: "All Types", count: data ? totalCount : undefined },
                  ...visibleCategories.map((cat) => ({
                    value: cat,
                    label: surfaceNoticeCategoryLabel(cat),
                    count: data ? getCategoryCount(cat) : undefined,
                    icon: <SurfaceCategoryIcon category={cat} size={12} className="shrink-0" />,
                  }))]} />
              <NoticeFilter label="Sort notices" prefix="Sort" value={sortOrder}
                onChange={(value) => setSortOrder(value as typeof sortOrder)}
                options={[
                  { value: "importance", label: "Importance", icon: <ArrowUpDown size={12} className="shrink-0 text-amber-500 dark:text-amber-400" /> },
                  { value: "route", label: "Route / line" },
                  { value: "location", label: "Station / stop" },
                  { value: "start", label: "Start Time" },
                  { value: "recent", label: "Most Recent", icon: <CalendarClock size={12} className="shrink-0 text-blue-500 dark:text-blue-400" /> },
                ]} />
            </div>
          ) : null}
          {!tripChangesShown && <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <FilterResultCount shown={serviceFilteredNotices.length} total={availableNotices.length} noun="notices" />
            {sortOrder === "recent" && <span className="sr-only" role="status">Newest Updates First</span>}
          </div>}
          {scopedRoute && <p className="text-xs text-slate-500 dark:text-slate-400">Source-tagged service information for this corridor, separate from service impacts. Notices do not change line status.</p>}
        </div>}

        {/* Notices Content */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto min-w-0 px-3 pb-3 sm:px-4 sm:pb-4 pt-0 surface-notices-scroll">
          {tripChangesShown ? (
            <>
              {tripNoLongerListed && !tripTapNoticeDismissed ? (
                <NotificationTapNotice
                  notice={TRIP_NO_LONGER_LISTED_NOTICE}
                  onDismiss={() => setTripTapNoticeDismissed(true)}
                />
              ) : null}
              <RegionalTripChangesList data={tripChanges} loading={tripChangesLoading} focusId={focusTripChangeId} />
            </>
          ) : loading ? (
            <div className="flex flex-col items-center justify-center py-12 text-slate-500 dark:text-slate-400">
              <span className="text-sm">Loading notices...</span>
            </div>
          ) : isFallback ? (
            <div className="text-center py-8 text-slate-500 dark:text-slate-400 text-sm">
              {regional ? "GO / UP notices" : "Streetcar & Bus notices"} are unavailable in fixture mode.
            </div>
          ) : (!data && !embeddedNotices) || serviceFilteredNotices.length === 0 ? (
            <div className="text-center py-8 text-slate-500 dark:text-slate-400 text-sm">
              No active {goBusShown ? "GO Bus " : regional && !scopedRoute ? "train & station " : regional ? "GO / UP " : "streetcar & bus "}notices found matching your filters.
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {noticeSections.map(({ heading, groups }) => (
              <React.Fragment key={heading ?? "all"}>
              {heading ? (
                <h3 className="surface-notice-section-heading">
                  <span aria-hidden="true" />
                  {heading}
                  <small>{groups.length}</small>
                </h3>
              ) : null}
              {groups.map((group) => {
                const regionalMapAction = regional ? renderMapAction(group.notices[0]) : null;
                return (
                <section
                  key={group.key}
                  ref={group.notices.some(notice => notice.id === initialNoticeId) ? selectedNoticeRef : undefined}
                  data-emphasis={surfaceNoticeEmphasis(group.notices[0])}
                  className={`surface-notice-route-group overflow-hidden rounded-lg border border-transparent bg-slate-50 dark:border-transparent dark:bg-[#12151c] shadow-sm ${group.notices.some(notice => notice.id === initialNoticeId) ? "surface-notice-selection-glow" : ""}`}
                >
                  {regional ? (
                    // As in Alert History: View sits beside the station and lines, top-aligned with
                    // them, under the category badge (each GO/UP card holds one notice).
                    <div className={`regional-notice-heading px-3.5 pt-3 pb-2${regionalMapAction ? "" : " regional-notice-heading--no-view"}`}>
                      {/* First, so it can float beside the rows that follow when the card has no View. */}
                      {renderCategoryBadge(group.category, "regional-notice-category")}
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {group.routeType === "GO Bus" ? "GO Bus routes tagged by source" : group.notices[0].scheduleAnnouncement ? "Schedule Announcement" : "Station / Lines Affected"}
                      </p>
                      {(group.routeType !== "GO Bus" && !group.notices[0].scheduleAnnouncement) || group.routeIds.length ? (
                        <div className="regional-notice-where">
                          {group.routeType !== "GO Bus" && !group.notices[0].scheduleAnnouncement ? (
                            <div className="min-w-0 text-xs font-semibold text-slate-900 dark:text-white">
                              {renderStopDisplay(group.notices[0])}
                            </div>
                          ) : null}
                          {group.routeIds.length ? renderRegionalRoutes(group.routeIds, Boolean(group.notices[0].scheduleAnnouncement)) : null}
                        </div>
                      ) : null}
                      {regionalMapAction}
                      <p className="regional-notice-title text-base font-bold leading-snug text-slate-900 dark:text-white">
                        {group.notices[0].title}
                      </p>
                    </div>
                  ) : (
                  <div className="flex items-start justify-between gap-2 px-3.5 pt-3 pb-2">
                    <div className="min-w-0 flex flex-col gap-1">
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Routes Affected
                      </p>
                      <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          {group.routeIds.map(renderRouteBadge)}
                        </div>
                        <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                          {group.routeType}
                        </span>
                      </div>
                      {group.routeName && group.routeName.trim() !== "-" && group.routeName.trim() !== "–" && group.routeName.trim() !== "—" ? (
                        <p className="break-words text-xs font-semibold text-slate-600 dark:text-slate-300">
                          {group.routeName}
                        </p>
                      ) : null}
                    </div>
                    {/* A TTC route's only notice puts its View under the badge; several keep one per stop row. */}
                    <div className="flex shrink-0 flex-col items-end gap-2">
                      {renderCategoryBadge(group.category)}
                      {group.notices.length === 1 ? renderMapAction(group.notices[0]) : null}
                    </div>
                  </div>
                  )}

                  <div className="divide-y divide-black/5 dark:divide-white/5">
                    {group.notices.map((notice) => {
                      return (
                        <article
                          key={notice.id}
                          className="surface-notice-stop-row"
                        >
                          {!regional ? (
                            <div className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left">
                              <span className="min-w-0 flex items-center gap-2">
                                {renderStopDisplay(notice)}
                              </span>
                              {group.notices.length > 1 ? renderMapAction(notice) : null}
                            </div>
                          ) : null}

                          <div className="surface-notice-description mx-3.5 mb-3 divider-seam-bottom">
                            {!regional ? <p className="mb-2 text-base font-bold leading-snug text-slate-900 dark:text-white">{notice.title}</p> : null}
                            {notice.effectUnstated ? <p className="mb-2 text-xs font-semibold text-amber-800 dark:text-amber-300">Metrolinx hasn&apos;t said how this affects trains</p> : null}
                            {surfaceNoticeEmphasis(notice) === "no-service" && notice.category !== "no-service" ? <p className="mb-2 text-xs font-bold text-red-700 dark:text-red-300">Includes no-service periods</p> : null}
                            {notice.description && notice.description !== notice.title ? <p className="whitespace-pre-line break-words text-sm leading-relaxed text-slate-600 dark:text-slate-300">{notice.description}</p> : null}
                            {notice.url ? <a href={notice.url} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-blue-600 hover-infill dark:text-blue-400">
                              View {regional ? "Metrolinx" : "TTC"} details <ExternalLink size={11} />
                            </a> : null}
                          </div>
                          <dl className={`grid grid-cols-1 gap-3 px-3.5 pb-3 sm:grid-cols-2 ${regional ? "pt-3" : ""}`}>
                            {!regional ? renderCompactField(stopFieldHeading(notice), stopFieldLabel(notice), <MapPin size={13} className="text-red-500 dark:text-red-400" />) : null}
                            {renderActiveTime(notice)}
                            {renderCompactField("Updated", formatImpactTimestamp(notice.updatedAt), <CalendarClock size={13} className="text-slate-500 dark:text-slate-400" />)}
                            {renderCompactField("Direction", notice.compactDirection, <ArrowUpDown size={13} className="text-amber-500 dark:text-amber-400" />)}
                            {renderCompactField("Cause", notice.compactCause, <CircleAlert size={13} className="text-orange-500 dark:text-orange-400" />)}
                          </dl>

                          <p className="surface-notice-footnote px-3.5 pb-3 text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
                            {regional && notice.scheduleAnnouncement
                              ? `Corridor tags are source-published${scheduleAnnouncementRoutes(group.routeIds).alsoForGoBus.length ? ", bus routes included" : ""}. Check the notice for service changes and exceptions.`
                              : regional && group.routeType === "GO Bus" ? "Route tags and notice type are supplied by Metrolinx. The text may describe connecting rail service."
                              : "Check the notice for details on affected routes."}
                          </p>
                        </article>
                      );
                    })}
                  </div>
                </section>
                );
              })}
              </React.Fragment>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
