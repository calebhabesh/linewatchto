import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readAppStylesheetGraph, stripCssComments } from "./helpers/stylesheet-graph.mjs";

// Plan 11 phase 4: changes that made Chromium restyle the whole map or the
// whole document on an ordinary interaction.
const css = stripCssComments(readAppStylesheetGraph());
const selectors = [...css.matchAll(/([^{}]+)\{/g)]
  .flatMap((match) => match[1].split(","))
  .map((selector) => selector.trim())
  .filter((selector) => selector && !selector.startsWith("@"));

describe("style invalidation guardrails", () => {
  it("never tests the class attribute before a combinator", () => {
    // `[class*="divide-"] > *` made any class change on any element restyle
    // its whole subtree (the shell's inspector classes restyled the page).
    const offenders = selectors.filter((selector) => /\[class[*^$~|]?=[^\]]*\]\s*(?:[>+~]|\s)\s*\S/.test(selector));
    assert.deepEqual(offenders, []);
  });

  it("never ends a rule below a :has() on a bare element", () => {
    // Chromium keeps one invalidation set for every :has(): one rule such as
    // `.card:not(:has(> .action)) .row > *` made each element added anywhere
    // in the app restyle the whole page (9 ms on desktop, December 2026).
    const split = (text, isBreak) => {
      const parts = [""];
      let depth = 0;
      for (const char of text) {
        if (char === "(" || char === "[") depth += 1;
        if (char === ")" || char === "]") depth -= 1;
        if (depth === 0 && isBreak(char)) parts.push("");
        else parts[parts.length - 1] += char;
      }
      return parts.map((part) => part.trim()).filter(Boolean);
    };
    const endsBare = (selector) => {
      const compounds = split(selector, (char) => /[\s>+~]/.test(char));
      const subject = compounds.pop() ?? "";
      return compounds.some((compound) => compound.includes(":has(")) && /^[*:]/.test(subject) && !/[.#[]/.test(subject);
    };
    assert.equal(endsBare(".card:not(:has(> .action)) .row > *"), true);
    assert.equal(endsBare(".card:has(> .action) > :is(.where, .title)"), false);
    const offenders = [...css.matchAll(/([^{};]+)\{/g)]
      .flatMap((match) => split(match[1], (char) => char === ","))
      .filter(endsBare);
    assert.deepEqual(offenders, []);
  });

  it("changes the inherited cursor on the map only for fine pointers", () => {
    // A touch press set `cursor` on the viewport and restyled every element under it.
    const source = readFileSync(new URL("../src/styles/map/base-map.css", import.meta.url), "utf8");
    const outsideFinePointer = source.replace(/@media \(hover: hover\) and \(pointer: fine\) \{[\s\S]*?\n\}/g, "");
    assert.doesNotMatch(stripCssComments(outsideFinePointer), /(system-map-viewport|map-stage)[^{]*\{[^}]*cursor:\s*grabbing/);
  });

  it("pins the shell's inline custom properties on the map stage", () => {
    // Each one changes on sheet, inspector or viewport changes; unpinned, it restyles the whole map.
    const stage = css.match(/(?:^|\})\s*\.map-stage\s*\{([^}]*)\}/)?.[1] ?? "";
    const pinned = new Set([...stage.matchAll(/(--[\w-]+):\s*initial/g)].map((match) => match[1]));
    const written = [
      "../src/components/LineWatchShell.tsx",
      "../src/components/MobileStatusPeek.tsx",
      "../src/components/MobileImpactInspector.tsx",
      "../src/components/MobileLegend.tsx",
    ].flatMap((path) => [...readFileSync(new URL(path, import.meta.url), "utf8")
      .matchAll(/(?:setProperty\(\s*|["'])(--(?:mobile-(?:station-sheet|status-peek|impact-inspector|map-legend)|visual-|rotated-map-)[\w-]*)/g)]
      .map((match) => match[1]));
    const heightProperty = "--mobile-impact-inspector-total-height";
    const missing = [...new Set([...written, heightProperty, "--panel", "--mobile-inspector-height", "--mobile-inspector-total-height"])]
      .filter((name) => !pinned.has(name));
    assert.deepEqual(missing, []);
  });

  // Chromium ignores a pin in some browser processes, so what a station opens or closes must not change on the shell.
  const rules = [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map((match) => ({ selector: match[1].trim(), body: match[2] }));

  it("never sets a variable on the shell when a station opens", () => {
    const offenders = rules.filter(({ selector, body }) => /(?:^|;)\s*--/.test(body)
      && selector.split(",").some((part) => /\.mobile-map-inspector(?:-station|-map-focus|-details-focus)?(?![\w-])[^\s]*$/.test(part.trim())
        && !part.includes(".mobile-map-inspector-impact")));
    assert.deepEqual(offenders.map(({ selector }) => selector), []);
    const shell = readFileSync(new URL("../src/components/LineWatchShell.tsx", import.meta.url), "utf8");
    assert.doesNotMatch(shell, /--mobile-station-sheet-height/);
    const peek = readFileSync(new URL("../src/components/MobileStatusPeek.tsx", import.meta.url), "utf8");
    assert.doesNotMatch(peek, /documentElement/);
  });

  it("makes every surface that paints with --panel opaque behind a phone sheet", () => {
    const scoped = rules.find(({ selector }) => selector.startsWith(".linewatch-shell.mobile-map-inspector :is(") );
    assert.match(scoped?.body ?? "", /--panel:\s*var\(--panel-opaque\)/);
    const readers = rules.filter(({ body }) => /var\(--panel\s*[,)]/.test(body))
      .flatMap(({ selector }) => selector.split(","))
      .map((selector) => selector.trim().split(/\s+/).pop())
      // The station panel sets its own; a stop dot sits in one; the hint and the layers row inherit from their parents.
      .filter((subject) => subject.startsWith(".") && !/^\.(?:station-detail-panel|mobile-impact-inspector-scroll-hint|map-view-layers-row|surface-route-stop-dot|bg-)/.test(subject));
    assert.ok(readers.length > 4);
    assert.deepEqual(readers.filter((subject) => !new RegExp(`\\${subject}(?![\\w-])`).test(scoped.selector)), []);
  });

  it("never reaches the map through a sibling of <main>", () => {
    // `.backdrop ~ main .map-stage x` restyled the map whenever a sheet was added to the shell.
    assert.deepEqual(selectors.filter((selector) => /[~+]\s*main\b/.test(selector)), []);
  });
});
