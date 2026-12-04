"use client";

import { useSyncExternalStore } from "react";

import { getLatestRegionalAccessibility, subscribeRegionalAccessibility } from "../app/station-request-lifecycle";

/** The last GO/UP outages read for the rider's saved stations, whichever network is on screen. */
export function useRegionalAccessibility() {
  return useSyncExternalStore(subscribeRegionalAccessibility, getLatestRegionalAccessibility, () => null);
}
