import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ALERT_HISTORY_MODES,
  ALERT_HISTORY_MODE_STORAGE_KEY,
  alertHistoryEmptyMessage,
  alertHistoryLineFilterCopy,
  alertHistoryModeIncludesNotices,
  alertHistoryModeName,
  alertHistoryModeSubject,
  alertHistoryNoticesApart,
  initialAlertHistoryMode,
  noticeHistoryStartNote,
  readAlertHistoryModePreference,
  saveAlertHistoryModePreference,
} from "../src/app/alert-history-mode.ts";

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  };
}

const stored = (value) => memoryStorage({ [ALERT_HISTORY_MODE_STORAGE_KEY]: value });

describe("alert history mode preference", () => {
  it("is unset on a first visit, so the train mode opens", () => {
    const storage = memoryStorage();
    assert.equal(readAlertHistoryModePreference("ttc", () => storage), null);
    assert.equal(initialAlertHistoryMode({ savedMode: readAlertHistoryModePreference("ttc", () => storage) }), "rail");
  });

  it("saves each network's mode on its own", () => {
    const storage = memoryStorage();
    saveAlertHistoryModePreference("ttc", "surface", () => storage);
    saveAlertHistoryModePreference("regional", "all", () => storage);
    saveAlertHistoryModePreference("ttc", "all", () => storage);

    assert.deepEqual(JSON.parse(storage.values.get(ALERT_HISTORY_MODE_STORAGE_KEY)), { ttc: "all", regional: "all" });
    saveAlertHistoryModePreference("regional", "rail", () => storage);
    assert.equal(readAlertHistoryModePreference("ttc", () => storage), "all");
    assert.equal(readAlertHistoryModePreference("regional", () => storage), "rail");
  });

  it("reads unknown or malformed stored values as unset", () => {
    for (const value of ['{"ttc":"bus"}', '{"ttc":"alerts"}', '"surface"', '["surface"]', "null", "not json", '{"ttc":null}']) {
      assert.equal(readAlertHistoryModePreference("ttc", () => stored(value)), null, value);
    }
    // The other network's valid value is still read.
    assert.equal(readAlertHistoryModePreference("regional", () => stored('{"ttc":"bus","regional":"surface"}')), "surface");
  });

  it("replaces an unreadable stored value when saving", () => {
    const storage = stored("not json");
    saveAlertHistoryModePreference("regional", "surface", () => storage);
    assert.deepEqual(JSON.parse(storage.values.get(ALERT_HISTORY_MODE_STORAGE_KEY)), { regional: "surface" });
  });

  it("falls back to rail when storage throws, and saving never throws", () => {
    const denied = () => { throw new DOMException("denied", "SecurityError"); };
    const throwing = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("quota"); } };

    assert.equal(readAlertHistoryModePreference("ttc", denied), null);
    assert.equal(readAlertHistoryModePreference("ttc", () => throwing), null);
    assert.doesNotThrow(() => saveAlertHistoryModePreference("ttc", "surface", denied));
    assert.doesNotThrow(() => saveAlertHistoryModePreference("ttc", "surface", () => throwing));
    assert.equal(initialAlertHistoryMode({ savedMode: readAlertHistoryModePreference("ttc", denied) }), "rail");
  });

  it("opens a notification tap's mode first, then the view returned to, then the saved mode", () => {
    assert.equal(initialAlertHistoryMode({ destinationMode: "rail", restoredMode: "all", savedMode: "surface" }), "rail");
    assert.equal(initialAlertHistoryMode({ destinationMode: null, restoredMode: "all", savedMode: "surface" }), "all");
    assert.equal(initialAlertHistoryMode({ restoredMode: null, savedMode: "surface" }), "surface");
    assert.equal(initialAlertHistoryMode({}), "rail");
  });

  it("does not save a tap's mode when opening it", () => {
    const storage = stored('{"ttc":"surface"}');
    const mode = initialAlertHistoryMode({ destinationMode: "rail", savedMode: readAlertHistoryModePreference("ttc", () => storage) });
    assert.equal(mode, "rail");
    assert.equal(readAlertHistoryModePreference("ttc", () => storage), "surface");
  });
});

