import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";

const DEFAULT_ENTRY_URL = new URL("../src/app/globals.css", import.meta.url);
const STYLES_URL = new URL("../src/styles/", import.meta.url);

/**
 * Stylesheets that load with their panel instead of from globals.css (plan 21, H8), so the
 * first download leaves out what only those panels draw. `loadedBy` (under src/) imports
 * them, in this order. The browser adds a panel's stylesheet after every global one, so
 * its rules must not tie with a global rule that used to follow them; `before` is the
 * globals.css entry each one sat in front of, and the app graph lists it there.
 * tests/css-architecture-guardrails.test.mjs checks all of this.
 */
export const PANEL_STYLESHEETS = [
  { file: "account/my-stations.css", before: "account/my-stations-shared.css", loadedBy: "components/saved-panel-styles.ts" },
  { file: "account/saved-commutes.css", before: "account/saved-commutes-shared.css", loadedBy: "components/saved-panel-styles.ts" },
  { file: "account/commute-alerts.css", before: "account/commute-alerts-shared.css", loadedBy: "components/saved-panel-styles.ts" },
  { file: "account/saved-commute-rules.css", before: "account/saved-commute-rules-shared.css", loadedBy: "components/saved-panel-styles.ts" },
  { file: "panels/accessibility-outages.css", before: "panels/surface-notices.css", loadedBy: "components/AccessibilityOutagesPanel.tsx" },
  { file: "panels/reliability.css", before: "panels/reliability-shared.css", loadedBy: "components/ReliabilityPanel.tsx" },
  { file: "panels/feedback.css", before: "panels/info-modals.css", loadedBy: "components/FeedbackPanel.tsx" },
  { file: "station/station-picker-popover.css", before: "station/station-picker-popover-shared.css", loadedBy: "components/saved-panel-styles.ts" },
];

function panelStylesheetsByAnchor() {
  const byAnchor = new Map();
  for (const { file, before } of PANEL_STYLESHEETS) {
    const anchor = fileURLToPath(new URL(before, STYLES_URL));
    byAnchor.set(anchor, [...(byAnchor.get(anchor) ?? []), fileURLToPath(new URL(file, STYLES_URL))]);
  }
  return byAnchor;
}

const COLOR_BEARING_PROPERTIES = new Set([
  "color",
  "background",
  "background-color",
  "background-image",
  "border",
  "border-color",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "border-block",
  "border-block-start",
  "border-block-end",
  "border-block-color",
  "border-block-start-color",
  "border-block-end-color",
  "border-inline",
  "border-inline-start",
  "border-inline-end",
  "border-inline-color",
  "border-inline-start-color",
  "border-inline-end-color",
  "border-image",
  "outline",
  "outline-color",
  "box-shadow",
  "text-shadow",
  "filter",
  "fill",
  "stroke",
  "text-decoration",
  "text-decoration-color",
  "text-emphasis",
  "text-emphasis-color",
  "caret-color",
  "accent-color",
  "scrollbar-color",
  "column-rule",
  "column-rule-color",
  "stop-color",
  "flood-color",
  "lighting-color",
  "mask",
  "mask-image",
  "-webkit-mask",
  "-webkit-mask-image",
  "-webkit-text-fill-color",
  "-webkit-text-stroke",
  "-webkit-text-stroke-color",
]);

const THEME_PAINT_PROPERTIES = new Set([
  "color",
  "background",
  "background-color",
  "background-image",
  "border",
  "border-color",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "border-block",
  "border-block-start",
  "border-block-end",
  "border-block-color",
  "border-block-start-color",
  "border-block-end-color",
  "border-inline",
  "border-inline-start",
  "border-inline-end",
  "border-inline-color",
  "border-inline-start-color",
  "border-inline-end-color",
  "border-image",
  "outline",
  "outline-color",
  "box-shadow",
  "text-shadow",
  "filter",
  "backdrop-filter",
  "-webkit-backdrop-filter",
  "fill",
  "stroke",
  "opacity",
  "mix-blend-mode",
  "color-scheme",
  "caret-color",
  "accent-color",
  "text-decoration-color",
  "text-emphasis-color",
  "column-rule-color",
  "scrollbar-color",
  "-webkit-text-fill-color",
  "-webkit-text-stroke-color",
]);

