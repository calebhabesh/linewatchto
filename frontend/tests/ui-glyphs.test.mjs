import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

const src = new URL("../src/", import.meta.url);

/**
 * Switzer and Inter's latin subset have no arrows (but ↑ ↓), ticks, crosses or other symbols, so
 * typed into the page one renders in whatever font the device has. Draw an icon instead.
 * These files read or build span text that a component then draws with an icon.
 */
const SPAN_TEXT_FILES = new Set([
  "app/commute-data.ts", "app/linewatch-data.ts", "app/station-span.ts", "app/surface-route-stops.ts",
  "components/CommuteRouteLabel.tsx", "components/SurfaceRoutePanel.tsx", "components/alert-history-details.ts",
]);
const SYMBOL = /[←-⇿⌀-⯿\u{1f000}-\u{1faff}]|&[a-z]*arr;|\\(?:u\{?)?(?:21[9a-f]|2[3-9ab][0-9a-f])[0-9a-f]\b/iu;

const withoutComments = (text) => text
  .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "))
  .replace(/(^|\s)\/\/.*$/gm, "$1");

describe("UI glyphs", () => {
  it("types no symbol the UI fonts lack", () => {
    const found = [];
    for (const file of readdirSync(src, { recursive: true })) {
      const path = file.replaceAll("\\", "/");
      if (!/\.(tsx?|css)$/.test(path) || SPAN_TEXT_FILES.has(path)) continue;
      withoutComments(readFileSync(new URL(path, src), "utf8")).split("\n").forEach((line, index) => {
        if (SYMBOL.test(line)) found.push(`${path}:${index + 1}: ${line.trim()}`);
      });
    }
    assert.deepEqual(found, []);
  });
});
