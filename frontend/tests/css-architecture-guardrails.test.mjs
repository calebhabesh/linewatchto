import assert from "node:assert/strict";
import { readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import {
  analyzeCssAst,
  clearStylesheetCache,
  countClassSubstringSelectors,
  countImportantDeclarations,
  getAppStylesheetGraphFiles,
  getImportDirectives,
  readAppStylesheetGraph,
  resolveStylesheetGraph,
  readStylesheet,
  stripCssComments,
} from "./helpers/stylesheet-graph.mjs";
import {
  loadsOnDemand,
  PANEL_STYLESHEETS,
  panelCascadeTies,
  panelNames,
  panelRulesDrawnElsewhere,
  stylesheetImportsByModule,
} from "./helpers/panel-stylesheets.mjs";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = resolve(TEST_DIR, "..");
const SRC_DIR = join(FRONTEND_DIR, "src");
const STYLES_DIR = join(SRC_DIR, "styles");
const ENTRY_STYLESHEET_PATH = getAppStylesheetGraphFiles()[0];

/**
 * Migration debt ceilings frozen in Session S12.
 * Future sessions (e.g. S13 replacing class-substring selectors, S15 removing !important)
 * will reduce these numbers; they may NEVER increase.
 */
const BASELINE_CEILINGS = {
  GRAPH_IMPORTANT_DECLARATIONS: 412,
  GRAPH_CLASS_SUBSTRING_SELECTORS: 15,
  GLOBALS_IMPORTANT_DECLARATIONS: 0,
  GLOBALS_CLASS_SUBSTRING_SELECTORS: 0,
};

/**
 * CSS growth ceilings added in Plan 21 (H3), sharing AST logic with
 * `npm --prefix frontend run metrics:css`.
 * Counts exclude `@keyframes` and pure CSS-variable (`var(...)`) values so adopting
 * design tokens reduces these numbers without tripping ceilings; they may only go down.
 */
const CSS_GROWTH_CEILINGS = {
  GRAPH_RAW_COLOR_DECLARATIONS: 3533,
  GRAPH_DISTINCT_FONT_SIZES: 56,
  GRAPH_DISTINCT_PADDINGS: 217,
  GRAPH_DISTINCT_BORDER_RADII: 29,
  GRAPH_THEME_ONLY_RULES: 1283,
  AUTHORED_RAW_COLOR_DECLARATIONS: 3584,
  AUTHORED_DISTINCT_FONT_SIZES: 75,
  AUTHORED_DISTINCT_PADDINGS: 234,
  AUTHORED_DISTINCT_BORDER_RADII: 32,
  AUTHORED_THEME_ONLY_RULES: 1307,
};

/**
 * The scales the owner approved on 2026-12-17. A value off its scale fails; each `allows`
 * names the rules that keep one, and why. Map styles keep their own sizes, drawn to the map's scale.
 */
const SCALES = {
  // Whole pixels. Badge text under 10px, fluid sizes and sizes relative to their parent stay.
  text: { prop: /^font-size$/, allows: ({ value }) => /^(\d(\.\d+)?|1\d|2[0-2]|24|26|29|30|45)px$/.test(value) || /^(0|inherit|[\d.]+em|[\d.]+%|(var|calc|clamp)\(.*\))$/.test(value) },
  // 1 to 8, then 10, 12, 14, 16, 18, 20 and 24. Fractions under 5px place glyphs and badges; larger
  // values are one-off offsets. Commute alert boxes keep the spacing the owner settled.
  spacing: {
    prop: /^(padding|margin|gap|row-gap|column-gap)(-|$)/,
    allows: ({ value, parent }) => /\(/.test(value) || /\.commute-alert|\.mobile-status-peek-count-badge/.test(parent.selector) ||
      value.split(/\s+/).every(part => /^(0|auto|inherit|-?[0-4]\.\d+px|-?([1-8]|10|12|14|16|18|20|2[1-9](\.\d+)?|[3-9]\d(\.\d+)?)px|-?[\d.]+em|[\d.]+%)$/.test(part)),
  },
  // Corners: 4, 6, 8, 12 and 16, or fully round. Bars and markers use 1 to 2.5, sheets 22 and up.
  corner: {
    prop: /^border(-\w+)*-radius$/,
    allows: ({ value }) => /\(/.test(value) || value.split(/\s+/).every(part => /^(0|inherit|50%|100%|(1(\.\d+)?|2(\.5)?|4|6|8|12|16|22|24|28|999)px)$/.test(part)),
  },
  // A neutral rim, resting, raised or floating shadow comes from tokens.css.
  shadow: {
    prop: /^box-shadow$/,
    allows: ({ value }) => !postcss.list.comma(value).some(layer => /^(inset 0 1px (0|0?\.5px|1px)( 0)? rgba\(255, 255, 255|(0 1px [234]px|0 2px [4568]px|0 3px (8|10)px|0 4px (12|14|16|18|20)px) rgba\((0, 0, 0|15, 23, 42)),/.test(layer)),
  },
  // Hover and press feedback: 120, 150 or 180ms. Layout moves and the rules named here keep their own,
  // because code waits on them or the owner tuned them by eye.
  timing: {
    prop: /^transition$/,
    allows: ({ value, parent }) => /sidebar|bottom-nav|notification-tap-notice|map-layers-sheet|accordion|alert-history-scroll|map-control|-glider|commute-alert|network-selector|network-accent|rotated-map-selection/.test(parent.selector) ||
      /(^|[\s,])(width|height|max-width|max-height|left|top|right|bottom|margin|padding|gap|grid)/.test(value) || [...value.matchAll(/(?<![\d.])(\d+)ms/g)].every(([, ms]) => ms < 100 || ms > 200 || /^(120|150|180)$/.test(ms)),
  },
  // Switzer has no weight above 700. "Live" is set in Inter, which does.
  weight: { maps: true, prop: /^font-weight$/, allows: ({ value, parent }) => /^(400|500|600|700|inherit)$/.test(value) || /\.mobile-service-sheet-recessed-text$/.test(parent.selector) },
};

function insideAtRule(node, name) {
  for (let parent = node.parent; parent; parent = parent.parent) if (parent.type === "atrule" && name.test(parent.name)) return true;
  return false;
}

/**
 * Canonical import manifest for the entry stylesheet in documented cascade order. Panel
 * stylesheets (PANEL_STYLESHEETS) are not in it: they load with their panels.
 */
export const CANONICAL_IMPORT_MANIFEST = [
  '@import "tailwindcss" source("../");',
  '@import "../styles/foundation/fonts.css";',
  '@import "../styles/foundation/tokens.css";',
  '@import "../styles/foundation/reset.css";',
  '@import "../styles/foundation/themes.css";',
  '@import "../styles/foundation/accessibility.css";',
  '@import "../styles/map/base-map.css";',
  '@import "../styles/map/impact-overlays.css";',
  '@import "../styles/map/regional-map.css";',
  '@import "../styles/map/station-markers.css";',
  '@import "../styles/map/map-selection.css";',
  '@import "../styles/map/overlap-chooser.css";',
  '@import "../styles/map/commute-preview.css";',
  '@import "../styles/map/train-markers.css";',
  '@import "../styles/shell/dashboard-shell.css";',
  '@import "../styles/shell/desktop-chrome.css";',
  '@import "../styles/shell/floating-panels.css";',
  '@import "../styles/shell/map-controls.css";',
  '@import "../styles/shell/mobile-chrome.css";',
  '@import "../styles/shell/mobile-sheets.css";',
  '@import "../styles/shell/mobile-landscape.css";',
  '@import "../styles/shell/responsive-density.css";',
  '@import "../styles/station/station-search.css";',
  '@import "../styles/station/station-detail.css";',
  '@import "../styles/station/station-arrivals.css";',
  '@import "../styles/station/station-accessibility.css";',
  '@import "../styles/station/surface-connections.css";',
  '@import "../styles/account/account-dialogs.css";',
  '@import "../styles/account/my-stations-shared.css";',
  '@import "../styles/account/saved-commutes-shared.css";',
  '@import "../styles/account/commute-alerts-shared.css";',
  '@import "../styles/account/saved-commute-rules-shared.css";',
  '@import "../styles/account/notification-settings.css";',
  '@import "../styles/panels/alerts.css";',
  '@import "../styles/panels/surface-notices.css";',
  '@import "../styles/panels/reliability-shared.css";',
  '@import "../styles/panels/alert-history.css";',
  '@import "../styles/panels/info-modals.css";',
  '@import "../styles/utilities/scroll.css";',
  '@import "../styles/utilities/motion.css";',
  '@import "../styles/utilities/hover-infill.css";',
  '@import "../styles/utilities/dividers.css";',
  '@import "../styles/shell/header-flare.css";',
  '@import "../styles/shell/card-elevation.css";',
  '@import "../styles/shell/badges.css";',
  '@import "../styles/map/map-legends.css";',
  '@import "../styles/shell/status-notices.css";',
  '@import "../styles/shell/error-screen.css";',
  '@import "../styles/foundation/high-contrast.css";',
  '@import "../styles/shell/subway-closed.css";',
  '@import "../styles/shell/map-mode-control.css";',
  '@import "../styles/station/station-picker-popover-shared.css";',
  '@import "../styles/shell/current-service.css";',
];

function findCssFilesInDirectory(dir) {
  const results = [];
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findCssFilesInDirectory(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".css")) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("CSS architecture guardrails", () => {
  describe("rim light (alert-toned card edges)", () => {
    const CARD_ELEVATION_PATH = join(STYLES_DIR, "shell", "card-elevation.css");

    function rimLightLists() {
      const css = stripCssComments(readStylesheet(CARD_ELEVATION_PATH));
      const lists = [...css.matchAll(/(?:^|\n)(\.high-contrast )?:is\(([^)]*)\)\s*\{/g)].map((match) => ({
        highContrast: Boolean(match[1]),
        selectors: match[2].split(",").map((selector) => selector.trim()).filter(Boolean).sort(),
      }));
      return {
        draw: lists.filter((list) => !list.highContrast && list.selectors.length > 4),
        highContrast: lists.filter((list) => list.highContrast && list.selectors.length > 4),
      };
    }

    it("draws the rim light from one list, and high contrast frames the same cards", () => {
      const { draw, highContrast } = rimLightLists();
      assert.equal(draw.length, 1, "card-elevation.css should draw the rim light from a single :is() list; theme values belong in the --rim-* tokens");
      assert.equal(highContrast.length, 1, "card-elevation.css should hold one high-contrast :is() list for the rim light");
      assert.deepEqual(highContrast[0].selectors, draw[0].selectors, "every rim-lit card needs a high-contrast frame, and vice versa");
    });

    it("keeps cards from redrawing the retired left-edge filament in their own stylesheets", () => {
      const offenders = [];
      for (const file of findCssFilesInDirectory(SRC_DIR)) {
        const css = stripCssComments(readStylesheet(file));
        if (/inset\s+[23]px\s+0\s+\d+px\s+-1px/.test(css)) {
          offenders.push(relative(FRONTEND_DIR, file));
        }
      }
      assert.deepEqual(offenders, [], "use the rim light in card-elevation.css (set --edge and add the card to its list) instead of an inset left glow");
    });
  });

  describe("entry manifest integrity", () => {
    it("enforces that entry stylesheet contains only approved Tailwind setup, @import directives, and comments", () => {
      const content = readStylesheet(ENTRY_STYLESHEET_PATH);
      const lines = content.split("\n").map(l => l.trim()).filter(Boolean);

      for (const line of lines) {
        const isApprovedDirective =
          line.startsWith("@import ") ||
          line.startsWith("/*") ||
          line.startsWith("*") ||
          line.endsWith("*/");

        assert.ok(
          isApprovedDirective,
          `Disallowed non-import, non-comment line detected in entry manifest: "${line}"`,
        );
      }
    });

    it("verifies that entry stylesheet has zero CSS rules, declaration blocks, media queries, or keyframes", () => {
      const content = readStylesheet(ENTRY_STYLESHEET_PATH);
      const withoutComments = stripCssComments(content);

      assert.equal(
        withoutComments.includes("{"),
        false,
        "entry stylesheet must contain zero declaration blocks or opening braces '{'",
      );
      assert.equal(
        withoutComments.includes("}"),
        false,
        "entry stylesheet must contain zero closing braces '}'",
      );
      assert.equal(
        /@media\b/.test(withoutComments),
        false,
        "entry stylesheet must contain zero @media query rules",
      );
      assert.equal(
        /@keyframes\b/.test(withoutComments),
        false,
        "entry stylesheet must contain zero @keyframes blocks",
      );
    });

    it("freezes !important declarations in entry stylesheet strictly at zero", () => {
      const content = readStylesheet(ENTRY_STYLESHEET_PATH);
      const count = countImportantDeclarations(content);
      assert.equal(
        count,
        BASELINE_CEILINGS.GLOBALS_IMPORTANT_DECLARATIONS,
        `entry stylesheet must contain 0 !important declarations, found: ${count}`,
      );
    });

    it("freezes class-substring selectors in entry stylesheet strictly at zero", () => {
      const content = readStylesheet(ENTRY_STYLESHEET_PATH);
      const count = countClassSubstringSelectors(content);
      assert.equal(
        count,
        BASELINE_CEILINGS.GLOBALS_CLASS_SUBSTRING_SELECTORS,
        `entry stylesheet must contain 0 class-substring selectors, found: ${count}`,
      );
    });
  });

  describe("graph resolution and import health", () => {
    it("verifies that all imported stylesheets in entry manifest exist on disk", () => {
      const directives = getImportDirectives(ENTRY_STYLESHEET_PATH);

      for (const directive of directives) {
        if (directive.includes("tailwindcss")) continue;

        const match = directive.match(/@import\s+["'](.*?)["'];/);
        assert.ok(match, `Invalid @import directive syntax: "${directive}"`);

        const relativePath = match[1];
        const targetPath = resolve(dirname(ENTRY_STYLESHEET_PATH), relativePath);

        assert.ok(
          statSync(targetPath).isFile(),
          `Imported stylesheet does not exist on disk: "${relativePath}" (resolved to: "${targetPath}")`,
        );
      }
    });

    it("enforces that no stylesheet is imported more than once in entry manifest", () => {
      const directives = getImportDirectives(ENTRY_STYLESHEET_PATH);
      const seen = new Set();
      const duplicates = [];

      for (const directive of directives) {
        if (seen.has(directive)) {
          duplicates.push(directive);
        }
        seen.add(directive);
      }

      assert.deepEqual(
        duplicates,
        [],
        `Duplicate @import directives found in entry manifest: ${duplicates.join(", ")}`,
      );
      assert.equal(directives.length, CANONICAL_IMPORT_MANIFEST.length);
    });

    it("enforces that no leaf stylesheet in src/styles/ contains nested @import directives", () => {
      const allStyleFiles = findCssFilesInDirectory(STYLES_DIR);
      const violatingFiles = [];

      for (const filePath of allStyleFiles) {
        const content = readStylesheet(filePath);
        const stripped = stripCssComments(content);
        if (/@import\b/.test(stripped)) {
          violatingFiles.push(relative(FRONTEND_DIR, filePath));
        }
      }

      assert.deepEqual(
        violatingFiles,
        [],
        `Leaf stylesheets must not contain @import directives (all imports must be centrally declared in entry manifest): ${violatingFiles.join(", ")}`,
      );
    });

    it("verifies that all stylesheets in src/styles/ are registered in entry manifest or PANEL_STYLESHEETS (no orphaned files)", () => {
      const allStyleFiles = findCssFilesInDirectory(STYLES_DIR).map(f => resolve(f));
      const directives = getImportDirectives(ENTRY_STYLESHEET_PATH);

      const importedTargets = new Set(PANEL_STYLESHEETS.map(({ file }) => join(STYLES_DIR, file)));
      for (const directive of directives) {
        if (directive.includes("tailwindcss")) continue;
        const match = directive.match(/@import\s+["'](.*?)["'];/);
        if (match) {
          importedTargets.add(resolve(dirname(ENTRY_STYLESHEET_PATH), match[1]));
        }
      }

      const unimportedFiles = allStyleFiles
        .filter(f => !importedTargets.has(f))
        .map(f => relative(FRONTEND_DIR, f));

      assert.deepEqual(
        unimportedFiles,
        [],
        `Orphaned stylesheet files found in src/styles/ that are neither imported in entry manifest nor registered in PANEL_STYLESHEETS: ${unimportedFiles.join(", ")}`,
      );
      assert.equal(allStyleFiles.length, 60, "Expected exactly 60 modular stylesheets in src/styles/");
    });

    it("verifies that the resolved stylesheet graph contains exactly 61 unique files without cycles", () => {
      clearStylesheetCache();
      const files = getAppStylesheetGraphFiles();

      assert.equal(files.length, 61, "Graph must contain 61 files (entry manifest + 60 modular stylesheets, panel stylesheets in their cascade places)");
      assert.equal(new Set(files).size, 61, "Graph files must all be distinct");
      assert.ok(files[0].endsWith(".css") && files[0].includes("globals"), "Entry file must be globals entrypoint");
    });
  });

  describe("panel stylesheets (plan 21, H8)", () => {
    it("are left out of the entry manifest and imported, in order, only by their loader", () => {
      const globalFiles = resolveStylesheetGraph(ENTRY_STYLESHEET_PATH, { panels: false }).files;
      for (const { file } of PANEL_STYLESHEETS) {
        assert.ok(!globalFiles.includes(join(STYLES_DIR, file)), `${file} must load with its panel, not from globals.css`);
      }
      const expected = new Map();
      for (const { file, loadedBy } of PANEL_STYLESHEETS) expected.set(loadedBy, [...(expected.get(loadedBy) ?? []), file]);
      assert.deepEqual(Object.fromEntries(stylesheetImportsByModule()), Object.fromEntries(expected));
    });

    it("load only from modules that a panel loads on demand", () => {
      for (const { loadedBy } of new Map(PANEL_STYLESHEETS.map(entry => [entry.loadedBy, entry])).values()) {
        assert.ok(loadsOnDemand(loadedBy), `${loadedBy} is part of the first load, so its stylesheets belong in globals.css`);
      }
      assert.deepEqual(panelNames("components/saved-panel-styles.ts"), ["MyStationsPanel", "SavedCommutesPanel"]);
    });

    it("style only what their panels draw", () => {
      // Each selector names a class that only the loading panels' components draw, so nothing
      // shows it before the stylesheet arrives. Move a rule the shell needs to the *-shared.css file.
      assert.deepEqual(panelRulesDrawnElsewhere(), []);
    });

    it("cannot win a tie that a global rule after their place used to win", () => {
      // The browser adds panel stylesheets after all global ones. A rule that a later global
      // rule overrides at equal specificity belongs in the global *-shared.css file.
      assert.deepEqual(panelCascadeTies(), []);
    });
  });

  describe("cascade ordering and layer hierarchy", () => {
    it("enforces that Tailwind source configuration is the very first directive", () => {
      const directives = getImportDirectives(ENTRY_STYLESHEET_PATH);
      assert.equal(
        directives[0],
        '@import "tailwindcss" source("../");',
        "Tailwind source import must be the first directive in entry manifest",
      );
    });

    it("strictly validates the complete documented @import cascade manifest", () => {
      const directives = getImportDirectives(ENTRY_STYLESHEET_PATH);
      assert.deepEqual(
        directives,
        CANONICAL_IMPORT_MANIFEST,
        "Import manifest in entry file deviates from canonical cascade sequence",
      );
    });

    it("enforces that foundation styles precede all component, shell, and panel stylesheets", () => {
      const directives = getImportDirectives(ENTRY_STYLESHEET_PATH);

      const firstComponentIndex = directives.findIndex(d =>
        d.includes("/map/") ||
        d.includes("/shell/") ||
        d.includes("/station/") ||
        d.includes("/panels/"),
      );

      assert.ok(
        firstComponentIndex > 0,
        "Component stylesheets must exist in the import manifest",
      );
      assert.ok(
        firstComponentIndex > 5,
        "Initial foundation stylesheets (fonts, tokens, reset, themes, accessibility) must precede components",
      );
    });

    it("enforces that high-contrast overrides follow the base components they override", () => {
      const directives = getImportDirectives(ENTRY_STYLESHEET_PATH);

      const highContrastIndex = directives.findIndex(d => d.includes("high-contrast.css"));
      const shellIndex = directives.findIndex(d => d.includes("dashboard-shell.css"));
      const stationDetailIndex = directives.findIndex(d => d.includes("station-detail.css"));

      assert.ok(highContrastIndex > shellIndex, "high-contrast.css must follow dashboard-shell.css");
      assert.ok(highContrastIndex > stationDetailIndex, "high-contrast.css must follow station-detail.css");
    });
  });

  describe("keyframe hygiene and uniqueness", () => {
    it("enforces that no duplicate @keyframes names exist across the application stylesheet graph", () => {
      clearStylesheetCache();
      const graphCss = stripCssComments(readAppStylesheetGraph({ forceRefresh: true }));
      const keyframeNames = [...graphCss.matchAll(/@keyframes\s+([a-zA-Z0-9_-]+)/g)].map(m => m[1]);
      const counts = new Map();
      const duplicates = [];

      for (const name of keyframeNames) {
        const current = (counts.get(name) || 0) + 1;
        counts.set(name, current);
        if (current === 2) {
          duplicates.push(name);
        }
      }

      assert.deepEqual(
        duplicates,
        [],
        `Duplicate @keyframes names detected across the stylesheet graph: ${duplicates.join(", ")}`,
      );
      assert.equal(keyframeNames.length, 73, "Expected exactly 73 unique @keyframes definitions across graph");
    });
  });

  describe("technical debt migration ceilings", () => {
    it("enforces that graph-wide !important declarations do not exceed the migration ceiling", () => {
      clearStylesheetCache();
      const graphCss = readAppStylesheetGraph();
      const count = countImportantDeclarations(graphCss);

      assert.ok(
        count <= BASELINE_CEILINGS.GRAPH_IMPORTANT_DECLARATIONS,
        `Graph !important count (${count}) exceeded recorded ceiling (${BASELINE_CEILINGS.GRAPH_IMPORTANT_DECLARATIONS})`,
      );
      assert.equal(
        count,
        BASELINE_CEILINGS.GRAPH_IMPORTANT_DECLARATIONS,
        "Graph !important count should match baseline ceiling in S15F",
      );
    });

    it("enforces that graph-wide class-substring selectors do not exceed the migration ceiling", () => {
      clearStylesheetCache();
      const graphCss = readAppStylesheetGraph();
      const count = countClassSubstringSelectors(graphCss);

      assert.ok(
        count <= BASELINE_CEILINGS.GRAPH_CLASS_SUBSTRING_SELECTORS,
        `Graph class-substring selector count (${count}) exceeded recorded ceiling (${BASELINE_CEILINGS.GRAPH_CLASS_SUBSTRING_SELECTORS})`,
      );
      assert.equal(
        count,
        BASELINE_CEILINGS.GRAPH_CLASS_SUBSTRING_SELECTORS,
        "Graph class-substring selector count should match ceiling in S13A",
      );
    });

    it("enforces that total authored CSS !important declarations across all src/ files do not exceed ceiling", () => {
      const allCssFiles = findCssFilesInDirectory(SRC_DIR);
      let totalImportants = 0;

      for (const file of allCssFiles) {
        const content = readStylesheet(file);
        totalImportants += countImportantDeclarations(content);
      }

      assert.ok(
        totalImportants <= BASELINE_CEILINGS.GRAPH_IMPORTANT_DECLARATIONS,
        `Total authored CSS !important count (${totalImportants}) exceeded ceiling (${BASELINE_CEILINGS.GRAPH_IMPORTANT_DECLARATIONS})`,
      );
    });

    it("enforces that total authored CSS class-substring selectors across all src/ files do not exceed ceiling", () => {
      const allCssFiles = findCssFilesInDirectory(SRC_DIR);
      let totalClassSubstrings = 0;

      for (const file of allCssFiles) {
        const content = readStylesheet(file);
        totalClassSubstrings += countClassSubstringSelectors(content);
      }

      assert.ok(
        totalClassSubstrings <= BASELINE_CEILINGS.GRAPH_CLASS_SUBSTRING_SELECTORS,
        `Total authored CSS class-substring selector count (${totalClassSubstrings}) exceeded ceiling (${BASELINE_CEILINGS.GRAPH_CLASS_SUBSTRING_SELECTORS})`,
      );
    });

    it("enforces that resolved-graph raw colours, distinct sizes, and theme-only rules do not exceed H3 ceilings", () => {
      clearStylesheetCache();
      const ast = analyzeCssAst(readAppStylesheetGraph());
      const checks = [
        ["rawColorDecls", "raw colour declarations", CSS_GROWTH_CEILINGS.GRAPH_RAW_COLOR_DECLARATIONS],
        ["distinctFontSizes", "distinct font sizes", CSS_GROWTH_CEILINGS.GRAPH_DISTINCT_FONT_SIZES],
        ["distinctPaddings", "distinct paddings", CSS_GROWTH_CEILINGS.GRAPH_DISTINCT_PADDINGS],
        ["distinctBorderRadii", "distinct corner radii", CSS_GROWTH_CEILINGS.GRAPH_DISTINCT_BORDER_RADII],
        ["themeOnlyRules", "theme-only rules", CSS_GROWTH_CEILINGS.GRAPH_THEME_ONLY_RULES],
      ];

      for (const [metric, label, ceiling] of checks) {
        assert.ok(
          ast[metric] <= ceiling,
          `Graph ${label} (${ast[metric]}) exceeded H3 ceiling (${ceiling}); use a token or shared component instead, or inspect with \`npm --prefix frontend run metrics:css\``,
        );
      }
    });

    it("spells durations in ms and pill corners as 999px", () => {
      const css = stripCssComments(readAppStylesheetGraph());
      assert.match(css, /transition:[^;]*\d+ms/);
      assert.match(css, /border-radius:\s*999px/);
      const strays = css.match(/(?:transition|animation|--)[\w-]*\s*:[^;{}]*(?<![\w.#-])\d*\.?\d+s\b[^;{}]*|[^;{}]*\b9999px[^;{}]*/g) ?? [];
      assert.deepEqual(strays.map(stray => stray.trim()), []);
    });

    it("keeps every size on its approved scale (plan 21, H5b)", () => {
      const seen = {};
      const strays = [];
      for (const file of getAppStylesheetGraphFiles()) {
        postcss.parse(readStylesheet(file)).walkDecls(declaration => {
          if (insideAtRule(declaration, /keyframes|font-face/)) return;
          for (const [scale, { prop, allows, maps }] of Object.entries(SCALES)) {
            if (!prop.test(declaration.prop) || (!maps && file.includes("/styles/map/"))) continue;
            seen[scale] = (seen[scale] ?? 0) + 1;
            if (!allows(declaration)) strays.push(`${relative(FRONTEND_DIR, file)}: ${declaration.parent.selector} { ${declaration} }`);
          }
        });
      }
      for (const scale of Object.keys(SCALES)) assert.ok(seen[scale] > 100, `${scale} checked ${seen[scale] ?? 0} declarations`);
      assert.deepEqual(strays, []);
    });

    it("enforces that total authored CSS raw colours, distinct sizes, and theme-only rules across all src/ files do not exceed H3 ceilings", () => {
      const allCssFiles = findCssFilesInDirectory(SRC_DIR).sort();
      const combinedCss = allCssFiles.map(file => readStylesheet(file)).join("\n");
      const ast = analyzeCssAst(combinedCss);
      const checks = [
        ["rawColorDecls", "raw colour declarations", CSS_GROWTH_CEILINGS.AUTHORED_RAW_COLOR_DECLARATIONS],
        ["distinctFontSizes", "distinct font sizes", CSS_GROWTH_CEILINGS.AUTHORED_DISTINCT_FONT_SIZES],
        ["distinctPaddings", "distinct paddings", CSS_GROWTH_CEILINGS.AUTHORED_DISTINCT_PADDINGS],
        ["distinctBorderRadii", "distinct corner radii", CSS_GROWTH_CEILINGS.AUTHORED_DISTINCT_BORDER_RADII],
        ["themeOnlyRules", "theme-only rules", CSS_GROWTH_CEILINGS.AUTHORED_THEME_ONLY_RULES],
      ];

      for (const [metric, label, ceiling] of checks) {
        assert.ok(
          ast[metric] <= ceiling,
          `Total authored ${label} (${ast[metric]}) exceeded H3 ceiling (${ceiling}); use a token or shared component instead, or inspect with \`npm --prefix frontend run metrics:css\``,
        );
      }
    });
  });
});
