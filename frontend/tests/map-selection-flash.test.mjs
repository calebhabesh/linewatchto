import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readRegionalMapSource, readTtcMapSource } from "./helpers/map-source.mjs";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const introSource = source("../src/components/map-overlays/selection-intro.ts");
const shellSource = source("../src/components/LineWatchShell.tsx");
const maps = {
  ttc: readTtcMapSource(),
  regional: readRegionalMapSource(),
};

describe("map selection flash", () => {
  it("draws hover copies above the selection's flash, except the selected alert's own copy", () => {
    // Another alert hovered over the selection shows in full colour; the
    // flash used to tint it. The selected alert's tube is already raised, so
    // its copy is hidden and hovering it never covers its flash.
    for (const [map, mapSource] of Object.entries(maps)) {
      const hoverCopies = mapSource.indexOf("<MapLineAlertHoverCopies");
      const selection = mapSource.indexOf("<MapLineAlertSelection");
      assert.ok(selection > 0 && hoverCopies > selection, `${map}: hover copies after the selection`);
      assert.match(mapSource, /<MapLineAlertHoverCopies alerts=\{lineAlerts\} plane=\{overlayPlane\} selection=\{settledSelection\} \/>/);
    }
    const overlays = source("../src/components/map-overlays/LineAlertOverlays.tsx");
    assert.match(overlays, /data-map-hover-selected=\{isSelectedLineAlert\(alert, selection\) \? "true" : undefined\}/);
    const css = source("../src/styles/map/map-selection.css");
    assert.match(css, /\.map-impact-hover-foreground\[data-map-hover-selected="true"\] > use\s*\{\s*display: none;/);
  });

  it("ends the intro on the resting highlight and stops animating", () => {
    // Finishing the intro adds .selection-intro-complete to the nodes that
    // played it. Nothing runs after it: a breathe that looped forever redrew
    // the map every display frame (map-renderer-parity.md rule 6). The
    // intro's last keyframe is the resting opacity, so removing it never jumps.
    const themes = source("../src/styles/foundation/themes.css");
    assert.doesNotMatch(themes, /--selection-breathe-duration/);
    assert.match(themes, /--selection-intro-duration: 2s;/);
    assert.match(introSource, /export const MAP_SELECTION_INTRO_MS = 2000;/);
    const css = source("../src/styles/map/map-selection.css");
    assert.match(css, /\.map-selection-attention\.selection-intro-complete \{\s*animation: none;\s*\}/);
    assert.doesNotMatch(css, /@keyframes map-selection-(?:path|station)-breathe/);
    // The band is the alert tube's width and only its opacity animates, so a
    // selected alert brightens but its edge never moves (a wider band whose
    // width and glow pulsed made selecting look like the alert grew).
    const tube = source("../src/styles/map/impact-overlays.css").match(/\n\.asset-alert-path \{[^}]*stroke-width: ([^;]+);/)?.[1];
    const band = css.match(/\n\.asset-alert-path\.map-selection-flash \{[^}]*stroke-width: ([^;]+);/)?.[1];
    assert.equal(band, tube);
    // Selecting never resizes the alert's own tube either: a selected planned
    // advisory's rail grew from 96 to 118 units under the flash.
    assert.doesNotMatch(source("../src/styles/map/impact-overlays.css"), /\.asset-alert-path\.selected\s*\{[^}]*stroke-width/);
    const pathIntro = css.match(/@keyframes map-selection-path-intro \{([\s\S]*?)\n\}/)?.[1] ?? "";
    assert.deepEqual([...new Set([...pathIntro.matchAll(/([a-z-]+):/g)].map((match) => match[1]))], ["opacity"]);
    for (const name of ["path", "station"]) {
      const block = css.match(new RegExp(`@keyframes map-selection-${name}-intro \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? "";
      // It eases in from nothing and ends where the node rests.
      assert.match(block, /\b0% \{\s*opacity: 0;/, name);
      assert.match(block, /(?:^|\s)100% \{\s*opacity: var\(--selection-rest-opacity\);/, name);
    }
    for (const selector of [/\n\.asset-alert-path\.map-selection-flash \{/, /\n\.station-selection-flash \{/]) {
      const rule = css.slice(css.search(selector)).split("}")[0];
      assert.match(rule, /opacity: var\(--selection-rest-opacity\);/, String(selector));
    }
  });

  it("reveals a commute's alert over its route with a fade, then flashes it after a beat", () => {
    // The alert jumped above the route in one frame, then the flash started from nothing.
    const css = source("../src/styles/map/map-selection.css");
    assert.match(css, /\.commute-alert-raise \{\s*animation: commute-alert-raise var\(--commute-alert-raise-duration\) ease-in-out backwards;/);
    assert.match(css, /\.after-commute-alert-raise \{\s*--selection-intro-delay: var\(--commute-alert-flash-delay\);/);
    const themes = source("../src/styles/foundation/themes.css");
    const ms = (name) => Number(themes.match(new RegExp(`--${name}: (\\d+)ms;`))?.[1]);
    // The reveal finishes first; past 400ms a flash remounted at rest would start late, at full strength.
    assert.ok(ms("commute-alert-flash-delay") > ms("commute-alert-raise-duration"));
    assert.ok(ms("commute-alert-flash-delay") <= 400);
    for (const still of [/\.motion-paused \.commute-alert-raise,/, /\.mobile-performance-mode \.commute-alert-raise \{\s*animation: none;/, /prefers-reduced-motion: reduce\) \{\s*\.commute-alert-raise \{\s*animation: none;/]) {
      assert.match(css, still);
    }
    // Only as part of a new selection's intro; a copy remounted later is just there.
    assert.match(source("../src/components/map-overlays/LineAlertOverlays.tsx"), /className=\{introComplete \? undefined : "commute-alert-raise"\}/);
    // The card glows with the flash, not with the raise before it.
    assert.match(introSource, /animation\.startTime \+ Number\(animation\.effect\?\.getTiming\(\)\.delay \?\? 0\)/);
  });

  it("ends the intro when its CSS animation finishes, so a pan or zoom cannot cut it short", () => {
    assert.match(introSource, /animation\.animationName\.endsWith\("-intro"\)/);
    assert.match(introSource, /Promise\.all\(intros\.map\(\(animation\) => animation\.finished\)\)\.then\(complete, complete\)/);
    // With nothing animating (reduced motion, phones), a timer ends it.
    assert.match(introSource, /let timer = window\.setTimeout\(complete, MAP_SELECTION_INTRO_MS\);/);
    assert.match(maps.ttc, /useMapSelectionIntro\([\s\S]*?\}\), rootRef, undefined, OTHER_SELECTION_INTRO_SCOPE, undefined, inheritsSelection\);/);
  });

  it("plays each line alert's intro with its own flash: the line intro key settles with the selection", () => {
    // The shell's key switches at once; the flash only once the camera lands.
    // Keyed by the shell, the previous alert's flash finished the new key's
    // intro and the new alert went straight to rest.
    assert.match(maps.ttc, /const settled = useSettledMapSelection\(\s*selection,\s*linkedSelectionIntroKey,\s*commutePreviewActive \? isCameraVisiblyMoving : isCameraInteracting,\s*\);/);
    assert.match(maps.ttc, /useMapSelectionIntro\(settledSelection \? mapSelectionIntroKey\(\{\s*selection: settledSelection,\s*linkedSelectionIntroKey: settled\.introKey,[\s\S]*?LINE_ALERT_INTRO_SCOPE, reportLineIntroStart, inheritsSelection\);/);
    assert.match(maps.ttc, /<MapLineAlertSelection[\s\S]*?introComplete=\{lineSelectionIntroComplete\}/);
    assert.match(source("../src/components/map-overlays/settled-selection.ts"), /a\.introKey === b\.introKey/);
  });

  it("starts the Map View's flash from nothing: its selection layers have no paint transition", () => {
    // MapLibre fades paint changes over 300 ms by default. The band faded out
    // from its resting opacity as the flash began: a flash before the flash.
    const layers = source("../src/components/geographic-map-operations.ts");
    for (const [id, property] of [
      ["transit-impacts-selection-glow", "line-opacity"],
      ["transit-impacts-selection", "line-opacity"],
      ["transit-station-impacts-selection", "circle-stroke-opacity"],
    ]) {
      const layer = layers.slice(layers.indexOf(`id: "${id}",`)).split("});")[0];
      assert.match(layer, new RegExp(`"${property}-transition": \\{ duration: 0, delay: 0 \\}`), id);
    }
    const surface = source("../src/components/geographic-surface-selection-layers.ts");
    assert.equal([...surface.matchAll(/"(?:line|circle-stroke|icon)-opacity-transition": NO_TRANSITION/g)].length, 4);
  });

  it("keeps the flash and camera when the selected alert is pressed again on the map", () => {
    const handler = shellSource.slice(shellSource.indexOf("const handleMapSelectImpact"));
    assert.match(
      handler.slice(0, 900),
      /if \(nextSelection && selection && nextSelection\.kind === selection\.kind && nextSelection\.id === selection\.id\) \{[\s\S]*?return;/,
    );
  });
});
