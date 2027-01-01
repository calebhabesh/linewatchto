import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import { expandScriptArgs, laneCount, MAX_LANES, ONE_AT_A_TIME, phaseArguments, testLane } from "../scripts/lib/test-lanes.mjs";

test("an ordinary run has no lanes, and a wrong count is refused", () => {
  assert.equal(laneCount({}), 0);
  assert.equal(laneCount({ LINEWATCH_TEST_LANES: "4" }), 4);
  for (const bad of ["0", "9", "many"]) assert.throws(() => laneCount({ LINEWATCH_TEST_LANES: bad }), /must be 1 to 8/);
});

test("every lane of every slot has its own ports and build copy", () => {
  const lanes = [undefined, "1", "2", "3"].flatMap((slot) =>
    Array.from({ length: MAX_LANES }, (_, index) => testLane(index, { LINEWATCH_TEST_SLOT: slot })));
  const own = lanes.flatMap((lane) => [lane.LINEWATCH_STUB_PORT, lane.LINEWATCH_APP_PORT, lane.NEXT_DIST_DIR]);
  assert.equal(new Set(own).size, own.length);
  for (const shared of ["4174", "4175", "4271", "4281", ".next"]) assert.ok(!own.includes(shared));
});

// How Playwright reads --grep and --grep-invert.
const runs = (args, title) => {
  const after = (flag) => (args.includes(flag) ? new RegExp(args[args.indexOf(flag) + 1], "i") : null);
  return (after("--grep")?.test(title) ?? true) && !(after("--grep-invert")?.test(title) ?? false);
};
const titles = [
  "desktop-chrome dashboard.spec.ts opens a station",
  "desktop-chrome dashboard.spec.ts fades evenly @frame-timing",
  "mobile-chromium animation-budget.spec.ts still at rest",
  "desktop-chrome map-parity.spec.ts opens a station",
];

test("the two phases together run each test exactly once", () => {
  const { together, alone } = phaseArguments(["dashboard.spec.ts"]);
  assert.deepEqual(titles.map((title) => runs(together, title)), [true, false, false, false]);
  assert.deepEqual(titles.map((title) => runs(alone, title)), [false, true, true, true]);
});

test("a caller's own filters apply to both phases", () => {
  for (const args of [["-g", "station|fades"], ["--grep=station|fades"]]) {
    const { together, alone } = phaseArguments(args);
    assert.deepEqual(titles.map((title) => runs(together, title)), [true, false, false, false]);
    assert.deepEqual(titles.map((title) => runs(alone, title)), [false, true, false, true]);
  }
  const { together, alone } = phaseArguments(["--grep-invert", "station", "--workers=8"]);
  assert.deepEqual(titles.map((title) => runs(together, title)), [false, false, false, false]);
  assert.deepEqual(titles.map((title) => runs(alone, title)), [false, true, true, false]);
  assert.ok(![...together, ...alone].some((argument) => argument.includes("workers")));
});

test("the specs that run one at a time exist", () => {
  const specs = readdirSync(new URL("./smoke/", import.meta.url));
  for (const name of ONE_AT_A_TIME.split("(")[1].split(")")[0].split("|")) assert.ok(specs.includes(`${name}.spec.ts`), name);
});

test("every spec sets the stub's scenario, as another worker's test may have run before it", () => {
  const directory = new URL("./smoke/", import.meta.url);
  for (const spec of readdirSync(directory).filter((name) => name.endsWith(".spec.ts"))) {
    assert.match(readFileSync(new URL(spec, directory), "utf8"), /setStubMode\(|__test\/mode/, spec);
  }
});

test("expandScriptArgs resolves named Playwright scripts and preserves env and extra args", () => {
  const scripts = {
    "test:surface": "playwright test surface-buses.spec.ts --project=desktop-chrome",
    "test:browser-sweep": "LINEWATCH_BROWSER_SWEEP=1 playwright test --project=desktop-chrome",
    "test:fast": "node --test tests/*.test.mjs",
  };
  assert.deepEqual(
    expandScriptArgs(["--script", "test:surface", "--workers=2", "--shard=1/3"], scripts),
    { args: ["surface-buses.spec.ts", "--project=desktop-chrome", "--workers=2", "--shard=1/3"], env: {} },
  );
  assert.deepEqual(
    expandScriptArgs(["--script=test:browser-sweep", "--shard=1/6"], scripts),
    { args: ["--project=desktop-chrome", "--shard=1/6"], env: { LINEWATCH_BROWSER_SWEEP: "1" } },
  );
  assert.throws(() => expandScriptArgs(["--script", "test:fast"], scripts), /not a playwright test command/);
  assert.throws(() => expandScriptArgs(["--script", "missing"], scripts), /Unknown npm script/);
});
