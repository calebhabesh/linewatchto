"use client";

import Image from "next/image";
import type { KeyboardEvent, RefObject } from "react";
import { Accessibility, BarChart3, FileText, History, Megaphone, Moon, Sun, UserRound, X } from "lucide-react";
import type { NetworkId } from "../app/dashboard-contract";
import { readServiceNoticesList, type RegionalNoticeContent } from "../app/surface-notice-data";
import { SEARCH_PLACEHOLDER_COMPACT } from "../app/unified-search";
import { PhoneRotateLandscapeIcon } from "./MobileMapControls";
import { SiteGuideDropdown } from "./SiteGuideDropdown";

/** The views the phone's shortcut chips open. */
export type MobileShortcutView = "alert-history" | "analytics" | "announcements" | "accessibility-outages" | "surface-notices";

/**
 * The phone's top bar: the station search field with Account (or Close while searching), and the
 * shortcut chips under it while not searching.
 */
export function MobileAppTopBar({
  activeView,
  network,
  searchInputRef,
  query,
  onQueryChange,
  onSearchFocus,
  onSearchKeyDown,
  closingSearch,
  onCloseSearch,
  authenticated,
  onAccount,
  isDark,
  onToggleTheme,
  onGuideOpenChange,
  onRotateMap,
  onShortcut,
}: {
  activeView: string;
  network: NetworkId;
  searchInputRef: RefObject<HTMLInputElement | null>;
  query: string;
  onQueryChange: (query: string) => void;
  onSearchFocus: () => void;
  onSearchKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  closingSearch: boolean;
  onCloseSearch: () => void;
  authenticated: boolean;
  onAccount: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  onGuideOpenChange: (open: boolean) => void;
  onRotateMap: () => void;
  onShortcut: (view: MobileShortcutView, noticeContent?: RegionalNoticeContent) => void;
}) {
  const searchOpen = activeView === "search" || closingSearch;
  const current = (view: MobileShortcutView) => (activeView === view ? "page" : undefined);
  return (
    <div className="mobile-app-topbar" data-map-chooser-keepout data-searching={searchOpen} data-closing-search={closingSearch ? "true" : undefined}>
      <div className="mobile-app-search" role="search" aria-label="Search LineWatchTO">
        <Image src="/assets/linewatch/logo.svg" width={30} height={30} alt="" className="mobile-app-logo" />
        <input
          ref={searchInputRef}
          type="search"
          aria-label="Station Search"
          aria-controls="station-search-panel"
          placeholder={SEARCH_PLACEHOLDER_COMPACT}
          value={query}
          onFocus={onSearchFocus}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={onSearchKeyDown}
        />
        {searchOpen ? (
          <button
            type="button"
            aria-label="Close search"
            onClick={onCloseSearch}
            disabled={closingSearch}
            className={closingSearch ? "opacity-50 transition-opacity" : undefined}
          >
            <X size={21} />
          </button>
        ) : (
          <button type="button" className="mobile-app-account" data-authenticated={authenticated} aria-label="Account" onClick={onAccount}><UserRound size={22} /></button>
        )}
      </div>
      {!searchOpen && (
        <div className="mobile-app-shortcuts">
          <nav className="mobile-app-chip-scroll" aria-label="Dashboard shortcuts">
            <button type="button" aria-current={current("alert-history")} onClick={() => onShortcut("alert-history")}><History className="text-emerald-500" size={16} aria-hidden="true" />Alert History</button>
            <button type="button" aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"} title={isDark ? "Light theme" : "Dark theme"} onClick={onToggleTheme}>{isDark ? <Sun className="text-yellow-400" size={19} aria-hidden="true" /> : <Moon className="text-purple-500" size={19} aria-hidden="true" />}</button>
            <SiteGuideDropdown onOpenChange={onGuideOpenChange} variant="chip" />
            <button type="button" onClick={onRotateMap}><PhoneRotateLandscapeIcon size={18} />Rotate Map</button>
            <button type="button" aria-current={current("analytics")} onClick={() => onShortcut("analytics")}><BarChart3 className="text-purple-500 dark:text-purple-400" size={16} aria-hidden="true" />Reliability Analytics</button>
            {network === "ttc" && <button type="button" aria-current={current("announcements")} onClick={() => onShortcut("announcements")}><Megaphone className="text-sky-600 dark:text-sky-400" size={16} aria-hidden="true" />TTC Announcements</button>}
            <button type="button" aria-current={current("accessibility-outages")} onClick={() => onShortcut("accessibility-outages")}><Accessibility className="text-sky-600 dark:text-sky-400" size={16} aria-hidden="true" />Accessibility</button>
            <button type="button" onClick={() => onShortcut("surface-notices", network === "regional" ? readServiceNoticesList() : "bus")}><FileText className="text-emerald-600 dark:text-emerald-400" size={16} aria-hidden="true" />Service Notices</button>
          </nav>
        </div>
      )}
    </div>
  );
}
