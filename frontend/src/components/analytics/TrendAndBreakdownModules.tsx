"use client";

import { useMemo, useState } from "react";
import {
  classMetric,
  defaultSeriesGranularity,
  formatHours,
  formatMinutes,
  formatPercentage,
  granularityAllowed,
  impactKindNote,
  stoppedSplit,
  type AnalyticsAvailability,
  type AnalyticsGranularity,
  type AnalyticsNetworkId,
  type AnalyticsSeriesBucket,
  type AnalyticsSeriesResponse,
  type AnalyticsSummary,
} from "../../app/reliability-analytics";
import {
  formatServiceDateRange,
  serviceDayCount,
  type AnalyticsDrilldown,
  type AnalyticsLineOption,
  type AnalyticsQuery,
  type ResolvedAnalyticsRange,
} from "../../app/reliability-range";
import { useAnalyticsResource } from "../../hooks/useAnalyticsResource";
import { SegmentedControl } from "../SegmentedControl";
import { CauseIcon, KindIcon } from "./AnalyticsIcons";
import { ChartDataTable, ChartFrame, useInView } from "./ChartFrame";
import { HistogramChart, type HistogramSelection } from "./HistogramChart";
import { FrequencyImpactChart, type FrequencyImpactItem } from "./FrequencyImpactChart";
import { TrendLanesChart, type TrendLane, type TrendLaneItem } from "./TrendLanesChart";
import styles from "./analytics.module.css";

const GRANULARITIES: Array<{ value: AnalyticsGranularity; label: string }> = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
];

type DemoModule = typeof import("../../app/reliability-analytics-fixture");

/** Enough digits that a small share on an axis is not written as zero. */
function formatShareTick(value: number): string {
  return `${Number(value.toFixed(value < 0.1 ? 2 : 1))}%`;
}

function formatTimeTick(value: number): string {
  return value >= 60 ? `${Number((value / 60).toFixed(1)).toLocaleString("en-CA")} hr` : `${Math.round(value)} min`;
}

function shortBucketLabel(bucket: AnalyticsSeriesBucket, granularity: AnalyticsGranularity): string {
  const from = bucket.from;
  if (granularity === "month") {
    return new Intl.DateTimeFormat("en-CA", { month: "short", year: "2-digit", timeZone: "UTC" })
      .format(new Date(`${from}T00:00:00Z`)).replace(/\./g, "");
  }
  return new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", timeZone: "UTC" })
    .format(new Date(`${from}T00:00:00Z`)).replace(/\./g, "");
}

