import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { stripCssComments } from "./helpers/stylesheet-graph.mjs";

// Nothing on the page animates without end (docs/map-renderer-parity.md rule 6).
// An endless animation redraws the page on every display refresh, 165 times a
// second on a fast monitor, for as long as the page is open: it spun the
// owner's fans up on the production site (2026-12-09). Motion is a finite
// response to something the rider did or that changed; loading indicators
// turn only while their request is in flight.
//
// Every endless animation the app still has must be a loading indicator listed
// here, with the state that bounds it. animation-budget.spec.ts checks the
// running app at rest.
const LOADING_SPINNERS = new Map([
  ["saved-station-spin", "while a station save is in flight"],
  ["saved-commute-spin", "while saved commutes load"],
  ["notice-spinner-rotate", "while a dashboard refresh or resume sync is in flight"],
  ["app-update-spin", "while an update is applying, until the reload"],
  ["app-update-banner-pulse", "while an update is applying, until the reload"],
]);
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
  it("runs no endless CSS animation except a listed loading indicator", () => {
    const offenders = stylesheets.flatMap(({ path, css }) => [...css.matchAll(/animation(?:-iteration-count)?\s*:\s*([^;}]*\binfinite\b[^;}]*)/g)]
      .filter((match) => ![...LOADING_SPINNERS.keys()].some((name) => new RegExp(`(^|[\\s,])${name}([\\s,]|$)`).test(match[1])))
      .map((match) => `${path}: ${match[0].trim()}`));
    assert.deepEqual(offenders, []);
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
