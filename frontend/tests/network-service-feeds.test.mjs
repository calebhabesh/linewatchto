import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import {
  createEmptyNetworkFeedsStore,
  createNetworkFeedLoader,
  isNetworkFeedExpired,
  isNetworkFeedFresh,
  networkFeedsNeedRetry,
  selectNetworkFeedsView,
  timedOutFeedKeepsLastGood,
} from "../src/hooks/useNetworkServiceFeeds.ts";

function sampleOutages(source, count) {
  return {
    generatedAt: "2026-08-14T16:00:00Z",
    fresh: true,
    source,
    assetTypes: [{ assetType: "elevator", label: "Elevators", count, lines: [] }],
    groups: [],
  };
}

function sampleNotices(source, count) {
  return {
    generatedAt: "2026-08-14T16:00:00Z",
    fresh: true,
    source,
    categories: [{ category: "detour", label: "Detour", count }],
    notices: [],
  };
}

describe("per-network service feed store", () => {
  it("keeps TTC and GO/UP feeds isolated and intact across network switches", () => {
    const store = createEmptyNetworkFeedsStore();
    store.ttc = {
      accessibilityOutages: sampleOutages("TTC", 4),
      surfaceNotices: sampleNotices("TTC", 19),
      surfaceNoticeCount: 19,
      regionalTripChangeCount: null,
      announcementCount: 2,
      currentTtcUpdateIds: ["u-1", "u-2"],
      fetchedAt: 100_000,
    };
    store.regional = {
      accessibilityOutages: sampleOutages("Metrolinx", 7),
      surfaceNotices: sampleNotices("Metrolinx", 11),
      surfaceNoticeCount: 11,
      regionalTripChangeCount: 5,
      announcementCount: null,
      currentTtcUpdateIds: null,
      fetchedAt: 100_000,
    };

    const ttcView = selectNetworkFeedsView(store, "ttc", ["u-1"]);
    assert.equal(ttcView.accessibilityOutageState?.networkId, "ttc");
    assert.equal(ttcView.accessibilityOutageState?.data.assetTypes[0].count, 4);
    assert.equal(ttcView.currentServiceNotices?.networkId, "ttc");
    assert.equal(ttcView.surfaceNoticeCount, 19);
    assert.equal(ttcView.regionalTripChangeCount, null);
    assert.equal(ttcView.announcementCount, 2);
    assert.equal(ttcView.hasUnseenTtcUpdates, true);

    // Switching to regional exposes only regional counts without touching TTC's slot.
    const regionalView = selectNetworkFeedsView(store, "regional", ["u-1"]);
    assert.equal(regionalView.accessibilityOutageState?.networkId, "regional");
    assert.equal(regionalView.accessibilityOutageState?.data.assetTypes[0].count, 7);
    assert.equal(regionalView.currentServiceNotices?.networkId, "regional");
    assert.equal(regionalView.surfaceNoticeCount, 11);
    assert.equal(regionalView.regionalTripChangeCount, 5);
    assert.equal(regionalView.announcementCount, null);
    assert.equal(regionalView.hasUnseenTtcUpdates, false);

    // Returning to TTC still has every TTC value ready immediately.
    const returnedTtcView = selectNetworkFeedsView(store, "ttc", ["u-1", "u-2"]);
    assert.equal(returnedTtcView.surfaceNoticeCount, 19);
    assert.equal(returnedTtcView.accessibilityOutageState?.data.assetTypes[0].count, 4);
    assert.equal(returnedTtcView.announcementCount, 2);
    assert.equal(returnedTtcView.hasUnseenTtcUpdates, false);
  });

  it("never leaks the other network's counts when the selected network has not loaded yet", () => {
    const store = createEmptyNetworkFeedsStore();
    store.regional = {
      accessibilityOutages: sampleOutages("Metrolinx", 7),
      surfaceNotices: sampleNotices("Metrolinx", 11),
      surfaceNoticeCount: 11,
      regionalTripChangeCount: 5,
      announcementCount: null,
      currentTtcUpdateIds: null,
      fetchedAt: 100_000,
    };

    const ttcView = selectNetworkFeedsView(store, "ttc", null);
    assert.equal(ttcView.accessibilityOutageState, null);
    assert.equal(ttcView.currentServiceNotices, null);
    assert.equal(ttcView.surfaceNoticeCount, null);
    assert.equal(ttcView.regionalTripChangeCount, null);
    assert.equal(ttcView.announcementCount, null);
    assert.equal(ttcView.hasUnseenTtcUpdates, false);
  });

  it("checks feed freshness against the dashboard refresh interval", () => {
    const entry = {
      ...createEmptyNetworkFeedsStore().ttc,
      fetchedAt: 50_000,
    };
    assert.equal(isNetworkFeedFresh(createEmptyNetworkFeedsStore().ttc, 50_000, 30_000), false);
    assert.equal(isNetworkFeedFresh(entry, 79_999, 30_000), true);
    assert.equal(isNetworkFeedFresh(entry, 80_000, 30_000), false);
  });

  it("does not count a failed load as fresh, so the next switch retries it", () => {
    const backend = { source: "backend" };
    assert.equal(networkFeedsNeedRetry([backend, backend, backend]), false);
    assert.equal(networkFeedsNeedRetry([backend, { source: "fallback" }, backend]), true);
    assert.equal(networkFeedsNeedRetry([backend, null, backend]), true);

    const failed = { ...createEmptyNetworkFeedsStore().regional, fetchedAt: 50_000, needsRetry: true };
    assert.equal(isNetworkFeedFresh(failed, 50_001, 30_000), false);
  });

  it("expires cached feeds after two refresh intervals", () => {
    const empty = createEmptyNetworkFeedsStore().regional;
    const entry = { ...empty, fetchedAt: 50_000 };
    assert.equal(isNetworkFeedExpired(empty, 500_000, 30_000), false);
    assert.equal(isNetworkFeedExpired(entry, 109_999, 30_000), false);
    assert.equal(isNetworkFeedExpired(entry, 110_000, 30_000), true);
  });

  it("deduplicates concurrent in-flight loads per network and allows independent networks in parallel", async () => {
    const calls = { ttc: 0, regional: 0 };
    const resolvers = { ttc: null, regional: null };
    const loader = createNetworkFeedLoader((network) => {
      calls[network] += 1;
      return new Promise((resolve) => {
        resolvers[network] = resolve;
      });
    });

    const firstRegional = loader.load("regional");
    const secondRegional = loader.load("regional");
    const firstTtc = loader.load("ttc");

    assert.equal(firstRegional, secondRegional);
    assert.equal(calls.regional, 1);
    assert.equal(calls.ttc, 1);
    assert.equal(loader.isInFlight("regional"), true);
    assert.equal(loader.isInFlight("ttc"), true);

    let secondResolved = false;
    void secondRegional.then(() => { secondResolved = true; });
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(secondResolved, false);

    resolvers.regional();
    await Promise.all([firstRegional, secondRegional]);
    assert.equal(secondResolved, true);
    assert.equal(loader.isInFlight("regional"), false);
    assert.equal(loader.isInFlight("ttc"), true);

    resolvers.ttc();
    await firstTtc;
    assert.equal(loader.isInFlight("ttc"), false);

    // After settling, a later refresh starts a fresh request.
    const nextRegional = loader.load("regional");
    assert.equal(calls.regional, 2);
    resolvers.regional();
    await nextRegional;
  });

  it("starts over a load that a hidden page or a lost connection probably cut off", async () => {
    mock.timers.enable({ apis: ["Date"] });
    try {
      const signals = [];
      const resolvers = [];
      const loader = createNetworkFeedLoader((_, signal) => {
        signals.push(signal);
        return new Promise((resolve) => resolvers.push(resolve));
      });
      void loader.load("ttc");
      mock.timers.tick(9_999);
      void loader.load("ttc", 10_000);
      assert.equal(signals.length, 1, "a recent read is joined, not doubled");
      mock.timers.tick(1);
      void loader.load("ttc");
      assert.equal(signals.length, 1, "a periodic refresh never cancels a slow read");
      const replacement = loader.load("ttc", 10_000);
      assert.equal(signals.length, 2);
      assert.equal(signals[0].aborted, true);

      // The abandoned load ending late leaves the replacement in charge.
      resolvers[0]();
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(loader.isInFlight("ttc"), true);
      resolvers[1]();
      await replacement;
      assert.equal(loader.isInFlight("ttc"), false);
      assert.equal(signals[1].aborted, false);
    } finally {
      mock.timers.reset();
    }
  });

  it("keeps the last good feed through one timed-out read, never two, and never an old one", () => {
    const good = { ...createEmptyNetworkFeedsStore().ttc, fetchedAt: 1_000_000 };
    assert.equal(timedOutFeedKeepsLastGood(good, 1_000_000 + 75_000, 30_000), true, "one poll and its 45 s limit");
    assert.equal(timedOutFeedKeepsLastGood({ ...good, needsRetry: true }, 1_000_000 + 75_000, 30_000), false);
    assert.equal(timedOutFeedKeepsLastGood(good, 1_000_000 + 105_001, 30_000), false, "after a long hidden spell");
    assert.equal(timedOutFeedKeepsLastGood({ ...good, fetchedAt: null }, 1_000_000, 30_000), false);
  });
});