export function TrendModule({
  networkId,
  lines,
  query,
  range,
  availability,
  showSlowZones,
  demo,
  demoModule,
  onDrilldown,
}: {
  networkId: AnalyticsNetworkId;
  lines: readonly AnalyticsLineOption[];
  query: AnalyticsQuery;
  range: ResolvedAnalyticsRange;
  availability: AnalyticsAvailability;
  showSlowZones: boolean;
  demo: boolean;
  demoModule: DemoModule | null;
  onDrilldown: (patch: Partial<AnalyticsDrilldown>) => void;
}) {
  const [sectionRef, seen] = useInView(true);
  const days = range.from && range.to ? serviceDayCount(range.from, range.to) : 0;
  const [chosenGranularity, setChosenGranularity] = useState<AnalyticsGranularity | null>(null);
  const granularity: AnalyticsGranularity = chosenGranularity && granularityAllowed(days, chosenGranularity)
    ? chosenGranularity
    : defaultSeriesGranularity(days);
  const [metric, setMetric] = useState<"minutes" | "share">("share");
  const [active, setActive] = useState<TrendLaneItem | null>(null);

  const path = (() => {
    if (!range.from || !range.to) return null;
    const params = new URLSearchParams({ network: networkId, from: range.from, to: range.to, granularity });
    if (query.line) params.set("line", query.line);
    if (query.line && query.station) params.set("station", query.station);
    return `/api/reliability/series?${params.toString()}`;
  })();

  const demoData: AnalyticsSeriesResponse | null = demo && demoModule
    ? demoModule.demoSeries(networkId, lines, query, range, availability, granularity, false)
    : null;

  const resource = useAnalyticsResource<AnalyticsSeriesResponse>(path, seen, demoData, demo);
  const buckets = resource.data?.buckets ?? [];

  const lanes: TrendLane[] = [
    { key: "service-stopped", label: "Service Stopped", tone: "stopped" },
    { key: "delay", label: "Delays", tone: "delay" },
    ...(showSlowZones ? [{ key: "slow-zone", label: "Slow Zones", tone: "slow" as const }] : []),
  ];

  const stoppedPart = (bucket: AnalyticsSeriesBucket, minutes: number) => metric === "minutes"
    ? formatMinutes(Math.round(minutes))
    : formatPercentage(bucket.observedMinutes > 0 ? (minutes / bucket.observedMinutes) * 100 : 0);

  const items: TrendLaneItem[] = buckets.map((bucket) => {
    const label = formatServiceDateRange(bucket.from, bucket.to);
    const shortLabel = shortBucketLabel(bucket, granularity);
    const isGap = bucket.analyzableDays === 0 || bucket.weightedMinutes === null;
    if (isGap) {
      return {
        id: bucket.from,
        shortLabel,
        values: null,
        today: bucket.includesToday,
        ariaLabel: `${label}: Coverage gap, no analyzable day.`,
        tooltip: (
          <span>
            <strong>{label}</strong> — Coverage gap ({bucket.pollingPercentage.toFixed(1)}% polling, {bucket.schedulePercentage.toFixed(1)}% schedule). Not counted as zero disruption.
          </span>
        ),
      };
    }

    const stopped = bucket.classes.find((c) => c.disruptionClass === "service-stopped");
    const delay = bucket.classes.find((c) => c.disruptionClass === "delay");
    const slow = bucket.classes.find((c) => c.disruptionClass === "slow-zone");
    const pick = (c: typeof stopped) => metric === "minutes"
      ? (c?.weightedMinutes ?? 0)
      // Shares arrive rounded to 0.1%, which would step the small ones.
      : bucket.observedMinutes > 0 ? ((c?.weightedMinutes ?? 0) / bucket.observedMinutes) * 100 : 0;

    const split = stoppedSplit(bucket);
    const splitText = split && split.planned > 0 ? ` (${stoppedPart(bucket, split.unplanned)} unplanned, ${stoppedPart(bucket, split.planned)} planned)` : "";

    const partial = bucket.pollingPercentage < 95 || bucket.schedulePercentage < 100;
    const todaySuffix = bucket.includesToday ? " (Today So Far)" : "";
    const summaryText = metric === "minutes"
      ? `${formatMinutes(Math.round(bucket.weightedMinutes ?? 0))} station-weighted · ${bucket.incidents ?? 0} incidents`
      : `${formatPercentage(bucket.weightedSharePercentage ?? 0)} affected · ${bucket.incidents ?? 0} incidents`;

    return {
      id: bucket.from,
      shortLabel,
      values: { "service-stopped": pick(stopped), delay: pick(delay), "slow-zone": pick(slow) },
      planned: split && (stopped?.weightedMinutes ?? 0) > 0
        ? { "service-stopped": pick(stopped) * (split.planned / stopped!.weightedMinutes!) } : undefined,
      today: bucket.includesToday,
      partial,
      ariaLabel: `${label}${todaySuffix}: ${summaryText}${splitText ? `, stopped service${splitText}` : ""}. Select to list its incidents.`,
      tooltip: (
        <span>
          <strong>{label}{todaySuffix}</strong> — {summaryText}
          {" · "}Stopped: {metric === "minutes" ? formatMinutes(Math.round(stopped?.weightedMinutes ?? 0)) : formatPercentage(stopped?.weightedSharePercentage ?? 0)}{splitText},
          {" "}Delays: {metric === "minutes" ? formatMinutes(Math.round(delay?.weightedMinutes ?? 0)) : formatPercentage(delay?.weightedSharePercentage ?? 0)}
          {showSlowZones ? `, Slow Zones: ${metric === "minutes" ? formatMinutes(Math.round(slow?.weightedMinutes ?? 0)) : formatPercentage(slow?.weightedSharePercentage ?? 0)}` : ""}
          {" · "}Coverage {bucket.pollingPercentage.toFixed(0)}% polling
        </span>
      ),
    };
  });

  const bucketById = new Map(buckets.map((b) => [b.from, b]));
  const stoppedShare = (bucket: AnalyticsSeriesBucket) =>
    bucket.classes.find((c) => c.disruptionClass === "service-stopped")?.weightedSharePercentage ?? 0;
  // A period still under way can read far higher than a whole one.
  const worst = buckets.filter((bucket) => bucket.weightedMinutes !== null && !bucket.includesToday)
    .reduce<AnalyticsSeriesBucket | null>((top, bucket) => !top || stoppedShare(bucket) > stoppedShare(top) ? bucket : top, null);
  const splitKnown = buckets.some((bucket) => stoppedSplit(bucket) !== null);
  const has = (test: (item: TrendLaneItem) => boolean | undefined) => items.some(test);

  const table = (
    <ChartDataTable
      caption="Disruption Trend Table"
      columns={[
        { key: "period", label: "Period", align: "left" },
        { key: "coverage", label: "Coverage" },
        { key: "stopped", label: "Service Stopped" },
        ...(splitKnown ? [{ key: "planned", label: "Planned Part" }] : []),
        { key: "delay", label: "Delays" },
        ...(showSlowZones ? [{ key: "slow", label: "Slow Zones" }] : []),
        { key: "incidents", label: "Incidents" },
      ]}
      rows={buckets.map((bucket) => {
        const isGap = bucket.analyzableDays === 0 || bucket.weightedMinutes === null;
        const stopped = bucket.classes.find((c) => c.disruptionClass === "service-stopped");
        const delay = bucket.classes.find((c) => c.disruptionClass === "delay");
        const slow = bucket.classes.find((c) => c.disruptionClass === "slow-zone");
        const fmt = (c: typeof stopped) => isGap ? "Gap" : metric === "minutes"
          ? formatMinutes(Math.round(c?.weightedMinutes ?? 0))
          : formatPercentage(c?.weightedSharePercentage ?? 0);
        return {
          id: bucket.from,
          cells: {
            period: `${formatServiceDateRange(bucket.from, bucket.to)}${bucket.includesToday ? " (Today So Far)" : ""}`,
            coverage: isGap ? "Coverage Gap" : `${bucket.analyzableDays}/${bucket.days} d · ${bucket.pollingPercentage.toFixed(0)}%`,
            stopped: fmt(stopped),
            planned: isGap ? "Gap" : stoppedPart(bucket, stoppedSplit(bucket)?.planned ?? 0),
            delay: fmt(delay),
            slow: fmt(slow),
            incidents: isGap ? "—" : (bucket.incidents ?? 0).toLocaleString("en-CA"),
          },
        };
      })}
    />
  );

  return (
    <ChartFrame
      id="trend"
      sectionRef={sectionRef}
      title="Disruption Trend"
      subtitle={`${metric === "share" ? "Share of service affected" : "Service time affected"}, ${granularity === "day" ? "day by day" : `${granularity} by ${granularity}`}. Each type has its own scale.`}
      controls={(
        <div className={styles.controlCluster}>
          <SegmentedControl
            label="Trend Granularity"
            className={styles.segmentedSmall}
            value={granularity}
            onChange={setChosenGranularity}
            options={GRANULARITIES.map((option) => ({ ...option, disabled: !granularityAllowed(days, option.value) }))}
          />
          <SegmentedControl
            label="Trend Metric"
            className={styles.segmentedSmall}
            value={metric}
            onChange={setMetric}
            options={[{ value: "share", label: "Share" }, { value: "minutes", label: "Time" }]}
          />
        </div>
      )}
      legend={has((item) => (item.values?.["service-stopped"] ?? 0) > 0 || item.today || item.partial || item.values === null) ? (
        <ul className={styles.legendList}>
          {!has((item) => (item.values?.["service-stopped"] ?? 0) > 0) ? null : splitKnown ? (
            <>
              <li><span className={styles.legendSwatch} data-tone="stopped" />Unplanned Stops</li>
              <li><span className={styles.legendSwatch} data-tone="planned-solid" />Planned Closures</li>
            </>
          ) : <li>Service Stopped includes planned closures.</li>}
          {has((item) => item.today || item.partial) ? <li><span className={styles.legendSwatch} data-tone="soft" />Today So Far or Partly Observed</li> : null}
          {has((item) => item.values === null) ? <li><span className={styles.legendSwatch} data-tone="gap" />Coverage Gap, Not Zero</li> : null}
        </ul>
      ) : undefined}
      readout={active?.tooltip}
      defaultReadout={worst && stoppedShare(worst) > 0
        ? <><strong>Most stopped service:</strong> {formatServiceDateRange(worst.from, worst.to)}, {formatPercentage(stoppedShare(worst))} of service.</>
        : "No stopped service was counted in this range."}
      table={buckets.length ? table : undefined}
      loading={resource.loading}
      error={resource.error}
      onRetry={resource.retry}
      empty={!resource.loading && !resource.error && buckets.length === 0}
    >
      <TrendLanesChart
        accessibleName={`Disruption trend by ${granularity}`}
        lanes={lanes}
        items={items}
        formatValue={metric === "minutes" ? formatTimeTick : formatShareTick}
        scaleUnit={(peak) => metric === "minutes" && peak >= 60 ? 60 : 1}
        onActiveChange={setActive}
        onSelect={(item) => {
          const bucket = bucketById.get(item.id);
          if (bucket) onDrilldown({ from: bucket.from, to: bucket.to });
        }}
      />
    </ChartFrame>
  );
}

