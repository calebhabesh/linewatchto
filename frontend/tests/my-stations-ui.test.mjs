import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readAppStylesheet } from "./helpers/stylesheet-graph.mjs";
import { readShellSource } from "./helpers/shell-source.mjs";

const shell = readShellSource();
const panel = readFileSync(new URL("../src/components/MyStationsPanel.tsx", import.meta.url), "utf8");
const stationDetail = readFileSync(new URL("../src/components/StationDetailPanel.tsx", import.meta.url), "utf8");
const stationDetailHeader = readFileSync(new URL("../src/components/StationDetailHeader.tsx", import.meta.url), "utf8");
const stationSearch = readFileSync(new URL("../src/components/StationSearchPanel.tsx", import.meta.url), "utf8");
const mobileMore = readFileSync(new URL("../src/components/MobileMoreSheet.tsx", import.meta.url), "utf8");
const styles = readAppStylesheet();
const lifecycle = readFileSync(new URL("../src/app/station-request-lifecycle.ts", import.meta.url), "utf8");

describe("My Stations UI", () => {
  it("adds an account-owned shell view with desktop and mobile navigation", () => {
    assert.match(shell, /"my-stations"/);
    assert.match(shell, /<MyStationsPanel/);
    assert.match(shell, /navigateForward\("my-stations"\)/);
    assert.match(mobileMore, /My Commutes/);
    assert.match(mobileMore, /My Stations/);
    assert.ok(mobileMore.indexOf("My Commutes") < mobileMore.indexOf("My Stations"));
  });

  it("links successful save toasts and the mobile map shortcut to My Stations", () => {
    assert.match(shell, /station\.name\} added to/);
    assert.match(shell, /className="saved-station-notice-action"[\s\S]*My Stations/);
    assert.match(shell, /className="site-guide-network-stack"[\s\S]*className="mobile-network-selector-slot"[\s\S]*className="mobile-my-stations-shortcut md:hidden"/);
    assert.match(shell, /aria-label="Open My Stations"/);
    assert.match(shell, /navigateForward\("my-stations"\)/);
    assert.match(styles, /\.mobile-my-stations-shortcut\s*\{[\s\S]*width:\s*var\(--mobile-top-action-button-size\) !important;/);
    assert.match(styles, /\.saved-station-notice-action\s*\{/);
  });

  it("renders a signed-out account prompt blurb with feature benefits", () => {
    assert.match(panel, /!authenticated/);
    assert.match(panel, /Save Favorite Stations/);
    assert.match(panel, /Personal Station Watchlist/);
    assert.match(panel, /onRequestSignIn/);
    assert.match(panel, /onRequestCreateAccount/);
  });

  it("renders requested controls, empty states, mini picker, and undo", () => {
    assert.match(panel, /Search saved stations\.\.\./);
    assert.match(panel, /Add Station/);
    assert.match(panel, /All Lines/);
    assert.doesNotMatch(panel, /Sort saved stations|Needs Attention/);
    assert.match(panel, /filterAndSortSavedStations\(savedStationsWithRouteImpacts, query, lineId, "attention"\)/);
    assert.match(panel, /No Saved Stations/);
    assert.match(panel, /No Saved Stations Match/);
    assert.match(panel, /Search all stations\.\.\./);
    assert.match(panel, /title="My Stations"/);
    assert.doesNotMatch(panel, /mode === "add" \? "Add Station" : "My Stations"/);
    assert.match(panel, /my-stations-picker-section/);
    assert.match(panel, /pickerGroups\.map/);
    assert.match(panel, />Undo</);
    assert.match(panel, /my-stations-panel-empty/);
    assert.match(panel, /const compactEmpty = authenticated && mode === "list" && !loading && !error && savedStations\.length === 0;/);
    assert.match(panel, /savedStations\.length === 0 \? \([\s\S]*?No Saved Stations[\s\S]*?lastRemoved \? \(/);
    assert.doesNotMatch(panel, /savedStations\.length === 0 && !lastRemoved/);
    assert.match(styles, /\.my-stations-panel\.my-stations-panel-empty\s*\{[^}]*min-height:\s*0;/s);
    assert.match(styles, /\.my-stations-panel\s*\{[^}]*transition:\s*min-height 280ms cubic-bezier\(0\.16, 1, 0\.3, 1\);/s);
  });

  it("shows account-wide stations with network-qualified actions and filtering", () => {
    assert.match(panel, /type AccountNetworkFilter = "all" \| NetworkId/);
    assert.match(panel, /aria-label="Filter My Stations by network"/);
    assert.match(panel, /saved\.networkId === networkFilter/);
    assert.match(panel, /stationCatalogs\[networkId\]/);
    assert.match(panel, /dashboards\[saved\.networkId\]/);
    assert.match(panel, /`\$\{saved\.networkId\}:\$\{saved\.station\.id\}`/);
    assert.match(panel, /onSelectStation\(saved\.station\.id, saved\.networkId\)/);
    // The quiet network label tells same-name stations apart, only when both networks are listed.
    assert.match(panel, /showNetworkLabel=\{networkFilter === "all"\}/);
    assert.doesNotMatch(panel, /account-network-badge/);
    assert.match(shell, /savedStations=\{savedStations\}/);
    assert.match(shell, /savedStationCount=\{savedStations\.length\}/);
  });

  it("clears the network filter with the search and line from No Saved Stations Match", () => {
    assert.match(panel, /function clearFilters\(\) \{\s*setQuery\(""\);\s*setLineId\("all"\);\s*setNetworkFilter\("all"\);\s*\}/);
    assert.match(panel, /<button type="button" onClick=\{clearFilters\}>Clear Filters<\/button>/);
    assert.match(panel, /Save stations to see their next trains and disruptions here\./);
  });

  it("animates add mode and nudges its shared submenu search field", () => {
    assert.match(panel, /my-stations-mode-action/);
    assert.match(panel, /my-stations-mode-action-content/);
    assert.match(panel, /picker-nudge/);
    assert.match(styles, /@keyframes my-stations-mode-swap/);
    assert.match(styles, /@keyframes my-stations-search-nudge/);
    assert.match(styles, /\.my-stations-done\s*\{[^}]*width:\s*54px !important;/s);
    assert.match(styles, /\.my-stations-add\s*\{[^}]*padding-left:\s*12px;[^}]*padding-right:\s*18px;[^}]*width:\s*110px;/s);
    assert.match(styles, /\.my-stations-done\s*\{[^}]*background:\s*rgb\(5, 150, 105\);/s);
    assert.match(styles, /\.my-stations-done:hover\s*\{[^}]*background:\s*rgb\(4, 120, 87\);/s);
    assert.match(styles, /@keyframes my-stations-search-nudge\s*\{[\s\S]*?50%/s);
    assert.match(styles, /\.submenu-search-input::placeholder\s*\{[^}]*font-size:\s*0\.78rem;[^}]*font-weight:\s*750;/s);
  });

  it("lists picker stations as rows with a Save or Saved text button", () => {
    assert.match(panel, /className="my-stations-picker-heading"/);
    assert.match(panel, /"--picker-heading-color"/);
    assert.match(panel, /<Bookmark size=\{14\} fill=\{saved \? "currentColor" : "none"\} aria-hidden="true" \/>\s*\{saved \? "Saved" : "Save"\}/);
    assert.match(panel, /aria-pressed=\{saved\}/);
    assert.match(styles, /\.my-stations-picker-action\s*\{[^}]*flex:\s*0 0 80px;[^}]*width:\s*80px;/s);
    assert.match(styles, /\.my-stations-picker-item\s*\{[^}]*height:\s*44px;/s);
  });

  it("builds station boards from both networks' arrivals, disruptions and outages", () => {
    assert.match(panel, /fetchSavedTtcStationDetails/);
    assert.match(lifecycle, /getStationDetail/);
    assert.match(lifecycle, /getRegionalStationArrivals/);
    assert.match(panel, /fetchSavedRegionalStationDetails/);
    assert.match(lifecycle, /getAccessibilityOutages\(undefined, \{ networkId: "regional"/);
    assert.match(panel, /regionalAccessibility\?\.fresh/);
    // One card body for both networks.
    assert.equal(panel.match(/function SavedStationRow\(/g)?.length, 1);
    assert.match(panel, /buildRegionalBoardRows\(/);
    assert.match(panel, /buildTtcBoardRows\(/);
    assert.match(panel, /capBoardRows\(rows\)/);
    // Every tile carries its own live or scheduled mark, so no source footer under the rows.
    assert.doesNotMatch(panel, /formatArrivalSourceSummary/);
    assert.doesNotMatch(panel, /board\.footer/);
    assert.match(panel, /Showing local demo station data\./);
    assert.match(panel, /disruptionKindCountLabel/);
    assert.match(panel, /stationImpactContext/);
    assert.match(panel, /Line \$\{match\.lineNumber\}: \$\{match\.location\}/);
    assert.match(panel, /SAVED_STATION_OUTAGE_ICON_SRC/);
    assert.match(panel, /saved-station-outage-icon-mark">×/);
    // Surface Connections is the board's own compact section. Train lines and surface rows
    // have stars (the station panel's pins), and More Departures opens in place.
    assert.match(panel, /<SavedStationSurfaceConnections/);
    assert.equal(panel.match(/onTogglePin=\{togglePin\}/g)?.length, 2);
    assert.match(panel, /onToggleExpanded=\{\(\) => setAllDepartures\(\(value\) => !value\)\}/);
    assert.doesNotMatch(panel, /SurfaceConnectionsSection/);
    assert.doesNotMatch(panel, /ArrivalLinePinButton/);
    // The disruption list stays on the shared My Commutes classes.
    assert.match(panel, /saved-commute-impact-disclosure saved-station-disruption-disclosure/);
    assert.match(panel, /saved-commute-impact-content-wrapper/);
    assert.match(styles, /\.saved-station-disruption-disclosure\.is-open \.saved-commute-impact-content-wrapper\s*\{[^}]*grid-template-rows:\s*1fr;/s);
    // A suspension or a closure in effect turns the rim red.
    assert.match(styles, /\.saved-station-rich-row\.is-affected\.is-suspended\s*\{[^}]*--edge:\s*#ef4444;/s);
  });

  it("labels saved-station navigation and disruption actions explicitly", () => {
    assert.doesNotMatch(panel, />Open Station</);
    assert.match(panel, /className="saved-station-board-open"[\s\S]*?onClick=\{onOpen\}/);
    assert.match(panel, /"Opens the GO\/UP map" : "Opens the TTC map"/);
    assert.doesNotMatch(panel, /> View on Map/);
    // My Commutes' wording: "View Alert" for alerts, "View Outage" for elevator and escalator outages.
    assert.match(panel, /<MapPinned size=\{12\} aria-hidden="true" \/> View Alert/);
    assert.match(panel, /<MapPinned size=\{12\} aria-hidden="true" \/> View Outage/);
    assert.match(panel, /stationImpactSelection/);
    assert.match(panel, /if \(selection\) onSelectImpactDetails\(selection\)/);
    assert.match(panel, /aria-label=\{`View \$\{saved\.station\.name\} alert details`\}/);
    assert.match(panel, /onSelectAccessibilityOutageDetails\(outage\.assetType, saved\.station\.id\)/);
    assert.match(panel, /saved-commute-impact-map-button/);
    assert.match(shell, /onSelectImpactDetails=\{handleMyStationsSelectImpactDetails\}/);
    assert.match(shell, /onSelectAccessibilityOutageDetails=\{handleMyStationsSelectAccessibilityOutageDetails\}/);
    assert.match(shell, /handleSelectImpactDetails\(nextSelection\)/);
    assert.match(shell, /initialTarget=\{accessibilityOutageTarget\}/);
    assert.match(shell, /navigateForward\("accessibility-outages"\)/);
    assert.match(shell, /expandedDisruptionStationIds=\{expandedMyStationDisruptionIds\}/);
    // The alerts use My Commutes' summary (heading, count, List View / Hide List) on a row of
    // their own under the name, never beside the bookmark, where taps landed on the wrong one.
    const head = panel.slice(panel.indexOf('<div className="saved-station-board-head">'), panel.indexOf("{disruptionCount > 0 ? ("));
    assert.match(head, /my-stations-bookmark/);
    assert.doesNotMatch(head, /saved-station-board-status/);
    assert.match(panel, /className="saved-commute-impact-summary saved-station-board-status"/);
    assert.match(panel, /saved-commute-impact-summary-action-expanded">Hide List/);
    // Closed, only the list is inert; its summary button stays reachable.
    assert.match(panel, /id=\{disruptionListId\} className="saved-commute-impact-content-wrapper" inert=\{!disruptionExpanded\}/);
    assert.match(panel, /aria-expanded=\{disruptionExpanded\}/);
    assert.match(panel, /aria-label=\{`\$\{saved\.station\.name\} alerts: \$\{disruptionSummaryText\}`\}/);
    assert.match(panel, /title=\{disruptionSummaryText\}/);
    assert.match(panel, /onClick=\{\(\) => onDisruptionExpandedChange\(!disruptionExpanded\)\}/);
    assert.doesNotMatch(panel, /<span>Station: \{saved\.station\.name\}<\/span>/);
  });

  it("defines the focus ring the board and My Commutes controls draw", () => {
    // An undefined var() drops the whole outline, leaving keyboard focus invisible.
    const tokens = readFileSync(new URL("../src/styles/foundation/tokens.css", import.meta.url), "utf8");
    assert.match(tokens, /:root\s*\{[^}]*--focus-ring:\s*#[0-9a-f]{6};/s);
    assert.match(styles, /\.saved-station-board \.my-stations-bookmark:focus-visible[\s\S]*?outline: 2px solid var\(--focus-ring\)/);
  });

  it("keeps removal undo feedback inline at the deleted row position", () => {
    assert.match(panel, /lastRemoved\.index/);
    assert.match(panel, /saved-station-inline-undo/);
    assert.match(panel, /\{lastRemoved\.saved\.station\.name\} Removed/g);
    assert.doesNotMatch(panel, /\{lastRemoved\.saved\.station\.name\} removed/);
    assert.doesNotMatch(panel, /className="my-stations-undo"/);
    assert.doesNotMatch(panel, /saved-station-empty-after-removal/);
    assert.match(styles, /\.saved-station-inline-undo/);
    assert.doesNotMatch(styles, /\.saved-station-empty-after-removal/);
  });

  it("uses the same bookmark semantics in detail, search, and panel surfaces", () => {
    for (const source of [panel, stationDetailHeader, stationSearch]) {
      assert.match(source, /Bookmark/);
      assert.match(source, /aria-pressed/);
    }
    assert.match(stationDetail, /<StationDetailHeader/);
    assert.match(stationDetailHeader, /\{saved \? "Saved" : "Save"\}/);
    assert.match(stationSearch, /station-search-station-row/);
    assert.match(stationSearch, /station-search-bookmark/);
  });

  it("gives the mobile map shortcut a neutral outline My Stations icon", () => {
    assert.match(shell, /className="mobile-my-stations-shortcut-icon"/);
    assert.match(styles, /\.mobile-my-stations-shortcut-icon\s*\{[^}]*color:\s*inherit;[^}]*fill:\s*none;/s);
  });

  it("uses MapPin menu icons and shared panel header structure", () => {
    assert.match(mobileMore, /<MapPin size=\{18\} className="text-slate-500 dark:text-slate-400" \/>/);
    assert.match(panel, /<MapPin[^>]+my-stations-title-icon/);
    assert.match(panel, /<PanelHeader/);
    assert.match(panel, /<CountPill tone="clear"/);
  });

  it("fills the submenu shell and uses compact history-sized controls", () => {
    assert.match(styles, /\.my-stations-panel\s*\{[^}]*width:\s*100%;/s);
    assert.match(styles, /\.floating-panel-shell\[data-floating-panel="my-stations"\]\s*\{[^}]*width:\s*min\(calc\(100vw - 32px\),\s*600px\);/s);
    assert.match(styles, /\.my-stations-search\s*\{[^}]*height:\s*34px;[^}]*min-height:\s*34px;/s);
    assert.match(styles, /\.my-stations-add,[\s\S]*height:\s*34px;[\s\S]*min-height:\s*34px;/);
    assert.match(panel, /<ToolbarSelectMenu/);
    assert.doesNotMatch(panel, /<select/);
    assert.match(styles, /\.my-stations-selects\s*\{[^}]*display:\s*flex;/s);
    assert.match(styles, /@media \(max-width: 767px\)[\s\S]*\.my-stations-add-wide\s*\{[^}]*display:\s*inline;/s);
  });

  it("keeps the mobile title descender visible and the picker scrollbar clear of rows", () => {
    assert.match(styles, /@media \(max-width: 767px\)[\s\S]*?\.my-stations-title h2 > span\s*\{[^}]*line-height:\s*1\.2 !important;/s);
    assert.match(styles, /@media \(max-width: 767px\)[\s\S]*?\.my-stations-list\s*\{[^}]*padding-right:\s*0;/s);
    assert.match(styles, /\.my-stations-list::-webkit-scrollbar\s*\{[\s\S]*?width:\s*4px/);
    assert.match(styles, /\.my-stations-list::-webkit-scrollbar-thumb\s*\{[\s\S]*?background:\s*var\(--mobile-scroll-indicator-thumb\)/);
  });

  it("places the uppercase save label inside the station bookmark button", () => {
    assert.match(stationDetailHeader, /<Bookmark[\s\S]*<span>\{saved \? "Saved" : "Save"\}<\/span>[\s\S]*<\/button>/);
    assert.match(styles, /\.station-detail-save-control button\s*\{[^}]*gap:\s*4px;/s);
    assert.match(styles, /\.station-detail-save-control button > span\s*\{[^}]*text-transform:\s*uppercase;/s);
  });

  it("keeps fixed touch targets and high-contrast bookmark treatment", () => {
    assert.match(styles, /\.my-stations-picker-action[\s\S]*min-height: 44px/);
    assert.match(styles, /\.station-search-bookmark[\s\S]*min-height: 44px/);
    assert.match(styles, /\.station-detail-save-control button,[\s\S]*height: 44px/);
    assert.match(styles, /\.high-contrast \.my-stations-bookmark/);
  });

  it("fades transient station and commute save confirmations before removal", () => {
    assert.match(styles, /@keyframes linewatch-toast-lifecycle[\s\S]*100%\s*\{[^}]*opacity:\s*0;/s);
    assert.match(styles, /\.saved-station-global-notice\s*\{[^}]*animation:\s*linewatch-toast-lifecycle 3000ms/s);
    assert.match(styles, /\.commute-toast-success\s*\{[^}]*animation:\s*linewatch-toast-lifecycle 3000ms/s);
    assert.match(shell, /key=\{savedStationNoticeKey\}/);
  });

  it("renders red circle affected badges on mobile saved dual sliding selector and equalizes header gap", () => {
    assert.match(shell, /savedStationsAffectedCount > 0 \? \(\s*<span\s+className="mobile-saved-section-badge"[\s\S]*?\{savedStationsAffectedCount\}\s*<\/span>/);
    assert.match(shell, /commuteAffectedCount > 0 \? \(\s*<span\s+className="mobile-saved-section-badge"[\s\S]*?\{commuteAffectedCount\}\s*<\/span>/);
    assert.match(styles, /\.mobile-saved-section-badge\s*\{[^}]*background:\s*#ef4444;[^}]*color:\s*#ffffff;/s);
    assert.match(styles, /\.floating-panel-shell \.panel-header-actions,\s*\.floating-panel-shell \.panel-heading > div:last-child\s*\{[^}]*gap:\s*12px;/s);
  });

  it("equalizes 10px spacing from header to controls and from controls to cards", () => {
    assert.match(styles, /\.my-stations-heading\s*\{[^}]*padding-bottom:\s*10px;/s);
    assert.match(styles, /\.my-stations-controls\s*\{[^}]*padding-bottom:\s*10px;/s);
    assert.doesNotMatch(styles, /\.my-stations-controls\s*\{[^}]*margin-bottom:\s*-\d+px;/s);
    assert.match(styles, /\.my-stations-controls\s*\{[^}]*flex:\s*0 0 auto;/s);
    assert.match(styles, /\.floating-panel-shell \.my-stations-list\s*\{[^}]*padding-top:\s*0;/s);
  });
});
