import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const workflow = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
const scripts = JSON.parse(readFileSync(new URL("../../frontend/package.json", import.meta.url), "utf8")).scripts;

// The suites a pull request must pass. A suite dropped from ci.yml would otherwise go unnoticed.
const REQUIRED = [
  "test:smoke",
  "test:browser-compat",
  "test:map-fit",
  "test:map-interactions",
  "test:surface",
  "test:analytics",
  "test:drop-in-map",
  "test:offline",
];

test("CI runs every browser suite, and every shard of it, exactly once", () => {
  const job = workflow.slice(workflow.indexOf("\n  browser:\n"), workflow.indexOf("\n  frontend:\n"));
  const matrix = job.slice(job.indexOf("include:"), job.indexOf("\n    steps:"));
  const runs = new Map();
  for (const [, suite, shard, total] of matrix.matchAll(/(test:[\w-]+)(?: --shard=(\d+)\/(\d+))?/g)) {
    runs.set(suite, [...(runs.get(suite) ?? []), { shard: Number(shard ?? 1), total: Number(total ?? 1) }]);
  }

  assert.deepEqual([...runs.keys()].sort(), [...REQUIRED].sort());
  for (const [suite, shards] of runs) {
    assert.ok(scripts[suite], `${suite} is not a script in frontend/package.json`);
    const { total } = shards[0];
    assert.ok(shards.every((entry) => entry.total === total), `${suite} mixes shard counts`);
    assert.deepEqual(
      shards.map((entry) => entry.shard).sort((a, b) => a - b),
      Array.from({ length: total }, (_, index) => index + 1),
      `${suite} is missing a shard or repeats one`,
    );
  }
});

test("the required Frontend check fails unless every frontend job passed", () => {
  const gate = workflow.slice(workflow.indexOf("\n  frontend:\n"), workflow.indexOf("\n  publish:\n"));
  assert.match(gate, /needs: \[tested, frontend-checks, browser\]/);
  assert.match(gate, /if: \$\{\{ always\(\) && needs\.tested\.outputs\.skip != 'true' \}\}/);
  assert.match(gate, /\[\[ "\$CHECKS" == success \]\]/);
  assert.match(gate, /"\$BROWSER" == success \|\| \("\$BROWSER" == skipped && "\$NOT_AFFECTED" == true\)/);
});

test("the required Backend check fails unless its tests passed or were left out on purpose", () => {
  const gate = workflow.slice(workflow.indexOf("\n  backend:\n"), workflow.indexOf("\n  frontend-checks:\n"));
  assert.match(gate, /name: Backend\n/);
  assert.match(gate, /needs: \[tested, backend-tests\]/);
  assert.match(gate, /if: \$\{\{ always\(\) && needs\.tested\.outputs\.skip != 'true' \}\}/);
  assert.match(gate, /"\$TESTS" == success \|\| \("\$TESTS" == skipped && "\$NOT_AFFECTED" == true\)/);
});
