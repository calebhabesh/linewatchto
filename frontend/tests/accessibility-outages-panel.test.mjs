import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readAppStylesheet } from "./helpers/stylesheet-graph.mjs";
import { readShellSource } from "./helpers/shell-source.mjs";

const shellSource = readShellSource();
const panelSource = readFileSync(new URL("../src/components/AccessibilityOutagesPanel.tsx", import.meta.url), "utf8");
const statusSheetSource = readFileSync(new URL("../src/components/MobileStatusSheet.tsx", import.meta.url), "utf8");
const moreSheetSource = readFileSync(new URL("../src/components/MobileMoreSheet.tsx", import.meta.url), "utf8");
const globalCss = readAppStylesheet();
const accessibilityIcon = readFileSync(
  new URL("../public/assets/linewatch/accessibility-alert.svg", import.meta.url),
  "utf8",
);

describe("accessibility outages panel and routing source verification", () => {
  it("verifies LineWatchShell.tsx includes accessibility-outages view and mobile status routing", () => {
    assert.match(shellSource, /"accessibility-outages"/);
    assert.match(shellSource, /<AccessibilityOutagesPanel/);
    assert.match(shellSource, /accessibilityOutageResult/);
    // The phone's Accessibility shortcut chip opens it, marked current while open.
    assert.match(shellSource, /aria-current=\{current\("accessibility-outages"\)\} onClick=\{\(\) => onShortcut\("accessibility-outages"\)\}/);
  });

  it("lists every outage in one view, with each station's elevator and escalator badges", () => {
    assert.match(panelSource, /\/assets\/linewatch\/accessibility-alert\.svg/);
    assert.match(panelSource, /<StationOutageBadge key=\{assetType\} assetType=\{assetType\} count=\{count\} \/>/);
    assert.doesNotMatch(panelSource, /selectedAssetType/);
  });

  it("uses the card-facing timestamp formatter for outage update fields", () => {
    assert.match(panelSource, /formatImpactTimestamp/);
    assert.doesNotMatch(panelSource, /formatRelativeImpactTime/);
  });

  it("verifies station rows expose aria-expanded", () => {
    assert.match(panelSource, /aria-expanded=\{expanded\}/);
    assert.match(panelSource, /aria-controls=\{`outages-list-\${expandedKey}`\}/);
  });

  it("verifies Accessibility Outages appears in MobileStatusSheet, not MobileMoreSheet", () => {
    assert.match(statusSheetSource, /"accessibility-outages"/);
    assert.match(statusSheetSource, /mobile-status-btn-accessibility/);
    assert.doesNotMatch(moreSheetSource, /"accessibility-outages"/);
    assert.doesNotMatch(moreSheetSource, /mobile-status-btn-accessibility/);
  });

  it("keeps accessibility navigation available in GO and UP mode", () => {
    assert.doesNotMatch(statusSheetSource, /!regional \? <button[^>]+mobile-status-btn-accessibility/);
    assert.match(shellSource, /getAccessibilityOutages\(undefined, \{ networkId/);
    assert.match(shellSource, /networkId=\{selectedNetwork\}/);
    assert.match(panelSource, /regionalLineLabel\(group\.lineId\)/);
  });

  it("keeps light mobile containers distinct from the panel background", () => {
    assert.match(globalCss, /--light-container:\s*#f1f5f9/);
    assert.match(
      globalCss,
      /\.mobile-more-account,[\s\S]*?\.mobile-more-install-help\s*\{[\s\S]*?border:\s*none\s*!important/,
    );
  });

  it("keeps the accessibility alert figure visible on light and dark surfaces", () => {
    assert.match(accessibilityIcon, /fill="#ffffff"/);
    assert.match(accessibilityIcon, /stroke="#475569"/);
    assert.match(accessibilityIcon, /fill="#ef4444"/);
  });
});
