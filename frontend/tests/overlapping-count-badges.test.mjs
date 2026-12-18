import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readAppStylesheet } from "./helpers/stylesheet-graph.mjs";
import { countBadgeInkOffset } from "../src/components/overlapping-count-ink.ts";
import { readRegionalMapSource, readTtcMapSource } from "./helpers/map-source.mjs";

const css = readAppStylesheet();
const badge = readFileSync(new URL("../src/components/OverlappingCountBadge.tsx", import.meta.url), "utf8");
const mapBadge = readFileSync(new URL("../src/components/MapOverlapIndicator.tsx", import.meta.url), "utf8");
const mapBadgeSvg = readFileSync(new URL("../src/components/map-overlap-svg.ts", import.meta.url), "utf8");
const regionalMap = readRegionalMapSource();
const ttcMap = readTtcMapSource();
const mobileNav = readFileSync(new URL("../src/components/MobileBottomNav.tsx", import.meta.url), "utf8");
const iconCountChip = readFileSync(new URL("../src/components/IconCountChip.tsx", import.meta.url), "utf8");
const countPill = readFileSync(new URL("../src/components/CountPill.tsx", import.meta.url), "utf8");
const stationOutageBadge = readFileSync(new URL("../src/components/StationOutageBadge.tsx", import.meta.url), "utf8");
const stationDetail = readFileSync(new URL("../src/components/StationDetailPanel.tsx", import.meta.url), "utf8");
const regionalStationDetail = readFileSync(new URL("../src/components/RegionalStationDetailPanel.tsx", import.meta.url), "utf8");
const disruptionSummary = readFileSync(new URL("../src/components/StationDisruptionSummary.tsx", import.meta.url), "utf8");

