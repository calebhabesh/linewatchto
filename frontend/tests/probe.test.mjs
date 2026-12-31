import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { apiAnswer, readySelector, viewName, viewsFrom } from "../scripts/probe.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("no request that changes data reaches the backend, signed in or not", () => {
  for (const account of [undefined, { user: { id: "stub" } }]) {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      for (const path of ["/api/account/commutes", "/api/auth/logout", "/api/push/subscriptions"]) {
        assert.equal(apiAnswer(method, path, account), "refuse");
      }
    }
    assert.equal(apiAnswer("GET", "/api/account/anything-else", account), "refuse");
  }
});

test("the real account is never read, and public data passes through", () => {
  assert.deepEqual(apiAnswer("GET", "/api/auth/me"), { authenticated: false, user: null });
  assert.deepEqual(apiAnswer("GET", "/api/account/commutes"), { commutes: [] });
  const account = { user: { id: "stub" }, commutes: [{ id: 1 }] };
  assert.equal(apiAnswer("GET", "/api/auth/me", account).authenticated, true);
  assert.deepEqual(apiAnswer("GET", "/api/account/commutes", account), { commutes: [{ id: 1 }] });
  assert.equal(apiAnswer("GET", "/api/dashboard"), null);
});

test("lists combine into one view each, with distinct file names", () => {
  const views = viewsFrom({ network: "ttc,regional", theme: "light,dark", size: "1440x900,360x780" });
  assert.equal(views.length, 8);
  assert.equal(new Set(views.map(viewName)).size, 8);
  assert.throws(() => viewsFrom({ network: "go" }), /--network must be/);
  assert.throws(() => viewsFrom({ size: "phone" }), /--size must look like/);
});

test("the ready signals are ones the maps still set", () => {
  const networkMap = read("../src/components/NetworkMap.tsx");
  for (const name of ["network-diagram-layer", "data-network-map-layer", "data-map-ready", "data-raster-map-ready"]) {
    assert.ok(readySelector({ network: "ttc", view: "diagram" }).includes(name) && networkMap.includes(name), name);
  }
  const mapView = read("../src/components/GeographicNetworkMap.tsx");
  assert.match(readySelector({ network: "ttc", view: "geographic" }), /geographic-network-map\[data-status="ready"\]/);
  assert.match(mapView, /data-status=\{loadStatus\}/);
  assert.match(mapView, /"ready"/);
});
