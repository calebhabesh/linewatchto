import { commuteLegsForCommute, type AccountCommuteLeg, type AccountSavedCommute } from "./commute-data.ts";
import type { NetworkId } from "./regional-data.ts";
import { formatStationNoticeDate, stationNoticeCategoryLabel, type StationNotice } from "./station-data.ts";

/**
 * TTC station-page notices on saved cards. They are background on a station, never an alert: they
 * never count it as affected, never set a commute's status, and never send a push. A card says how
 * many and opens the station panel's Notices section, which lists exactly these.
 */

/** "1 Notice", "2 Notices", as the station panel's Notices section heads its count. */
export function stationNoticesLabel(count: number): string {
  return `${count} ${count === 1 ? "Notice" : "Notices"}`;
}

/** The TTC's own heading, else its kind ("Construction Notice"): the row's text is the TTC's words. */
export function stationNoticeTitle(notice: Pick<StationNotice, "title" | "category">): string {
  if (notice.title) return notice.title;
  const kind = stationNoticeCategoryLabel(notice.category);
  return kind === "Notice" ? kind : `${kind} Notice`;
}

/** Only the dates the TTC states; most of its notices give none. */
export function stationNoticeWhen(
  notice: Pick<StationNotice, "effectiveStart" | "effectiveEnd">,
  now = new Date(),
): { label: string; text: string } | null {
  const start = formatStationNoticeDate(notice.effectiveStart);
  const end = formatStationNoticeDate(notice.effectiveEnd);
  if (start && end) return { label: "Dates", text: `${start} – ${end}` };
  if (end) return { label: "Until", text: end };
  if (start && notice.effectiveStart) {
    const startsLater = Date.parse(`${notice.effectiveStart.slice(0, 10)}T23:59:59`) > now.getTime();
    return { label: startsLater ? "Starts" : "Started", text: start };
  }
  return null;
}

/**
 * The network of each end of a commute direction. A cross-network leg's parts are in travel order;
 * without them, its outbound leg runs origin to destination and its return the other way.
 */
export function commuteLegEndNetworks(
  commute: Pick<AccountSavedCommute, "networkId" | "originNetworkId" | "destinationNetworkId">,
  leg: Pick<AccountCommuteLeg, "id" | "parts">,
): { from: NetworkId; to: NetworkId } {
  if (commute.networkId !== "cross") {
    const network = (commute.networkId ?? "ttc") as NetworkId;
    return { from: network, to: network };
  }
  const parts = leg.parts ?? [];
  if (parts.length > 0) return { from: parts[0].networkId, to: parts[parts.length - 1].networkId };
  const origin = commute.originNetworkId ?? "regional";
  const destination = commute.destinationNetworkId ?? (origin === "regional" ? "ttc" : "regional");
  return leg.id === "return" ? { from: destination, to: origin } : { from: origin, to: destination };
}

/**
 * The TTC stations where a commute starts or ends, the only ones whose notices its card shows: the
 * parking, entrances and buses they name matter where a rider gets on or off, not riding through.
 */
export function commuteTtcEndStationIds(commute: AccountSavedCommute): string[] {
  const ids = new Set<string>();
  for (const leg of commuteLegsForCommute(commute)) {
    const networks = commuteLegEndNetworks(commute, leg);
    if (networks.from === "ttc") ids.add(leg.fromStationId);
    if (networks.to === "ttc") ids.add(leg.toStationId);
  }
  return [...ids];
}
