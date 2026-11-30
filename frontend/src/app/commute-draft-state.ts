import type { AccountSavedCommuteNotificationRule } from "./commute-data.ts";
import type { NetworkId } from "./regional-data";

export interface SavedCommuteDraft {
  newLabel: string;
  editingCommuteId: string | null;
  originStationId: string;
  destinationStationId: string;
  /** The TTC part's route; "" uses the default route. Absent from drafts saved before via stations. */
  viaStationId?: string;
  /** Each end's network (one editor lists both networks), and the transfer point ("" for the fastest). */
  originNetworkId?: NetworkId;
  destinationNetworkId?: NetworkId;
  transferPointId?: string;
  watchReturnTrip: boolean;
  newNotificationRule: AccountSavedCommuteNotificationRule;
  showNotificationSettings: boolean;
  showRoutingDisclaimer: boolean;
  commuteError: string | null;
}

export const persistedCommuteDraftStore: { current: SavedCommuteDraft | null } = { current: null };

export function clearPersistedCommuteDraft(): void {
  persistedCommuteDraftStore.current = null;
}

export function setPersistedCommuteDraft(draft: SavedCommuteDraft | null): void {
  persistedCommuteDraftStore.current = draft;
}

export const persistedExpandedImpactDisclosures = new Set<string>();
