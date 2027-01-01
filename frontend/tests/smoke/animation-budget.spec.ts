import { expect, test, type Locator, type Page } from "@playwright/test";
import { installDismissedTransientUi, setStubMode, waitForNetworkTransition } from "./test-support";

type FrameCounter = Window & { __appFrames?: number; __appFrameCallers?: string[] };

/** What is still animating: every running animation, by name and target. */
function runningAnimations(page: Page) {
  return page.evaluate(() => document.getAnimations()
    .filter(animation => animation.playState === "running")
    .map(animation => {
      const name = "animationName" in animation ? String(animation.animationName)
        : "transitionProperty" in animation ? `transition ${String(animation.transitionProperty)}` : "script animation";
      const target = (animation.effect as KeyframeEffect | null)?.target;
      return `${name} on ${target ? `${target.tagName.toLowerCase()}.${String(target.getAttribute("class") ?? "").trim().split(/\s+/).join(".")}` : "?"}`;
    }));
}

/**
 * The page is still at rest (docs/map-renderer-parity.md rule 6): once its
 * entrance has played and with nothing selected, nothing animates, nothing
 * keeps asking for animation frames, and (Chromium) styles are not
 * recalculated per frame. An endless animation redraws the page on every
 * display refresh, which is 165 times a second on a fast monitor, for as long
 * as the page is open.
 *
 * One-off frames are fine: MapLibre's last label placement after it draws, a
 * scroll affordance rechecked after a transition, a data update. A loop asks
 * for 120 frames in 2 s at 60 Hz (40 even at the 20 fps the constellation
 * once ran at), so a handful is the line.
 */
const AT_REST_FRAME_ALLOWANCE = 4;
/**
 * Style recalculations allowed in the same 1 s window. A per-frame loop
 * recalculates 60 times at 60 Hz (20 at 20 fps); once-a-second clocks a few.
 */
const AT_REST_RESTYLE_ALLOWANCE = 8;

async function expectStillAtRest(page: Page, browserName: string) {
  await expect.poll(() => runningAnimations(page), { timeout: 10_000 }).toEqual([]);
  // Let one-off work finish before counting.
  await page.waitForTimeout(400);
  const cdp = browserName === "chromium" ? await page.context().newCDPSession(page) : null;
  await cdp?.send("Performance.enable");
  const styleRecalcs = async () => {
    if (!cdp) return 0;
    const { metrics } = await cdp.send("Performance.getMetrics");
    return metrics.find(metric => metric.name === "RecalcStyleCount")?.value ?? 0;
  };
  const recalcsBefore = await styleRecalcs();
  await page.evaluate(() => {
    (window as FrameCounter).__appFrames = 0;
    (window as FrameCounter).__appFrameCallers = [];
  });
  await page.waitForTimeout(1_000);
  const callers = await page.evaluate(() => (window as FrameCounter).__appFrameCallers ?? []);
  expect(callers.length, `animation frames requested at rest, by:\n${callers.join("\n")}`)
    .toBeLessThanOrEqual(AT_REST_FRAME_ALLOWANCE);
  expect(await runningAnimations(page)).toEqual([]);
  expect(await styleRecalcs() - recalcsBefore, "style recalculations at rest").toBeLessThanOrEqual(AT_REST_RESTYLE_ALLOWANCE);
  await cdp?.detach();
}

/**
 * A selected alert or station breathes slowly while it is selected, and
 * nothing else runs (rule 6). On the System Maps that is a CSS animation, so
 * no script asks for frames. Phones (mobile performance mode) show it still.
 */
async function expectOnlySelectionBreathes(page: Page, browserName: string, isMobile: boolean) {
  if (isMobile) return expectStillAtRest(page, browserName);
  const others = async () => (await runningAnimations(page))
    .filter(name => !/^map-selection-(?:path|station)-breathe on .*\.map-selection-attention/.test(name));
  await expect.poll(others, { timeout: 10_000 }).toEqual([]);
  expect(await runningAnimations(page), "the selection breathes").not.toEqual([]);
  await page.waitForTimeout(400);
  await page.evaluate(() => { (window as FrameCounter).__appFrameCallers = []; });
  await page.waitForTimeout(1_000);
  const callers = await page.evaluate(() => (window as FrameCounter).__appFrameCallers ?? []);
  expect(callers.length, `animation frames requested beside the breathe, by:\n${callers.join("\n")}`)
    .toBeLessThanOrEqual(AT_REST_FRAME_ALLOWANCE);
  expect(await others()).toEqual([]);
  expect(await runningAnimations(page), "the selection still breathes").not.toEqual([]);
}

