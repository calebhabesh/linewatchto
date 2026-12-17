import assert from "node:assert/strict";
import { describe, it } from "node:test";
import postcss from "postcss";
import { compile } from "tailwindcss";
import { readStylesheet } from "./helpers/stylesheet-graph.mjs";

const TOKENS_PATH = new URL("../src/styles/foundation/tokens.css", import.meta.url);
const THEMES_PATH = new URL("../src/styles/foundation/themes.css", import.meta.url);

const STATUS_TONES = ["closure", "delay", "planned", "speed-zone"];
const STATUS_ROLES = ["", "-ink", "-soft", "-border"];
const REQUIRED_STATUS_TOKENS = STATUS_TONES.flatMap(tone =>
  STATUS_ROLES.map(role => `--status-${tone}${role}`),
);

function collectRuleCustomProps(cssText, selector) {
  const root = postcss.parse(cssText);
  const props = new Map();
  root.walkRules(rule => {
    if (rule.selector.trim() !== selector) return;
    rule.each(node => {
      if (node.type === "decl" && node.prop.startsWith("--")) {
        props.set(node.prop, node.value.trim());
      }
    });
  });
  return props;
}

describe("Semantic status tokens & Tailwind @theme wiring (plan 21, H5a)", () => {
  const tokensCss = readStylesheet(TOKENS_PATH);
  const themesCss = readStylesheet(THEMES_PATH);

  it("defines all four semantic status tones (base, ink, soft, border) on :root and in light, dark, and high-contrast themes", () => {
    const scopes = [
      { label: ":root (tokens.css)", props: collectRuleCustomProps(tokensCss, ":root") },
      { label: ".linewatch-shell (light)", props: collectRuleCustomProps(themesCss, ".linewatch-shell") },
      { label: ".linewatch-shell.dark (dark)", props: collectRuleCustomProps(themesCss, ".linewatch-shell.dark") },
      { label: ".linewatch-shell.high-contrast (high contrast)", props: collectRuleCustomProps(themesCss, ".linewatch-shell.high-contrast") },
    ];

    for (const { label, props } of scopes) {
      for (const token of REQUIRED_STATUS_TOKENS) {
        assert.ok(
          props.has(token) && props.get(token).length > 0,
          `Missing ${token} in ${label}`,
        );
      }
    }

    // Light ink tokens remain distinct from dark ink tokens so components need no .dark override.
    const light = scopes[1].props;
    const dark = scopes[2].props;
    for (const tone of STATUS_TONES) {
      assert.notEqual(
        light.get(`--status-${tone}-ink`),
        dark.get(`--status-${tone}-ink`),
        `--status-${tone}-ink should adapt between light and dark themes`,
      );
    }
  });

  it("exposes shared theme and status tokens through Tailwind v4 @theme inline without breaking dynamic theme scoping", async () => {
    const compiled = await compile(`@tailwind utilities;\n${tokensCss}`);
    const built = compiled.build([
      "bg-panel",
      "text-muted",
      "border-border",
      "text-status-closure-ink",
      "bg-status-closure-soft",
      "border-status-closure-border",
      "text-status-delay-ink",
      "bg-status-delay-soft",
      "border-status-delay-border",
      "text-status-planned-ink",
      "bg-status-planned-soft",
      "border-status-planned-border",
      "text-status-speed-zone-ink",
      "bg-status-speed-zone-soft",
      "border-status-speed-zone-border",
    ]);

    assert.match(built, /\.bg-panel\s*\{\s*background-color:\s*var\(--panel\);/);
    assert.match(built, /\.text-muted\s*\{\s*color:\s*var\(--muted\);/);
    assert.match(built, /\.border-border\s*\{\s*border-color:\s*var\(--border\);/);

    for (const tone of STATUS_TONES) {
      assert.match(built, new RegExp(`\\.text-status-${tone}-ink\\s*\\{\\s*color:\\s*var\\(--status-${tone}-ink\\);`));
      assert.match(built, new RegExp(`\\.bg-status-${tone}-soft\\s*\\{\\s*background-color:\\s*var\\(--status-${tone}-soft\\);`));
      assert.match(built, new RegExp(`\\.border-status-${tone}-border\\s*\\{\\s*border-color:\\s*var\\(--status-${tone}-border\\);`));
    }
  });

  it("leaves regional route identity colour tokens unchanged in tokens.css", () => {
    const rootProps = collectRuleCustomProps(tokensCss, ":root");
    assert.equal(rootProps.get("--line-up"), "#4084cd");
    assert.equal(rootProps.get("--line-br"), "#155ba0");
    assert.equal(rootProps.get("--line-ki"), "#138336");
    assert.equal(rootProps.get("--line-le"), "#ee2722");
    assert.equal(rootProps.get("--line-lw"), "#8b0a31");
    assert.equal(rootProps.get("--line-mi"), "#f47216");
    assert.equal(rootProps.get("--line-rh"), "#27adea");
    assert.equal(rootProps.get("--line-st"), "#774111");
  });
});
