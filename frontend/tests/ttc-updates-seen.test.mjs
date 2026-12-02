import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  hasUnseenTtcUpdates,
  newTtcUpdateIds,
  readSeenTtcUpdateIds,
  TTC_UPDATES_SEEN_STORAGE_KEY,
  ttcUpdateIds,
  withShownTtcUpdates,
  writeSeenTtcUpdateIds,
} from "../src/app/ttc-updates-seen.ts";

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
  };
}

const announcement = (id, scope) => ({ id, scope, title: id, description: "", source: "test" });

describe("TTC.ca Updates unread state", () => {
  it("tracks only TTC.ca Updates posts, not live system messages", () => {
    assert.deepEqual(ttcUpdateIds({
      generatedAt: "2026-12-02T12:00:00Z",
      fresh: true,
      source: "test",
      announcements: [
        announcement("early-close", "site-wide"),
        announcement("holiday-hub", "update"),
        announcement("elevator-notice", "general"),
        announcement("fare-capping", "update"),
      ],
    }), ["holiday-hub", "fare-capping"]);
  });

  it("marks a post new only when this browser has a baseline that lacks it", () => {
    assert.equal(hasUnseenTtcUpdates(["holiday-hub", "santa-parade"], ["holiday-hub"]), true);
    assert.equal(hasUnseenTtcUpdates(["holiday-hub"], ["holiday-hub", "dropped-post"]), false);
    assert.equal(hasUnseenTtcUpdates(["holiday-hub"], null), false, "no baseline yet: nothing is news");
    assert.equal(hasUnseenTtcUpdates(null, ["holiday-hub"]), false, "no fresh listing: no claim");
  });

  it("labels as New only the shown posts missing from the earlier baseline", () => {
    assert.deepEqual(newTtcUpdateIds(["santa-parade", "holiday-hub", "fare-capping"], ["holiday-hub", "fare-capping"]), ["santa-parade"]);
    assert.deepEqual(newTtcUpdateIds(["holiday-hub"], ["holiday-hub"]), []);
    assert.deepEqual(newTtcUpdateIds(["holiday-hub", "fare-capping"], null), [], "first sight labels nothing");
  });

  it("reads untrustworthy storage as no baseline instead of an empty one", () => {
    assert.equal(readSeenTtcUpdateIds(memoryStorage()), null);
    assert.equal(readSeenTtcUpdateIds(memoryStorage({ [TTC_UPDATES_SEEN_STORAGE_KEY]: "{not json" })), null);
    assert.equal(readSeenTtcUpdateIds(memoryStorage({ [TTC_UPDATES_SEEN_STORAGE_KEY]: '{"a":1}' })), null);
    assert.equal(readSeenTtcUpdateIds({ getItem: () => { throw new Error("blocked"); } }), null);
    assert.equal(readSeenTtcUpdateIds(null), null);
  });

  it("adds shown posts first and bounds the stored history", () => {
    const storage = memoryStorage();
    const seen = withShownTtcUpdates(["holiday-hub", "fare-capping"], ["santa-parade", "holiday-hub"]);
    assert.deepEqual(seen, ["santa-parade", "holiday-hub", "fare-capping"]);

    writeSeenTtcUpdateIds(storage, seen);
    assert.deepEqual(readSeenTtcUpdateIds(storage), seen);

    const many = Array.from({ length: 150 }, (_, index) => `post-${index}`);
    assert.equal(withShownTtcUpdates(many, ["newest"]).length, 100);
    assert.equal(withShownTtcUpdates(many, ["newest"])[0], "newest");
  });
});