export function BreakdownModule({
  networkId,
  summary,
  onDrilldown,
}: {
  networkId: AnalyticsNetworkId;
  summary: AnalyticsSummary | null;
  onDrilldown: (patch: Partial<AnalyticsDrilldown>) => void;
}) {
  const [tab, setTab] = useState<"kind" | "cause">("kind");
  const ttc = networkId === "ttc";
  const effectiveTab = ttc ? tab : "kind";
  const kinds = useMemo(() => summary?.breakdown ?? [], [summary]);
  const causes = useMemo(() => summary?.causes ?? [], [summary]);

  const kindTone = (kind: string): FrequencyImpactItem["tone"] => {
    if (kind === "closure" || kind === "planned-closure") return "planned";
    if (kind === "suspension") return "stopped";
    if (kind === "reduced-speed-zone") return "slow";
    return "delay";
  };

  const totalIncidents = summary?.totals.incidents ?? 0;

  const items = useMemo<FrequencyImpactItem[]>(() => {
    const figures = (label: string, incidents: number, minutes: number, percentage: number) => ({
      label,
      incidents,
      incidentShare: totalIncidents > 0 ? Math.min(100, (incidents / totalIncidents) * 100) : 0,
      timeText: `${formatHours(minutes)} hr`,
      timeShare: percentage,
    });
    const spoken = (item: { label: string; incidents: number; incidentDisruptionMinutes: number; percentage: number }) =>
      `${item.label}: ${item.incidents} incidents, ${formatHours(item.incidentDisruptionMinutes)} incident-hours (${formatPercentage(item.percentage)}). Select to list them.`;
    if (effectiveTab === "cause") {
      return causes.map((item) => ({
        id: item.cause,
        icon: <CauseIcon cause={item.cause} />,
        ...figures(item.label, item.incidents, item.incidentDisruptionMinutes, item.percentage),
        tone: "accent",
        ariaLabel: spoken(item),
      }));
    }
    return kinds.map((item) => {
      const about = impactKindNote(item.impactKind, networkId);
      return {
        id: item.impactKind,
        icon: <KindIcon kind={item.impactKind} />,
        ...figures(item.label, item.incidents, item.incidentDisruptionMinutes, item.percentage),
        timing: about?.timing,
        note: about?.note,
        tone: kindTone(item.impactKind),
        ariaLabel: `${about?.timing ? `${about.timing}. ` : ""}${spoken(item)}`,
      };
    });
  }, [effectiveTab, kinds, causes, totalIncidents, networkId]);

  const table = (
    <ChartDataTable
      caption={effectiveTab === "cause" ? "Breakdown by Cause Table" : "Breakdown by Type Table"}
      columns={[
        { key: "name", label: effectiveTab === "cause" ? "Cause" : "Impact Type", align: "left" },
        { key: "incidents", label: "Incidents" },
        { key: "hours", label: "Incident-Hours" },
        { key: "share", label: "Share" },
      ]}
      rows={items.map((item) => {
        const src = effectiveTab === "cause"
          ? causes.find((c) => c.cause === item.id)
          : kinds.find((k) => k.impactKind === item.id);
        return {
          id: item.id,
          cells: {
            name: item.label,
            incidents: (src?.incidents ?? 0).toLocaleString("en-CA"),
            hours: `${formatHours(src?.incidentDisruptionMinutes ?? 0)} hr`,
            share: formatPercentage(src?.percentage ?? 0),
          },
        };
      })}
    />
  );

  return (
    <ChartFrame
      id="breakdown"
      half
      title="What Happened"
      subtitle={effectiveTab === "cause"
        ? "How often each reported cause came up, and how long it lasted."
        : "How often each type happened, and how long it lasted."}
      controls={ttc ? (
        <SegmentedControl
          label="Breakdown Dimension"
          className={styles.segmentedSmall}
          value={effectiveTab}
          onChange={setTab}
          options={[{ value: "kind", label: "By Type" }, { value: "cause", label: "By Cause" }]}
        />
      ) : undefined}
      readout={null}
      table={items.length ? table : undefined}
      loading={!summary}
      empty={Boolean(summary) && items.length === 0}
      emptyMessage="No disruptions observed in this range."
    >
      <FrequencyImpactChart
        accessibleName={effectiveTab === "cause" ? "Breakdown by cause" : "Breakdown by type"}
        items={items}
        onSelect={(item) => effectiveTab === "cause"
          ? onDrilldown({ cause: item.id, kind: null })
          : onDrilldown({ kind: item.id, cause: null })}
      />
    </ChartFrame>
  );
}

