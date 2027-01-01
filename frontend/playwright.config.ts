import { defineConfig, devices } from "@playwright/test";
import { laneCount, testLane } from "./scripts/lib/test-lanes.mjs";
import { testSlot } from "./scripts/lib/test-slot.mjs";

// LINEWATCH_TEST_SLOT=1, 2 or 3 gives a run its own ports, build folder and results folder, so
// sessions can test side by side in one checkout (docs/testing.md, "Parallel sessions").
const slot = testSlot();
if (slot) Object.assign(process.env, slot.env);

// scripts/run-parallel-browser-tests.mjs sets this. Each worker then has its own app and stub; the
// worker's index is only set inside workers, so the specs and baseURL below read that worker's address.
const lanes = laneCount();
if (lanes) Object.assign(process.env, testLane(Number(process.env.TEST_PARALLEL_INDEX ?? 0)));

const appPort = process.env.LINEWATCH_APP_PORT ?? (process.env.LINEWATCH_SMOKE_APP_URL ? new URL(process.env.LINEWATCH_SMOKE_APP_URL).port : "4175");
const appUrl = process.env.LINEWATCH_SMOKE_APP_URL ?? `http://127.0.0.1:${appPort}`;
const stubUrl = process.env.LINEWATCH_SMOKE_STUB_URL ?? "http://127.0.0.1:4174";

export default defineConfig({
  testDir: "./tests/smoke",
  // The nightly sweep (test:browser-sweep) runs every spec except the screenshot
  // baselines (captured on the owner's machine) and manual real-GPU budget specs
  // (skipped in CI; run via test:map-budgets and test:map-zoom-memory).
  testIgnore: process.env.LINEWATCH_BROWSER_SWEEP
    ? /(visual-baselines|map-budgets|map-zoom-tile-memory)\.spec\.ts$/
    : undefined,
  // It also leaves out tests tagged @frame-timing: frame-by-frame fades, mid-gesture
  // cameras and CPU-throttled input that GitHub's GPU-less runners draw too slowly
  // for. They run locally and in their own suites; see docs/testing.md.
  grepInvert: process.env.LINEWATCH_BROWSER_SWEEP ? /@frame-timing/ : undefined,
  outputDir: slot?.outputDir ?? "/tmp/linewatch-playwright-test-results",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // The API stub has intentionally mutable scenario state, so workers must never share one:
  // a single worker, unless each has its own lane.
  fullyParallel: lanes > 1,
  workers: lanes || 1,
  reporter: "list",
  expect: {
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.01,
      animations: "disabled",
    },
  },
  use: {
    baseURL: appUrl,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: lanes ? Array.from({ length: lanes }, (_, index) => testLane(index)).flatMap((env) => [
    { command: "node tests/smoke/api-stub.mjs", url: `${env.LINEWATCH_SMOKE_STUB_URL}/__test/health`, env, timeout: 30_000 },
    {
      command: `node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port ${env.LINEWATCH_APP_PORT}`,
      url: `${env.LINEWATCH_SMOKE_APP_URL}/healthz`,
      env: { ...env, NODE_ENV: "production" },
      timeout: 30_000,
    },
  ]) : [
    {
      command: "node tests/smoke/api-stub.mjs",
      url: `${stubUrl}/__test/health`,
      timeout: 30_000,
      // Another session's stub or app must never be adopted by a slot.
      reuseExistingServer: !process.env.CI && !slot,
    },
    {
      command: "node scripts/start-playwright-app.mjs",
      url: `${appUrl}/healthz`,
      timeout: 120_000,
      // Another session's stub or app must never be adopted by a slot.
      reuseExistingServer: !process.env.CI && !slot,
    },
  ],
  projects: [
    {
      name: "desktop-chrome",
      use: { ...devices["Desktop Chrome"], channel: "chrome" },
    },
    {
      name: "mobile-chromium",
      use: { ...devices["Pixel 5"] },
    },
    {
      name: "mobile-webkit",
      testMatch: /mobile-map-fit\.spec\.ts/,
      use: { ...devices["iPhone 13"] },
      timeout: 60_000,
    },
    {
      name: "desktop-firefox",
      testMatch: /(browser-compat|animation-budget)\.spec\.ts/,
      use: { ...devices["Desktop Firefox"] },
    },
    {
      name: "desktop-webkit",
      testMatch: /browser-compat\.spec\.ts/,
      use: { ...devices["Desktop Safari"] },
    },
  ],
});
