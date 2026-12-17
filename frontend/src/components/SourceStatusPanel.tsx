"use client";

import { Activity } from "lucide-react";
import type { NetworkId } from "../app/dashboard-contract";
import { SourceDiagnosticsBody, SourceStatusRefreshButton } from "./LogsDropdown";
import { PanelHeader } from "./PanelHeader";

/** A network's source diagnostics as a panel: the desktop rail's Source Status destination. */
export function SourceStatusPanel({ network, onBack, onClose }: {
  network: NetworkId;
  onBack: () => void;
  onClose: () => void;
}) {
  const title = network === "regional" ? "GO / UP Source Status" : "TTC Source Status";
  return (
    <div className="panel desktop-source-status-panel" aria-label={title}>
      <PanelHeader
        title={title}
        titleCompact
        icon={<Activity className={`w-5 h-5 shrink-0 ${network === "regional" ? "text-emerald-500" : "text-red-500 dark:text-red-400"}`} aria-hidden="true" />}
        onBack={onBack}
        onClose={onClose}
        actions={<SourceStatusRefreshButton network={network} />}
      />
      <div className="desktop-source-status-content">
        <SourceDiagnosticsBody network={network} />
      </div>
    </div>
  );
}
