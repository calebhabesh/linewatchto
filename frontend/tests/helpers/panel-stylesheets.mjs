// Checks for stylesheets that load with their panel (plan 21, H8; see PANEL_STYLESHEETS).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import { PANEL_STYLESHEETS, resolveStylesheetGraph } from "../../scripts/stylesheet-graph.mjs";

export { PANEL_STYLESHEETS };

const SRC_DIR = fileURLToPath(new URL("../../src/", import.meta.url));
const STYLES_DIR = join(SRC_DIR, "styles");
const ENTRY_FILES = /\/app\/.*(page|layout|template|not-found|global-error|error)\.tsx$/;

let modules = null;

/** Source modules with their static and dynamic imports, and what each app entry reaches. */
export function sourceModules() {
  if (modules) return modules;
  const files = [];
  (function walk(dir) {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(tsx?|mjs)$/.test(name)) files.push(path);
    }
  })(SRC_DIR);
  const text = new Map(files.map((file) => [file, readFileSync(file, "utf8")]));
  const resolveImport = (from, spec) => {
    if (!spec.startsWith(".") && !spec.startsWith("@/")) return null;
    const base = spec.startsWith("@/") ? join(SRC_DIR, spec.slice(2)) : resolve(dirname(from), spec);
    for (const ext of ["", ".tsx", ".ts", "/index.tsx", "/index.ts"]) if (text.has(base + ext)) return base + ext;
    return null;
  };
  const staticImports = new Map();
  const dynamicImports = new Map();
  const cssImports = new Map();
  for (const [file, source] of text) {
    const found = [];
    const css = [];
    for (const match of source.matchAll(/(?:import|export)\s+(type\s+)?(?:[^'"]*?\s+from\s+)?["']([^"']+)["']/g)) {
      if (match[1]) continue;
      if (match[2].endsWith(".css")) css.push(resolve(dirname(file), match[2]));
      const target = resolveImport(file, match[2]);
      if (target) found.push(target);
    }
    staticImports.set(file, found);
    cssImports.set(file, css);
    dynamicImports.set(file, [...source.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)].map((m) => resolveImport(file, m[1])).filter(Boolean));
  }
  const reach = (roots) => {
    const seen = new Set();
    const stack = [...roots];
    while (stack.length) {
      const file = stack.pop();
      if (seen.has(file)) continue;
      seen.add(file);
      stack.push(...staticImports.get(file));
    }
    return seen;
  };
  const initial = reach(files.filter((file) => ENTRY_FILES.test(file)));
  const lazyRoots = [...new Set([...dynamicImports.values()].flat())];
  const rootsOf = new Map();
  for (const root of lazyRoots) {
    for (const file of reach([root])) {
      if (!initial.has(file)) rootsOf.set(file, new Set([...(rootsOf.get(file) ?? []), root]));
    }
  }
  modules = { files, text, cssImports, initial, rootsOf, reach };
  return modules;
}

export const classesOf = (selector) =>
  [...selector.replace(/\[[^\]]*\]/g, "").matchAll(/\.((?:\\.|[A-Za-z0-9_-])+)/g)].map((m) => m[1].replace(/\\/g, ""));

/**
 * Rules in panel stylesheets with a selector that names no class drawn only by that
 * panel's components: the shell or another panel could show it before the stylesheet loads.
 */
export function panelRulesDrawnElsewhere() {
  const { files, text, initial, rootsOf } = sourceModules();
  const problems = [];
  const drawnBy = new Map();
  const renderers = (cls) => {
    if (!drawnBy.has(cls)) {
      const token = new RegExp(`(?<![\\w.-])${cls.replace(/-/g, "\\-")}(?![\\w-])`);
      drawnBy.set(cls, files.filter((file) => token.test(text.get(file))));
    }
    return drawnBy.get(cls);
  };
  for (const { file, loadedBy } of PANEL_STYLESHEETS) {
    const loader = join(SRC_DIR, loadedBy);
    const panels = rootsOf.get(loader) ?? new Set();
    const onlyHere = (cls) => {
      const users = renderers(cls);
      return users.length > 0 && users.every((user) => !initial.has(user) && [...(rootsOf.get(user) ?? [])].every((root) => panels.has(root)));
    };
    postcss.parse(readFileSync(join(STYLES_DIR, file), "utf8")).walkRules((rule) => {
      if (rule.parent?.type === "atrule" && /keyframes/.test(rule.parent.name)) return;
      for (const selector of rule.selectors) {
        if (!classesOf(selector).some(onlyHere)) problems.push(`${file}:${rule.source.start.line} ${selector.trim()}`);
      }
    });
  }
  return problems;
}

// ---- ties: could two rules decide one property on one element by source order alone?

function splitTop(text, separator) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
    if (depth === 0 && separator.test(ch)) {
      parts.push(current);
      current = "";
    } else current += ch;
  }
  parts.push(current);
  return parts;
}

