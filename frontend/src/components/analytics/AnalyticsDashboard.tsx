"use client";

import { ChevronLeft, CloudOff, Database, FlaskConical, Info, RefreshCw, TriangleAlert } from "lucide-react";
import Image from "next/image";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  analyticsEmptyState,
  analyticsKpis,
  analyticsTakeaways,
  comparisonIsUneven,
  confidenceLabel,
  derivationIsBehind,
  formatPercentage,
  showsSlowZones,
  type AnalyticsNetworkId,
} from "../../app/reliability-analytics";
import {
  analyticsQueryForOtherNetwork,
  collectionNotice,
  defaultAnalyticsQuery,
  emptyAnalyticsDrilldown,
  formatDatesInMessage,
  formatServiceDate,
  formatServiceDateRange,
  serializeAnalyticsQuery,
  withAnalyticsDrilldown,
  type AnalyticsDrilldown,
  type AnalyticsLineOption,
} from "../../app/reliability-range";
import { useReliabilityAnalytics, warmReliabilityAnalytics } from "../../hooks/useReliabilityAnalytics";
import { prefersReducedMotion } from "../disclosure-motion";
import { followScrollTo } from "../follow-scroll";
import { AnalyticsControls } from "./AnalyticsControls";
import { AnalyticsKpis } from "./AnalyticsKpis";
import { StatIcon } from "./AnalyticsIcons";
import { AnalyticsNetworkSwitch } from "./AnalyticsNetworkSwitch";
import { AnalyticsTable } from "./AnalyticsTable";
import { CoverageStrip } from "./CoverageStrip";
import { EpisodesModule } from "./EpisodesModule";
import { ExportControl } from "./ExportButton";
import { CalendarModule, CancellationsModule, SlowZonesModule } from "./NetworkSpecificModules";
import { SectionNav, type AnalyticsSection } from "./SectionNav";
import { OnTimePerformanceModule, TtcDelayLogModule, TtcPerformanceHistoryModule } from "./SupplementalSourceModules";
import { BreakdownModule, HowLongModule, TrendModule } from "./TrendAndBreakdownModules";
import { WhenModule, WhereModule } from "./WhenAndWhereModules";
import { useAnalyticsNetwork, useAnalyticsQuery } from "./use-analytics-query";
import styles from "./analytics.module.css";

const TIME_FORMAT = new Intl.DateTimeFormat("en-CA", { hour: "numeric", minute: "2-digit", timeZone: "America/Toronto" });
/** A slow answer stops holding the switch back; the page then shows its own loading state. */
const SWITCH_WAIT_MS = 2_500;
const SECTIONS: Record<AnalyticsNetworkId, readonly AnalyticsSection[]> = {
  ttc: [
    { id: "overview", label: "Overview" },
    { id: "over-time", label: "Over Time" },
    { id: "patterns", label: "Patterns" },
    { id: "incidents", label: "Incidents" },
    { id: "official", label: "Official Figures" },
  ],
  regional: [
    { id: "overview", label: "Overview" },
    { id: "over-time", label: "Over Time" },
    { id: "patterns", label: "Patterns" },
    { id: "trains", label: "Trains" },
    { id: "incidents", label: "Incidents" },
  ],
};