describe("alert history mode copy", () => {
  it("lists All first, then trains, then surface, with each network's names", () => {
    assert.deepEqual(ALERT_HISTORY_MODES, ["all", "rail", "surface"]);
    assert.deepEqual(ALERT_HISTORY_MODES.map((mode) => alertHistoryModeName("ttc", mode)), ["All", "Subway & LRT", "Streetcar & Bus"]);
    assert.deepEqual(ALERT_HISTORY_MODES.map((mode) => alertHistoryModeName("regional", mode)), ["All", "GO/UP Rail", "GO Bus"]);
  });

  it("knows GO/UP rail lists notices only once Type picks them, and TTC rail lists only alerts", () => {
    assert.equal(alertHistoryModeIncludesNotices("ttc", "rail"), false);
    assert.equal(alertHistoryModeIncludesNotices("ttc", "rail", true), false);
    assert.equal(alertHistoryModeIncludesNotices("regional", "rail"), false);
    assert.equal(alertHistoryModeIncludesNotices("regional", "rail", true), true);
    assert.equal(alertHistoryModeIncludesNotices("ttc", "surface"), true);
    assert.equal(alertHistoryModeIncludesNotices("ttc", "all"), true);
    assert.equal(alertHistoryModeIncludesNotices("regional", "all"), true);
  });

  it("lists alerts and notices apart in GO/UP rail only", () => {
    assert.equal(alertHistoryNoticesApart("regional", "rail"), true);
    for (const mode of ["all", "surface"]) assert.equal(alertHistoryNoticesApart("regional", mode), false);
    for (const mode of ALERT_HISTORY_MODES) assert.equal(alertHistoryNoticesApart("ttc", mode), false);
  });

  it("names the mode in summaries and empty states", () => {
    assert.equal(alertHistoryModeSubject("ttc", "surface", 3), "Streetcar & Bus notices");
    assert.equal(alertHistoryModeSubject("ttc", "surface", 1), "Streetcar & Bus notice");
    assert.equal(alertHistoryModeSubject("ttc", "rail", 2), "Subway & LRT alerts");
    assert.equal(alertHistoryModeSubject("regional", "rail", 2), "GO/UP Rail alerts");
    assert.equal(alertHistoryModeSubject("regional", "rail", 2, true), "GO/UP Rail notices");
    assert.equal(alertHistoryModeSubject("regional", "rail", 1, true), "GO/UP Rail notice");
    assert.equal(alertHistoryModeSubject("ttc", "all", 2), "alerts and notices");

    assert.equal(alertHistoryEmptyMessage("ttc", "surface", "24h", false), "No Streetcar & Bus notices in the last 24 hours.");
    assert.equal(alertHistoryEmptyMessage("regional", "surface", "7d", false), "No GO Bus notices in the last 7 days.");
    assert.equal(alertHistoryEmptyMessage("regional", "rail", "30d", false), "No GO/UP Rail alerts in the last 30 days.");
    assert.equal(alertHistoryEmptyMessage("regional", "rail", "30d", false, true), "No GO/UP Rail notices in the last 30 days.");
    assert.equal(alertHistoryEmptyMessage("ttc", "all", "24h", true), "No alerts or notices match the selected filters.");
    assert.equal(alertHistoryEmptyMessage("ttc", "rail", "24h", true), "No Subway & LRT alerts match the selected filters.");
  });

  it("reads the line filter as Line, Route or Line / Route by mode", () => {
    assert.deepEqual(alertHistoryLineFilterCopy("ttc", "rail"), { prefix: "Line", allLabel: "All Lines", ariaLabel: "Transit line" });
    assert.deepEqual(alertHistoryLineFilterCopy("regional", "rail"), { prefix: "Corr", allLabel: "All Corridors", ariaLabel: "Transit line" });
    assert.deepEqual(alertHistoryLineFilterCopy("ttc", "surface"), { prefix: "Route", allLabel: "All Routes", ariaLabel: "Route" });
    assert.equal(alertHistoryLineFilterCopy("ttc", "all").prefix, "Line / Route");
    assert.equal(alertHistoryLineFilterCopy("regional", "all").prefix, "Corr / Route");
  });
});

describe("notice history start note", () => {
  const started = "2026-11-30T21:04:59Z";
  const base = { network: "ttc", mode: "surface", since: "2026-11-30T05:00:00Z", noticeHistoryStartedAt: started, fromBackend: true, now: new Date("2026-11-30T22:00:00Z") };

  it("says when notice history starts while the period reaches before it", () => {
    const note = noticeHistoryStartNote(base);
    assert.match(note, /^Notice history starts .+; earlier notices aren't recorded\.$/);
    assert.ok(noticeHistoryStartNote({ ...base, mode: "all" }));
    assert.ok(noticeHistoryStartNote({ ...base, network: "regional", mode: "rail", notices: true }));
  });

  it("stays quiet once the period starts after recording began", () => {
    assert.equal(noticeHistoryStartNote({ ...base, since: "2026-12-01T00:00:00Z" }), null);
  });

  it("stays quiet for TTC rail, GO/UP rail on its alerts, and the offline fallback", () => {
    assert.equal(noticeHistoryStartNote({ ...base, mode: "rail" }), null);
    assert.equal(noticeHistoryStartNote({ ...base, network: "regional", mode: "rail" }), null);
    assert.equal(noticeHistoryStartNote({ ...base, fromBackend: false, noticeHistoryStartedAt: null }), null);
  });

  it("says recording hasn't started when the backend reports no start", () => {
    assert.equal(noticeHistoryStartNote({ ...base, noticeHistoryStartedAt: null }), "Notice history hasn't started recording yet.");
  });
});
