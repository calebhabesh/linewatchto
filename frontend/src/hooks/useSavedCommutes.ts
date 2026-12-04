import { useCallback, useEffect, useState, type SetStateAction } from "react";
import type { AccountState } from "../app/auth-data.ts";
import {
  getSavedCommutes,
  type AccountCommuteTransferPoint,
  type AccountLineNotice,
  type AccountSavedCommute,
  type AccountSavedCommuteResult,
} from "../app/commute-data.ts";
import type { NetworkId } from "../app/dashboard-contract.ts";
import { dashboardRefreshIntervalMs } from "./useDashboardSession.ts";

/**
 * Reads of the rider's commutes, newest only: a read overtaken by a later one, by a change the
 * rider made meanwhile, or by a change of account is dropped. A failed read changes nothing, so a
 * brief outage never empties the list.
 */
export function createSavedCommuteReader(
  apply: (result: AccountSavedCommuteResult) => void,
  read: () => Promise<AccountSavedCommuteResult> = () => getSavedCommutes(),
) {
  let latestRead = 0;
  let pending = false;
  let loaded = false;

  const refresh = async () => {
    const thisRead = ++latestRead;
    pending = true;
    const result = await read();
    if (thisRead !== latestRead) return;
    pending = false;
    if (result.source !== "backend") return;
    loaded = true;
    apply(result);
  };

  return {
    refresh,
    /** Background tabs load the list once, then wait until they are visible. */
    shouldRead: (visible: boolean) => visible || !loaded,
    /** The rider saved, edited or deleted a commute: a read already under way may predate it. */
    noteLocalChange: () => (pending ? refresh() : undefined),
    reset: () => {
      latestRead += 1;
      pending = false;
      loaded = false;
    },
  };
}

/** Keeps the current list when a read brings nothing new, so nothing built from it is rebuilt. */
export function keepUnchangedCommutes<T extends AccountSavedCommute | AccountLineNotice>(current: T[], next: T[]) {
  return JSON.stringify(current) === JSON.stringify(next) ? current : next;
}

/**
 * The signed-in rider's commutes, re-read each time a dashboard read lands (`verifiedAt`), so a
 * card gains and loses an alert with the map and Current Service. One read covers both networks,
 * whichever is on screen. While dashboard reads are failing it keeps its own, slower pace.
 */
export function useSavedCommutes({
  accountState,
  verifiedAt,
}: {
  accountState: AccountState;
  verifiedAt: Record<NetworkId, number | null>;
}) {
  const [accountCommutes, setCommutes] = useState<AccountSavedCommute[]>([]);
  // Where a cross-network commute can change between GO/UP and the TTC (from the commute list).
  const [commuteTransferPoints, setCommuteTransferPoints] = useState<AccountCommuteTransferPoint[]>([]);
  const [commuteLineNotices, setCommuteLineNotices] = useState<AccountLineNotice[]>([]);
  const [reader] = useState(() => createSavedCommuteReader((result) => {
    setCommutes((current) => keepUnchangedCommutes(current, result.commutes));
    setCommuteTransferPoints(result.transferPoints ?? []);
    setCommuteLineNotices((current) => keepUnchangedCommutes(current, result.lineNotices ?? []));
  }));
  const { authenticated } = accountState;
  const userId = accountState.user?.id;

  // One rider's commutes never outlive their session.
  useEffect(() => () => {
    reader.reset();
    setCommutes([]);
  }, [authenticated, reader, userId]);

  useEffect(() => {
    if (!authenticated) return;
    const refresh = () => {
      if (reader.shouldRead(document.visibilityState === "visible")) void reader.refresh();
    };
    refresh();
    // Longer than the dashboard's interval, so it only fires when no dashboard read has landed.
    const fallback = window.setInterval(refresh, dashboardRefreshIntervalMs() * 1.5);
    return () => window.clearInterval(fallback);
  }, [authenticated, reader, userId, verifiedAt.ttc, verifiedAt.regional]);

  const setAccountCommutes = useCallback((action: SetStateAction<AccountSavedCommute[]>) => {
    setCommutes(action);
    void reader.noteLocalChange();
  }, [reader]);

  return { accountCommutes, setAccountCommutes, commuteTransferPoints, commuteLineNotices };
}