// Standard CSS Color 4 named colours (excluding transparent and currentColor).
const CSS_NAMED_COLORS = new Set([
  "aliceblue", "antiquewhite", "aqua", "aquamarine", "azure", "beige", "bisque", "black",
  "blanchedalmond", "blue", "blueviolet", "brown", "burlywood", "cadetblue", "chartreuse",
  "chocolate", "coral", "cornflowerblue", "cornsilk", "crimson", "cyan", "darkblue",
  "darkcyan", "darkgoldenrod", "darkgray", "darkgreen", "darkgrey", "darkkhaki",
  "darkmagenta", "darkolivegreen", "darkorange", "darkorchid", "darkred", "darksalmon",
  "darkseagreen", "darkslateblue", "darkslategray", "darkslategrey", "darkturquoise",
  "darkviolet", "deeppink", "deepskyblue", "dimgray", "dimgrey", "dodgerblue", "firebrick",
  "floralwhite", "forestgreen", "fuchsia", "gainsboro", "ghostwhite", "gold", "goldenrod",
  "gray", "green", "greenyellow", "grey", "honeydew", "hotpink", "indianred", "indigo",
  "ivory", "khaki", "lavender", "lavenderblush", "lawngreen", "lemonchiffon", "lightblue",
  "lightcoral", "lightcyan", "lightgoldenrodyellow", "lightgray", "lightgreen", "lightgrey",
  "lightpink", "lightsalmon", "lightseagreen", "lightskyblue", "lightslategray",
  "lightslategrey", "lightsteelblue", "lightyellow", "lime", "limegreen", "linen", "magenta",
  "maroon", "mediumaquamarine", "mediumblue", "mediumorchid", "mediumpurple",
  "mediumseagreen", "mediumslateblue", "mediumspringgreen", "mediumturquoise",
  "mediumvioletred", "midnightblue", "mintcream", "mistyrose", "moccasin", "navajowhite",
  "navy", "oldlace", "olive", "olivedrab", "orange", "orangered", "orchid", "palegoldenrod",
  "palegreen", "paleturquoise", "palevioletred", "papayawhip", "peachpuff", "peru", "pink",
  "plum", "powderblue", "purple", "rebeccapurple", "red", "rosybrown", "royalblue",
  "saddlebrown", "salmon", "sandybrown", "seagreen", "seashell", "sienna", "silver",
  "skyblue", "slateblue", "slategray", "slategrey", "snow", "springgreen", "steelblue",
  "tan", "teal", "thistle", "tomato", "turquoise", "violet", "wheat", "white",
  "whitesmoke", "yellow", "yellowgreen",
]);

