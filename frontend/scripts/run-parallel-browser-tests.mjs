#!/usr/bin/env node
// Run browser tests several at a time: npm --prefix frontend run test:parallel -- dashboard.spec.ts
// Builds once, then gives each worker its own API stub and app server. Takes `playwright test` arguments.
import { constants } from "node:fs";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_LANES, laneCount, phaseArguments, splitFilters, testLane } from "./lib/test-lanes.mjs";
import { testSlot } from "./lib/test-slot.mjs";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const lanes = laneCount({ LINEWATCH_TEST_LANES: splitFilters(args).workers ?? process.env.LINEWATCH_TEST_LANES ?? "4" });

// A dev session's shell exports settings that break a test build.
const env = { ...process.env, ...testSlot()?.env };
for (const name of ["NODE_ENV", "NEXT_PUBLIC_LINEWATCH_ENVIRONMENT_LABEL", "NEXT_PUBLIC_LINEWATCH_DEV_ACCOUNT_AUTO_LOGIN"]) delete env[name];
if (!testSlot()) for (const name of ["BACKEND_URL", "LINEWATCH_BACKEND_URL", "NEXT_PUBLIC_LINEWATCH_API_BASE_URL"]) delete env[name];

function run(command, commandArgs, extra = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, { cwd: rootDir, env: { ...env, ...extra }, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

const UNUSED_BY_THE_SERVER = new Set(["cache", "dev", "lanes", "standalone", "trace", "types", "diagnostics"]);

async function prepareLane(index, distDir) {
  const lane = path.join(rootDir, testLane(index).NEXT_DIST_DIR);
  await rm(lane, { recursive: true, force: true });
  await mkdir(lane, { recursive: true });
  const entries = (await readdir(distDir)).filter((name) => !UNUSED_BY_THE_SERVER.has(name));
  await Promise.all(entries.map((name) =>
    cp(path.join(distDir, name), path.join(lane, name), { recursive: true, mode: constants.COPYFILE_FICLONE })));
  // The /api rewrite's address is written into the build; the pages themselves read BACKEND_URL when they run.
  const manifestPath = path.join(lane, "routes-manifest.json");
  const { apiUrl } = JSON.parse(await readFile(path.join(distDir, ".linewatch-playwright-build-stamp"), "utf8"));
  const manifest = await readFile(manifestPath, "utf8");
  if (!manifest.includes(apiUrl)) throw new Error(`${manifestPath} does not name ${apiUrl}; tests would share a backend`);
  await writeFile(manifestPath, manifest.replaceAll(apiUrl, testLane(index).LINEWATCH_SMOKE_STUB_URL));
}

const started = Date.now();
if (await run("node", ["scripts/start-playwright-app.mjs", "--build-only"])) process.exit(1);
const distDir = path.join(rootDir, testSlot()?.env.NEXT_DIST_DIR ?? ".next");
await Promise.all(Array.from({ length: lanes }, (_, index) => prepareLane(index, distDir)));
console.log(`Build and ${lanes} lanes ready in ${((Date.now() - started) / 1000).toFixed(1)}s (up to ${MAX_LANES} with --workers)`);

const phases = phaseArguments(args);
const playwright = (phaseArgs, count) =>
  run("npx", ["playwright", "test", "--pass-with-no-tests", ...phaseArgs], { LINEWATCH_TEST_LANES: String(count) });
let together = await playwright(phases.together, lanes);
if (together) {
  // A test can lose to the load of its neighbours, so a failure only counts if it also fails alone.
  console.log("\nRerunning what failed, one at a time. A test that passes here failed only beside others:");
  together = await playwright([...phases.together, "--last-failed"], 1);
}
console.log("\nTests that need the machine to themselves, one at a time:");
const alone = await playwright(phases.alone, 1);
process.exitCode = together || alone;
