#!/usr/bin/env node
// Run browser tests several at a time: npm --prefix frontend run test:parallel -- dashboard.spec.ts
// Or run a named package.json Playwright suite: node scripts/run-parallel-browser-tests.mjs --script test:surface --workers=2
// Builds once, then gives each worker its own API stub and app server. Takes `playwright test` arguments.
import { constants, readFileSync } from "node:fs";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_LANES, expandScriptArgs, laneCount, phaseArguments, splitFilters, testLane } from "./lib/test-lanes.mjs";
import { testSlot } from "./lib/test-slot.mjs";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const scripts = JSON.parse(readFileSync(path.join(rootDir, "package.json"), "utf8")).scripts;
const expanded = expandScriptArgs(process.argv.slice(2), scripts);
const args = expanded.args;
const lanes = laneCount({ LINEWATCH_TEST_LANES: splitFilters(args).workers ?? process.env.LINEWATCH_TEST_LANES ?? "4" });

// A dev session's shell exports settings that break a test build.
const env = { ...process.env, ...expanded.env, ...testSlot()?.env };
for (const name of ["NODE_ENV", "NEXT_PUBLIC_LINEWATCH_ENVIRONMENT_LABEL", "NEXT_PUBLIC_LINEWATCH_DEV_ACCOUNT_AUTO_LOGIN"]) delete env[name];
if (!testSlot()) for (const name of ["BACKEND_URL", "LINEWATCH_BACKEND_URL", "NEXT_PUBLIC_LINEWATCH_API_BASE_URL"]) delete env[name];

function run(command, commandArgs, extra = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, { cwd: rootDir, env: { ...env, ...extra }, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

function hasMatchingTests(phaseArgs) {
  const probe = spawnSync("npx", ["playwright", "test", "--list", ...phaseArgs], {
    cwd: rootDir,
    env,
    encoding: "utf8",
  });
  const output = `${probe.stdout ?? ""}\n${probe.stderr ?? ""}`;
  return probe.status === 0 && !/Total:\s*0 tests|No tests found/i.test(output);
}

function suffixOutputDir(phaseArgs, suffix) {
  const out = [];
  for (let i = 0; i < phaseArgs.length; i += 1) {
    const arg = phaseArgs[i];
    if (arg === "--output" && i + 1 < phaseArgs.length) {
      out.push("--output", `${phaseArgs[i += 1]}${suffix}`);
    } else if (arg.startsWith("--output=")) {
      out.push(`${arg}${suffix}`);
    } else {
      out.push(arg);
    }
  }
  return out;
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

if (lanes === 1) {
  const singleArgs = splitFilters(args).rest;
  process.exitCode = await run("npx", ["playwright", "test", "--pass-with-no-tests", ...singleArgs], {
    LINEWATCH_PLAYWRIGHT_REUSE_BUILD: "true",
  });
} else {
  const distDir = path.join(rootDir, testSlot()?.env.NEXT_DIST_DIR ?? ".next");
  await Promise.all(Array.from({ length: lanes }, (_, index) => prepareLane(index, distDir)));
  console.log(`Build and ${lanes} lanes ready in ${((Date.now() - started) / 1000).toFixed(1)}s (up to ${MAX_LANES} with --workers)`);

  const phases = phaseArguments(args);
  const playwright = (phaseArgs, count) =>
    run("npx", ["playwright", "test", "--pass-with-no-tests", ...phaseArgs], { LINEWATCH_TEST_LANES: String(count) });
  let together = 0;
  if (hasMatchingTests(phases.together)) {
    together = await playwright(phases.together, lanes);
    if (together) {
      // A test can lose to the load of its neighbours, so a failure only counts if it also fails alone.
      console.log("\nRerunning what failed, one at a time. A test that passes here failed only beside others:");
      together = await playwright([...phases.together, "--last-failed"], 1);
    }
  }
  let alone = 0;
  if (hasMatchingTests(phases.alone)) {
    console.log("\nTests that need the machine to themselves, one at a time:");
    alone = await playwright(suffixOutputDir(phases.alone, "-alone"), 1);
  }
  process.exitCode = together || alone;
}