/** One question the page answers, over the charts that answer it. */
function Section({ id, title, intro, children }: { id: string; title: string; intro: string; children: React.ReactNode }) {
  return (
    <section id={id} className={styles.section} data-section={id} aria-labelledby={`${id}-title`} tabIndex={-1}>
      <header className={styles.sectionHeading}>
        <span className={styles.sectionIcon} aria-hidden="true"><StatIcon id={id} size={20} /></span>
        <div>
          <h2 id={`${id}-title`}>{title}</h2>
          <p>{intro}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

function Notice({ tone, icon, children, actions }: {
  tone: "info" | "warning" | "demo";
  icon: React.ReactNode;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className={styles.notice} data-tone={tone}>
      {icon}
      <div className={styles.noticeBody}>{children}</div>
      {actions ? <div className={styles.noticeActions}>{actions}</div> : null}
    </div>
  );
}

export type AnalyticsNetworkPage = { title: string; documentTitle: string; lines: AnalyticsLineOption[] };

export function AnalyticsDashboard({ initialNetworkId, networks }: {
  initialNetworkId: AnalyticsNetworkId;
  networks: Record<AnalyticsNetworkId, AnalyticsNetworkPage>;
}) {
  const [networkId, showUrl] = useAnalyticsNetwork(initialNetworkId);
  const { title, documentTitle, lines } = networks[networkId];
  const [query, setQuery] = useAnalyticsQuery(lines);
  const analytics = useReliabilityAnalytics(networkId, query, lines);
  const { availability, range, summary, loading, error, online, demo, demoModule, loadedAt } = analytics;
  const current = query ?? defaultAnalyticsQuery;
  const line = lines.find((candidate) => candidate.id === current.line);
  const station = line?.stations.find((candidate) => candidate.id === current.station);
  const ttc = networkId === "ttc";
  const slowZonesVisible = showsSlowZones(networkId, summary);
  const episodesRef = useRef<HTMLElement | null>(null);

  function handleChartDrilldown(patch: Partial<AnalyticsDrilldown>) {
    const next: AnalyticsDrilldown = { ...emptyAnalyticsDrilldown, ...patch };
    setQuery(withAnalyticsDrilldown(current, next));
    window.requestAnimationFrame(() => {
      const episodes = episodesRef.current;
      const page = document.scrollingElement;
      if (!episodes || !(page instanceof HTMLElement)) return;
      // The modules on the way there load as they come into view and push the list down.
      followScrollTo(episodes, { scroller: page, still: prefersReducedMotion(episodes), holdMs: 2500 });
    });
  }

  // While another line or station loads, the last numbers keep their own labels.
  const shownLine = summary ? lines.find((candidate) => candidate.id === summary.lineId) : line;
  const shownStation = summary ? summary.stationId !== null : Boolean(station);
  const scope = summary?.scope ?? (line ? "stations" : "lines");
  const empty = range && !loading && !error ? analyticsEmptyState(range, summary) : null;
  const noHistory = empty === "not-enough-history";
  const kpis = useMemo(
    () => summary && analyticsKpis(summary, { networkId, line: Boolean(shownLine), station: shownStation })
      // The coverage strip above already says this.
      .filter((kpi) => kpi.id !== "coverage"),
    [summary, networkId, shownLine, shownStation],
  );
  const takeaways = useMemo(() => summary ? analyticsTakeaways(summary, networkId) : [], [summary, networkId]);
  const previous = summary?.previous ?? null;
  const failed = error !== null && !summary;
  const coverage = summary?.coverage ?? null;
  const collecting = availability && range?.clipped && !demo ? collectionNotice(availability) : null;

  const otherNetworkQuery = analyticsQueryForOtherNetwork(current);
  const otherQuery = serializeAnalyticsQuery(otherNetworkQuery);
  const hrefs = {
    ttc: `/ttc/analytics${ttc ? serializeAnalyticsQuery(current) : otherQuery}`,
    regional: `/go-up/analytics${ttc ? otherQuery : serializeAnalyticsQuery(current)}`,
  };
  // The selector slides on the press; this network's numbers stay until the other's are here.
  const [switchingTo, setSwitchingTo] = useState<AnalyticsNetworkId | null>(null);
  const switchId = useRef(0);
  const switching = switchingTo !== null && switchingTo !== networkId;

  useEffect(() => {
    // Filters or Back used mid-switch win over it.
    const cancel = () => {
      switchId.current += 1;
      setSwitchingTo(null);
    };
    window.addEventListener("popstate", cancel);
    return () => {
      switchId.current += 1;
      window.removeEventListener("popstate", cancel);
    };
  }, []);

  useEffect(() => {
    // Keeps whatever the site adds around the page's own title.
    const left = networks[networkId === "ttc" ? "regional" : "ttc"].documentTitle;
    if (document.title.includes(left)) document.title = document.title.replace(left, documentTitle);
  }, [documentTitle, networkId, networks]);

  function warmNetwork(target: AnalyticsNetworkId) {
    if (target !== networkId && query && !demo) void warmReliabilityAnalytics(target, otherNetworkQuery);
  }

  async function switchNetwork(target: AnalyticsNetworkId) {
    const id = ++switchId.current;
    if (target === networkId) return setSwitchingTo(null);
    setSwitchingTo(target);
    if (!demo) {
      await Promise.race([
        warmReliabilityAnalytics(target, otherNetworkQuery),
        new Promise((resolve) => window.setTimeout(resolve, SWITCH_WAIT_MS)),
      ]);
    }
    if (id !== switchId.current) return;
    showUrl(hrefs[target]);
    setSwitchingTo(null);
  }

  function changeQuery(next: typeof current) {
    switchId.current += 1;
    setSwitchingTo(null);
    setQuery(next);
  }

  const announcement = loading || !range || failed
    ? ""
    : `${title}, ${formatServiceDateRange(range.requestedFrom, range.requestedTo)}${
      station ? `, ${station.name}` : line ? `, ${ttc ? "Line " : ""}${line.number} ${line.name}` : ""}. ${
      noHistory ? "Not enough history." : empty === "no-disruptions" ? "No disruptions observed." : "Updated."}`;

  const retryRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // "View Demo Data" replaces itself; keep the keyboard on the notice that replaced it.
    if (demo) retryRef.current?.focus();
  }, [demo]);

  return (
    <div className={styles.dashboard} data-analytics-network={networkId} data-analytics-state={
      loading ? "loading" : failed ? "error" : noHistory ? "no-history" : "ready"
    }>
      <header className={styles.heading}>
        <div>
          <p className={styles.kicker}>Reliability Analytics{demo ? <span className={styles.demoTag}>Demo Data</span> : null}</p>
          <h1>{title}</h1>
        </div>
        <div className={styles.headingActions}>
          <a className={`${styles.exportButton} ${styles.backLink}`} href={`/?network=${networkId}&panel=analytics`} title="Open Reliability Analytics beside the map">
            <ChevronLeft size={16} aria-hidden="true" />
            <Image src="/assets/linewatch/logo.svg" alt="" width={22} height={22} />
            Back to LineWatchTO
          </a>
          <ExportControl
            key={networkId}
            networkId={networkId}
            from={range?.from ?? null}
            to={range?.to ?? null}
            line={current.line}
            station={current.station}
            disabled={loading || failed || noHistory || !range?.from}
            demo={demo}
          />
          <AnalyticsNetworkSwitch
            shown={switchingTo ?? networkId}
            hrefs={hrefs}
            onWarm={warmNetwork}
            onChange={(target) => void switchNetwork(target)}
          />
        </div>
      </header>

      <AnalyticsControls
        networkId={networkId}
        lines={lines}
        query={current}
        ready={query !== null}
        range={range}
        bounds={availability}
        onChange={changeQuery}
      />

      <p className="sr-only" aria-live="polite">{announcement}</p>

      {demo ? (
        <Notice
          tone="demo"
          icon={<FlaskConical size={18} aria-hidden="true" />}
          actions={<button ref={retryRef} type="button" onClick={analytics.hideDemo}>Try Live Data</button>}
        >
          <strong>Demo Data</strong>
          <p>These numbers are invented to show how the page works. They do not describe any service.</p>
        </Notice>
      ) : null}

      {!demo && error ? (
        <Notice
          tone="warning"
          icon={error.kind === "offline" ? <CloudOff size={18} aria-hidden="true" /> : <TriangleAlert size={18} aria-hidden="true" />}
          actions={(
            <>
              <button type="button" onClick={analytics.reload}><RefreshCw size={14} aria-hidden="true" />Try Again</button>
              {failed && error.kind === "unavailable" ? (
                <button type="button" onClick={() => void analytics.showDemo()}>View Demo Data</button>
              ) : null}
            </>
          )}
        >
          <strong>{error.kind === "offline" ? "Offline" : "Analytics Unavailable"}</strong>
          <p>
            {error.message}
            {!failed && loadedAt ? ` Showing numbers loaded at ${TIME_FORMAT.format(loadedAt)}.` : ""}
          </p>
        </Notice>
      ) : !demo && !online ? (
        <Notice tone="warning" icon={<CloudOff size={18} aria-hidden="true" />}>
          <strong>Offline</strong>
          <p>
            {loadedAt && summary
              ? `Showing numbers loaded at ${TIME_FORMAT.format(loadedAt)}. Other ranges need a connection.`
              : "Analytics needs a connection."}
          </p>
        </Notice>
      ) : null}

      {collecting ? (
        <Notice tone="info" icon={<Database size={18} aria-hidden="true" />}>
          <strong>{collecting.title}</strong>
          <p>{collecting.message}</p>
        </Notice>
      ) : null}

      {availability && range ? (
        <CoverageStrip range={range} availability={availability} confidence={loading ? null : coverage?.confidence ?? null} />
      ) : !failed ? (
        <section className={styles.coverage} aria-hidden="true">
          <div className={styles.coverageHeading}><span className={styles.skeleton} /></div>
          <div className={styles.coverageBar}><span data-state="before-history" style={{ flexGrow: 1 }} /></div>
          <div className={styles.coverageFooter}><span className={styles.skeleton} /></div>
        </section>
      ) : null}

      {availability && derivationIsBehind(availability) && availability.derivedThrough ? (
        <Notice tone="warning" icon={<TriangleAlert size={18} aria-hidden="true" />}>
          <strong>History Is Behind</strong>
          <p>Completed days are processed through {formatServiceDate(availability.derivedThrough)}. Later days may be missing.</p>
        </Notice>
      ) : null}

      {noHistory && range ? (
        <section className={styles.empty}>
          <h2>Not enough history for this range</h2>
          <p>
            {!availability?.firstAnalyzableDate
              ? "History begins with the first day that has both a published schedule and successful polling."
              : range.from
                ? `No service from ${formatServiceDateRange(range.from, range.to ?? range.from)} has both a published schedule and successful polling, so nothing can be counted.`
                : `History starts ${formatServiceDate(availability.firstAnalyzableDate)}. Earlier days have no preserved coverage and are not counted.`}
          </p>
          {availability?.firstAnalyzableDate ? (
            <button type="button" onClick={() => setQuery({ ...current, preset: "all", from: null, to: null })}>Show All History</button>
          ) : null}
        </section>
      ) : failed ? null : (
        <div className={styles.results} data-loading={loading || undefined} data-switching={switching || undefined} aria-busy={loading || switching || undefined}>
          {empty === "no-disruptions" ? (
            <Notice tone="info" icon={<Info size={18} aria-hidden="true" />}>
              <strong>No disruptions observed in this range</strong>
              <p>No counted disruption overlapped observed service. Days outside coverage are not counted as clear.</p>
            </Notice>
          ) : null}
          {coverage && coverage.confidence !== "high" ? (
            <Notice tone="warning" icon={<TriangleAlert size={18} aria-hidden="true" />}>
              <strong>Partial Coverage · {confidenceLabel(coverage.confidence)}</strong>
              <p>
                {formatPercentage(coverage.pollingPercentage)} of polling and {formatPercentage(coverage.schedulePercentage)} of
                schedule dates are covered. Disruptions in the gaps are not counted, so totals can read low.
              </p>
            </Notice>
          ) : null}
          {current.compare && summary ? (
            <p className={styles.compareNote}>
              {previous
                ? <>Compared with {formatServiceDateRange(previous.from, previous.to)} ({formatPercentage(previous.coverage.effectivePercentage)} coverage, {confidenceLabel(previous.coverage.confidence)}).{comparisonIsUneven(summary) ? " Coverage differs between the periods, so compare shares rather than counts and hours." : ""}</>
                : `No previous period to compare. ${formatDatesInMessage(summary.previousUnavailableReason ?? "")}`}
            </p>
          ) : null}
          <SectionNav sections={SECTIONS[networkId]} />
          <Section id="overview" title="Overview" intro="The range at a glance.">
            <AnalyticsKpis kpis={kpis} compare={current.compare} compareUnavailable={Boolean(summary) && !previous} />
            {takeaways.length ? (
              <ul className={styles.takeaways} aria-label="Key Takeaways">
                {takeaways.map((item) => (
                  <li key={item.id} data-takeaway={item.id}>
                    <StatIcon id={item.icon} size={17} />
                    <p><strong>{item.lead}</strong> {item.text}</p>
                  </li>
                ))}
              </ul>
            ) : null}
            <section className={styles.breakdown}>
              <h3>
                <StatIcon id="lines" size={17} />
                {scope === "stations"
                  ? shownLine ? `${ttc ? `Line ${shownLine.number}` : shownLine.name} Stations` : "Stations"
                  : ttc ? "By Line" : "By Corridor"}
              </h3>
              <AnalyticsTable
                key={`${networkId}-${scope}`}
                networkId={networkId}
                scope={scope}
                rows={summary?.rows ?? null}
                previousRows={previous?.rows ?? []}
                showSlowZones={slowZonesVisible}
                showChange={current.compare && scope === "lines"}
                placeholderRows={line ? (station ? 1 : line.stations.length) : lines.length}
              />
            </section>
          </Section>

          {availability && range && range.from && range.to ? (
            <Fragment key={networkId}>
              <Section id="over-time" title="Over Time" intro="Whether service is getting better or worse.">
                <TrendModule
                  networkId={networkId}
                  lines={lines}
                  query={current}
                  range={range}
                  availability={availability}
                  showSlowZones={slowZonesVisible}
                  demo={demo}
                  demoModule={demoModule}
                  onDrilldown={handleChartDrilldown}
                />
                {ttc ? (
                  <SlowZonesModule
                    lines={lines}
                    query={current}
                    range={range}
                    availability={availability}
                    demo={demo}
                    demoModule={demoModule}
                    onDrilldown={handleChartDrilldown}
                  />
                ) : null}
                <CalendarModule
                  networkId={networkId}
                  lines={lines}
                  query={current}
                  range={range}
                  availability={availability}
                  showSlowZones={slowZonesVisible}
                  demo={demo}
                  demoModule={demoModule}
                  onDrilldown={handleChartDrilldown}
                />
              </Section>

              <Section id="patterns" title="Patterns" intro="What goes wrong, for how long, and when and where it happens.">
                <div className={styles.pair}>
                  <BreakdownModule
                    networkId={networkId}
                    summary={summary}
                    onDrilldown={handleChartDrilldown}
                  />
                  <HowLongModule
                    summary={summary}
                    onDrilldown={handleChartDrilldown}
                  />
                </div>
                <WhenModule
                  networkId={networkId}
                  query={current}
                  range={range}
                  availability={availability}
                  showSlowZones={slowZonesVisible}
                  demo={demo}
                  demoModule={demoModule}
                  onDrilldown={handleChartDrilldown}
                />
                <WhereModule
                  networkId={networkId}
                  lines={lines}
                  query={current}
                  range={range}
                  availability={availability}
                  showSlowZones={slowZonesVisible}
                  demo={demo}
                  demoModule={demoModule}
                  onDrilldown={handleChartDrilldown}
                />
              </Section>

              {ttc ? null : (
                <Section id="trains" title="Trains" intro="Cancelled and late trains, tracked one by one.">
                  <CancellationsModule
                    lines={lines}
                    query={current}
                    range={range}
                    availability={availability}
                    demo={demo}
                    demoModule={demoModule}
                  />
                  <OnTimePerformanceModule
                    lines={lines}
                    query={current}
                    range={range}
                    demo={demo}
                    demoModule={demoModule}
                  />
                </Section>
              )}

              <Section id="incidents" title="Incidents" intro="Everything counted above. Select any chart mark to filter this list.">
                <EpisodesModule
                  sectionRef={episodesRef}
                  networkId={networkId}
                  lines={lines}
                  query={current}
                  range={range}
                  availability={availability}
                  demo={demo}
                  demoModule={demoModule}
                  onDrilldownChange={(next) => setQuery(withAnalyticsDrilldown(current, next))}
                />
              </Section>

              {ttc ? (
                <Section id="official" title="Official Figures" intro="Published by the TTC, and not part of the counts above.">
                  <TtcPerformanceHistoryModule
                    range={range}
                    demo={demo}
                    demoModule={demoModule}
                  />
                  <TtcDelayLogModule
                    query={current}
                    range={range}
                    demo={demo}
                    demoModule={demoModule}
                  />
                </Section>
              ) : null}
            </Fragment>
          ) : null}
        </div>
      )}

      <section className={styles.reading}>
        <p>
          Shares are station-weighted: a disruption counts by the part of the {ttc ? "line" : "corridor"} it affects. Minutes
          cover scheduled service during successful polling
          {summary?.range.includesToday ? ", and include Today So Far" : ""}. Train cancellations and general advisories are
          not counted. These are LineWatchTO observations, not official {ttc ? "TTC" : "Metrolinx"} performance figures.
        </p>
        <a href={ttc ? "/ttc/reliability" : "/go-up/reliability"}>How It Is Measured</a>
      </section>
    </div>
  );
}