async function glyphFrames(glyphs: Locator) {
  return glyphs.evaluateAll(elements => elements.map(element => {
    const glyph = element as SVGGraphicsElement;
    const matrix = glyph.ownerSVGElement!.getCTM()!.inverse().multiply(glyph.getCTM()!);
    return [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f];
  }));
}

function expectSameGlyphFrames(actual: number[][], expected: number[][]) {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((frame, index) => frame.forEach((value, component) => {
    // Tangent sampling and SVG float precision allow at most one degree of
    // rotation or one authored map unit of position difference.
    expect(Math.abs(value - expected[index][component])).toBeLessThan(component < 4 ? 0.02 : 1);
  }));
}

test.beforeEach(async ({ page, request, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 360, height: 780 } : { width: 1440, height: 900 });
  await installDismissedTransientUi(page);
  await setStubMode(request, "seeded");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    localStorage.removeItem("linewatch-reduced-motion-enabled-v1");
    // Counts the app's animation-frame callbacks (Playwright's own run in another world).
    const native = window.requestAnimationFrame.bind(window);
    const counter = window as FrameCounter;
    counter.__appFrames = 0;
    counter.__appFrameCallers = [];
    window.requestAnimationFrame = callback => {
      // Where the request came from, so a failure names the code that asked.
      const caller = new Error().stack?.split("\n").slice(2, 6).map(line => line.trim()).join(" < ") ?? "?";
      return native(time => {
        counter.__appFrames = (counter.__appFrames ?? 0) + 1;
        counter.__appFrameCallers?.push(caller);
        callback(time);
      });
    };
  });
});

test("diagram keeps every alert symbol at rest, selected or not, at the same glyph density", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("[data-system-map=ttc] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");
  await expect(page.locator("[data-glyph-lane] > g").first()).toBeAttached();
  await expect(page.locator("[data-system-map=ttc] .map-stage animateMotion")).toHaveCount(0);
  const corridor = page.locator('.overlay-segment-group[data-map-impact-id="reduced-speed-zone-stub-union-curve"]');
  const glyphs = corridor.locator("[data-glyph-lane] > g");
  const count = await glyphs.count();
  expect(count).toBeGreaterThan(8);
  const resting = await glyphFrames(glyphs);
  // Selecting an alert highlights it; its glyphs stay where they are.
  await page.getByRole("button", { name: "reduced-speed-zone: King to Union" }).press("Enter");
  await expect(glyphs).toHaveCount(count);
  await expect(page.locator("[data-system-map=ttc] .map-stage animateMotion")).toHaveCount(0);
  expectSameGlyphFrames(await glyphFrames(glyphs), resting);
});

test("directional planned calendars keep their glyph density and stay at rest when selected", async ({ page }) => {
  await page.route("**/api/dashboard?network=ttc", async route => {
    const response = await route.fetch();
    const dashboard = await response.json();
    dashboard.plannedClosures = dashboard.plannedClosures.map((closure: { id: string }) =>
      closure.id === "stub-upcoming-closure-line-1" ? { ...closure, travelDirection: "reverse" } : closure);
    await route.fulfill({ response, json: dashboard });
  });
  await page.goto("/");
  const corridor = page.locator('.overlay-segment-group[data-map-impact-id="stub-upcoming-closure-line-1"]');
  const glyphs = corridor.locator(".planned-closure-lane-glyph > g");
  await expect(glyphs.first()).toBeAttached();
  const count = await glyphs.count();
  expect(count).toBeGreaterThan(8);
  const resting = await glyphFrames(glyphs);
  await page.getByRole("button", { name: "Stub API upcoming weekend closure: Stub Station to Stub Terminal" }).press("Enter");
  await expect(glyphs).toHaveCount(count);
  await expect(corridor.locator("animateMotion")).toHaveCount(0);
  expectSameGlyphFrames(await glyphFrames(glyphs), resting);
});

