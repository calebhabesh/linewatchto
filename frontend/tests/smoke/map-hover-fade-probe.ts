import { expect, type Page } from "@playwright/test";

/*
 * Frame-by-frame probe for alert hover fades (map-renderer-parity.md rule 8):
 * hover outlines, raised copies and group outlines fade by an inline opacity
 * written each frame (components/map-overlays/hover-fade.ts), never a CSS or
 * WAAPI animation, which Chromium would give a map-sized GPU layer (rule 5).
 */

export type HoverFadeSample = {
  /** The written opacity (1 when none is written). */
  opacity: number;
  /** Whether the element renders (`display` is not `none`). */
  displayed: boolean;
  fading: string | null;
  /** CSS or WAAPI animations running on the element itself. */
  animations: number;
  /** A hover copy's `<use>` clones. */
  uses: number;
};

type ProbeWindow = Window & { __hoverFadeProbe?: { running: boolean; frames: Record<string, HoverFadeSample[]>[] } };

/**
 * Samples every element each selector matches on every frame until the
 * returned stop function is awaited, which resolves to the frames per name.
 */
export async function startHoverFadeProbe(page: Page, selectors: Record<string, string>) {
  await page.evaluate((selectors) => {
    const probe = { running: true, frames: [] as Record<string, HoverFadeSample[]>[] };
    (window as ProbeWindow).__hoverFadeProbe = probe;
    const record = () => {
      const frame: Record<string, HoverFadeSample[]> = {};
      for (const [name, selector] of Object.entries(selectors)) {
        frame[name] = [...document.querySelectorAll<SVGElement>(selector)].map((element) => ({
          opacity: element.style.opacity === "" ? 1 : Number(element.style.opacity),
          displayed: getComputedStyle(element).display !== "none",
          fading: element.getAttribute("data-map-hover-fading"),
          animations: element.getAnimations().length,
          uses: element.querySelectorAll(":scope > use").length,
        }));
      }
      probe.frames.push(frame);
      if (probe.running) requestAnimationFrame(record);
    };
    requestAnimationFrame(record);
  }, selectors);
  return async (settleMs = 450) => {
    await page.waitForTimeout(settleMs);
    return page.evaluate(() => {
      const probe = (window as ProbeWindow).__hoverFadeProbe!;
      probe.running = false;
      return probe.frames;
    });
  };
}

const partly = (sample: HoverFadeSample) => sample.displayed && sample.opacity > 0.02 && sample.opacity < 0.98;
const shown = (sample: HoverFadeSample) => sample.displayed && sample.opacity === 1 && sample.fading === null;

/** Some frame drew every matched element partly faded, and none ran a CSS or WAAPI animation. */
export function expectFadedThrough(frames: HoverFadeSample[][], label: string) {
  expect(frames.flat().filter((sample) => sample.animations > 0), `${label}: no CSS or WAAPI animation`).toEqual([]);
  expect(frames.some((samples) => samples.length > 0 && samples.every(partly)), `${label}: drawn part way through a fade`).toBe(true);
}

/** At the end every matched element is drawn at full opacity, with no fade running. */
export function expectSettledShown(frames: HoverFadeSample[][], label: string) {
  const last = frames.at(-1) ?? [];
  expect(last.length, `${label}: present`).toBeGreaterThan(0);
  expect(last.every(shown), `${label}: settled at full opacity`).toBe(true);
}

/** At the end no matched element renders, and hover copies have dropped their `<use>`. */
export function expectSettledHidden(frames: HoverFadeSample[][], label: string) {
  const last = frames.at(-1) ?? [];
  expect(last.filter((sample) => sample.displayed || sample.uses > 0 || sample.fading !== null), `${label}: out of rendering`).toEqual([]);
}

/** Every frame drew each matched element fully shown or not at all: no fade. */
export function expectNoFade(frames: HoverFadeSample[][], label: string) {
  expect(frames.flat().filter((sample) => sample.fading !== null || (sample.displayed && sample.opacity < 1)), label).toEqual([]);
}
