import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readAppStylesheet } from "./helpers/stylesheet-graph.mjs";

const readSource = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const toolbarSource = readSource("../src/components/ImpactListToolbar.tsx");
const compactRowSource = readSource("../src/components/CompactImpactListItem.tsx");
const preferenceSource = readSource("../src/hooks/useImpactListView.ts");
const globalCss = readAppStylesheet();
const panelSources = [
  readSource("../src/components/ActiveAlertsPanel.tsx"),
  readSource("../src/components/DelaysPanel.tsx"),
  readSource("../src/components/ReducedSpeedZonesPanel.tsx"),
  readSource("../src/components/PlannedClosuresPanel.tsx"),
];

describe("alert card and list views", () => {
  it("offers an accessible cards/list toggle in the shared alert toolbar", () => {
    assert.match(toolbarSource, /aria-label="Card view"/);
    assert.match(toolbarSource, /aria-label="List view"/);
    assert.match(toolbarSource, /aria-pressed=\{viewMode === "cards"\}/);
    assert.match(toolbarSource, /aria-pressed=\{viewMode === "list"\}/);
  });

  it("keeps compact list rows at their content height", () => {
    assert.match(
      globalCss,
      /\.alert-stack\.is-list-view,\s*\.closure-stack\.is-list-view\s*\{[^}]*align-content:\s*start;/s,
    );
  });

  it("keeps rail endpoint names together and wraps long segments cleanly", () => {
    assert.match(globalCss, /\.impact-route__bounds--segment\s*\{[^}]*display:\s*flex;[^}]*flex-wrap:\s*wrap;[^}]*margin-inline:\s*auto;[^}]*width:\s*fit-content;/s);
    assert.match(globalCss, /\.impact-route__target\s*\{[^}]*display:\s*inline-flex;/s);
    assert.match(globalCss, /\.impact-route__target\s*\{[^}]*align-items:\s*center;/s);
    assert.match(globalCss, /@container impact-details \(max-width: 28rem\)[\s\S]*?\.impact-route__bounds--segment > span\s*\{[^}]*white-space:\s*normal;/s);
  });

  it("defaults to cards and stores one per-device preference for all alert types", () => {
    assert.match(preferenceSource, /linewatch-impact-list-view-v1/);
    assert.match(preferenceSource, /useSyncExternalStore/);
    assert.match(preferenceSource, /ImpactListView => "cards"/);
    assert.match(preferenceSource, /window\.localStorage\.setItem/);
  });

  it("renders a map-focusable compact row with the core alert context", () => {
    assert.match(compactRowSource, /CompactImpactLocation/);
    assert.match(compactRowSource, /data-impact-card-id=\{impactId\}/);
    assert.match(compactRowSource, /Show .* on map/);
    assert.match(compactRowSource, /Back to Map/);
    assert.doesNotMatch(compactRowSource, /aria-pressed/);
    assert.match(compactRowSource, /mapActionLabel \?\? "View"/);
    assert.match(compactRowSource, /mapActionIsBack \? \([\s\S]*?<ArrowLeft[\s\S]*?: \([\s\S]*?<MapPinned/);
    assert.match(panelSources[3], /onReturnToMap \? "Back" : "View"/);
    assert.match(compactRowSource, /label: "Direction"/);
    assert.match(compactRowSource, /CompactImpactTimeValue/);
    assert.match(panelSources[2], /label: "Reduced Speed"/);
    assert.match(panelSources[2], /label: "Zone Count"/);
    assert.match(panelSources[2], /startedValue=\{showStartedBreakdown/);
    assert.match(panelSources[2], /label: "Updated"/);
    assert.match(panelSources[2], /label: "Est\. Resolution"/);
    assert.match(globalCss, /\.compact-impact-list-item__detail\s*\{[^}]*grid-column:\s*2 \/ 4;/s);
    assert.match(globalCss, /\.compact-impact-list-item__facts\s*\{[^}]*display:\s*flex;/s);
    assert.match(globalCss, /@container compact-impact \(max-width: 520px\)/);
    assert.match(globalCss, /\.compact-impact-list-item\.rsz-card-border\s*\{[^}]*border-left-color:\s*var\(--status-speed-zone\);/s);
    assert.match(globalCss, /\.compact-impact-list-item\.suspension-card-border\s*\{[^}]*border-left-color:\s*var\(--status-closure\);/s);
    assert.match(globalCss, /\.compact-impact-list-item\.delay-card-border\s*\{[^}]*border-left-color:\s*#FEEC41;/s);
    assert.match(globalCss, /\.compact-impact-list-item\.planned-closure-card-border\s*\{[^}]*border-left-color:\s*var\(--status-planned\);/s);
    assert.match(globalCss, /\.compact-impact-location__station/);
    assert.match(globalCss, /\.compact-impact-list-item__map-action\s*\{[^}]*width:\s*68px;[^}]*min-width:\s*68px;/s);
    // Same rounded-rectangle View as the card view, not a pill; the row carries selection.
    assert.match(globalCss, /\.compact-impact-list-item__map-action\s*\{[^}]*border-radius:\s*6px;/s);
    assert.match(globalCss, /\.compact-impact-list-item__map-action \.map-pinned-icon \.map-pinned-pin/);
    assert.doesNotMatch(globalCss, /\.compact-impact-list-item\.is-active \.compact-impact-list-item__map-action\s*\{/);
    // Hover shades inside the rim light instead of replacing the card's layered background.
    assert.doesNotMatch(globalCss, /\.compact-impact-list-item:hover\s*\{[^}]*background:/s);
    assert.match(globalCss, /\.dark \.compact-impact-list-item:hover:not\(\.is-active\)\s*\{[^}]*--edge-surface:/s);
    assert.match(globalCss, /@media \(max-width:\s*400px\), \(orientation:\s*landscape\) and \(max-height:\s*520px\)[\s\S]*?\.compact-impact-list-item__map-action\s*\{[^}]*min-width:\s*30px;[^}]*width:\s*30px;/s);
    assert.match(globalCss, /@media \(max-width:\s*400px\), \(orientation:\s*landscape\) and \(max-height:\s*520px\)[\s\S]*?\.compact-impact-list-item__map-action-label\s*\{[^}]*display:\s*none;/s);
    assert.doesNotMatch(globalCss, /\.compact-impact-list-item\s*\{[^}]*border-left-width:\s*4px;/s);
  });

  it("organizes closures and speed zones around location with separate expandable details", () => {
    for (const source of panelSources.slice(2)) {
      assert.match(source, /locationFirst/);
      assert.match(source, /details=\{/);
    }
    assert.match(panelSources[2], /label: "Updated"[\s\S]*?label: "Est\. Resolution"/);
    assert.match(compactRowSource, /<details className="compact-impact-disclosure__details">/);
    assert.match(compactRowSource, /compact-impact-list-item compact-impact-disclosure/);
    assert.ok(compactRowSource.indexOf("</button>") < compactRowSource.indexOf("<details"));
    assert.match(panelSources[3], /title=\{plannedAdvisoryEffect\(closure\) === "closure" \? "Planned Closure" : serviceEffectLabel\(closure, true\)\}/);
    assert.match(panelSources[3], /closure.shuttle \? " · Shuttle"/);
    assert.match(globalCss, /\.planned-closure-metadata > \.is-window-row\s*\{[^}]*grid-column: 1 \/ -1;/s);
    assert.match(
      globalCss,
      /\.compact-impact-list-item--organized \.compact-impact-list-item__fact:has\(> \.rsz-resolution-breakdown\)\s*\{[^}]*flex-wrap:\s*nowrap;[^}]*width:\s*100%;/s,
    );
    assert.match(
      globalCss,
      /\.compact-impact-list-item--organized \.compact-impact-list-item__fact > \.rsz-resolution-breakdown\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-width:\s*0;/s,
    );
  });

  it("hides repeated type labels consistently in dedicated submenus", () => {
    for (const source of panelSources) {
      assert.match(source, /hideTypeLabel=\{!showImpactTypeIndicator\}/);
    }
    assert.match(compactRowSource, /const omitTitle = hideTypeLabel &&/);
    assert.match(compactRowSource, /!omitTitle \? <span/);
  });

  it("supports compact rows in every alert-type submenu", () => {
    for (const source of panelSources) {
      assert.match(source, /useImpactListView\(\)/);
      assert.match(source, /viewMode=\{viewMode\}/);
      assert.match(source, /<CompactImpactListItem/);
      assert.match(source, /is-list-view/);
    }
  });
});