export function HowLongModule({
  summary,
  onDrilldown,
}: {
  summary: AnalyticsSummary | null;
  onDrilldown: (patch: Partial<AnalyticsDrilldown>) => void;
}) {
  const [active, setActive] = useState<HistogramSelection | null>(null);
  const durations = summary?.durations ?? null;
  const buckets = durations?.buckets ?? [];
  const hasCleared = (durations?.all.clearedCount ?? 0) > 0;

  const readout = active ? (
    <span>
      <strong>{active.bucket.label} · {active.planned ? "Planned" : "Unplanned"}</strong> —{" "}
      {(active.planned ? active.bucket.planned : active.bucket.unplanned).toLocaleString("en-CA")} cleared{" "}
      {(active.planned ? active.bucket.planned : active.bucket.unplanned) === 1 ? "incident" : "incidents"}. Select to list them.
    </span>
  ) : undefined;

  const table = (
    <ChartDataTable
      caption="Time to Clear Distribution Table"
      columns={[
        { key: "bin", label: "Duration", align: "left" },
        { key: "unplanned", label: "Unplanned" },
        { key: "planned", label: "Planned" },
        { key: "total", label: "Total" },
      ]}
      rows={buckets.map((b) => ({
        id: b.id,
        cells: {
          bin: b.label,
          unplanned: b.unplanned.toLocaleString("en-CA"),
          planned: b.planned.toLocaleString("en-CA"),
          total: b.total.toLocaleString("en-CA"),
        },
      }))}
    />
  );

  return (
    <ChartFrame
      id="how-long"
      half
      title="How Long It Lasted"
      subtitle="Time to clear, for incidents that have ended."
      legend={durations && hasCleared ? (
        <ul className={styles.durationLegend}>
          {([["counted", "Unplanned", durations.unplanned], ["planned", "Planned", durations.planned]] as const).map(([swatch, label, stats]) => (
            <li key={label}>
              <span className={styles.legendSwatch} data-tone={swatch} />
              <strong>{label}</strong>
              <span>{stats.clearedCount > 0
                ? `Half within ${formatMinutes(stats.medianMinutes)} · 9 in 10 within ${formatMinutes(stats.p90Minutes)}`
                : "None Cleared"}</span>
            </li>
          ))}
        </ul>
      ) : undefined}
      readout={readout}
      defaultReadout={`${(durations?.all.clearedCount ?? 0).toLocaleString("en-CA")} incidents cleared in this range.${
        summary?.breakdown?.some((item) => item.impactKind === "reduced-speed-zone") ? " Slow zones count as unplanned here." : ""}`}
      table={hasCleared ? table : undefined}
      loading={!summary}
      empty={Boolean(summary) && !hasCleared}
      emptyMessage="No cleared incidents with counted duration in this range."
    >
      <HistogramChart
        accessibleName="Time to clear histogram, unplanned and planned"
        buckets={buckets}
        onActiveChange={setActive}
        onSelect={({ bucket, planned }) => onDrilldown({
          planned,
          completed: true,
          minMinutes: bucket.minMinutes,
          maxMinutes: bucket.maxMinutes,
        })}
      />
    </ChartFrame>
  );
}

export function slowZoneDayCount(bucket: AnalyticsSeriesBucket): number {
  return classMetric({
    observedMinutes: bucket.observedMinutes,
    incidents: bucket.incidents ?? 0,
    activeIncidents: 0,
    medianTimeToClearMinutes: null,
    p90TimeToClearMinutes: null,
    uniqueMinutes: bucket.uniqueMinutes ?? 0,
    anyAlertPercentage: 0,
    incidentDisruptionMinutes: 0,
    weightedImpactMinutes: bucket.weightedMinutes ?? 0,
    weightedImpactPercentage: bucket.weightedSharePercentage ?? 0,
    classes: bucket.classes,
  }, "slow-zone")?.incidents ?? 0;
}