const HEX_COLOR_PATTERN = /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-fA-F_-])/;
const COLOR_FUNCTION_START_PATTERN = /(?<![a-z0-9_-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\s*\(/gi;
const THEME_SELECTOR_PATTERN = /\.(?:dark|high-contrast)(?![a-zA-Z0-9_-])/;

function isInsideKeyframes(node) {
  let parent = node.parent;
  while (parent) {
    if (parent.type === "atrule" && /^-?(?:webkit-|moz-|o-)?keyframes$/i.test(parent.name)) {
      return true;
    }
    parent = parent.parent;
  }
  return false;
}

function stripCssFunctionsAndStrings(value) {
  let out = "";
  let i = 0;
  while (i < value.length) {
    const ch = value[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < value.length && value[i] !== quote) {
        if (value[i] === "\\") i++;
        i++;
      }
      if (i < value.length) i++;
      out += " ";
      continue;
    }
    const prev = i > 0 ? value[i - 1] : "";
    const isWordBoundary = !/[a-zA-Z0-9_-]/.test(prev);
    const lower4 = value.slice(i, i + 4).toLowerCase();
    if (isWordBoundary && (lower4 === "var(" || lower4 === "url(")) {
      const placeholder = lower4 === "var(" ? "VAR" : "URL";
      let depth = 1;
      i += 4;
      while (i < value.length && depth > 0) {
        if (value[i] === '"' || value[i] === "'") {
          const quote = value[i++];
          while (i < value.length && value[i] !== quote) {
            if (value[i] === "\\") i++;
            i++;
          }
          if (i < value.length) i++;
          continue;
        }
        if (value[i] === "(") depth++;
        else if (value[i] === ")") depth--;
        i++;
      }
      out += placeholder;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function extractColorFunctionArgs(value) {
  const argsList = [];
  COLOR_FUNCTION_START_PATTERN.lastIndex = 0;
  let match;
  while ((match = COLOR_FUNCTION_START_PATTERN.exec(value)) !== null) {
    const openIndex = match.index + match[0].length - 1;
    let depth = 1;
    let cursor = openIndex + 1;
    while (cursor < value.length && depth > 0) {
      if (value[cursor] === "(") depth++;
      else if (value[cursor] === ")") depth--;
      cursor++;
    }
    argsList.push(value.slice(openIndex + 1, depth === 0 ? cursor - 1 : cursor).trim());
  }
  return argsList;
}

function isTokenBackedColorArgs(args) {
  return (
    /^VAR(?:\s+VAR){0,2}(?:\s*[,/]\s*[^,]+)?$/i.test(args) ||
    /^VAR\s*,\s*VAR\s*,\s*VAR(?:\s*,\s*[^,]+)?$/i.test(args) ||
    /^from\s+VAR\b/i.test(args)
  );
}

/**
 * Returns true when a CSS declaration uses a raw colour value (hex, functional colour,
 * or named colour) rather than CSS custom properties/tokens. Custom property definitions
 * (`--*`), `var(...)` fallbacks, and token-backed channel expressions like
 * `rgb(var(--accent-rgb) / 30%)` are excluded.
 */
export function declarationHasRawColor(prop, value) {
  const normalizedProp = prop.toLowerCase();
  if (normalizedProp.startsWith("--")) return false;
  const cleaned = stripCssFunctionsAndStrings(value);
  if (HEX_COLOR_PATTERN.test(cleaned)) return true;

  for (const args of extractColorFunctionArgs(cleaned)) {
    if (!isTokenBackedColorArgs(args)) return true;
  }

  if (COLOR_BEARING_PROPERTIES.has(normalizedProp)) {
    const words = cleaned.toLowerCase().match(/(?<![a-z0-9_-])[a-z]+(?![a-z0-9_(-])/g);
    if (words && words.some(word => CSS_NAMED_COLORS.has(word))) {
      return true;
    }
  }

  return false;
}

function isPureTokenValue(value) {
  if (!/(?<![a-z0-9_-])var\s*\(/i.test(value)) return false;
  const stripped = stripCssFunctionsAndStrings(value);
  const numbers = stripped.match(/(?:\d*\.\d+|\d+)(?:[a-z%]+)?/gi);
  if (!numbers) return true;
  return numbers.every(token => /^0+(?:\.0+)?(?:[a-z%]+)?$/i.test(token));
}

/**
 * Returns true when a PostCSS Rule targets `.dark` or `.high-contrast` and every
 * direct declaration is a paint property or custom property (excluding @keyframes).
 */
export function isThemeOnlyRule(rule) {
  if (isInsideKeyframes(rule)) return false;
  if (!THEME_SELECTOR_PATTERN.test(rule.selector)) return false;

  let declCount = 0;
  let hasNestedChild = false;
  let allPaintOrVar = true;

  rule.each(child => {
    if (child.type === "decl") {
      declCount++;
      const prop = child.prop.toLowerCase();
      if (!prop.startsWith("--") && !THEME_PAINT_PROPERTIES.has(prop)) {
        allPaintOrVar = false;
      }
    } else if (child.type === "rule" || child.type === "atrule") {
      hasNestedChild = true;
    }
  });

  return declCount > 0 && !hasNestedChild && allPaintOrVar;
}

/**
 * Normalizes a path or file:// URL to an absolute filesystem path.
 */
export function toAbsolutePath(pathOrUrl) {
  if (pathOrUrl instanceof URL) {
    return fileURLToPath(pathOrUrl);
  }
  if (typeof pathOrUrl === "string") {
    if (pathOrUrl.startsWith("file://")) {
      return fileURLToPath(new URL(pathOrUrl));
    }
    return resolve(pathOrUrl);
  }
  throw new TypeError(`Expected string or URL, received ${typeof pathOrUrl}`);
}

/**
 * Counts newline occurrences to determine physical lines in a string.
 */
export function countLines(content) {
  if (!content) return 0;
  let count = 0;
  for (let i = 0; i < content.length; i++) {
    if (content.charCodeAt(i) === 10) count++;
  }
  if (!content.endsWith("\n")) count++;
  return count;
}

/**
 * Strips all block comments (/* ... *\/) from a CSS string.
 */
export function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/**
 * Reads an individual stylesheet directly without following its @import statements.
 */
export function readStylesheet(pathOrUrl) {
  const absolutePath = toAbsolutePath(pathOrUrl);
  if (!existsSync(absolutePath) || !statSync(absolutePath).isFile()) {
    throw new Error(`Stylesheet not found: "${absolutePath}"`);
  }
  return readFileSync(absolutePath, "utf8");
}

/**
 * Extracts all non-comment @import directive strings from a stylesheet.
 */
export function getImportDirectives(pathOrUrl = DEFAULT_ENTRY_URL) {
  const content = readStylesheet(pathOrUrl);
  const lines = content.split("\n").map(l => l.trim()).filter(Boolean);
  const directives = [];
  for (const line of lines) {
    if (line.startsWith("@import ")) {
      directives.push(line);
    }
  }
  return directives;
}

/**
 * Strips comments when matching @import statements and recursively resolves
 * relative stylesheet imports in declared manifest order.
 *
 * Accounts for:
 * - Local imports: inlined in manifest sequence
 * - Cycles: detected and rejected with an explicit error
 * - Missing paths: explicit relative imports throw if not found on disk
 * - Repeated imports: recorded and deduplicated to prevent duplicate cascades
 * - Vendor/Tailwind imports: distinguished from authored rules and preserved in place
 */
export function buildStylesheetGraph(
  entryAbsolutePath,
  visitedBranch = new Set(),
  collectedFiles = [],
  graphState = {
    allVisited: new Set(),
    vendorImports: [],
    repeatedImports: [],
    dedupeRepeated: true,
  },
) {
  if (visitedBranch.has(entryAbsolutePath)) {
    throw new Error(
      `Circular stylesheet import detected: "${entryAbsolutePath}" is already in the import chain: ${Array.from(visitedBranch).join(" -> ")}`,
    );
  }

  if (!existsSync(entryAbsolutePath) || !statSync(entryAbsolutePath).isFile()) {
    throw new Error(`Stylesheet not found: "${entryAbsolutePath}"`);
  }

  visitedBranch.add(entryAbsolutePath);
  if (!collectedFiles.includes(entryAbsolutePath)) {
    collectedFiles.push(entryAbsolutePath);
  }
  if (graphState.allVisited) {
    graphState.allVisited.add(entryAbsolutePath);
  }

  const content = readFileSync(entryAbsolutePath, "utf8");
  const fileDir = dirname(entryAbsolutePath);

  // Regex matches comments or @import declarations:
  // - /* ... */ -> preserved as is
  // - @import url("...") or @import "..." -> resolved if local relative file
  const tokenRegex = /\/\*[\s\S]*?\*\/|@import\s+(?:url\(\s*(?:(["\x27])(.*?)\1|([^)"\x27\s]+))\s*\)|(["\x27])(.*?)\4)([^;]*);/g;

  const resolved = content.replace(tokenRegex, (match, q1, url1, url2, q2, url3) => {
    // Preserve comments
    if (match.startsWith("/*")) {
      return match;
    }

    const importTarget = url1 || url2 || url3;
    if (!importTarget) {
      return match;
    }

    // Determine whether this is a local relative import or an external/framework package
    const isExplicitRelative = importTarget.startsWith(".") || importTarget.startsWith("/");
    const candidatePath = resolve(fileDir, importTarget);

    if (existsSync(candidatePath) && statSync(candidatePath).isFile()) {
      // 1. Check for cycles in the current branch first
      if (visitedBranch.has(candidatePath)) {
        throw new Error(
          `Circular stylesheet import detected: "${candidatePath}" is already in the import chain: ${Array.from(visitedBranch).join(" -> ")}`,
        );
      }

      // 2. Check for repeated/diamond imports across previously resolved branches
      if (graphState.allVisited && graphState.allVisited.has(candidatePath)) {
        if (graphState.repeatedImports) {
          graphState.repeatedImports.push({
            referrer: entryAbsolutePath,
            target: importTarget,
            path: candidatePath,
          });
        }
        if (graphState.dedupeRepeated) {
          return `/* @import "${importTarget}" (already included) */\n`;
        }
      }

      let panels = "";
      for (const panelPath of graphState.panelsBefore?.get(candidatePath) ?? []) {
        const panel = buildStylesheetGraph(panelPath, new Set(visitedBranch), collectedFiles, graphState);
        panels += panel.endsWith("\n") ? panel : `${panel}\n`;
      }
      const inlined = buildStylesheetGraph(candidatePath, new Set(visitedBranch), collectedFiles, graphState);
      return panels + (inlined.endsWith("\n") ? inlined : `${inlined}\n`);
    }

    if (isExplicitRelative) {
      throw new Error(`Stylesheet import not found: "${importTarget}" referenced from "${entryAbsolutePath}"`);
    }

    // Keep external imports (e.g. @import "tailwindcss" source("../");) in place and record
    if (graphState.vendorImports) {
      graphState.vendorImports.push(match.trim());
    }
    return match;
  });

  return resolved;
}

/**
 * Resolves the complete stylesheet graph starting from an entrypoint, returning
 * both concatenated content and graph metadata. The app's entry also lists the panel
 * stylesheets in their cascade places, unless `options.panels` is false.
 */
export function resolveStylesheetGraph(entryPathOrUrl = DEFAULT_ENTRY_URL, options = {}) {
  const entryAbsolutePath = toAbsolutePath(entryPathOrUrl);
  const collectedFiles = [];
  const isAppEntry = entryAbsolutePath === fileURLToPath(DEFAULT_ENTRY_URL);
  const graphState = {
    allVisited: new Set(),
    vendorImports: [],
    repeatedImports: [],
    dedupeRepeated: options.dedupeRepeated !== false,
    panelsBefore: isAppEntry && options.panels !== false ? panelStylesheetsByAnchor() : null,
  };

  const content = buildStylesheetGraph(
    entryAbsolutePath,
    new Set(),
    collectedFiles,
    graphState,
  );

  const entryContent = readStylesheet(entryAbsolutePath);
  const entryDirectives = getImportDirectives(entryAbsolutePath);

  return {
    entry: entryAbsolutePath,
    files: collectedFiles,
    content,
    vendorImports: graphState.vendorImports,
    repeatedImports: graphState.repeatedImports,
    entryDirectives,
    entryContent,
  };
}

/**
 * Uses PostCSS AST to analyze the structural metrics of authored CSS rules.
 */
export function analyzeCssAst(cssContent) {
  const root = postcss.parse(cssContent);

  let rules = 0;
  let decls = 0;
  let importants = 0;
  let media = 0;
  let keyframes = 0;
  let classSubstrings = 0;
  let totalSelectors = 0;
  let rawColorDecls = 0;
  let themeOnlyRules = 0;
  const classTokens = new Set();
  const distinctFontSizes = new Set();
  const distinctPaddings = new Set();
  const distinctBorderRadii = new Set();
  const keyframeNames = {};
  const vendorAtRules = [];

  root.walk(node => {
    if (node.type === "rule") {
      rules++;
      const selectorParts = node.selector.split(",");
      totalSelectors += selectorParts.length;
      for (const part of selectorParts) {
        if (/\[class[*^$|~]?=/.test(part)) {
          classSubstrings++;
        }
      }
      const matches = node.selector.match(/\.[a-zA-Z0-9_\-\\\/]+/g);
      if (matches) {
        for (const m of matches) {
          classTokens.add(m.slice(1).replace(/\\/g, ""));
        }
      }
      if (isThemeOnlyRule(node)) {
        themeOnlyRules++;
      }
    } else if (node.type === "decl") {
      decls++;
      if (node.important) {
        importants++;
      }
      if (!isInsideKeyframes(node)) {
        const prop = node.prop.toLowerCase();
        if (declarationHasRawColor(prop, node.value)) {
          rawColorDecls++;
        }
        if (prop === "font-size" || prop === "padding" || prop === "border-radius") {
          const normalizedValue = node.value.trim().replace(/\s+/g, " ");
          if (normalizedValue && !isPureTokenValue(normalizedValue)) {
            if (prop === "font-size") {
              distinctFontSizes.add(normalizedValue);
            } else if (prop === "padding") {
              distinctPaddings.add(normalizedValue);
            } else {
              distinctBorderRadii.add(normalizedValue);
            }
          }
        }
      }
    } else if (node.type === "atrule") {
      if (node.name === "media") {
        media++;
      } else if (node.name === "keyframes") {
        keyframes++;
        keyframeNames[node.params] = (keyframeNames[node.params] || 0) + 1;
      } else if (node.name === "import") {
        if (!node.params.startsWith(".") && !node.params.includes(".css")) {
          vendorAtRules.push(`@${node.name} ${node.params}`);
        }
      }
    }
  });

  const duplicateKeyframes = Object.entries(keyframeNames)
    .filter(([, count]) => count > 1)
    .map(([name, count]) => ({ name, count }));

  return {
    rules,
    decls,
    importants,
    media,
    keyframes,
    classSubstrings,
    totalSelectors,
    classTokensCount: classTokens.size,
    rawColorDecls,
    distinctFontSizes: distinctFontSizes.size,
    distinctPaddings: distinctPaddings.size,
    distinctBorderRadii: distinctBorderRadii.size,
    themeOnlyRules,
    duplicateKeyframes,
    vendorAtRules,
  };
}

/**
 * Counts !important declarations outside of comments using AST analysis.
 */
export function countImportantDeclarations(css) {
  try {
    return analyzeCssAst(css).importants;
  } catch {
    const stripped = stripCssComments(css);
    const matches = stripped.match(/!\s*important\b/gi);
    return matches ? matches.length : 0;
  }
}

/**
 * Counts [class*="..."] and other class substring/prefix/suffix selectors using AST analysis.
 */
export function countClassSubstringSelectors(css) {
  try {
    return analyzeCssAst(css).classSubstrings;
  } catch {
    const stripped = stripCssComments(css);
    const matches = stripped.match(/\[class[*^$|~]?=[^\]]*\]/g);
    return matches ? matches.length : 0;
  }
}
