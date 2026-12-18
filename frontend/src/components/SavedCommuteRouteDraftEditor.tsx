"use client";

import { ChevronDown, Loader2, Trash2 } from "lucide-react";
import type {
  AccountCommuteTransferPoint,
  AccountSavedCommuteNotificationRule,
  CommuteNetworkId,
} from "../app/commute-data.ts";
import { transferPointWalkLabel } from "../app/cross-network-draft.ts";
import type { NetworkId } from "../app/regional-data.ts";
import type { StationSummary } from "../app/station-data.ts";
import { SavedCommuteStationPicker } from "./SavedCommuteStationPicker";
import { SavedCommuteOptionPicker } from "./SavedCommuteOptionPicker";
import { SavedCommuteNotificationRuleEditor } from "./SavedCommuteNotificationRuleEditor";
import SquishSwitch from "./SquishSwitch";
import {
  SavedCommuteNotificationSummary,
  MonitoredRoutesDisclaimer,
} from "./SavedCommuteNotificationSummary";

/** The editor's dropdowns; one is open at a time. */
export type SavedCommuteStationPickerId = "origin" | "destination" | "via" | "transfer";

export interface SavedCommuteRouteDraftEditorProps {
  editingCommuteId: string | null;
  /**
   * The commute the chosen ends make: one network's, `cross` when they are on different
   * networks, or null until both are chosen. There is no network choice: every picker lists both.
   */
  draftNetworkId: CommuteNetworkId | null;
  /** The map's network, whose stations lead each picker. */
  currentNetworkId?: NetworkId;
  newLabel: string;
  onLabelChange: (label: string) => void;
  originStationId: string;
  onOriginStationIdChange: (id: string) => void;
  destinationStationId: string;
  onDestinationStationIdChange: (id: string) => void;
  /** The TTC part's route; "" uses the default route. */
  viaStationId: string;
  onViaStationIdChange: (id: string) => void;
  /** The origin and destination choices: both networks, keyed by network (`ttc:union`). */
  stationSummaries: StationSummary[];
  /** TTC stations for the via picker; the endpoint list when unset. */
  viaStationSummaries?: StationSummary[];
  /** Whether the route has a TTC part to route through a via station. */
  showViaPicker?: boolean;
  /** Via stations to refuse (the route's TTC ends); the origin and destination when unset. */
  viaBlockedStations?: Record<string, string>;
  /** Ends on different networks: where the route can change networks. */
  transferPoints?: AccountCommuteTransferPoint[];
  /** "" picks the fastest for the trip times. */
  transferPointId?: string;
  onTransferPointIdChange?: (id: string) => void;
  activePicker: SavedCommuteStationPickerId | null;
  onActivePickerChange: (picker: SavedCommuteStationPickerId | null) => void;
  watchReturnTrip: boolean;
  onWatchReturnTripChange: (watch: boolean) => void;
  showNotificationSettings: boolean;
  onToggleNotificationSettings: () => void;
  notificationRule: AccountSavedCommuteNotificationRule;
  onNotificationRuleChange: (rule: AccountSavedCommuteNotificationRule) => void;
  saving: boolean;
  commuteError: string | null;
  onSave: () => void;
  onCancel: () => void;
  deletingCommuteId: string | null;
  onStartDelete: (id: string) => void;
  onConfirmDelete: (id: string) => void;
  onCancelDelete: () => void;
  onOpenNotificationSettings: () => void;
  notificationSummary?: {
    label: string;
    detail: string;
    tone: "on" | "off" | "unavailable";
  };
  showRoutingDisclaimer: boolean;
  onToggleRoutingDisclaimer: () => void;
}

