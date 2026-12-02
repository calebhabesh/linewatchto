import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFile } from "node:fs/promises";
import { readShellSource } from "./helpers/shell-source.mjs";

const shellSource = readShellSource();
const mobileStatusSource = await readFile(new URL("../src/components/MobileStatusSheet.tsx", import.meta.url), "utf8");
const mobileMoreSource = await readFile(new URL("../src/components/MobileMoreSheet.tsx", import.meta.url), "utf8");
const panelSource = await readFile(new URL("../src/components/TtcAnnouncementsPanel.tsx", import.meta.url), "utf8");

describe("TTC announcements navigation", () => {
  it("adds the TTC-only destination to the shell and mobile More menu", () => {
    assert.match(shellSource, /navigateForward\("announcements"\)/);
    assert.match(shellSource, /selectedNetwork === "ttc"[\s\S]*TTC Announcements/);
    assert.doesNotMatch(mobileStatusSource, /onOpenCategory\("announcements"\)/);
    assert.match(mobileMoreSource, /onOpenAlertHistory[\s\S]*onOpenAnnouncements[\s\S]*TTC Announcements/);
  });

  it("keeps announcements informational-only and freshness honest", () => {
    assert.match(panelSource, /Official TTC updates and active system messages\. Informational only\./);
    assert.match(panelSource, /Neither a fresh TTC Live Alerts run nor the official TTC\.ca Updates listing is currently available/);
  });

  it("badges TTC Related with active system messages counted from the full list", () => {
    // A limit trims entries before they are counted: limit 0 kept the badge at zero.
    assert.match(shellSource, /setAnnouncementCount\(countActiveTtcSystemMessages\(res\.data\)\)/);
    assert.doesNotMatch(shellSource, /getTtcAnnouncements\(\{[^}]*limit/);
  });

  it("clears the TTC.ca Updates dot with the posts the panel actually showed", () => {
    assert.match(panelSource, /const newIds = onUpdatesShown\?\.\(ttcUpdateIds\(result\.data\)\)/);
    assert.match(panelSource, /newUpdateIds\.has\(announcement\.id\)[\s\S]*?New\s*<\/span>/);
    assert.match(shellSource, /onUpdatesShown=\{markTtcUpdatesSeen\}/);
    assert.match(shellSource, /hasUnseenTtcUpdates=\{hasUnseenTtcUpdates\}/);
  });

  it("keeps search local after the initial announcement read", () => {
    assert.match(panelSource, /getTtcAnnouncements\(\)/);
    assert.doesNotMatch(panelSource, /getTtcAnnouncements\(\{ query:/);
  });

  it("uses neutral menu icons and reserves blue for the panel heading", () => {
    assert.match(mobileMoreSource, /Megaphone size=\{18\} className="text-slate-500 dark:text-slate-400" \/>\s*TTC Announcements/);
    assert.match(panelSource, /Megaphone className="h-5 w-5 shrink-0 text-sky-600 dark:text-sky-400"/);
  });

  it("uses the standard PanelHeader for proper back and close button placement", () => {
    assert.match(panelSource, /<PanelHeader/);
    assert.match(panelSource, /title="TTC Announcements"/);
    assert.match(panelSource, /onBack=\{onBack\}/);
    assert.match(panelSource, /onClose=\{onClose\}/);
  });
});
