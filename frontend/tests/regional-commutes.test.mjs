import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readAppStylesheet } from "./helpers/stylesheet-graph.mjs";
import { readShellSource } from "./helpers/shell-source.mjs";
import { readRegionalMapSource, readTtcMapSource } from "./helpers/map-source.mjs";

const panelSource = readFileSync(new URL("../src/components/SavedCommutesPanel.tsx", import.meta.url), "utf8");
const cardSource = readFileSync(new URL("../src/components/SavedCommuteCard.tsx", import.meta.url), "utf8");
const draftEditorSource = readFileSync(new URL("../src/components/SavedCommuteRouteDraftEditor.tsx", import.meta.url), "utf8");
const shellSource = readShellSource();
const regionalMapSource = readRegionalMapSource();
const accountDataSource = readFileSync(new URL("../src/app/commute-data.ts", import.meta.url), "utf8");
const globalCss = readAppStylesheet();

describe("regional My Commutes UI boundary", () => {
  it("shows an account-wide route list and creates routes on one network or across both", () => {
    assert.match(shellSource, /networkId=\{selectedNetwork\}/);
    assert.match(panelSource, /type AccountNetworkFilter = "all" \| NetworkId/);
    // A cross-network commute shows under either network's filter.
    assert.match(panelSource, /accountCommutes\.filter\([\s\S]*commuteMatchesNetworkFilter\(commute, networkFilter\)/);
    assert.match(accountDataSource, /filter === "all" \|\| commuteNetworkIds\(commute\)\.includes\(filter\)/);
    assert.doesNotMatch(panelSource, /const networkCommutes/);
    // One editor: every picker lists both networks, and the chosen ends name their networks.
    assert.match(panelSource, /label: newLabel,\s*\.\.\.endNetworks,\s*originStationId/);
    assert.match(panelSource, /stationSummaries=\{bothNetworkStations\}/);
    assert.doesNotMatch(draftEditorSource, /Choose commute network/);
    assert.match(panelSource, /aria-label="Filter My Commutes by network"/);
    assert.match(panelSource, /GO & UP/);
    assert.match(accountDataSource, /networkId\?: CommuteNetworkId/);
  });

  it("switches to the network of the commute part before opening its map path or impact", () => {
    assert.match(shellSource, /const commuteNetwork = preview\.networkId \?\? selectedNetwork/);
    assert.match(shellSource, /const commuteNetwork = preview\.networkId \?\? impactNetwork/);
    assert.match(shellSource, /setSelectedNetwork\(commuteNetwork\)/);
    assert.match(shellSource, /networkTransitionTargetRef\.current = null;/);
    assert.match(cardSource, /<AccountNetworkBadge networkId=/);
  });

  it("raises the selected alert over a commute preview and flashes it there, as any other selection", () => {
    // Both maps share the overlay layer. View Alert in My Commutes draws the
    // route and selects the alert: the alert's tube repaints over the route,
    // and its flash paints above that copy.
    const lineAlertSource = readFileSync(new URL("../src/components/map-overlays/LineAlertOverlays.tsx", import.meta.url), "utf8");
    const selectionSource = lineAlertSource.slice(lineAlertSource.indexOf("export function MapLineAlertSelection"));
    assert.match(selectionSource, /\{commutePreviewActive \? alerts\.map\([\s\S]*?data-selected-commute-impact-overlay=[\s\S]*?<MapLineAlertTube[\s\S]*?\)\) : null\}\s*\{alerts\.map\([\s\S]*?map-selection-flash/);
    const ttcMapSource = readTtcMapSource();
    assert.match(ttcMapSource, /commutePreviewActive=\{commutePreviewActive\}/);
    // The card waits for that flash, so both pulse together.
    assert.match(ttcMapSource, /const flashesSelection = Boolean\(selection && isMapActive && selectedLineAlerts\.length > 0\);/);

    const stationAlertSource = readFileSync(new URL("../src/components/map-overlays/StationAlertOverlays.tsx", import.meta.url), "utf8");
    assert.match(stationAlertSource, /const flashing = isSelectedStationAlert\(alert, selection\);/);
  });

  it("supports route review and endpoint, label, and return-leg editing", () => {
    assert.match(panelSource, /updateSavedCommute\(editingCommuteId/);
    assert.match(panelSource, /startEditingCommute/);
    assert.match(draftEditorSource, /Edit Route/);
    assert.match(accountDataSource, /export async function updateSavedCommute/);
  });

  it("renders regional path previews and regional route notification controls", () => {
    // GO/UP draws the shared commute preview (map-overlays/CommutePreviewOverlays.tsx).
    // One builder for every map's commute preview (map-corridors.ts); GO/UP gives it its dots and Union's pill.
    const commuteBuilderSource = readFileSync(new URL("../src/app/map-corridors.ts", import.meta.url), "utf8");
    const regionalContentSource = readFileSync(new URL("../src/app/regional-map-content.ts", import.meta.url), "utf8");
    assert.match(commuteBuilderSource, /preview\.segmentIds/);
    assert.match(regionalContentSource, /commutePreview: mapCommutePreview\(input\.commutePathPreview, drawnSegments,/);
    assert.match(regionalContentSource, /const pill = regionalStationPill\(geometry, dot\.id\);/);
    assert.match(regionalMapSource, /<g id=\{layerId\("dynamic-commute"\)\} aria-label="Commute route preview">\s*<MapCommutePreviewRoute preview=\{commutePreview\} \/>/);
    assert.match(regionalMapSource, /<MapCommuteEndpointBlips preview=\{commutePreview\} plane=\{overlayPlane\} \/>/);
    assert.doesNotMatch(globalCss, /regional-commute/);
    assert.match(globalCss, /\.commute-path-preview-glow,\s*\.commute-path-preview-path\s*\{[^}]*stroke-linecap:\s*round;/s);
    assert.match(cardSource, /Edit Alerts/);
    assert.doesNotMatch(panelSource, /Regional Notifications: Not available yet/);
    assert.doesNotMatch(cardSource, /Regional Notifications: Not available yet/);
    assert.doesNotMatch(panelSource, /excluded from TTC push matching/);
  });

  it("labels regional travel time as scheduled only when the GO/UP timetable times the whole path", () => {
    assert.match(cardSource, /commuteRouteCaption\(\s*networkId,\s*leg\.path,\s*commute\.viaStationName,/);
    // The editor's disclaimer says how GO/UP times are worked out, fallbacks included.
    assert.match(draftEditorSource, /GO and UP times come from the trains scheduled in each leg's trip times/);
    assert.match(draftEditorSource, /median scheduled rides, or low-confidence planning estimates/);
    assert.doesNotMatch(draftEditorSource, /plus 10 minutes per transfer/);
    assert.match(accountDataSource, /regional-gtfs-timetable/);
    assert.match(accountDataSource, /regional-gtfs-scheduled-median/);
    assert.match(accountDataSource, /regional-mixed-scheduled-fallback/);
    assert.match(accountDataSource, /regional-topology-estimate/);
  });
});