export function SavedCommuteRouteDraftEditor({
  editingCommuteId,
  draftNetworkId,
  currentNetworkId,
  newLabel,
  onLabelChange,
  originStationId,
  onOriginStationIdChange,
  destinationStationId,
  onDestinationStationIdChange,
  viaStationId,
  onViaStationIdChange,
  stationSummaries,
  viaStationSummaries,
  showViaPicker,
  viaBlockedStations,
  transferPoints = [],
  transferPointId = "",
  onTransferPointIdChange,
  activePicker,
  onActivePickerChange,
  watchReturnTrip,
  onWatchReturnTripChange,
  showNotificationSettings,
  onToggleNotificationSettings,
  notificationRule,
  onNotificationRuleChange,
  saving,
  commuteError,
  onSave,
  onCancel,
  deletingCommuteId,
  onStartDelete,
  onConfirmDelete,
  onCancelDelete,
  onOpenNotificationSettings,
  notificationSummary,
  showRoutingDisclaimer,
  onToggleRoutingDisclaimer,
}: SavedCommuteRouteDraftEditorProps) {
  const viaPickerShown = showViaPicker ?? draftNetworkId === "ttc";
  return (
    <div className="saved-commute-form">
      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
        {editingCommuteId ? "Edit Route" : "Create a Route"}
      </h3>
      <input
        value={newLabel}
        onChange={(event) => onLabelChange(event.target.value)}
        placeholder="Enter a Commute Label (e.g. Work)"
        aria-label="Commute label"
      />
      <div className="saved-commute-station-grid">
        <SavedCommuteStationPicker
          label="Origin"
          placeholder="Origin Station"
          value={originStationId}
          stations={stationSummaries}
          currentNetworkId={currentNetworkId}
          blockedStationId={destinationStationId || undefined}
          blockedLabel="Already selected as destination"
          onChange={onOriginStationIdChange}
          onClear={originStationId ? () => onOriginStationIdChange("") : undefined}
          isOpen={activePicker === "origin"}
          onOpenChange={(open) => onActivePickerChange(open ? "origin" : null)}
        />
        <SavedCommuteStationPicker
          label="Destination"
          placeholder="Destination Station"
          value={destinationStationId}
          stations={stationSummaries}
          currentNetworkId={currentNetworkId}
          blockedStationId={originStationId || undefined}
          blockedLabel="Already selected as origin"
          onChange={onDestinationStationIdChange}
          onClear={destinationStationId ? () => onDestinationStationIdChange("") : undefined}
          isOpen={activePicker === "destination"}
          onOpenChange={(open) => onActivePickerChange(open ? "destination" : null)}
        />
      </div>
      {transferPoints.length > 0 ? (
        <div className="saved-commute-transfer-picker">
          <SavedCommuteOptionPicker
            label="Change At"
            value={transferPointId}
            options={[
              { value: "", label: "Fastest for Your Trip Times" },
              ...transferPoints.map((point) => ({ value: point.id, label: point.name, detail: transferPointWalkLabel(point) })),
            ]}
            onChange={(id) => onTransferPointIdChange?.(id)}
            footnote="Walk times are LineWatchTO estimates."
            isOpen={activePicker === "transfer"}
            onOpenChange={(open) => onActivePickerChange(open ? "transfer" : null)}
          />
        </div>
      ) : null}
      {viaPickerShown ? (
        <div className="saved-commute-via-picker">
          <SavedCommuteStationPicker
            label="Via Station (Optional)"
            placeholder="Default Route"
            value={viaStationId}
            stations={viaStationSummaries ?? stationSummaries}
            blockedStations={viaBlockedStations ?? {
              ...(originStationId ? { [originStationId]: "Already selected as origin" } : {}),
              ...(destinationStationId ? { [destinationStationId]: "Already selected as destination" } : {}),
            }}
            onChange={onViaStationIdChange}
            onClear={() => onViaStationIdChange("")}
            clearLabel="Use Default Route"
            isOpen={activePicker === "via"}
            onOpenChange={(open) => onActivePickerChange(open ? "via" : null)}
          />
        </div>
      ) : null}
      <div className="saved-commute-return-toggle">
        <SquishSwitch
          checked={watchReturnTrip}
          ariaLabel="Track return route"
          label="Track Return Route"
          trackOnColor="#10b981"
          onChange={onWatchReturnTripChange}
        />
      </div>
      {!editingCommuteId ? (
        <button
          type="button"
          className="saved-commute-customize-toggle"
          aria-expanded={showNotificationSettings}
          onClick={onToggleNotificationSettings}
        >
          <span>Configure Commute Notifications</span>
          <ChevronDown
            className={`w-4 h-4 transition-transform duration-200 ${showNotificationSettings ? "rotate-180" : ""}`}
          />
        </button>
      ) : null}

      {!editingCommuteId && showNotificationSettings ? (
        <div className="saved-commute-rule-drawer">
          <SavedCommuteNotificationRuleEditor
            rule={notificationRule}
            onChange={onNotificationRuleChange}
            allowReturnLeg={watchReturnTrip}
            /* Until both ends are chosen, the route could include either network's alerts. */
            networkId={draftNetworkId ?? "cross"}
          />
        </div>
      ) : null}

      <div className="flex gap-2.5 mt-2">
        <button
          type="button"
          className="saved-commute-cancel-button flex-1"
          onClick={onCancel}
          disabled={saving}
        >
          Cancel
        </button>
        <button
          type="button"
          className="saved-commute-primary-button flex-1"
          onClick={onSave}
          disabled={saving}
          aria-busy={saving}
        >
          {saving ? (
            <>
              <Loader2 size={15} className="saved-commute-loading-icon" aria-hidden="true" />
              Plotting route
            </>
          ) : editingCommuteId ? (
            "Save changes"
          ) : (
            "Save commute"
          )}
        </button>
      </div>
      {commuteError ? <p className="text-xs font-semibold text-red-600 dark:text-red-300">{commuteError}</p> : null}

      {editingCommuteId ? (
        <div className="saved-commute-edit-danger-zone">
          {deletingCommuteId === editingCommuteId ? (
            <div className="saved-commute-delete-confirm-box">
              <span className="saved-commute-delete-confirm-prompt">Delete this commute route?</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  className="saved-commute-confirm-button"
                  data-tone="danger"
                  onClick={() => onConfirmDelete(editingCommuteId)}
                  aria-label={`Confirm delete commute ${newLabel}`}
                >
                  Delete
                </button>
                <button
                  type="button"
                  className="saved-commute-confirm-button"
                  data-tone="neutral"
                  onClick={onCancelDelete}
                  aria-label="Cancel delete commute"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="saved-commute-edit-delete-button"
              onClick={() => onStartDelete(editingCommuteId)}
              aria-label={`Delete commute ${newLabel}`}
            >
              <Trash2 size={15} aria-hidden="true" />
              <span>Delete This Commute</span>
            </button>
          )}
        </div>
      ) : null}

      <SavedCommuteNotificationSummary
        onOpenNotificationSettings={onOpenNotificationSettings}
        notificationSummary={notificationSummary}
      />
      {!editingCommuteId ? (
        <MonitoredRoutesDisclaimer
          expanded={showRoutingDisclaimer}
          onToggle={onToggleRoutingDisclaimer}
          contentId="create-commute-routing-disclaimer"
          message="My Commutes monitors the TTC and GO/UP rail routes you select. Each station list includes both networks: choose a GO or UP station at one end and a TTC station at the other to save one route that changes networks at a reviewed transfer point. LineWatchTO evaluates only rail routes, so the monitored routes may not be the fastest or most optimal choices across every travel scenario. Times include waits, in-station transfer walks, and estimated walks between GO/UP and TTC stations, but not buses, other walks, or alternatives. A via station routes the TTC part both ways through it, changing trains there where more than one line stops. GO and UP times come from the trains scheduled in each leg's trip times or, when none run then, from other hours or days, median scheduled rides, or low-confidence planning estimates. Each network's part is checked only against that network's fresh alerts, so a route is never shown as clear while either network's data is unavailable."
        />
      ) : null}
    </div>
  );
}
