// Budgets and pointer checks for the documents agents load: AGENTS.md guides
// and the domain invariants (docs/domain-invariants.md plus docs/domain/*.md).
// The budgets keep each read small; see "Keeping these files useful" in
// docs/domain-invariants.md before raising one.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const indexPath = join(repoRoot, "docs/domain-invariants.md");
const areaDir = join(repoRoot, "docs/domain");

const KB = 1024;
const INDEX_BUDGET = 5 * KB;
const AREA_BUDGET = 9 * KB;
const TOTAL_BUDGET = 45 * KB;
const LINE_BUDGET = 600;
const ROOT_GUIDE_LINES = 100;
const SCOPED_GUIDE_LINES = 80;

const skippedDirs = new Set(["node_modules", ".git", "target", "test-results", "playwright-report"]);

function walk(dir, visit) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (skippedDirs.has(entry.name) || entry.name.startsWith(".next")) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, visit);
    else visit(path);
  }
}

const read = (path) => readFileSync(path, "utf8");
const areaFiles = readdirSync(areaDir).filter((name) => name.endsWith(".md")).sort().map((name) => join(areaDir, name));
const domainDocs = [indexPath, ...areaFiles];
const rel = (path) => relative(repoRoot, path);

// GitHub's heading anchor: lowercase, punctuation dropped, spaces to hyphens.
const anchorOf = (heading) => heading.trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, "").replace(/ /g, "-");
const anchorsIn = (path) => new Set(read(path).split("\n").filter((line) => /^#{1,6} /.test(line)).map((line) => anchorOf(line.replace(/^#+ /, ""))));

describe("AGENTS.md guides", () => {
  it("stay within the line budgets the root guide sets", () => {
    const guides = [];
    walk(repoRoot, (path) => basename(path) === "AGENTS.md" && guides.push(path));
    assert.ok(guides.length > 1, "expected the root and scoped guides");
    for (const guide of guides) {
      const lines = read(guide).trimEnd().split("\n").length;
      const budget = dirname(guide) === repoRoot ? ROOT_GUIDE_LINES : SCOPED_GUIDE_LINES;
      assert.ok(lines < budget, `${rel(guide)} has ${lines} lines; keep it under ${budget}`);
    }
  });
});

describe("domain invariants", () => {
  it("keep the index, each area file, and the whole set within budget", () => {
    const indexBytes = statSync(indexPath).size;
    assert.ok(indexBytes <= INDEX_BUDGET, `${rel(indexPath)} is ${indexBytes} bytes; budget ${INDEX_BUDGET}`);
    let total = indexBytes;
    for (const file of areaFiles) {
      const bytes = statSync(file).size;
      total += bytes;
      assert.ok(bytes <= AREA_BUDGET, `${rel(file)} is ${bytes} bytes; budget ${AREA_BUDGET}. Prune it or split the area.`);
    }
    assert.ok(total <= TOTAL_BUDGET, `domain invariants total ${total} bytes; budget ${TOTAL_BUDGET}. Prune before adding.`);
  });

  it("keep one rule per bullet", () => {
    for (const file of domainDocs) {
      read(file).split("\n").forEach((line, index) => {
        const length = [...line].length;
        assert.ok(length <= LINE_BUDGET, `${rel(file)}:${index + 1} is ${length} characters; budget ${LINE_BUDGET}. Split the rule or move detail to code and tests.`);
      });
    }
  });

  it("list every area file in the index", () => {
    const index = read(indexPath);
    for (const file of areaFiles) {
      assert.ok(index.includes(`](domain/${basename(file)})`), `${rel(indexPath)} does not link ${rel(file)}`);
    }
  });

  it("name owning code and tests that exist", () => {
    const basenames = new Set();
    for (const root of ["backend/src", "frontend/src", "frontend/tests", "frontend/public", "scripts"]) {
      walk(join(repoRoot, root), (path) => {
        basenames.add(basename(path));
        basenames.add(basename(path, extname(path)));
      });
    }
    for (const file of areaFiles) {
      const lines = read(file).split("\n");
      for (const label of ["Code", "Tests"]) {
        assert.ok(lines.some((line) => line.startsWith(`${label}: `)), `${rel(file)} needs a "${label}:" line`);
      }
      for (const line of lines.filter((candidate) => /^(Code|Data|Tests|Inspect): /.test(candidate))) {
        const inspect = line.startsWith("Inspect: ");
        for (const [, name] of line.matchAll(/`([^`]+)`/g)) {
          if (name.startsWith("/")) continue; // an endpoint, not a file
          if (inspect && !name.includes("/")) continue; // health fields and tables; only script paths are checked
          const found = name.includes("/") ? existsSync(join(repoRoot, name)) : basenames.has(name);
          assert.ok(found, `${rel(file)} names \`${name}\`, which no longer exists; point it at the current owner`);
        }
      }
    }
  });

  it("link, and are linked, with paths and anchors that resolve", () => {
    const sources = [];
    walk(repoRoot, (path) => path.endsWith(".md") && sources.push(path));
    const checkLink = (source, target, anchor) => {
      const path = target ? resolve(dirname(source), target) : source;
      assert.ok(existsSync(path), `${rel(source)} links ${target}, which does not exist`);
      if (anchor && path.endsWith(".md")) assert.ok(anchorsIn(path).has(anchor), `${rel(source)} links ${target}#${anchor}, which has no such heading`);
    };
    for (const source of sources) {
      const ownDoc = domainDocs.includes(source);
      for (const [, target, anchor] of read(source).matchAll(/\]\(([^)#\s]*)(?:#([^)\s]+))?\)/g)) {
        if (/^[a-z]+:/.test(target)) continue;
        const intoDomain = /(?:^|\/)(?:domain-invariants|domain\/[\w-]+)\.md$/.test(target)
          && resolve(dirname(source), target).startsWith(join(repoRoot, "docs"));
        if (ownDoc || intoDomain) checkLink(source, target, anchor);
      }
    }
  });
});
