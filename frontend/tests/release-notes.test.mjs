import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  RELEASE_NOTES_SEEN_STORAGE_KEY,
  currentReleaseNote,
  hasReleaseNotes,
  latestReleaseNote,
  releaseNotePreviewForVersion,
  releaseNotes,
  shouldShowReleaseNotesNotice,
} from "../src/app/release-notes.ts";

const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

describe("release notes data", () => {
  it("publishes semantic-version release notes newest first", () => {
    assert.equal(packageJson.version, "1.6.0");
    assert.deepEqual(releaseNotes.map((note) => note.version), ["1.6.0", "1.5.0", "1.4.0", "1.3.0", "1.1.0", "1.0.0"]);
    assert.equal(hasReleaseNotes, true);
    assert.equal(latestReleaseNote?.version, "1.6.0");
    assert.equal(currentReleaseNote?.version, packageJson.version);
    assert.equal(releaseNotePreviewForVersion("1.0.0")?.title, "The first LineWatchTO release");
    assert.doesNotMatch(JSON.stringify(releaseNotes), /Dev Notes/i);
  });

  it("provides a compact release-note preview for version.json and update banners", () => {
    const preview = releaseNotePreviewForVersion(packageJson.version);

    assert.equal(preview?.version, packageJson.version);
    assert.equal(preview?.title, "Streetcar, bus and GO Bus notices in Alert History");
    assert.match(preview?.summary ?? "", /30 days/);
    // A notice no longer listed is not service restored (domain invariants), and the note must not claim it.
    assert.match(preview?.sections[0].items[2] ?? "", /never reads as restored/);
    assert.match(preview?.sections[0].items[1] ?? "", /from this update/);
    // Cross-network walk times are reviewed estimates, not measurements, and must read that way.
    assert.match(releaseNotePreviewForVersion("1.5.0")?.sections[0].items[2] ?? "", /LineWatchTO estimates/);
  });

  it("shows the one-time notice only until the current app version has been seen", () => {
    assert.match(RELEASE_NOTES_SEEN_STORAGE_KEY, /linewatch-seen-release-notes-version/);
    assert.equal(shouldShowReleaseNotesNotice(currentReleaseNote, null), true);
    assert.equal(shouldShowReleaseNotesNotice(currentReleaseNote, ""), true);
    assert.equal(shouldShowReleaseNotesNotice(currentReleaseNote, "1.0.0"), true);
    assert.equal(shouldShowReleaseNotesNotice(currentReleaseNote, packageJson.version), false);
    assert.equal(shouldShowReleaseNotesNotice(releaseNotes[1], null), false);
    assert.equal(shouldShowReleaseNotesNotice(null, packageJson.version), false);
  });
});
