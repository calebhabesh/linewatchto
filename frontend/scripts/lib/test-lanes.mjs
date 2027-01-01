import { testSlot } from "./test-slot.mjs";

export const MAX_LANES = 8;

/**
 * Tests that time frames, or read the CPU or GPU at rest: other tests running beside them change the answer.
 * Playwright matches this against "project file title tags".
 */
export const ONE_AT_A_TIME = "@frame-timing|(animation-budget|map-budgets|map-parity|map-zoom-tile-memory|visual-baselines)\\.spec\\.ts";

/** How many lanes this run has, or 0 when it uses the ordinary single app and stub. */
export function laneCount(env = process.env) {
  if (!env.LINEWATCH_TEST_LANES) return 0;
  const count = Number(env.LINEWATCH_TEST_LANES);
  if (!Number.isInteger(count) || count < 1 || count > MAX_LANES) {
    throw new Error(`LINEWATCH_TEST_LANES must be 1 to ${MAX_LANES}, not "${env.LINEWATCH_TEST_LANES}"`);
  }
  return count;
}

/** One worker's own stub, app server and copy of the build, so no test sees another's scenario. */
export function testLane(index, env = process.env) {
  const slot = testSlot(env);
  const base = 4300 + Number(env.LINEWATCH_TEST_SLOT || 0) * 20;
  const stubPort = String(base + index);
  const appPort = String(base + 10 + index);
  const stubUrl = `http://127.0.0.1:${stubPort}`;
  return {
    LINEWATCH_STUB_PORT: stubPort,
    LINEWATCH_SMOKE_STUB_URL: stubUrl,
    LINEWATCH_APP_PORT: appPort,
    LINEWATCH_SMOKE_APP_URL: `http://127.0.0.1:${appPort}`,
    BACKEND_URL: stubUrl,
    LINEWATCH_BACKEND_URL: stubUrl,
    // Inside the build folder, which Git, ESLint and TypeScript already ignore.
    NEXT_DIST_DIR: `${slot?.env.NEXT_DIST_DIR ?? ".next"}/lanes/${index}`,
  };
}

/** Splits a user's own -g / --grep-invert from the other arguments, so each phase can add to it. */
export function splitFilters(args) {
  const rest = [];
  const filters = { grep: undefined, invert: undefined, workers: undefined };
  const names = { "-g": "grep", "--grep": "grep", "-gv": "invert", "--grep-invert": "invert", "-j": "workers", "--workers": "workers" };
  for (let i = 0; i < args.length; i += 1) {
    const [flag, ...inline] = args[i].split("=");
    const name = names[flag];
    if (!name) rest.push(args[i]);
    else filters[name] = inline.length ? inline.join("=") : args[i += 1];
  }
  return { rest, ...filters };
}

/** The Playwright arguments of the side-by-side phase and of the one-at-a-time phase. Together they run every test once. */
export function phaseArguments(args) {
  const { rest, grep, invert } = splitFilters(args);
  const both = grep ? `(?=.*(?:${grep}))(?=.*(?:${ONE_AT_A_TIME}))` : ONE_AT_A_TIME;
  return {
    together: [...rest, ...(grep ? ["--grep", grep] : []), "--grep-invert", [invert, ONE_AT_A_TIME].filter(Boolean).join("|")],
    alone: [...rest, "--grep", both, ...(invert ? ["--grep-invert", invert] : [])],
  };
}

/**
 * Expands `--script <name>` (or `--script=<name>`) using `package.json` scripts so CI and
 * local runs can launch any named Playwright suite through `test:parallel` without duplicating
 * its spec list or project flags.
 */
export function expandScriptArgs(args, scripts) {
  let scriptName;
  const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--script") scriptName = args[i += 1];
    else if (arg.startsWith("--script=")) scriptName = arg.slice("--script=".length);
    else rest.push(arg);
  }
  if (!scriptName) return { args: rest, env: {} };

  const command = scripts[scriptName];
  if (!command) throw new Error(`Unknown npm script "${scriptName}"`);
  const tokens = command.trim().split(/\s+/);
  const env = {};
  while (tokens.length && /^[A-Z_][A-Z0-9_]*=/.test(tokens[0])) {
    const assignment = tokens.shift();
    const eq = assignment.indexOf("=");
    env[assignment.slice(0, eq)] = assignment.slice(eq + 1);
  }
  if (tokens[0] !== "playwright" || tokens[1] !== "test") {
    throw new Error(`Script "${scriptName}" is not a playwright test command: ${command}`);
  }
  return { args: [...tokens.slice(2), ...rest], env };
}
