import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { MAP_HOVER_FADE_MS, fadeMapHoverElement, mapHoverFadeEase } from "../src/components/map-overlays/hover-fade.ts";
import { setMapImpactHovered } from "../src/components/map-overlays/overlay-hover.ts";

/*
 * Alert hover outlines, raised copies and group outlines fade in and out on
 * both System Maps (map-renderer-parity.md rule 8), by an inline opacity
 * written each frame rather than a CSS opacity animation, which Chromium
 * would give a map-sized GPU layer (rule 5).
 */

let time = 0;
let frames = [];
const advance = (ms) => {
  time += ms;
  frames.splice(0).forEach((callback) => callback(time));
};
const settle = () => {
  for (let guard = 0; frames.length > 0 && guard < 100; guard += 1) advance(MAP_HOVER_FADE_MS);
};

beforeEach(() => {
  time = 0;
  frames = [];
  globalThis.requestAnimationFrame = (callback) => frames.push(callback);
  mock.method(performance, "now", () => time);
});

afterEach(() => {
  settle();
  delete globalThis.requestAnimationFrame;
  delete globalThis.window;
  mock.restoreAll();
});

/** A map element; `within` lists the ancestor selectors it sits under (".motion-paused", camera flags). */
function fakeElement({ within = [], foreground = true } = {}) {
  return {
    dataset: {},
    style: { opacity: "" },
    classList: { contains: (name) => foreground && name === "map-impact-hover-foreground" },
    closest: (selector) => (within.some((ancestor) => selector.includes(ancestor)) ? {} : null),
  };
}
const opacity = (element) => (element.style.opacity === "" ? 1 : Number(element.style.opacity));

describe("map hover fades", () => {
  it("fades in and out by a written opacity, and leaves nothing written once settled", () => {
    const element = fakeElement();
    fadeMapHoverElement(element, true);
    assert.equal(element.dataset.mapHoverFading, "in");
    assert.equal(element.style.opacity, "0");
    advance(MAP_HOVER_FADE_MS / 4);
    assert.ok(Math.abs(opacity(element) - mapHoverFadeEase(0.25)) < 0.001, "eased out");
    advance(MAP_HOVER_FADE_MS);
    assert.equal(element.style.opacity, "", "full opacity is not written");
    assert.equal(element.dataset.mapHoverFading, undefined);
    assert.equal(frames.length, 0, "no frames at rest");

    let hidden = 0;
    fadeMapHoverElement(element, false, { onHidden: () => { hidden += 1; } });
    assert.equal(element.dataset.mapHoverFading, "out", "a fading-out copy stays displayed");
    advance(MAP_HOVER_FADE_MS / 2);
    assert.ok(opacity(element) > 0 && opacity(element) < 1);
    assert.equal(hidden, 0);
    advance(MAP_HOVER_FADE_MS);
    assert.equal(hidden, 1);
    assert.equal(element.dataset.mapHoverFading, undefined);
    assert.equal(element.style.opacity, "", "nothing written once hidden either: display: none hides it");
  });

  it("crossfades one alert's outline into another's", () => {
    const from = fakeElement();
    const to = fakeElement();
    fadeMapHoverElement(from, true, { restore: true });
    fadeMapHoverElement(from, false);
    fadeMapHoverElement(to, true);
    for (const step of [0.2, 0.3, 0.3]) {
      advance(MAP_HOVER_FADE_MS * step);
      assert.ok(Math.abs(opacity(from) + opacity(to) - 1) < 0.002, "they cross over evenly");
    }
    settle();
    assert.equal(opacity(to), 1);
    assert.equal(from.dataset.mapHoverFading, undefined);
  });

  it("turns back from where it is, without hiding a copy that is shown again", () => {
    const element = fakeElement();
    fadeMapHoverElement(element, true);
    advance(MAP_HOVER_FADE_MS / 2);
    const midway = opacity(element);
    let hidden = 0;
    fadeMapHoverElement(element, false, { onHidden: () => { hidden += 1; } });
    assert.equal(opacity(element), midway, "no jump");
    advance(MAP_HOVER_FADE_MS / 8);
    fadeMapHoverElement(element, true);
    settle();
    assert.equal(hidden, 0);
    assert.equal(opacity(element), 1);
  });

  it("never flashes an element that is not shown when it is hidden", () => {
    const element = fakeElement();
    let hidden = 0;
    fadeMapHoverElement(element, false, { onHidden: () => { hidden += 1; } });
    assert.deepEqual(element.dataset, {});
    assert.equal(element.style.opacity, "");
    assert.equal(frames.length, 0);
    assert.equal(hidden, 1);
  });

  it("brings remounted nodes to their state at once, and leaves running fades alone", () => {
    const remounted = fakeElement();
    fadeMapHoverElement(remounted, true, { restore: true });
    assert.equal(remounted.style.opacity, "");
    assert.equal(remounted.dataset.mapHoverFading, undefined);

    const fading = fakeElement();
    fadeMapHoverElement(fading, true);
    advance(MAP_HOVER_FADE_MS / 4);
    const before = opacity(fading);
    fadeMapHoverElement(fading, true, { restore: true });
    assert.equal(opacity(fading), before);
    assert.equal(fading.dataset.mapHoverFading, "in");
  });

  it("changes at once under Reduce Animations, the system setting, or while the camera moves or changes scale", () => {
    for (const within of [[".motion-paused"], ['[data-map-zoom-active="true"]'], ['[data-map-camera-moving="true"]'], ['[data-map-gesture-active="true"]']]) {
      const element = fakeElement({ within });
      fadeMapHoverElement(element, true);
      assert.equal(element.style.opacity, "", within[0]);
      assert.equal(element.dataset.mapHoverFading, undefined, within[0]);
    }
    globalThis.window = { matchMedia: (query) => ({ matches: query === "(prefers-reduced-motion: reduce)" }) };
    const element = fakeElement();
    fadeMapHoverElement(element, true);
    assert.equal(element.style.opacity, "");
    assert.equal(frames.length, 0);
  });
});

