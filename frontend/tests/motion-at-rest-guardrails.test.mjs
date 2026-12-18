import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { stripCssComments } from "./helpers/stylesheet-graph.mjs";

// Nothing on the page animates without end, except what the rider has selected
// on the map (docs/map-renderer-parity.md rule 6). An endless animation redraws
// the page on every display refresh, 165 times a second on a fast monitor, for
// as long as it runs. Motion is a finite response to something the rider did or
// that changed; loading indicators turn only while their request is in flight,
// and a selection breathes only until it is closed.
//
// Every endless animation the app still has must be the selection's breathe or
// a loading indicator listed here, with the state that bounds it.
// animation-budget.spec.ts checks the running app at rest.
const LOADING_SPINNERS = new Map([
  ["saved-station-spin", "while a station save is in flight"],
  ["saved-commute-spin", "while saved commutes load"],
  ["notice-spinner-rotate", "while a dashboard refresh or resume sync is in flight, or a System Map ⇄ Map View switch still waits for its new view 400 ms after the press"],
  ["app-update-spin", "while an update is applying, until the reload"],
  ["app-update-banner-pulse", "while an update is applying, until the reload"],
]);
/** The selection's slow pulse, on the selected alert or station only (map-selection.css). */
const SELECTION_BREATHES = ["map-selection-path-breathe", "map-selection-station-breathe"];
/** The only rules that may run it: the selection overlay's own, by its breathe variable. */
const SELECTION_RULES = [".map-selection-attention", ".map-selection-attention.selection-intro-complete"];
/** Tailwind pulses allowed in markup: loading skeletons only. */
const LOADING_SKELETON_CLASSES = ["saved-station-board-skeleton-bar"];

const sourceRoot = new URL("../src/", import.meta.url);

function sourceFiles(extensions, directory = sourceRoot) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), directory);
    if (entry.isDirectory()) return sourceFiles(extensions, url);
    return extensions.some((extension) => entry.name.endsWith(extension)) ? [url] : [];
  });
}

const relative = (url) => url.pathname.slice(sourceRoot.pathname.length);
const stylesheets = sourceFiles([".css"]).map((url) => ({ path: relative(url), css: stripCssComments(readFileSync(url, "utf8")) }));
const scripts = sourceFiles([".ts", ".tsx"]).map((url) => ({ path: relative(url), source: readFileSync(url, "utf8") }));

describe("motion at rest guardrails", () => {
  /** The selector of the innermost rule a position in a stylesheet sits in. */
  const selectorAt = (css, index) => css.slice(0, css.lastIndexOf("{", index)).split(/[{};]/).at(-1).trim();

  it("runs no endless CSS animation except the selection's breathe and listed loading indicators", () => {
    const offenders = stylesheets.flatMap(({ path, css }) => [...css.matchAll(/animation(?:-iteration-count)?\s*:\s*([^;}]*\binfinite\b[^;}]*)/g)]
      .filter((match) => ![...LOADING_SPINNERS.keys()].some((name) => new RegExp(`(^|[\\s,])${name}([\\s,]|$)`).test(match[1])))
      .filter((match) => !(path === "styles/map/map-selection.css" && SELECTION_RULES.includes(selectorAt(css, match.index))))
      .map((match) => `${path}: ${match[0].trim()}`));
    assert.deepEqual(offenders, []);
  });

  it("breathes nothing but the selected alert and station", () => {
    const breathes = stylesheets.flatMap(({ css }) => [...css.matchAll(/--selection-breathe-name\s*:\s*([^;}]+)/g)]
      .map((match) => [selectorAt(css, match.index), match[1].trim()]));
    assert.deepEqual(breathes, [
      [".map-selection-attention", "none"],
      [".asset-alert-path.map-selection-flash", SELECTION_BREATHES[0]],
      [".station-selection-flash", SELECTION_BREATHES[1]],
    ]);
  });

  it("lists only loading indicators that still exist", () => {
    const allCss = stylesheets.map(({ css }) => css).join("\n");
    for (const name of LOADING_SPINNERS.keys()) {
      assert.match(allCss, new RegExp(`@keyframes ${name}\\b`), `${name} is listed but gone; drop it from LOADING_SPINNERS`);
    }
  });

  it("pulses, pings or bounces nothing from markup except loading skeletons", () => {
    const offenders = scripts.flatMap(({ path, source }) => source.split("\n")
      .map((line, index) => ({ line, number: index + 1 }))
      .filter(({ line }) => /\banimate-(pulse|ping|bounce)\b/.test(line)
        && !LOADING_SKELETON_CLASSES.some((name) => line.includes(name)))
      .map(({ line, number }) => `${path}:${number}: ${line.trim()}`));
    assert.deepEqual(offenders, []);
  });

  it("starts no endless script or SVG animation", () => {
    const offenders = scripts.flatMap(({ path, source }) => [
      ...source.matchAll(/iterations\s*:\s*(?:Infinity|Number\.POSITIVE_INFINITY)/g),
      ...source.matchAll(/repeatCount\s*=\s*["']indefinite["']/g),
      ...source.matchAll(/<animate(?:Motion|Transform)?\b/g),
    ].map((match) => `${path}: ${match[0]}`));
    assert.deepEqual(offenders, []);
  });
});