const compare = (x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2];

export function specificity(selector) {
  let [a, b, c] = [0, 0, 0];
  let rest = selector.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, "");
  rest = rest.replace(/:(not|is|has|matches)\(((?:[^()]|\([^()]*\))*)\)/g, (_, __, inner) => {
    const best = splitTop(inner, /,/).map(specificity).sort(compare).pop();
    a += best[0]; b += best[1]; c += best[2];
    return "";
  });
  rest = rest.replace(/\[[^\]]*\]/g, () => { b++; return ""; });
  rest = rest.replace(/::[a-z-]+(\([^)]*\))?/g, () => { c++; return ""; });
  rest = rest.replace(/:[a-z-]+(\([^)]*\))?/g, () => { b++; return ""; });
  a += (rest.match(/#[\w-]+/g) ?? []).length;
  b += (rest.match(/\.(?:\\.|[\w-])+/g) ?? []).length;
  c += (rest.match(/(^|[\s>+~])[a-z][a-z0-9-]*/gi) ?? []).length;
  return [a, b, c];
}

function subject(selector) {
  const parts = splitTop(selector.trim(), /[\s>+~]/).filter(Boolean);
  const last = parts.at(-1) ?? "";
  const base = last.replace(/:(not|is|has|where|matches)\((?:[^()]|\([^()]*\))*\)/g, "").replace(/::?[a-z-]+(\([^)]*\))?/g, "");
  return {
    classes: classesOf(base),
    attributes: [...last.matchAll(/\[([\w-]+)/g)].map((m) => m[1]),
    tag: base.match(/^[a-z][a-z0-9-]*/i)?.[0] ?? null,
    pseudoElement: last.match(/::[a-z-]+/)?.[0] ?? "",
  };
}

// State classes say nothing about which element a rule styles.
const STATE_CLASS = /^(selected|active|open|ttc|regional|cross|dark|high-contrast|linewatch-shell|motion-paused|expanded|collapsed|disabled|visible|hidden|is-[\w-]+|has-[\w-]+)$/;
const CONTEXT_CLASS = /^(dark|high-contrast|linewatch-shell|motion-paused|reduced-motion)$/;

function propertyGroup(property) {
  const p = property.replace(/^-(webkit|moz)-/, "");
  if (p.startsWith("--")) return p;
  if (/radius$/.test(p)) return "border-radius";
  if (p.startsWith("border")) return "border";
  if (["top", "left", "right", "bottom"].includes(p) || p.startsWith("inset")) return "inset";
  if (p === "line-height") return "font";
  if (["row-gap", "column-gap", "gap", "grid-gap"].includes(p)) return "gap";
  if (/^(align|justify|place)-/.test(p)) return "align";
  for (const group of ["padding", "margin", "background", "font", "grid", "flex", "transition", "animation", "overflow", "outline", "text-decoration", "mask", "list-style", "columns", "scroll-margin", "scroll-padding", "container"]) {
    if (p === group || p.startsWith(`${group}-`)) return group;
  }
  return p;
}

// `:is(.a, .b .c)` matches what either alternative matches; list each one.
function alternatives(selector) {
  const match = /:(is|where|matches)\(/.exec(selector);
  if (!match) return [selector];
  let depth = 0;
  let end = match.index + match[0].length;
  for (; end < selector.length; end++) {
    if (selector[end] === "(") depth++;
    if (selector[end] === ")" && depth-- === 0) break;
  }
  const inner = selector.slice(match.index + match[0].length, end);
  return splitTop(inner, /,/).flatMap((option) =>
    alternatives(`${selector.slice(0, match.index)}${option.trim()}${selector.slice(end + 1)}`));
}

export function describeRule(rule, file) {
  const declarations = [];
  rule.each((node) => { if (node.type === "decl") declarations.push({ group: propertyGroup(node.prop), important: Boolean(node.important) }); });
  return {
    where: `${file}:${rule.source.start.line}`,
    declarations,
    selectors: rule.selectors.flatMap((text) => {
      const weight = specificity(text);
      return alternatives(text).map((option) => ({ text: option.trim().replace(/\s+/g, " "), specificity: weight, subject: subject(option), classes: classesOf(option) }));
    }),
  };
}

/** Whether `later` could beat `earlier` on one element and property by source order alone. */
export function cascadeTie(earlier, later, attributeDrawn = () => true) {
  const shared = earlier.declarations.filter((d) => later.declarations.some((g) => g.group === d.group && g.important === d.important));
  if (!shared.length) return null;
  for (const a of earlier.selectors) {
    for (const b of later.selectors) {
      if (compare(a.specificity, b.specificity) !== 0 || a.subject.pseudoElement !== b.subject.pseudoElement) continue;
      if (a.subject.tag && b.subject.tag && a.subject.tag !== b.subject.tag) continue;
      const sameClass = a.subject.classes.some((c) => !STATE_CLASS.test(c) && b.subject.classes.includes(c));
      const anyElement = b.subject.classes.length === 0 && b.classes.every((c) => CONTEXT_CLASS.test(c)) && b.subject.attributes.every(attributeDrawn);
      if (sameClass || anyElement) return `${a.text} ~ ${b.text} (${[...new Set(shared.map((d) => d.group))].join(", ")})`;
    }
  }
  return null;
}

/**
 * A panel stylesheet loads after every global one, so it wins ties that the global rules
 * after its old place used to win. Lists any such pair: the panel rule belongs in the
 * global part (its *-shared.css) instead.
 */
export function panelCascadeTies() {
  const { text, reach, initial } = sourceModules();
  const graph = resolveStylesheetGraph();
  const position = new Map(graph.files.map((file, index) => [file, index]));
  const panelFiles = new Map(PANEL_STYLESHEETS.map((entry) => [join(STYLES_DIR, entry.file), entry]));
  const rules = [];
  for (const file of graph.files.slice(1)) {
    postcss.parse(readFileSync(file, "utf8")).walkRules((rule) => {
      if (rule.parent?.type === "atrule" && /keyframes/.test(rule.parent.name)) return;
      rules.push({ file, position: position.get(file), info: describeRule(rule, relative(STYLES_DIR, file)) });
    });
  }
  const ties = [];
  for (const [file, { loadedBy }] of panelFiles) {
    const loader = join(SRC_DIR, loadedBy);
    const drawn = [...reach([loader])].filter((module) => !initial.has(module)).map((module) => text.get(module)).join("\n");
    for (const panelRule of rules.filter((rule) => rule.file === file)) {
      for (const globalRule of rules) {
        if (panelFiles.has(globalRule.file) || globalRule.position < panelRule.position) continue;
        const tie = cascadeTie(panelRule.info, globalRule.info, (attribute) => drawn.includes(attribute));
        if (tie) ties.push(`${panelRule.info.where} ties ${globalRule.info.where}: ${tie}`);
      }
    }
  }
  return ties;
}

/** Stylesheet imports per module, as paths under src/styles. */
export function stylesheetImportsByModule() {
  const { cssImports } = sourceModules();
  const result = new Map();
  for (const [module, imports] of cssImports) {
    const styles = imports.filter((path) => path.startsWith(STYLES_DIR)).map((path) => relative(STYLES_DIR, path));
    if (styles.length) result.set(relative(SRC_DIR, module), styles);
  }
  return result;
}

/** Whether a module is reached from the app only through dynamic imports (a lazy panel). */
export function loadsOnDemand(modulePath) {
  const { initial, rootsOf } = sourceModules();
  const file = join(SRC_DIR, modulePath);
  return !initial.has(file) && (rootsOf.get(file)?.size ?? 0) > 0;
}

export const panelNames = (modulePath) =>
  [...(sourceModules().rootsOf.get(join(SRC_DIR, modulePath)) ?? [])].map((root) => basename(root).replace(/\.tsx?$/, "")).sort();
