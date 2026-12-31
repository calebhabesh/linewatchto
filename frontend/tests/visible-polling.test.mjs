import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";

import { pollWhileVisible } from "../src/app/visible-polling.ts";

let listeners;
let loads;
let stop;

beforeEach(() => {
  mock.timers.enable({ apis: ["setInterval"] });
  listeners = new Set();
  loads = 0;
  globalThis.window = globalThis;
  globalThis.document = {
    visibilityState: "visible",
    addEventListener: (_, listener) => listeners.add(listener),
    removeEventListener: (_, listener) => listeners.delete(listener),
  };
  stop = pollWhileVisible(() => { loads += 1; }, 1_000);
});

afterEach(() => {
  stop();
  mock.timers.reset();
  delete globalThis.window;
  delete globalThis.document;
});

const show = (state) => {
  document.visibilityState = state;
  for (const listener of listeners) listener();
};

test("polls on the interval while visible", () => {
  mock.timers.tick(3_000);
  assert.equal(loads, 3);
});

test("a hidden page makes no requests, and loads once at once when it returns", () => {
  show("hidden");
  mock.timers.tick(60_000);
  assert.equal(loads, 0);
  show("visible");
  assert.equal(loads, 1);
  mock.timers.tick(999);
  assert.equal(loads, 1);
  mock.timers.tick(1);
  assert.equal(loads, 2);
});

test("a glance away shorter than the interval makes no extra request", () => {
  show("hidden");
  mock.timers.tick(500);
  show("visible");
  assert.equal(loads, 0);
  mock.timers.tick(500);
  assert.equal(loads, 1);
});

test("stopping ends the timer and the listener", () => {
  stop();
  mock.timers.tick(5_000);
  assert.equal(loads, 0);
  assert.equal(listeners.size, 0);
});
