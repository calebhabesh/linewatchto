import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isMobileMapSheet, mobileMapChrome, mobileMapView } from "../src/app/mobile-map-view.ts";

const closed = {
  closedScreen: false, rotated: false, onMap: true, station: false, surface: false, impact: false, strip: false, preview: false,
};
const view = (open) => mobileMapView({ ...closed, ...open });

describe("phone map view", () => {
  it("names the bare map, other pages, and the screens with their own controls", () => {
    assert.equal(view({}), "home");
    assert.equal(view({ onMap: false }), "away");
    assert.equal(view({ onMap: false, preview: true, station: true }), "away");
    assert.equal(view({ rotated: true, impact: true }), "off");
    assert.equal(view({ closedScreen: true }), "off");
  });

  it("puts a sheet opened from a preview ahead of it", () => {
    assert.equal(view({ preview: true, impact: true }), "impact");
    assert.equal(view({ preview: true, surface: true }), "surface");
    assert.equal(view({ preview: true, strip: true }), "strip");
    assert.equal(view({ station: true, impact: true }), "station");
    assert.deepEqual(["impact", "station", "surface", "strip", "preview", "home", "away", "off"].filter(isMobileMapSheet), ["impact", "station", "surface"]);
  });

  it("keeps the map tools to the bare map", () => {
    for (const name of ["impact", "station", "surface", "preview", "strip", "off"]) {
      assert.equal(mobileMapChrome(name).mapTools, false, name);
    }
    assert.equal(mobileMapChrome("home").mapTools, true);
  });

  it("shows today's line status only beside live alerts and stations", () => {
    for (const name of ["home", "impact", "station"]) assert.equal(mobileMapChrome(name).legend, true, name);
    for (const name of ["surface", "preview", "strip"]) assert.equal(mobileMapChrome(name).legend, false, name);
  });

  it("leaves the bottom nav under a preview's card, and nothing under a sheet or strip", () => {
    assert.equal(mobileMapChrome("preview").bottomNav, true);
    for (const name of ["impact", "station", "surface", "strip"]) assert.equal(mobileMapChrome(name).bottomNav, false, name);
  });
});