describe("alert hover copies", () => {
  /** A hover copy group, whose `<use>` exists only while it is shown or fading out. */
  function fakeCopy(kind, id, { foreground = true } = {}) {
    const element = fakeElement({ foreground });
    element.dataset.mapHoverImpactKind = kind;
    element.dataset.mapHoverImpactId = id;
    element.dataset.mapHoverCopyHref = `#alert-${id}`;
    element.uses = [];
    element.querySelector = () => element.uses[0] ?? null;
    element.append = (use) => { element.uses.push(use); };
    element.removeAttribute = (name) => {
      if (name === "data-map-impact-hovered") delete element.dataset.mapImpactHovered;
      if (name === "data-map-hover-owner") delete element.dataset.mapHoverOwner;
    };
    element.ownerDocument = {
      createElementNS: () => {
        const use = { setAttribute() {}, remove: () => { element.uses = element.uses.filter((item) => item !== use); } };
        return use;
      },
    };
    return element;
  }
  const rootOf = (...elements) => ({ querySelectorAll: () => elements });

  it("keeps a copy's <use> until it has faded out, and keeps the same one if hovered again", () => {
    const copy = fakeCopy("delay", "d1");
    const root = rootOf(copy);
    setMapImpactHovered(root, { kind: "delay", id: "d1" }, true);
    assert.equal(copy.dataset.mapImpactHovered, "true");
    assert.equal(copy.uses.length, 1);
    settle();

    setMapImpactHovered(root, { kind: "delay", id: "d1" }, false);
    assert.equal(copy.dataset.mapImpactHovered, undefined, "no longer hovered at once");
    assert.equal(copy.dataset.mapHoverFading, "out");
    advance(MAP_HOVER_FADE_MS / 2);
    assert.equal(copy.uses.length, 1, "still drawn while it fades");
    const use = copy.uses[0];
    setMapImpactHovered(root, { kind: "delay", id: "d1" }, true);
    assert.deepEqual(copy.uses, [use]);
    settle();
    setMapImpactHovered(root, { kind: "delay", id: "d1" }, false);
    settle();
    assert.equal(copy.uses.length, 0, "the clone is gone once hidden");
  });

  it("shows a remounted copy at once when hover is restored", () => {
    const copy = fakeCopy("delay", "d1");
    setMapImpactHovered(rootOf(copy), { kind: "delay", id: "d1" }, true, "all", { restore: true });
    assert.equal(copy.uses.length, 1);
    assert.equal(copy.style.opacity, "");
    assert.equal(frames.length, 0);
  });

  it("leaves station rings to their CSS transition", () => {
    const ring = fakeCopy("delay", "d1", { foreground: false });
    setMapImpactHovered(rootOf(ring), { kind: "delay", id: "d1" }, true);
    assert.equal(ring.dataset.mapImpactHovered, "true");
    assert.equal(ring.dataset.mapHoverFading, undefined);
    assert.equal(ring.style.opacity, "");
  });
});
