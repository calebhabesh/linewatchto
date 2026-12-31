import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";

import { pollWhileVisible } from "../src/app/visible-polling.ts";

let listeners;
let loads;
let stop;

const fakeTarget = () => ({
  addEventListener: (type, listener) => listeners.add(`${type}`) && handlers.set(type, listener),
  removeEventListener: (type, listener) => {
    if (handlers.get(type) === listener) { handlers.delete(type); listeners.delete(type); }
  },
});
let handlers;

beforeEach(() => {
  mock.timers.enable({ apis: ["setInterval", "Date"] });
  listeners = new Set();
  handlers = new Map();
  loads = 0;
  globalThis.window = { setInterval, clearInterval, ...fakeTarget() };
  globalThis.document = { visibilityState: "visible", ...fakeTarget() };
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
  handlers.get("visibilitychange")?.();
};
const connect = () => handlers.get("online")?.();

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

test("a suspended page, whose timers never ran, still loads once when it returns", () => {
  show("hidden");
  mock.timers.setTime(60_000 - 1); // the clock moves, and the late tick has not run yet
  loads = 0;
  show("visible");
  assert.equal(loads, 1);
});

test("the connection returning loads at once, and the next poll is a full interval later", () => {
  mock.timers.tick(600);
  connect();
  assert.equal(loads, 1);
  mock.timers.tick(999);
  assert.equal(loads, 1);
  mock.timers.tick(1);
  assert.equal(loads, 2);
});

test("a connection that returned while hidden, then the page: one load, not two", () => {
  show("hidden");
  connect();
  assert.equal(loads, 0);
  mock.timers.tick(200);
  show("visible");
  assert.equal(loads, 1);
  mock.timers.tick(999);
  assert.equal(loads, 1);
});

test("stopping ends the timer and the listeners", () => {
  stop();
  mock.timers.tick(5_000);
  connect();
  assert.equal(loads, 0);
  assert.equal(listeners.size, 0);
});
