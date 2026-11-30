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

  it("brings solid alert overlay to the front over commute path preview without fast/slow selection flash for both map modes", () => {
    // Both maps: while a commute is previewed, the selected alert's whole tube
    // repaints over it with no selection flash (the shared overlay layer).
    const lineAlertSource = readFileSync(new URL("../src/components/map-overlays/LineAlertOverlays.tsx", import.meta.url), "utf8");
    assert.match(lineAlertSource, /commutePreviewActive \? \(\s*<g key=\{`commute:\$\{alert\.key\}`\} data-selected-commute-impact-overlay=\{alert\.impactId\}>[\s\S]*?<MapLineAlertTube[\s\S]*?\) : \(\s*<path[\s\S]*?map-selection-flash/);
    const ttcMapSource = readTtcMapSource();
    assert.match(ttcMapSource, /commutePreviewActive=\{commutePreviewActive\}/);

    // Station alerts skip their selection flash under a commute preview too.
    const stationAlertSource = readFileSync(new URL("../src/components/map-overlays/StationAlertOverlays.tsx", import.meta.url), "utf8");
    assert.match(stationAlertSource, /const flashing = !commutePreviewActive && isSelectedStationAlert\(alert, selection\);/);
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
    assert.match(cardSource, /Route Notifications:/);
    assert.doesNotMatch(panelSource, /Regional Notifications: Not available yet/);
    assert.doesNotMatch(cardSource, /Regional Notifications: Not available yet/);
    assert.doesNotMatch(panelSource, /excluded from TTC push matching/);
  });

  it("labels regional travel time as scheduled only when the GO/UP timetable times the whole path", () => {
    assert.match(cardSource, /commuteRouteCaption\(\s*commute\.networkId \?\? "ttc",\s*selectedLeg\.path,\s*commute\.viaStationName,/);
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
