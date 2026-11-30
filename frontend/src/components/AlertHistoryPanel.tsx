"use client";

import { useState } from "react";
import { Bus, History, TrainFront } from "lucide-react";
import { PanelHeader } from "./PanelHeader";
import {
  AlertHistoryTimeline,
  restoredAlertHistoryMode,
  type AlertHistoryFocus,
  type AlertHistoryMapProps,
} from "./AlertHistoryTimeline";
import {
  ALERT_HISTORY_MODES,
  alertHistoryModeName,
  initialAlertHistoryMode,
  readAlertHistoryModePreference,
  saveAlertHistoryModePreference,
  type AlertHistoryMode,
} from "../app/alert-history-mode";
import type { NetworkId } from "../app/regional-data";

type Props = {
  onBack: () => void;
  onClose: () => void;
  network: NetworkId;
  destination?: AlertHistoryFocus | null;
  /** Reopen the list where it was left (navigating back to it). */
  restoreView?: boolean;
} & AlertHistoryMapProps;

export function AlertHistoryPanel({ onBack, onClose, network, destination = null, restoreView = false, ...mapProps }: Props) {
  // The panel is client-only (preloadable, ssr: false), so the saved mode is read on first render.
  const [chosen, setChosen] = useState(() => ({
    network,
    mode: initialAlertHistoryMode({
      destinationMode: destination ? destination.mode ?? "rail" : null,
      restoredMode: restoreView && !destination ? restoredAlertHistoryMode(network) : null,
      savedMode: readAlertHistoryModePreference(network),
    }),
  }));
  // Switching network while open shows that network's saved mode.
  if (chosen.network !== network) {
    setChosen({ network, mode: initialAlertHistoryMode({ savedMode: readAlertHistoryModePreference(network) }) });
  }
  const mode = chosen.network === network ? chosen.mode : "rail";
  const chooseMode = (next: AlertHistoryMode) => {
    setChosen({ network, mode: next });
    saveAlertHistoryModePreference(network, next);
  };

  return (
    <section className="alert-history-panel panel min-w-0 border border-transparent rounded-2xl" aria-label="Alert history panel">
      <PanelHeader
        title="Alert History"
        icon={<History className="w-5 h-5 text-emerald-500 shrink-0" aria-hidden="true" />}
        onBack={onBack}
        onClose={onClose}
        actions={<AlertHistoryModeSelector network={network} mode={mode} onChange={chooseMode} />}
      />

      <AlertHistoryTimeline network={network} mode={mode} destination={destination} restoreView={restoreView} {...mapProps} />
    </section>
  );
}

/**
 * All, trains or surface (plan 18). The mode options are icons on narrow
 * panels, with their full names as accessible names; wide panels show the
 * names too. The list summary or empty state always names the mode in text.
 */
function AlertHistoryModeSelector({ network, mode, onChange }: {
  network: NetworkId;
  mode: AlertHistoryMode;
  onChange: (mode: AlertHistoryMode) => void;
}) {
  return (
    <div
      className="account-network-filter alert-history-mode-filter"
      role="group"
      aria-label="Alert History mode"
      data-options-count={ALERT_HISTORY_MODES.length}
      data-mode={mode}
    >
      <div className="account-network-glider alert-history-mode-glider" aria-hidden="true" />
      {ALERT_HISTORY_MODES.map((option) => {
        const name = alertHistoryModeName(network, option);
        const Icon = option === "rail" ? TrainFront : option === "surface" ? Bus : null;
        return (
          <button
            key={option}
            type="button"
            data-mode={option}
            aria-pressed={mode === option}
            aria-label={Icon ? name : undefined}
            title={Icon ? name : undefined}
            onClick={() => onChange(option)}
          >
            {Icon ? <Icon size={15} aria-hidden="true" /> : null}
            <span className={Icon ? "alert-history-mode-name" : undefined}>{name}</span>
          </button>
        );
      })}
    </div>
  );
}
