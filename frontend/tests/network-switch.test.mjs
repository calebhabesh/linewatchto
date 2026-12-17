import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { networkSwitchAnnouncement, verifyNetworkStatus, viewAfterNetworkSwitch } from "../src/app/network-switch.ts";

describe("where a network switch lands", () => {
  it("keeps a desktop rail section open: Search, My Stations, My Commutes and Settings", () => {
    for (const activeView of ["search", "my-stations", "commutes", "more"]) {
      assert.equal(viewAfterNetworkSwitch({ isMobile: false, activeView, openedPendingSurface: false }), "keep", activeView);
      assert.equal(viewAfterNetworkSwitch({ isMobile: false, activeView, openedPendingSurface: true }), "keep", activeView);
    }
  });

  it("returns other desktop views to Status, or to the Map View for a stop or route opened from search", () => {
    for (const activeView of ["status", "map", "alerts", "delays", "line-impacts", "alert-history", "source-status"]) {
      assert.equal(viewAfterNetworkSwitch({ isMobile: false, activeView, openedPendingSurface: false }), "status", activeView);
      assert.equal(viewAfterNetworkSwitch({ isMobile: false, activeView, openedPendingSurface: true }), "map", activeView);
    }
  });

  it("returns a phone to its map from any view", () => {
    for (const activeView of ["map", "search", "commutes", "more", "alerts"]) {
      assert.equal(viewAfterNetworkSwitch({ isMobile: true, activeView, openedPendingSurface: false }), "map", activeView);
    }
  });

  it("announces the network the desktop switched to", () => {
    assert.equal(networkSwitchAnnouncement("regional"), "Switched to GO Transit and UP Express network");
    assert.equal(networkSwitchAnnouncement("ttc"), "Switched to TTC Subway and LRT network");
  });
});

describe("checking the destination's status during a switch", () => {
  const pending = () => new Promise(() => {});

  it("does not wait for a source that is already retrying, but asks it again", async () => {
    let fetches = 0;
    await verifyNetworkStatus({ retrying: true, fresh: false, fetch: () => { fetches += 1; return pending(); }, timeoutMs: 10_000 });
    assert.equal(fetches, 1);
  });

  it("uses a status checked within the refresh interval without fetching", async () => {
    let fetches = 0;
    await verifyNetworkStatus({ retrying: false, fresh: true, fetch: () => { fetches += 1; return pending(); }, timeoutMs: 10_000 });
    assert.equal(fetches, 0);
  });

  it("waits for a fresh check of a stale status", async () => {
    let settle;
    let done = false;
    const verified = verifyNetworkStatus({ retrying: false, fresh: false, fetch: () => new Promise((resolve) => { settle = resolve; }), timeoutMs: 10_000 })
      .then(() => { done = true; });
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(done, false);
    settle();
    await verified;
    assert.equal(done, true);
  });

  it("stops waiting for a slow source at the timeout, so the switch still happens", async () => {
    const started = Date.now();
    await verifyNetworkStatus({ retrying: false, fresh: false, fetch: pending, timeoutMs: 20 });
    assert.ok(Date.now() - started < 1_000);
  });
});
