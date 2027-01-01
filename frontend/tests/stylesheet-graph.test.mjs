import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  analyzeCssAst,
  analyzeStylesheetGraph,
  clearStylesheetCache,
  countClassSubstringSelectors,
  countImportantDeclarations,
  declarationHasRawColor,
  getAppStylesheetGraphFiles,
  getImportDirectives,
  readAppStylesheet,
  readAppStylesheetGraph,
  readStylesheet,
  resolveStylesheetGraph,
  stripCssComments,
} from "./helpers/stylesheet-graph.mjs";

describe("stylesheet-graph helper", () => {
  it("reads the default application stylesheet graph", () => {
    clearStylesheetCache();
    const css = readAppStylesheet();
    assert.ok(typeof css === "string");
    assert.ok(css.length > 500000, "default app stylesheet content should be loaded");
    assert.match(css, /@import "tailwindcss" source\("\.\.\/"\);/);
    assert.match(css, /--light-container/);
    assert.match(css, /\.linewatch-shell/);
  });

  it("returns graph files list containing the entrypoint", () => {
    const files = getAppStylesheetGraphFiles();
    assert.ok(Array.isArray(files));
    assert.ok(files.length >= 1);
    assert.ok(files[0].endsWith(".css") && files[0].includes("globals"));
  });

  it("verifies that entry stylesheet manifest is an import-only manifest", () => {
    const files = getAppStylesheetGraphFiles();
    const rawEntry = readStylesheet(files[0]);
    const lines = rawEntry.split("\n").map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      assert.ok(
        line.startsWith("@import ") || line.startsWith("/*") || line.startsWith("*") || line.endsWith("*/"),
        `entry stylesheet line must be an @import or comment, got: ${line}`,
      );
    }
  });

  it("inlines relative imports in declared cascade order", () => {
    const tempDir = join(tmpdir(), `linewatch-css-test-${Date.now()}`);
    mkdirSync(join(tempDir, "foundation"), { recursive: true });

    try {
      writeFileSync(join(tempDir, "foundation", "fonts.css"), "/* fonts */\n.font-loaded { font-family: sans-serif; }\n");
      writeFileSync(join(tempDir, "foundation", "tokens.css"), "/* tokens */\n:root { --accent: #fed105; }\n");
      writeFileSync(
        join(tempDir, "entry.css"),
        '@import "tailwindcss" source("../");\n@import "./foundation/fonts.css";\n@import "./foundation/tokens.css";\n\n.app { display: flex; }\n',
      );

      const graph = readAppStylesheetGraph(join(tempDir, "entry.css"), { forceRefresh: true });
      assert.match(graph, /@import "tailwindcss" source\("\.\.\/"\);/);

      const fontIdx = graph.indexOf(".font-loaded");
      const tokenIdx = graph.indexOf("--accent: #fed105");
      const appIdx = graph.indexOf(".app { display: flex; }");

      assert.ok(fontIdx > -1, "fonts rule included");
      assert.ok(tokenIdx > -1, "tokens rule included");
      assert.ok(appIdx > -1, "app rule included");
      assert.ok(fontIdx < tokenIdx, "fonts precede tokens in manifest order");
      assert.ok(tokenIdx < appIdx, "tokens precede app rules in cascade order");

      const files = getAppStylesheetGraphFiles(join(tempDir, "entry.css"));
      assert.equal(files.length, 3);
      assert.ok(files[0].endsWith("entry.css"));
      assert.ok(files[1].endsWith("fonts.css"));
      assert.ok(files[2].endsWith("tokens.css"));
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("ignores commented-out @import statements", () => {
    const tempDir = join(tmpdir(), `linewatch-css-comment-test-${Date.now()}`);
    mkdirSync(tempDir, { recursive: true });

    try {
      writeFileSync(join(tempDir, "active.css"), ".active { color: green; }\n");
      writeFileSync(
        join(tempDir, "manifest.css"),
        '/* @import "./non-existent-commented.css"; */\n@import "./active.css";\n',
      );

      const graph = readAppStylesheetGraph(join(tempDir, "manifest.css"), { forceRefresh: true });
      assert.match(graph, /\/\* @import "\.\/non-existent-commented\.css"; \*\//);
      assert.match(graph, /\.active \{ color: green; \}/);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("throws error for missing relative stylesheet imports", () => {
    const tempDir = join(tmpdir(), `linewatch-css-missing-test-${Date.now()}`);
    mkdirSync(tempDir, { recursive: true });

    try {
      writeFileSync(
        join(tempDir, "broken.css"),
        '@import "./does-not-exist.css";\n',
      );

      assert.throws(
        () => readAppStylesheetGraph(join(tempDir, "broken.css"), { forceRefresh: true }),
        /Stylesheet import not found: "\.\/does-not-exist\.css"/,
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("detects and rejects circular @import chains", () => {
    const tempDir = join(tmpdir(), `linewatch-css-cycle-test-${Date.now()}`);
    mkdirSync(tempDir, { recursive: true });

    try {
      writeFileSync(join(tempDir, "a.css"), '@import "./b.css";\n');
      writeFileSync(join(tempDir, "b.css"), '@import "./a.css";\n');

      assert.throws(
        () => readAppStylesheetGraph(join(tempDir, "a.css"), { forceRefresh: true }),
        /Circular stylesheet import detected/,
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("reads an individual stylesheet directly via readStylesheet()", () => {
    const tempDir = join(tmpdir(), `linewatch-css-single-test-${Date.now()}`);
    mkdirSync(tempDir, { recursive: true });

    try {
      writeFileSync(join(tempDir, "leaf.css"), '@import "./ignored.css";\n.leaf { color: blue; }');
      const content = readStylesheet(join(tempDir, "leaf.css"));
      assert.match(content, /@import "\.\/ignored\.css";/);
      assert.match(content, /\.leaf \{ color: blue; \}/);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("strips comments and counts debt metrics accurately", () => {
    const sampleCss = `
      /* !important comment */
      .valid { color: red !important; }
      /* [class*="fake"] */
      .target[class*="min-h-[74px]"] { padding: 4px !important; }
    `;
    assert.equal(stripCssComments(sampleCss).includes("fake"), false);
    assert.equal(countImportantDeclarations(sampleCss), 2);
    assert.equal(countClassSubstringSelectors(sampleCss), 1);
  });

  it("extracts @import directives from stylesheet entries", () => {
    const directives = getImportDirectives();
    assert.ok(Array.isArray(directives));
    assert.ok(directives.length >= 2);
    assert.equal(directives[0], '@import "tailwindcss" source("../");');
    assert.equal(directives[1], '@import "../styles/foundation/fonts.css";');
  });

  it("handles repeated/diamond stylesheet imports without duplicate inclusion", () => {
    const tempDir = join(tmpdir(), `linewatch-css-diamond-test-${Date.now()}`);
    mkdirSync(tempDir, { recursive: true });

    try {
      writeFileSync(join(tempDir, "shared.css"), ".shared-utility { margin: 0; }\n");
      writeFileSync(join(tempDir, "panel-a.css"), '@import "./shared.css";\n.panel-a { display: block; }\n');
      writeFileSync(join(tempDir, "panel-b.css"), '@import "./shared.css";\n.panel-b { display: flex; }\n');
      writeFileSync(
        join(tempDir, "entry.css"),
        '@import "./panel-a.css";\n@import "./panel-b.css";\n',
      );

      const result = resolveStylesheetGraph(join(tempDir, "entry.css"), { dedupeRepeated: true });
      assert.equal(result.files.length, 4);
      assert.equal(result.repeatedImports.length, 1);
      assert.equal(result.repeatedImports[0].target, "./shared.css");

      const matches = result.content.match(/\.shared-utility/g);
      assert.equal(matches ? matches.length : 0, 1, "shared styles should only be inlined once");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("distinguishes external/vendor imports from local authored stylesheets", () => {
    const tempDir = join(tmpdir(), `linewatch-css-vendor-test-${Date.now()}`);
    mkdirSync(tempDir, { recursive: true });

    try {
      writeFileSync(join(tempDir, "local.css"), ".local-rule { color: blue; }\n");
      writeFileSync(
        join(tempDir, "entry.css"),
        '@import "tailwindcss" source("../");\n@import "external-pkg/style.css";\n@import "./local.css";\n',
      );

      const result = resolveStylesheetGraph(join(tempDir, "entry.css"));
      assert.equal(result.files.length, 2);
      assert.equal(result.vendorImports.length, 2);
      assert.ok(result.vendorImports[0].includes("tailwindcss"));
      assert.ok(result.vendorImports[1].includes("external-pkg"));
      assert.match(result.content, /@import "tailwindcss"/);
      assert.match(result.content, /\.local-rule/);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("computes comprehensive AST metrics via analyzeCssAst()", () => {
    const css = `
      @import "tailwindcss" source("../");
      @keyframes fade-in { 0% { opacity: 0; } }
      @keyframes fade-in { 100% { opacity: 1; } }
      .btn { color: red !important; padding: 2px; }
      .btn[class*="icon-"] { margin-right: 4px; }
      .header, .footer { display: flex; }
      @media (max-width: 600px) {
        .btn { font-size: 14px; }
      }
    `;

    const ast = analyzeCssAst(css);
    assert.equal(ast.rules, 6);
    assert.equal(ast.decls, 7);
    assert.equal(ast.importants, 1);
    assert.equal(ast.media, 1);
    assert.equal(ast.keyframes, 2);
    assert.equal(ast.duplicateKeyframes.length, 1);
    assert.equal(ast.duplicateKeyframes[0].name, "fade-in");
    assert.equal(ast.classSubstrings, 1);
    assert.equal(ast.totalSelectors, 7);
    assert.equal(ast.classTokensCount, 3);
  });

  it("resolves and analyzes graph in one step via analyzeStylesheetGraph()", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "linewatch-css-analysis-test-"));

    try {
      writeFileSync(
        join(tempDir, "panel.css"),
        '.panel { color: red !important; }\n.panel[class*="icon-"] { margin: 0; }\n',
      );
      writeFileSync(
        join(tempDir, "entry.css"),
        '@import "tailwindcss";\n@import "./panel.css";\n:root { --accent: red; }\n',
      );

      const analysis = analyzeStylesheetGraph(join(tempDir, "entry.css"));
      assert.equal(analysis.files.length, 2);
      assert.equal(analysis.vendorImports.length, 1);
      assert.equal(analysis.ast.rules, 3);
      assert.equal(analysis.ast.importants, 1);
      assert.equal(analysis.ast.classSubstrings, 1);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("distinguishes raw colour declarations from token-backed declarations", () => {
    assert.equal(declarationHasRawColor("color", "#0f172a"), true);
    assert.equal(declarationHasRawColor("color", "#fff"), true);
    assert.equal(declarationHasRawColor("color", "#0f172a80"), true);
    assert.equal(declarationHasRawColor("background", "rgba(15, 23, 42, 0.12)"), true);
    assert.equal(declarationHasRawColor("color", "hsl(210 40% 98%)"), true);
    assert.equal(declarationHasRawColor("color", "oklch(0.7 0.15 200)"), true);
    assert.equal(declarationHasRawColor("color", "white"), true);
    assert.equal(declarationHasRawColor("border", "1px solid black"), true);
    assert.equal(declarationHasRawColor("stroke", "color-mix(in srgb, var(--accent) 72%, white)"), true);
    assert.equal(declarationHasRawColor("background", "linear-gradient(rgba(0, 0, 0, 0.1), rgba(0, 0, 0, 0.2)), var(--panel)"), true);

    assert.equal(declarationHasRawColor("--panel", "#ffffff"), false);
    assert.equal(declarationHasRawColor("color", "var(--text)"), false);
    assert.equal(declarationHasRawColor("background-color", "var(--map-canvas-bg, #0e1622)"), false);
    assert.equal(declarationHasRawColor("fill", "rgb(var(--accent-rgb) / 30%)"), false);
    assert.equal(declarationHasRawColor("border", "1px solid rgba(var(--badge-rgb), 0.55)"), false);
    assert.equal(declarationHasRawColor("background", "color-mix(in srgb, var(--part-color) 14%, transparent)"), false);
    assert.equal(declarationHasRawColor("color", "currentColor"), false);
    assert.equal(declarationHasRawColor("background", "transparent"), false);
    assert.equal(declarationHasRawColor("filter", 'url("#delay-static-filter")'), false);
    assert.equal(declarationHasRawColor("content", '"#fff red"'), false);
    assert.equal(declarationHasRawColor("width", "calc(10px * tan(45deg))"), false);
  });

  it("computes H3 CSS growth metrics via analyzeCssAst() while excluding keyframes and pure token values", () => {
    const css = `
      :root {
        --panel: #ffffff;
        --text: #0f172a;
        --space-md: 12px;
        --radius-md: 8px;
        --text-sm: 0.875rem;
      }
      @keyframes pulse {
        0% { color: #ff0000; font-size: 99px; padding: 99px; border-radius: 99px; }
        100% { color: #00ff00; }
      }
      .card {
        color: var(--text);
        background: #f8fafc;
        border: 1px solid rgba(15, 23, 42, 0.12);
        font-size: 14px;
        padding: 8px  12px;
        border-radius: 8px;
      }
      .card-repeat {
        color: var(--text, #0f172a);
        fill: rgb(var(--accent-rgb) / 30%);
        font-size: 14px;
        padding: 8px 12px;
        border-radius: var(--radius-md);
      }
      .card-tokenized {
        font-size: var(--text-sm);
        padding: 0 var(--space-md);
        border-radius: var(--radius-md) var(--radius-md) 0 0;
      }
      .card-mixed {
        padding: 10px var(--space-md);
        font-size: 16px;
        border-radius: 12px;
      }
      .dark .card {
        background: #0a0c10;
        border-color: rgba(255, 255, 255, 0.16);
        --edge: #ff4545;
      }
      .high-contrast .card {
        color: white;
        box-shadow: none;
      }
      .dark .card-with-layout {
        color: #fff;
        padding: 16px;
      }
      .linewatch-backdrop--dark {
        background: var(--panel);
      }
      .dark .empty-rule {}
    `;

    const ast = analyzeCssAst(css);
    assert.equal(ast.rawColorDecls, 6);
    assert.equal(ast.distinctFontSizes, 2);
    assert.equal(ast.distinctPaddings, 3);
    assert.equal(ast.distinctBorderRadii, 2);
    assert.equal(ast.themeOnlyRules, 2);
  });
});
