import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { isQuietUpdateMoment, QUIET_UPDATE_WINDOW_MS } from "../src/app/app-update-version.ts";
import { activateBuild, installBuild, otherBuildIsNewest } from "../src/app/service-worker-build.ts";
import { isAppAtRest } from "../src/app/update-rest-state.ts";

class Worker extends EventTarget {
  constructor(build, state) { super(); this.scriptURL = `https://linewatch.test/sw.js?build=${build}`; this.state = state; this.messages = []; }
  become(state) { this.state = state; this.dispatchEvent(new Event("statechange")); }
  postMessage(message) { this.messages.push(message.type); }
}

let registration, container, register;
const originals = ["navigator", "window"].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
beforeEach(() => {
  registration = { active: new Worker("one", "activated"), installing: null, waiting: null };
  register = async () => registration;
  container = Object.assign(new EventTarget(), {
    controller: registration.active,
    getRegistration: async () => registration,
    register: (...args) => register(...args),
  });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { serviceWorker: container } });
  Object.defineProperty(globalThis, "window", { configurable: true, value: { setTimeout, clearTimeout } });
});
afterEach(() => {
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("an update is ready only once its worker holds every file", async () => {
  const urls = [];
  const next = new Worker("two", "installing");
  register = async (url) => { urls.push(url); registration.installing = next; return registration; };
  let state = "pending";
  const done = installBuild("two").then((value) => { state = value; });
  await tick();
  assert.equal(state, "pending");
  next.become("installed");
  await done;
  assert.equal(state, "waiting");
  assert.deepEqual(urls, ["/sw.js?build=two"]);
});

test("a download that fails is not ready, and the next call tries again", async () => {
  const states = ["redundant", "installed"];
  register = async () => { registration.installing = new Worker("two", "installing"); const worker = registration.installing; setTimeout(() => worker.become(states.shift()), 0); return registration; };
  assert.equal(await installBuild("two"), "failed");
  assert.equal(await installBuild("two"), "waiting");
});

test("without a service worker the caller keeps the plain reload", async () => {
  registration = undefined;
  assert.equal(await installBuild("two"), "unsupported");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
  assert.equal(await installBuild("two"), "unsupported");
});

test("switching waits until the new worker has finished taking over", async () => {
  const next = new Worker("two", "installed");
  registration.waiting = next;
  let result = "pending";
  const done = activateBuild("two").then((value) => { result = value; });
  await tick();
  assert.deepEqual(next.messages, ["linewatch-skip-waiting"]);
  next.state = "activating";
  container.controller = next;
  container.dispatchEvent(new Event("controllerchange"));
  await tick();
  assert.equal(result, "pending");
  next.become("activated");
  await done;
  assert.equal(result, true);
});

test("a build that is not installed, or was replaced, never takes the page", async () => {
  assert.equal(await activateBuild("two"), false);
  const next = registration.waiting = new Worker("two", "installed");
  const done = activateBuild("two");
  await tick();
  next.become("redundant");
  assert.equal(await done, false);
});

test("a page does not replace a newer release's worker with its own", async () => {
  assert.equal(await otherBuildIsNewest("one"), false);
  registration.waiting = new Worker("two", "installed");
  assert.equal(await otherBuildIsNewest("one"), true);
});

test("a downloaded update may reload late, but never after the app was touched", () => {
  const late = { now: 10_000 + QUIET_UPDATE_WINDOW_MS * 10, foregroundStartedAt: 10_000 };
  assert.equal(isQuietUpdateMoment({ ...late, lastInteractionAt: 0 }), false);
  assert.equal(isQuietUpdateMoment({ ...late, lastInteractionAt: 0, downloaded: true }), true);
  assert.equal(isQuietUpdateMoment({ ...late, lastInteractionAt: 10_100, downloaded: true }), false);
});

function page({ atRest = true, active = null, dialog, fields = [] } = {}) {
  const element = (extra) => ({ checkVisibility: () => true, matches: () => true, ...extra });
  return {
    activeElement: active ? element() : { matches: () => false },
    querySelector: () => (atRest ? null : element()),
    querySelectorAll: (selector) => selector.includes("dialog")
      ? (dialog ? [element(dialog)] : [])
      : fields.map((field) => element(field)),
  };
}

test("an open panel, dialog, focused field or entered text holds the reload", () => {
  assert.equal(isAppAtRest(page()), true);
  assert.equal(isAppAtRest(page({ atRest: false })), false);
  assert.equal(isAppAtRest(page({ active: true })), false);
  assert.equal(isAppAtRest(page({ dialog: {} })), false);
  assert.equal(isAppAtRest(page({ dialog: { checkVisibility: () => false } })), true);
  assert.equal(isAppAtRest(page({ fields: [{ value: "half a message" }] })), false);
  assert.equal(isAppAtRest(page({ fields: [{ value: "" }, { value: "x", matches: () => false }] })), true);
});
