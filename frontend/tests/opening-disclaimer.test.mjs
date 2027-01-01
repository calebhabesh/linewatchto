import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chooseOpeningExperience } from "../src/app/opening-experience.ts";
import { releaseNotes } from "../src/app/release-notes.ts";

describe("first-visit welcome experience", () => {
  it("opens the right tab for new and returning visitors", () => {
    const featuredRelease = releaseNotes[0];
    const routineRelease = releaseNotes[1];

    assert.equal(chooseOpeningExperience({ welcomeSeen: false, releaseNote: featuredRelease, seenReleaseVersion: null }), "welcome");
    assert.equal(chooseOpeningExperience({ welcomeSeen: true, releaseNote: featuredRelease, seenReleaseVersion: null }), "release-notes");
    assert.equal(chooseOpeningExperience({ welcomeSeen: true, releaseNote: featuredRelease, seenReleaseVersion: featuredRelease.version }), null);
    assert.equal(chooseOpeningExperience({ welcomeSeen: true, releaseNote: routineRelease, seenReleaseVersion: null }), null);
  });
});