describe("overlapping count badge sizing", () => {
  it("renders the count in an SVG coordinate system instead of live HTML text", () => {
    assert.match(badge, /<svg[\s\S]*viewBox=/);
    assert.match(badge, /<text[\s\S]*y="8"[\s\S]*dominantBaseline="alphabetic"[\s\S]*textAnchor="middle"/);
    assert.match(badge, /const viewBoxWidth = Math\.max\(9, label\.length \* 7 \+ 2\)/);
  });

  it("keeps the SVG glyph clipped to the stable badge box", () => {
    assert.match(
      css,
      /\.overlapping-count-badge\s*\{(?=[^}]*-webkit-text-size-adjust:\s*none;)(?=[^}]*font-size:\s*0\s*!important;)(?=[^}]*overflow:\s*hidden;)(?=[^}]*text-size-adjust:\s*none;)[^}]*\}/s,
    );
    assert.match(css, /\.overlapping-count-badge__svg\s*\{(?=[^}]*height:\s*100%;)(?=[^}]*overflow:\s*hidden;)(?=[^}]*width:\s*auto;)[^}]*\}/s);
    assert.match(css, /\.overlapping-count-badge__text\s*\{(?=[^}]*font-size:\s*var\(--overlapping-count-font-size\);)(?=[^}]*font-weight:\s*700;)[^}]*\}/s);
  });

  it("centers the visible digits rather than their tabular advance box", () => {
    // "1" carries a wide left gap, so counts that start with it shift left to compensate.
    assert.ok(countBadgeInkOffset("18").dx < -0.03);
    assert.ok(countBadgeInkOffset("11").dx < countBadgeInkOffset("44").dx);
    assert.equal(countBadgeInkOffset("7").dx, -0.001);
    // Baseline drops by half the tallest digit's ink so the glyphs straddle the anchor.
    assert.equal(countBadgeInkOffset("8").dy, 0.32);
    assert.equal(countBadgeInkOffset("47").dy, 0.3285);
    assert.deepEqual(countBadgeInkOffset(""), { dx: 0, dy: 0 });
    assert.match(badge, /"--overlapping-count-ink-dx": ink\.dx/);
    assert.match(
      css,
      /\.overlapping-count-badge__text\s*\{[^}]*transform:\s*translate\([^}]*var\(--overlapping-count-ink-dx[^}]*var\(--overlapping-count-ink-dy[^}]*\}/s,
    );
  });

  it("keeps badge rings and SVG digits on the same pixel grid", () => {
    // Chromium snaps the badge ring to whole pixels but not the SVG digits inside it.
    assert.match(css, /\.overlapping-count-badge\s*\{[^}]*will-change:\s*transform;/s);
    // Odd inner heights lift the SVG onto a whole pixel and nudge the text the last half pixel.
    assert.match(css, /\.desktop-rail-badge,\s*\.mobile-bottom-nav-badge\s*\{\s*--overlapping-count-nudge-y:\s*0\.5px;/);
    assert.match(css, /\.mobile-bottom-nav-badge \.overlapping-count-badge__svg\s*\{\s*margin-top:\s*-1px;/);
    // Even-width rail icon slots keep the anchored badges off x.5 positions.
    assert.match(css, /\.desktop-rail-icon-slot\s*\{[^}]*min-width:\s*22px;/s);
  });

  it("hardens the mobile nav and icon-overlap counters", () => {
    assert.match(mobileNav, /<OverlappingCountBadge className="mobile-bottom-nav-badge" count=\{badge\}/);
    assert.match(iconCountChip, /<OverlappingCountBadge className="icon-count-chip" count=\{count\} tone=\{tone\} size=\{size\}/);
    assert.match(badge, /data-tone=\{tone\}/);
    assert.match(badge, /data-size=\{size\}/);
    assert.match(stationOutageBadge, /<IconCountChip tone="outage" size="compact" count=\{count\}/);
    assert.match(stationDetail, /<IconCountChip tone="outage" count=\{count\}/);
    assert.match(regionalStationDetail, /<IconCountChip tone="outage" count=\{count\}/);
    assert.match(disruptionSummary, /<IconCountChip tone="impact" count=\{badge\.count\}/);
  });

  it("preserves circular 1:1 aspect ratio for single digits and expands for multi-digit counts", () => {
    assert.match(badge, /data-count-digits=\{label\.length\}/);
    assert.match(badge, /data-single-digit=\{isSingleDigit \? "true" : "false"\}/);
    assert.match(badge, /"--overlapping-count-viewbox-width": viewBoxWidth/);
    assert.match(
      css,
      /\.overlapping-count-badge\[data-single-digit="true"\]\s*\{(?=[^}]*aspect-ratio:\s*1\s*\/\s*1;)(?=[^}]*padding-left:\s*0\s*!important;)(?=[^}]*padding-right:\s*0\s*!important;)[^}]*\}/s,
    );
    assert.match(
      css,
      /\.mobile-bottom-nav-badge\[data-single-digit="true"\]\s*\{(?=[^}]*padding:\s*0;)(?=[^}]*width:\s*15px;)[^}]*\}/s,
    );
    assert.match(
      css,
      /\.count-pill\s*\{(?=[^}]*\sheight:\s*28px;)(?=[^}]*min-width:\s*28px;)[^}]*\}/s,
    );
    assert.doesNotMatch(css, /\.count-pill\s*\{[^}]*padding/s);
    assert.match(countPill, /count < 10\s*\? size === "wide" \? "w-7" : ""\s*: size === "wide" \? "px-2" : "px-1\.5"/);
    assert.match(css, /\.icon-count-chip\s*\{(?=[^}]*height:\s*16px;)(?=[^}]*min-width:\s*16px;)(?=[^}]*padding:\s*0 3px;)[^}]*\}/s);
    assert.match(css, /\.icon-count-chip\[data-size="compact"\]\s*\{(?=[^}]*height:\s*15px;)(?=[^}]*min-width:\s*15px;)[^}]*\}/s);
  });

  it("renders shared TTC and GO/UP map counts as vector geometry without live glyph text", () => {
    assert.match(ttcMap, /<MapOverlapIndicator/);
    assert.match(regionalMap, /<MapOverlapIndicator/);
    assert.match(mapBadge, /function MapBadgeVectorLabel/);
    assert.match(mapBadge, /MAP_BADGE_GLYPH_OUTLINES/);
    assert.match(mapBadgeSvg, /Fixed Inter Black outlines/);
    assert.match(mapBadge, /className="overlap-indicator-vector-label"/);
    assert.doesNotMatch(mapBadge, /<text(?:\s|>)/);
    assert.match(css, /\.overlap-indicator-vector-label\s*\{[^}]*fill:\s*#ffffff;/s);
    assert.doesNotMatch(css, /\.overlap-indicator-count-text/);
  });
});
