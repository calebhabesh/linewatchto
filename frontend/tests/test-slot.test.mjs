import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

import { testSlot } from "../scripts/lib/test-slot.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("runs keep the shared ports and folders without a slot", () => {
  assert.equal(testSlot({}), null);
});

test("each slot has its own ports, build folder and results folder", () => {
  const slots = ["1", "2", "3"].map((slot) => testSlot({ LINEWATCH_TEST_SLOT: slot }));
  const own = slots.flatMap(({ env, outputDir }) => [env.LINEWATCH_STUB_PORT, env.LINEWATCH_APP_PORT, env.NEXT_DIST_DIR, outputDir]);
  assert.equal(new Set(own).size, own.length);
  for (const shared of ["4174", "4175", ".next", "/tmp/linewatch-playwright-test-results"]) assert.ok(!own.includes(shared));
  // The build bakes in the API address, so it has to be the slot's own stub.
  for (const { env } of slots) assert.equal(env.NEXT_PUBLIC_LINEWATCH_API_BASE_URL, `http://127.0.0.1:${env.LINEWATCH_STUB_PORT}`);
});

test("an unknown slot is refused instead of sharing a folder", () => {
  assert.throws(() => testSlot({ LINEWATCH_TEST_SLOT: "4" }), /must be 1, 2, 3/);
});

test("tsconfig.json lists every slot's build folder, so a build does not edit it", () => {
  const { include } = JSON.parse(read("../tsconfig.json"));
  for (const slot of ["1", "2", "3"]) {
    const { NEXT_DIST_DIR } = testSlot({ LINEWATCH_TEST_SLOT: slot }).env;
    assert.ok(include.includes(`${NEXT_DIST_DIR}/types/**/*.ts`) && include.includes(`${NEXT_DIST_DIR}/dev/types/**/*.ts`));
  }
});

test("no browser spec names the shared stub's port itself", () => {
  const dir = new URL("./smoke/", import.meta.url);
  for (const spec of readdirSync(dir).filter((name) => name.endsWith(".spec.ts"))) {
    assert.doesNotMatch(readFileSync(new URL(spec, dir), "utf8"), /127\.0\.0\.1:4174/, spec);
  }
});
