"use client";

import { useSyncExternalStore } from "react";
import { AlertTriangle, Calendar, Check, Clock3 } from "lucide-react";
import type { AlertHistoryIncident } from "../app/alert-history-data";
import type { PlannedClosure } from "../app/linewatch-data";
import {
  plannedProgressFromClosure,
  plannedProgressFromHistory,
  type PlannedProgressActiveBar,
  type PlannedProgressStep,
  type PlannedProgressView,
} from "../app/planned-advisory-progress";

type Props = {
  closure?: PlannedClosure | null;
  incident?: AlertHistoryIncident | null;
  offline?: boolean;
  /** Hide the resumption footer when an adjacent schedule block already prints it. */
  hideFooter?: boolean;
  /** Slightly tighter spacing for dense Alert History cards. */
  compact?: boolean;
  /** Optional deterministic timestamp for tests. */
  nowOverride?: number;
  className?: string;
};

let sharedNowMs: number | null = null;
let sharedTimer: number | null = null;
const clockListeners = new Set<() => void>();

function subscribeMinuteClock(listener: () => void) {
  clockListeners.add(listener);
  if (sharedNowMs === null) {
    sharedNowMs = Date.now();
  }
  if (sharedTimer === null && typeof window !== "undefined") {
    sharedTimer = window.setInterval(() => {
      sharedNowMs = Date.now();
      clockListeners.forEach((notify) => notify());
    }, 60_000);
  }
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0 && sharedTimer !== null && typeof window !== "undefined") {
      window.clearInterval(sharedTimer);
      sharedTimer = null;
      sharedNowMs = null;
    }
  };
}

function getMinuteClockSnapshot(): number | null {
  if (sharedNowMs === null && typeof window !== "undefined") {
    sharedNowMs = Date.now();
  }
  return sharedNowMs;
}

function getServerClockSnapshot(): number | null {
  return null;
}

function useMinuteClock(override?: number): number | null {
  const clockNow = useSyncExternalStore(
    subscribeMinuteClock,
    getMinuteClockSnapshot,
    getServerClockSnapshot,
  );
  return override !== undefined ? override : clockNow;
}

function stepToneClass(step: PlannedProgressStep, parentTone: PlannedProgressView["tone"]): string {
  if (step.state === "active") {
    return step.serviceEffect === "limited-service" || parentTone === "limited-service"
      ? "is-active is-limited-service"
      : "is-active";
  }
  return `is-${step.state}`;
}

function ActiveBarTrack({
  bar,
  tone,
  ariaLabel,
  nested = false,
}: {
  bar: PlannedProgressActiveBar;
  tone: PlannedProgressView["tone"];
  ariaLabel: string;
  nested?: boolean;
}) {
  return (
    <div className={`planned-progress-window${nested ? " is-nested" : ""}`}>
      <div
        className={`planned-progress-bar-track is-tone-${tone}${bar.overdue ? " is-overdue" : ""}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={bar.percent}
        aria-label={ariaLabel}
      >
        <div
          className="planned-progress-bar-fill"
          style={{ width: `${Math.max(bar.overdue ? 100 : 4, Math.min(100, bar.percent))}%` }}
        />
      </div>
      <div className="planned-progress-endpoints">
        <span>{bar.startLabel}</span>
        <span>{bar.endLabel}</span>
      </div>
    </div>
  );
}

/**
 * Honest visual progress indicator for TTC and GO/UP planned advisories:
 * - Segmented steppers for multi-window series and GO/UP service-day closures.
 * - Continuous bars only for active exact-time windows (clamped when overrunning).
 * - Concise schedule/completion summaries for upcoming single windows and ended history cards.
 */
export function PlannedAdvisoryProgress({
  closure,
  incident,
  offline = false,
  hideFooter = false,
  compact = false,
  nowOverride,
  className = "",
}: Props) {
  const now = useMinuteClock(nowOverride);

  const view: PlannedProgressView | null = closure
    ? plannedProgressFromClosure(closure, now, { offline })
    : incident
      ? plannedProgressFromHistory(incident, now, { offline })
      : null;

  if (!view) return null;

  const showFooter = Boolean(view.footer && !hideFooter);
  const toneClass = `is-tone-${view.tone}`;

  if (view.kind === "summary") {
    return (
      <div
        className={`planned-progress planned-progress-summary ${toneClass}${compact ? " is-compact" : ""}${className ? ` ${className}` : ""}`}
        role="group"
        aria-label={view.ariaLabel}
      >
        <div className="planned-progress-summary-main">
          {view.tone === "ended" ? (
            <Check size={12} className="planned-progress-icon" aria-hidden="true" />
          ) : (
            <Calendar size={12} className="planned-progress-icon" aria-hidden="true" />
          )}
          <span className="planned-progress-headline">{view.headline}</span>
          {view.sublabel ? <span className="planned-progress-sublabel">{view.sublabel}</span> : null}
        </div>
        {showFooter ? <div className="planned-progress-footer">{view.footer}</div> : null}
      </div>
    );
  }

  return (
    <div
      className={`planned-progress ${toneClass}${compact ? " is-compact" : ""}${className ? ` ${className}` : ""}`}
      role="group"
      aria-label={view.ariaLabel}
    >
      <div className="planned-progress-header">
        <span className="planned-progress-headline-wrap">
          {view.tone === "overdue" ? (
            <AlertTriangle size={12} className="planned-progress-icon" aria-hidden="true" />
          ) : view.tone === "closure" || view.tone === "limited-service" ? (
            <span className="planned-progress-live-dot" aria-hidden="true" />
          ) : view.tone === "ended" ? (
            <Check size={12} className="planned-progress-icon" aria-hidden="true" />
          ) : (
            <Clock3 size={12} className="planned-progress-icon" aria-hidden="true" />
          )}
          <span className="planned-progress-headline">{view.headline}</span>
        </span>
        {view.sublabel ? <span className="planned-progress-sublabel">{view.sublabel}</span> : null}
      </div>

      {view.kind === "stepper" && view.steps ? (
        <>
          <ol
            className={`planned-progress-steps${view.rangeBounds ? " is-dense" : ""}`}
            aria-label={view.ariaLabel}
          >
            {view.steps.map((step) => (
              <li
                key={step.key}
                className={`planned-progress-step ${stepToneClass(step, view.tone)}`}
                title={step.detailLabel}
                aria-label={step.detailLabel}
                aria-current={step.state === "active" || step.state === "overdue" ? "step" : undefined}
              >
                <span className="planned-progress-step-bar" aria-hidden="true" />
                {!view.rangeBounds ? (
                  <span className="planned-progress-step-label">
                    {step.state === "completed" || step.state === "ended-early" ? (
                      <Check size={10} className="planned-progress-step-check" aria-hidden="true" />
                    ) : null}
                    <span>{step.shortLabel}</span>
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
          {view.rangeBounds ? (
            <div className="planned-progress-endpoints" aria-hidden="true">
              <span>{view.rangeBounds.start}</span>
              <span>{view.rangeBounds.end}</span>
            </div>
          ) : null}
          {view.activeBar ? (
            <ActiveBarTrack
              bar={view.activeBar}
              tone={view.tone}
              ariaLabel={`${view.headline}: ${view.activeBar.statusText}`}
              nested
            />
          ) : null}
        </>
      ) : null}

      {view.kind === "bar" && view.activeBar ? (
        <ActiveBarTrack
          bar={view.activeBar}
          tone={view.tone}
          ariaLabel={view.ariaLabel}
        />
      ) : null}

      {showFooter ? <div className="planned-progress-footer">{view.footer}</div> : null}
    </div>
  );
}