test("incident cards stay still at rest, on hover and on focus", async ({ page, isMobile }) => {
  test.skip(isMobile, "Desktop status rail incident cards");
  await page.goto("/");
  const card = page.locator(".desktop-status-incident-row:visible").first();
  await expect(card).toBeVisible();
  const running = () => card.evaluate(element => element.getAnimations({ subtree: true })
    .filter(animation => animation.playState === "running" && animation.effect?.getTiming().iterations === Infinity).length);
  await expect(card.locator("canvas")).toHaveCount(0);
  expect(await running()).toBe(0);
  await card.hover();
  expect(await running()).toBe(0);
  await card.focus();
  expect(await running()).toBe(0);
});

test.describe("still at rest", () => {
  test.use({ serviceWorkers: "block" });

  test("the TTC System Map with alerts and its panels", async ({ page, browserName }) => {
    await page.goto("/");
    await expect(page.locator("[data-system-map=ttc] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");
    await expect(page.locator("[data-glyph-lane] > g").first()).toBeAttached();
    await expectStillAtRest(page, browserName);
  });

  test("a selected alert breathes alone after its intro, until it is closed", async ({ page, browserName, isMobile }) => {
    test.skip(browserName !== "chromium", "Cross-browser stillness is covered by the TTC System Map test; CDP style-recalc budgets run on Chromium");
    await page.goto("/");
    await expect(page.locator("[data-system-map=ttc] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");
    await page.getByRole("button", { name: "reduced-speed-zone: King to Union" }).dispatchEvent("click");
    const emphasis = page.locator('[data-selected-impact-emphasis="reduced-speed-zone-stub-union-curve"]').first();
    await expect(emphasis).toHaveClass(/selection-intro-complete/, { timeout: 8_000 });
    await expectOnlySelectionBreathes(page, browserName, isMobile);
    if (isMobile) return;
    await page.locator('[data-impact-card-id="reduced-speed-zone-stub-union-curve"] .impact-card-map-btn:visible').first().click();
    await expect(emphasis).toHaveCount(0);
    await expectStillAtRest(page, browserName);
  });

  test("a selected station breathes alone beside its arrivals, until it is closed", async ({ page, browserName, isMobile }) => {
    test.skip(browserName !== "chromium", "Cross-browser stillness is covered by the TTC System Map test; CDP style-recalc budgets run on Chromium");
    // The stub's catalog and details know only its own stations. The catalog
    // replaces TTC's built-in one shortly after load, and the map then has no
    // Union target (on a slow runner, before the press). Add Union to both,
    // from the stub station.
    await page.route("**/api/stations", async route => {
      const response = await route.fetch();
      const body = await response.json();
      const stub = body.stations.find((station: { id: string }) => station.id === "stub-station");
      await route.fulfill({ response, json: { ...body, stations: [...body.stations, { ...stub, id: "union", name: "Union" }] } });
    });
    await page.route("**/api/stations/union", async route => {
      const response = await route.fetch({ url: route.request().url().replace(/union$/, "stub-station") });
      await route.fulfill({ response, json: { ...await response.json(), id: "union", name: "Union" } });
    });
    const catalog = page.waitForResponse(response => new URL(response.url()).pathname === "/api/stations");
    await page.goto("/");
    await expect(page.locator("[data-system-map=ttc] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");
    await catalog;
    const union = page.locator('[data-system-map=ttc] .station-hit-target[data-station-id="union"]');
    await expect(union).toBeAttached();
    await union.press("Enter");
    const marker = page.locator('[data-system-map=ttc] [data-map-selected-station-id="union"]');
    await expect(marker).toBeAttached();
    await expectOnlySelectionBreathes(page, browserName, isMobile);
    await expect(marker).toBeAttached();
    await page.getByRole("button", { name: "Close station details" }).click();
    await expect(marker).toHaveCount(0);
    await expectStillAtRest(page, browserName);
  });

  test("the GO/UP System Map, then with a selected alert breathing alone", async ({ page, request, browserName, isMobile }) => {
    test.skip(browserName !== "chromium", "Cross-browser stillness is covered by the TTC System Map test; CDP style-recalc budgets run on Chromium");
    await setStubMode(request, "regional-live");
    await page.goto("/");
    await (isMobile
      ? page.locator(".mobile-map-network-switch")
      : page.getByRole("group", { name: "Select transit network" }))
      .getByRole("button", { name: "GO/UP", exact: true }).click();
    await waitForNetworkTransition(page, "regional");
    await expect(page.locator("[data-system-map=regional] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");
    await expectStillAtRest(page, browserName);
    await page.locator('[data-system-map=regional] .map-segment-hit-target[data-map-impact-id="regional-demo-delay"]').dispatchEvent("click");
    await expect(page.locator('[data-selected-impact-emphasis="regional-demo-delay"]').first())
      .toHaveClass(/selection-intro-complete/, { timeout: 8_000 });
    await expectOnlySelectionBreathes(page, browserName, isMobile);
  });

  test("GO/UP train markers moving less than a pixel a second wait between draws", async ({ page, request, isMobile }) => {
    await setStubMode(request, "regional-live");
    // Trains advance by the clock, which the setup froze.
    await page.addInitScript(() => {
      const RealDate = Object.getPrototypeOf(Date);
      if (typeof RealDate === "function" && "now" in RealDate) window.Date = RealDate;
      localStorage.setItem("linewatch-pwa-install-dismissed-at-v1", String(Date.now()));
    });
    // Twelve timed trains on a 20-minute link: each advances every second, by a fraction of a pixel.
    const stamp = new Date().toISOString();
    await page.route("**/api/regional/trains", async route => {
      const response = await route.fetch();
      const body = await response.json();
      const markers = Array.from({ length: 12 }, (_, index) => ({
        ...body.markers[0],
        id: `slow-${index}`, vehicleId: `slow-${index}`, tripId: `slow-${index}`,
        timed: true, moving: true, progress: 0.05 * index, segmentTravelSeconds: 1_200,
        predictedAt: new Date(Date.parse(stamp) + (1 - 0.05 * index) * 1_200_000).toISOString(),
        feedCreatedAt: stamp, updatedAt: stamp,
      }));
      await route.fulfill({ response, json: { ...body, feedCreatedAt: stamp, generatedAt: stamp, markers } });
    });
    await page.goto("/");
    await (isMobile
      ? page.locator(".mobile-map-network-switch")
      : page.getByRole("group", { name: "Select transit network" }))
      .getByRole("button", { name: "GO/UP", exact: true }).click();
    await waitForNetworkTransition(page, "regional");
    const name = /Toggle estimated train markers/;
    await page.getByRole("switch", { name }).or(page.getByRole("button", { name })).filter({ visible: true }).click();
    const markers = page.locator("#regional-train-marker-layer .estimated-train-marker");
    await expect(markers).toHaveCount(12);
    await page.waitForTimeout(1_500);
    const places = () => markers.evaluateAll(nodes => nodes.map(node => node.getAttribute("transform")));
    const before = await places();
    await page.evaluate(() => { (window as FrameCounter).__appFrames = 0; });
    await page.waitForTimeout(4_000);
    const frames = await page.evaluate(() => (window as FrameCounter).__appFrames ?? 0);
    // Drawing every frame of each glide asks for about 60 a second.
    expect(frames, "animation frames in 4 s").toBeLessThan(80);
    const after = await places();
    expect(after.filter((place, index) => place !== before[index]).length, "trains that still moved").toBeGreaterThan(6);
  });

  /** Opens the app on the Map View, over a plain base map, with the stub delay on a segment it draws. */
  async function stubMapView(page: Page) {
    await page.route("https://tiles.openfreemap.org/styles/*", route => route.fulfill({ json: {
      version: 8, sources: {}, glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
      layers: [{ id: "fixture-base", type: "background", paint: { "background-color": "#e5edf0" } }],
    } }));
    await page.route("https://tiles.openfreemap.org/fonts/**", route => route.fulfill({ body: Buffer.alloc(0), contentType: "application/x-protobuf" }));
    // Move the stub delay onto a segment the Map View draws (map-view-handoff.spec.ts).
    await page.route("**/api/dashboard?network=ttc*", async route => {
      const response = await route.fetch();
      const body = await response.json();
      const segment = body.map.segments.find((candidate: { id: string }) => candidate.id === "line-4-sheppard-yonge-don-mills");
      Object.assign(segment, { id: "line-1-tmu-college", lineId: "line-1" });
      await route.fulfill({ response, json: body });
    });
    // Open on the Map View: phones hide its toggle while something is selected.
    await page.addInitScript(() => localStorage.setItem("linewatch-map-view-v1", "geographic"));
  }

  async function mapViewAtRest(page: Page) {
    await expect(page.locator(".geographic-network-map[data-status=ready]")).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__linewatchGeographicMapLifecycle?.isMoving() ?? true)).toBe(false);
  }

  const hasWebgl2 = (page: Page) => page.evaluate(() => document.createElement("canvas").getContext("webgl2") !== null);

  test("the Map View, and a delay on it that breathes until it is closed", async ({ page, browserName, isMobile }) => {
    test.skip(browserName !== "chromium", "WebGL2 and CDP style-recalc budgets run on Chromium");
    await stubMapView(page);
    await page.goto("/");
    test.skip(!await hasWebgl2(page), "The Map View needs WebGL2");
    await mapViewAtRest(page);
    await expectStillAtRest(page, browserName);

    // A fresh selection plays the Map View's intro, then breathes (a MapLibre
    // paint loop). Closing it must stop the loop; phones never breathe.
    await page.goto("/?panel=delays");
    const view = page.locator('[data-impact-card-id="stub-delay-line-4"] .impact-card-map-btn:visible').first();
    await view.click();
    await mapViewAtRest(page);
    await page.waitForTimeout(1_200);
    if (!isMobile) {
      await page.evaluate(() => { (window as FrameCounter).__appFrames = 0; });
      await page.waitForTimeout(700);
      expect(await page.evaluate(() => (window as FrameCounter).__appFrames ?? 0), "the selection breathes").toBeGreaterThan(5);
      await view.click();
      await expect(view).toContainText("View");
    }
    await expectStillAtRest(page, browserName);
  });

  test("a Map View built ahead behind the System Map", async ({ page, browserName, isMobile }) => {
    test.skip(isMobile, "Phones do not build it ahead");
    test.skip(browserName !== "chromium", "WebGL2 and CDP style-recalc budgets run on Chromium");
    await stubMapView(page);
    await page.addInitScript(() => {
      localStorage.setItem("linewatch-map-view-v1", "diagram");
      localStorage.setItem("linewatch-map-view-opened-v1", "true");
    });
    await page.goto("/");
    test.skip(!await hasWebgl2(page), "The Map View needs WebGL2");
    await expect(page.locator('[data-map-view-layer="geographic"]')).toHaveAttribute("data-map-view-parked", "true");
    await expectStillAtRest(page, browserName);
  });

  test("leaving the Map View with a delay open leaves none of its frames running", async ({ page, browserName, isMobile }) => {
    test.skip(isMobile, "Phones hide the view toggle while something is selected");
    test.skip(browserName !== "chromium", "WebGL2 and CDP style-recalc budgets run on Chromium");
    await stubMapView(page);
    await page.goto("/?panel=delays");
    test.skip(!await hasWebgl2(page), "The Map View needs WebGL2");
    await mapViewAtRest(page);
    await page.locator('[data-impact-card-id="stub-delay-line-4"] .impact-card-map-btn:visible').first().click();
    await mapViewAtRest(page);
    await page.waitForTimeout(1_200);
    await page.evaluate(() => { (window as FrameCounter).__appFrames = 0; });
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => (window as FrameCounter).__appFrames ?? 0), "the Map View's selection breathes").toBeGreaterThan(5);

    await page.locator(".map-view-toggle-btn:visible").first().click();
    await expect(page.locator('[data-map-view-layer="geographic"]')).toHaveAttribute("data-map-view-parked", "true");
    await expect(page.locator(".geographic-network-map")).toBeHidden();
    await expect(page.locator("[data-system-map=ttc] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");
    // The System Map breathes by CSS, so nothing should ask for frames.
    await page.waitForTimeout(400);
    await page.evaluate(() => { (window as FrameCounter).__appFrameCallers = []; });
    await page.waitForTimeout(1_000);
    const callers = await page.evaluate(() => (window as FrameCounter).__appFrameCallers ?? []);
    expect(callers.length, `animation frames requested after the Map View closed, by:\n${callers.slice(0, 5).join("\n")}`)
      .toBeLessThanOrEqual(AT_REST_FRAME_ALLOWANCE);
  });
});
