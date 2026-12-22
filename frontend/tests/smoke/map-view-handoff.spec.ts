import { expect, test, type Page } from "@playwright/test";
import { installDismissedTransientUi, setStubMode } from "./test-support";

type Frame = { diagram: number; geographic: number; layers: number };
/** One frame of a switch: how far the Map View shows, each map's camera, and the System Map selection's running animations. */
type SwitchFrame = {
  geographic: number;
  mapView: { lng: number; lat: number; zoom: number } | null;
  systemMap: string | null;
  animations: string[];
  switching: boolean;
};
declare global { interface Window { __mapViewFrames?: Frame[]; __mapSwitchFrames?: SwitchFrame[]; __mapViewShare: (canvas: Element | null) => number } }

const previewUrl = "/?previewTime=2026-08-14T16:00:00.000Z";
const toggle = (page: Page) => page.locator(".map-view-toggle-btn:visible").first();
const layers = (page: Page) => page.locator("[data-map-view-layer]:not([data-map-view-parked])");
const allLayers = (page: Page) => page.locator("[data-map-view-layer]");
const layer = (page: Page, view: "diagram" | "geographic") => page.locator(`[data-map-view-layer=${view}]`);

/** A switch has finished: the one active layer left is this view's (the other may remain parked out of sight). */
async function settled(page: Page, view: "diagram" | "geographic") {
  // One check, not three in turn: those passed before a switch began, or mid-sweep.
  // The wait is long for GitHub's GPU-less runners, where drawing the Map View
  // can hold the page for over 5 s.
  await expect.poll(() => page.evaluate(() => {
    const active = [...document.querySelectorAll("[data-map-view-layer]:not([data-map-view-parked])")];
    return active.length === 1 && !active[0].hasAttribute("data-map-view-handoff") ? active[0].getAttribute("data-map-view-layer") : null;
  }), { timeout: 15_000 }).toBe(view);
}

/**
 * In the page: how much of the Map View shows, from its visibility, its opacity
 * and how far the switch's edge has passed over it (map-view-sweep.ts).
 */
function installMapViewShare() {
  window.__mapViewShare = (canvas) => {
    let share = canvas ? 1 : 0;
    for (let node = canvas; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden") return 0;
      share *= Number(style.opacity);
      if ((node as HTMLElement).style.maskImage) {
        share *= Math.min(1, parseFloat(style.getPropertyValue("--map-view-sweep-edge")) / (node.getBoundingClientRect().width * 1.7));
      }
    }
    return share;
  };
}

/** Records, per frame, how visible each map's drawn artwork is (0 when absent, parked, held out of sight or not yet drawn). */
async function recordFrames(page: Page) {
  await page.evaluate(() => {
    window.__mapViewFrames = [];
    const opacityOf = (element: Element | null | undefined) => {
      let opacity = element ? 1 : 0;
      for (let node = element; node && node !== document.body; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden") return 0;
        opacity *= Number(style.opacity);
      }
      return opacity;
    };
    const sample = () => {
      const diagram = document.querySelector("[data-map-view-layer=diagram]");
      const geographic = document.querySelector("[data-map-view-layer=geographic]");
      window.__mapViewFrames!.push({
        diagram: opacityOf(diagram?.querySelector("[data-map-ready=true]:not([data-preparing]) .map-stage[data-raster-map-ready=true]")),
        geographic: window.__mapViewShare(geographic?.querySelector(".geographic-network-map[data-status=ready] canvas") ?? null),
        layers: document.querySelectorAll("[data-map-view-layer]:not([data-map-view-parked])").length,
      });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

test.describe("System Map and Map View switch", () => {
  test.use({ serviceWorkers: "block" });

  test.beforeEach(async ({ page, request, isMobile }) => {
    await setStubMode(request, "seeded");
    await installDismissedTransientUi(page);
    await page.setViewportSize(isMobile ? { width: 360, height: 780 } : { width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => localStorage.setItem("linewatch-map-view-v1", "diagram"));
    await page.addInitScript(installMapViewShare);
    // A fixture basemap, served late enough that the Map View takes a while to draw.
    await page.route("https://tiles.openfreemap.org/styles/*", async route => {
      await new Promise(resolve => setTimeout(resolve, 400));
      await route.fulfill({ json: {
        version: 8, sources: {}, glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
        layers: [{ id: "fixture-base", type: "background", paint: { "background-color": "#e5edf0" } }],
      } });
    });
    await page.route("https://tiles.openfreemap.org/fonts/**", route => route.fulfill({ body: Buffer.alloc(0), contentType: "application/x-protobuf" }));
    await page.goto(previewUrl);
    await expect(layer(page, "diagram").locator("[data-network-map-layer=ttc]")).toHaveAttribute("data-map-ready", "true");
  });

  test("a drawn map stays on screen throughout, in both directions", { tag: "@frame-timing" }, async ({ page }) => {
    await recordFrames(page);
    for (const view of ["geographic", "diagram"] as const) {
      await page.evaluate(() => { window.__mapViewFrames!.length = 0; });
      await toggle(page).click();
      await expect(layers(page)).toHaveCount(2);
      await settled(page, view);
      const frames = await page.evaluate(() => window.__mapViewFrames!.slice());
      // Either one map is fully drawn, or the Map View shows in part over a fully drawn System Map.
      expect(frames.filter(frame => Math.max(frame.diagram, frame.geographic) < 0.99)).toEqual([]);
      expect(frames.some(frame => frame.diagram > 0.99 && frame.geographic > 0.05 && frame.geographic < 0.95)).toBe(true);
    }
  });

  test("repeat switches reuse the parked Map View instance without recreating MapLibre or flashing", async ({ page }) => {
    let styleRequests = 0;
    page.on("request", (request) => {
      if (request.url().startsWith("https://tiles.openfreemap.org/styles/")) styleRequests += 1;
    });

    // Cold switch: constructs MapLibre once.
    await toggle(page).click();
    await settled(page, "geographic");
    expect(await page.evaluate(() => ({
      constructors: window.__linewatchGeographicMapLifecycle?.constructors ?? 0,
      removals: window.__linewatchGeographicMapLifecycle?.removals ?? 0,
    }))).toEqual({ constructors: 1, removals: 0 });
    expect(styleRequests).toBe(1);

    // Returning to System Map parks the ready Map View instead of destroying it.
    await toggle(page).click();
    await settled(page, "diagram");
    await expect(layer(page, "geographic")).toHaveAttribute("data-map-view-parked", "true");
    await expect(layer(page, "geographic")).toHaveAttribute("inert", "");
    await expect(layer(page, "geographic")).toHaveAttribute("aria-hidden", "true");
    await expect(page.locator(".geographic-network-map")).toBeHidden();
    expect(await page.evaluate(() => ({
      constructors: window.__linewatchGeographicMapLifecycle?.constructors ?? 0,
      removals: window.__linewatchGeographicMapLifecycle?.removals ?? 0,
    }))).toEqual({ constructors: 1, removals: 0 });

    // Repeat switch back to Map View reuses the same instance without flashing or refetching the style.
    await recordFrames(page);
    await toggle(page).click();
    await settled(page, "geographic");
    const frames = await page.evaluate(() => window.__mapViewFrames!.slice());
    expect(frames.filter(frame => Math.max(frame.diagram, frame.geographic) < 0.99)).toEqual([]);
    expect(styleRequests).toBe(1);
    expect(await page.evaluate(() => ({
      constructors: window.__linewatchGeographicMapLifecycle?.constructors ?? 0,
      removals: window.__linewatchGeographicMapLifecycle?.removals ?? 0,
    }))).toEqual({ constructors: 1, removals: 0 });
  });

  test("the System Map is parked while the Map View shows, and comes back without a rebuild", async ({ page, isMobile }) => {
    const stage = await page.locator("[data-network-map-layer=ttc] .map-stage").elementHandle();
    await toggle(page).click();
    await settled(page, "geographic");
    await expect(layer(page, "diagram")).toHaveAttribute("data-map-view-parked", "true");
    await expect(layer(page, "diagram")).toHaveAttribute("inert", "");
    await expect(layer(page, "diagram")).toHaveAttribute("aria-hidden", "true");
    await expect(layer(page, "diagram")).toBeHidden();
    // Its toolbar is parked with it: only the Map View's shows, and it is the one desktop insets measure.
    if (!isMobile) await expect(page.locator(".desktop-map-control-rail:visible")).toHaveCount(1);
    await expect(page.locator("[data-map-view-parked=true] .desktop-map-control-rail")).toHaveCount(1);

    await toggle(page).click();
    await settled(page, "diagram");
    await expect(layer(page, "geographic")).toHaveAttribute("data-map-view-parked", "true");
    expect(await stage!.evaluate(element => element.isConnected)).toBe(true);
    await expect(page.locator("[data-network-map-layer=ttc] .map-stage")).toHaveCount(1);
  });

  test("a first open spins on the toggle until one edge sweeps over the maps; a parked view sweeps without the spinner", { tag: "@frame-timing" }, async ({ page }) => {
    type SweepFrame = { switching: boolean; spinner: boolean; share: number | null; masks: number; oldMapMoved: boolean };
    const record = () => page.evaluate(() => {
      const frames: SweepFrame[] = [];
      (window as unknown as { __sweepFrames: SweepFrame[] }).__sweepFrames = frames;
      const stage = document.querySelector<HTMLElement>("[data-system-map=ttc] .map-stage")!;
      const still = getComputedStyle(stage).transform;
      const sample = () => {
        const masked = [...document.querySelectorAll<HTMLElement>("[data-map-view-layer=geographic] *")].filter(element => element.style.maskImage);
        frames.push({
          switching: document.querySelector('.map-view-toggle-btn[data-switching="true"]') !== null,
          spinner: document.querySelector(".map-view-toggle-icon--waiting") !== null,
          share: masked.length > 0 ? window.__mapViewShare(document.querySelector(".geographic-network-map canvas")) : null,
          masks: masked.length,
          oldMapMoved: getComputedStyle(stage).transform !== still,
        });
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    const frames = () => page.evaluate(() => (window as unknown as { __sweepFrames: SweepFrame[] }).__sweepFrames.slice());
    /** The edge passes once, one way, through the middle of the map. */
    const expectOneSweep = (recorded: SweepFrame[], to: "geographic" | "diagram") => {
      const shares = recorded.flatMap(frame => frame.share ?? []);
      const ordered = to === "geographic" ? shares : shares.toReversed();
      expect(ordered.every((share, index) => index === 0 || share >= ordered[index - 1] - 0.001)).toBe(true);
      expect(ordered[0]).toBeLessThan(0.1);
      expect(ordered.at(-1)).toBeGreaterThan(0.9);
      expect(shares.some(share => share > 0.2 && share < 0.8)).toBe(true);
    };

    // A first open waits for the late style (beforeEach): the toggle spins, and the System Map stays as it was.
    await record();
    await toggle(page).click();
    await settled(page, "geographic");
    let recorded = await frames();
    expect(recorded.slice(0, 8).some(frame => frame.switching)).toBe(true);
    const waiting = recorded.filter(frame => frame.spinner);
    expect(waiting.length).toBeGreaterThan(3);
    expect(waiting.filter(frame => frame.masks > 0 || frame.oldMapMoved)).toEqual([]);
    expectOneSweep(recorded, "geographic");
    await expect(page.locator(".map-view-toggle-btn[data-switching]")).toHaveCount(0);

    // Both views are parked now: the edge passes back, then in again, without a spinner.
    for (const view of ["diagram", "geographic"] as const) {
      await record();
      await toggle(page).click();
      await settled(page, view);
      recorded = await frames();
      expect(recorded.some(frame => frame.switching)).toBe(true);
      expect(recorded.filter(frame => frame.spinner)).toEqual([]);
      expectOneSweep(recorded, view);
      expect(recorded.at(-1)!.masks).toBe(0);
    }
  });

  test("a map kept out of sight ignores the other's zoom and centre commands", async ({ page, isMobile }) => {
    test.skip(!isMobile, "the phone's zoom buttons serve both views; on desktop each map has its own");
    const systemCamera = () => page.locator("[data-system-map=ttc] .map-stage").evaluate(stage => (stage as HTMLElement).style.transform || getComputedStyle(stage).transform);
    const mapViewZoom = () => page.evaluate(() => window.__linewatchGeographicMapLifecycle!.getCamera()!.zoom);
    const zoomIn = page.getByRole("button", { name: "Zoom in", exact: true });
    const start = await systemCamera();
    await toggle(page).click();
    await settled(page, "geographic");
    const opened = await mapViewZoom();
    await zoomIn.click();
    await expect.poll(mapViewZoom).toBeGreaterThan(opened + 0.5);
    await expect.poll(() => page.evaluate(() => window.__linewatchGeographicMapLifecycle!.isMoving())).toBe(false);
    const zoomed = await mapViewZoom();
    await toggle(page).click();
    await settled(page, "diagram");
    await page.waitForTimeout(600); // a replayed command would be under way
    expect(await systemCamera()).toBe(start);

    await zoomIn.click();
    await expect.poll(systemCamera).not.toBe(start);
    await toggle(page).click();
    await settled(page, "geographic");
    await page.waitForTimeout(600);
    expect(Math.abs(await mapViewZoom() - zoomed)).toBeLessThan(0.01);
  });

  test.describe("built ahead of its first open", () => {
    const lifecycle = (page: Page) => page.evaluate(() => ({
      constructors: window.__linewatchGeographicMapLifecycle?.constructors ?? 0,
      removals: window.__linewatchGeographicMapLifecycle?.removals ?? 0,
    }));
    const basemapRequests = (page: Page) => {
      const urls: string[] = [];
      page.on("request", request => { if (request.url().startsWith("https://tiles.openfreemap.org/")) urls.push(request.url()); });
      return urls;
    };
    /** Reloads as a device that has opened the Map View before. */
    const reloadAsReturning = async (page: Page) => {
      await page.addInitScript(() => localStorage.setItem("linewatch-map-view-opened-v1", "true"));
      await page.reload();
      await expect(layer(page, "diagram").locator("[data-network-map-layer=ttc]")).toHaveAttribute("data-map-ready", "true");
    };

    test("a device that has never opened it makes no basemap request until the rider goes for the toggle", async ({ page, isMobile }) => {
      const requests = basemapRequests(page);
      await page.reload();
      await expect(layer(page, "diagram").locator("[data-network-map-layer=ttc]")).toHaveAttribute("data-map-ready", "true");
      await page.waitForTimeout(2_500); // past every idle step
      expect(requests).toEqual([]);
      await expect(layer(page, "geographic")).toHaveCount(0);
      if (isMobile) return;

      await toggle(page).hover();
      await expect(layer(page, "geographic")).toHaveAttribute("data-map-view-parked", "true");
      expect(requests.length).toBeGreaterThan(0);
      expect(await page.evaluate(() => localStorage.getItem("linewatch-map-view-opened-v1"))).toBeNull();
      await toggle(page).click();
      await settled(page, "geographic");
      expect(await lifecycle(page)).toEqual({ constructors: 1, removals: 0 });
      expect(await page.evaluate(() => localStorage.getItem("linewatch-map-view-opened-v1"))).toBe("true");
    });

    test("a device that has opened it before has it ready while idle, unseen and out of use", async ({ page, isMobile }) => {
      if (isMobile) {
        // Phones never build ahead: it would cost their memory and battery on every visit.
        const requests = basemapRequests(page);
        await reloadAsReturning(page);
        await page.waitForTimeout(2_500);
        await expect(layer(page, "geographic")).toHaveCount(0);
        expect(requests).toEqual([]);
        return;
      }
      await reloadAsReturning(page);
      const prepared = layer(page, "geographic");
      await expect(prepared).toHaveAttribute("data-map-view-parked", "building");
      for (const [name, value] of [["inert", ""], ["aria-hidden", "true"]]) await expect(prepared).toHaveAttribute(name, value);
      await expect(prepared).toHaveCSS("opacity", "0");
      await expect(prepared).toHaveAttribute("data-map-view-parked", "true");
      await expect(prepared).toBeHidden();
      await expect(page.locator(".desktop-map-control-rail:visible")).toHaveCount(1);
      await settled(page, "diagram");

      await page.evaluate(() => {
        const seen = window as unknown as { __spinnerSeen: boolean };
        seen.__spinnerSeen = false;
        new MutationObserver(() => { seen.__spinnerSeen ||= document.querySelector(".map-view-toggle-icon--waiting") !== null; })
          .observe(document.body, { subtree: true, childList: true });
      });
      await toggle(page).click();
      await settled(page, "geographic");
      await expect(page.locator(".map-view-layers-row .map-layer-switch").first()).toBeVisible();
      expect(await page.evaluate(() => (window as unknown as { __spinnerSeen: boolean }).__spinnerSeen)).toBe(false);
      expect(await lifecycle(page)).toEqual({ constructors: 1, removals: 0 });
    });

    test("opened while it is still being built, the same map is the one shown", async ({ page, isMobile }) => {
      test.skip(isMobile, "phones do not build ahead");
      await toggle(page).hover();
      await expect(layer(page, "geographic")).toHaveAttribute("data-map-view-parked", "building");
      await toggle(page).click();
      await settled(page, "geographic");
      await expect(page.locator(".geographic-network-map")).toHaveAttribute("data-status", "ready");
      await expect(layer(page, "geographic")).not.toHaveAttribute("inert");
      expect(await lifecycle(page)).toEqual({ constructors: 1, removals: 0 });
    });

    test("it takes up the station and network the rider chose since it was built", { tag: "@frame-timing" }, async ({ page, isMobile }) => {
      test.skip(isMobile, "phones do not build ahead");
      await reloadAsReturning(page);
      await expect(layer(page, "geographic")).toHaveAttribute("data-map-view-parked", "true");
      await page.locator(".desktop-sidebar-container .network-btn-regional").first().click();
      await expect(page.locator(".linewatch-shell")).toHaveAttribute("data-network", "regional");
      await expect(page.locator(".network-map-transition-surface")).not.toHaveAttribute("data-map-surface-transition");
      await toggle(page).click();
      await settled(page, "geographic");
      await expect(page.locator(".geographic-network-map")).toHaveAttribute("data-network", "regional");
      expect(await lifecycle(page)).toEqual({ constructors: 1, removals: 0 });

      await page.goto(`${previewUrl}&network=ttc&station=finch`);
      await expect(page.locator(".station-detail-panel")).toBeVisible();
      await expect(layer(page, "geographic")).toHaveAttribute("data-map-view-parked", "true");
      await toggle(page).click();
      await settled(page, "geographic");
      const camera = () => page.evaluate(() => window.__linewatchGeographicMapLifecycle!.getCamera()!);
      const shown = await camera();
      expect(shown.zoom).toBeGreaterThan(13);
      await page.waitForTimeout(600); // a flight would be under way
      expect(Math.abs((await camera()).lat - shown.lat)).toBeLessThan(0.0002);
    });

    test("it is built on the station selected, and closing that station puts the camera back", async ({ page, isMobile }) => {
      test.skip(isMobile, "phones do not build ahead");
      const camera = () => page.evaluate(() => window.__linewatchGeographicMapLifecycle!.getCamera());
      let releaseBasemap!: () => void;
      const basemapHeld = new Promise<void>(resolve => { releaseBasemap = resolve; });
      await page.route("https://tiles.openfreemap.org/styles/*", async route => { await basemapHeld; await route.fallback(); });
      await page.goto(`${previewUrl}&network=ttc&station=finch`);
      await expect(page.locator(".station-detail-panel")).toBeVisible();
      await toggle(page).hover();
      await expect(layer(page, "geographic")).toHaveAttribute("data-map-view-parked", "building");
      // Framed on the station as soon as the map exists, while its basemap loads.
      await expect.poll(async () => (await camera())?.zoom ?? 0).toBeGreaterThan(13);
      releaseBasemap();
      await expect(layer(page, "geographic")).toHaveAttribute("data-map-view-parked", "true");

      await page.locator(".desktop-sidebar-container .station-detail-panel").getByRole("button", { name: "Close station details" }).click();
      await expect(page.locator(".station-detail-panel")).toHaveCount(0);
      await toggle(page).click();
      await settled(page, "geographic");
      expect((await camera())!.zoom).toBeLessThan(12.5); // the whole network, as a first open shows it
      expect(await lifecycle(page)).toEqual({ constructors: 1, removals: 0 });
    });

    test("one that fails is dropped without a word, and the rider's own open starts afresh", async ({ page, isMobile }) => {
      test.skip(isMobile, "phones do not build ahead");
      await page.route("https://tiles.openfreemap.org/styles/*", route => route.abort());
      await toggle(page).hover();
      await expect(layer(page, "geographic")).toHaveAttribute("data-map-view-parked", "building");
      await expect(layer(page, "geographic")).toHaveCount(0);
      await settled(page, "diagram");
      await page.unroute("https://tiles.openfreemap.org/styles/*");
      await page.route("https://tiles.openfreemap.org/styles/*", route => route.fulfill({ json: {
        version: 8, sources: {}, glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
        layers: [{ id: "fixture-base", type: "background", paint: { "background-color": "#e5edf0" } }],
      } }));
      await toggle(page).click();
      await settled(page, "geographic");
      await expect(page.locator(".geographic-network-map")).toHaveAttribute("data-status", "ready");
    });
  });

  test("a switch from the keyboard keeps focus on the view toggle, even turned back mid-sweep", async ({ page, isMobile }) => {
    test.skip(isMobile, "the desktop toolbar");
    const focusedToggle = page.locator(".map-view-toggle-btn:visible:focus-visible");
    await toggle(page).focus();
    await page.keyboard.press("Enter");
    // Held on screen while the new view loads (the late style, beforeEach), the toggle stays in use and focused.
    await expect(page.locator('.map-view-toggle-btn[data-switching="true"]:focus-visible')).toHaveCount(1);
    await settled(page, "geographic");
    await expect(focusedToggle).toHaveCount(1);
    await page.keyboard.press("Enter");
    await settled(page, "diagram");
    await expect(focusedToggle).toHaveCount(1);

    // Turned back while the maps change, the switch ends at once on the view it left.
    await page.evaluate(() => {
      const original = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        return original.call(this, keyframes, typeof options === "object" ? { ...options, duration: 5_000 } : options);
      };
    });
    await page.keyboard.press("Enter");
    await expect(layer(page, "diagram")).toHaveAttribute("data-map-view-fading", "true");
    await page.keyboard.press("Enter");
    await settled(page, "diagram");
    await expect(focusedToggle).toHaveCount(1);
  });

  test("the view being prepared or replaced takes no input, and only one toolbar shows", async ({ page, isMobile }) => {
    await toggle(page).click();
    await expect(layer(page, "geographic")).toHaveAttribute("data-map-view-handoff", "entering");
    for (const view of ["diagram", "geographic"] as const) await expect(layer(page, view)).toHaveAttribute("inert", "");
    if (!isMobile) await expect(page.locator(".desktop-map-control-rail:visible")).toHaveCount(1);
    await settled(page, "geographic");
    await expect(layer(page, "geographic")).not.toHaveAttribute("inert");
    if (!isMobile) {
      await expect(page.locator(".desktop-map-control-rail:visible")).toHaveCount(1);
      await expect(page.locator(".map-view-layers-row .map-layer-switch").first()).toBeVisible();
    }
  });

  test("the toolbar and the Train Markers panel change with the maps, not ahead of them", async ({ page, isMobile }) => {
    test.skip(isMobile, "the desktop toolbar and right-hand panel");
    type ChromeFrame = { holding: boolean; railLeft: string; panelShown: boolean; panelOpacity: number; panelWidth: number };
    const record = () => page.evaluate(() => {
      const frames: ChromeFrame[] = [];
      (window as unknown as { __chromeFrames: ChromeFrame[] }).__chromeFrames = frames;
      const sample = () => {
        const rail = [...document.querySelectorAll<HTMLElement>(".desktop-map-control-rail")]
          .find(element => element.checkVisibility({ visibilityProperty: true }));
        const panel = document.querySelector<HTMLElement>(".desktop-train-toggle-btn")!;
        frames.push({
          holding: document.querySelector("[data-map-view-handoff=entering]") !== null,
          railLeft: rail?.style.getPropertyValue("--desktop-rail-left") ?? "",
          panelShown: !panel.hidden,
          panelOpacity: Number(getComputedStyle(panel).opacity),
          // Its laid-out width (offsetWidth ignores the fade's scale).
          panelWidth: panel.offsetWidth,
        });
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    const frames = () => page.evaluate(() => (window as unknown as { __chromeFrames: ChromeFrame[] }).__chromeFrames.slice());
    const panel = page.locator(".desktop-train-toggle-btn");
    const openWidth = await panel.evaluate(element => (element as HTMLElement).offsetWidth);
    const railLeft = await page.locator(".desktop-map-control-rail:visible").evaluate(element => (element as HTMLElement).style.getPropertyValue("--desktop-rail-left"));
    await record();
    await toggle(page).click();
    await settled(page, "geographic");
    await expect(panel).toBeHidden();
    let recorded = await frames();
    // While the Map View loads behind the System Map, the chrome holds still.
    expect(recorded.some(frame => frame.holding)).toBe(true);
    expect(recorded.filter(frame => frame.holding && (frame.railLeft !== railLeft || !frame.panelShown || frame.panelOpacity < 1))).toEqual([]);
    // The panel fades at its own width (no layout animation), and the toolbar is placed
    // once against where the panel ends up, not frame by frame as it goes.
    expect(recorded.filter(frame => frame.panelShown && frame.panelWidth !== openWidth)).toEqual([]);
    expect(new Set(recorded.map(frame => frame.railLeft).filter(Boolean)).size).toBeLessThanOrEqual(2);

    await record();
    await toggle(page).click();
    await settled(page, "diagram");
    await expect(panel).toBeVisible();
    await expect.poll(() => panel.evaluate(element => Number(getComputedStyle(element).opacity))).toBe(1);
    recorded = await frames();
    expect(recorded.filter(frame => frame.panelShown && frame.panelWidth !== openWidth)).toEqual([]);
    expect(new Set(recorded.map(frame => frame.railLeft).filter(Boolean)).size).toBeLessThanOrEqual(2);
    await expect(page.locator(".desktop-map-control-rail:visible")).toHaveCSS("--desktop-rail-left", railLeft);
  });

  test("switching back before the Map View has drawn keeps the same System Map", async ({ page, isMobile }) => {
    test.skip(!isMobile, "the desktop toolbar held during a switch keeps the view it was pressed for: only its toggle is in use, and it does not turn the switch back");
    const stage = await page.locator("[data-network-map-layer=ttc] .map-stage").elementHandle();
    await toggle(page).click();
    await expect(layer(page, "geographic")).toHaveAttribute("data-map-view-handoff", "entering");
    await toggle(page).click();
    await settled(page, "diagram");
    await expect(layer(page, "geographic")).toHaveCount(0);
    await expect(layer(page, "diagram")).not.toHaveAttribute("inert");
    expect(await stage!.evaluate(element => element.isConnected)).toBe(true);
  });

  test("a network switch during a view switch ends on the Map View of the new network", async ({ page, isMobile }) => {
    await toggle(page).click();
    await expect(layer(page, "geographic")).toHaveAttribute("data-map-view-handoff", "entering");
    // The desktop sidebar and the phone both keep a network switch outside the map layers.
    await page.locator(isMobile ? ".mobile-map-network-switch .network-btn-regional" : ".desktop-sidebar-container .network-btn-regional").first().click();
    await expect(page.locator(".linewatch-shell")).toHaveAttribute("data-network", "regional");
    await settled(page, "geographic");
    await expect(page.locator(".geographic-network-map")).toHaveAttribute("data-network", "regional");
    await expect(page.locator(".geographic-network-map")).toHaveAttribute("data-status", "ready");
  });

  test("a stored Map View opens on its own, without a System Map behind it", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("linewatch-map-view-v1", "geographic"));
    await page.reload();
    await expect(layer(page, "geographic")).toHaveCount(1);
    await expect(allLayers(page)).toHaveCount(1);
    await expect(layer(page, "geographic")).not.toHaveAttribute("data-map-view-handoff");
    await expect(page.locator(".geographic-network-map")).toHaveAttribute("data-status", "ready");
  });

  test("with reduced motion the maps swap without a sweep", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await recordFrames(page);
    await toggle(page).click();
    await settled(page, "geographic");
    const frames = await page.evaluate(() => window.__mapViewFrames!.slice());
    expect(frames.filter(frame => Math.max(frame.diagram, frame.geographic) < 0.99)).toEqual([]);
    expect(frames.some(frame => frame.geographic > 0.05 && frame.geographic < 0.95)).toBe(false);
    await expect(page.locator("[style*=mask-image]")).toHaveCount(0);
  });

  test("a Map View that never draws is shown after the wait, not held back for good", async ({ page }) => {
    await page.route("https://tiles.openfreemap.org/styles/*", () => undefined);
    await toggle(page).click();
    await settled(page, "geographic");
    await expect(toggle(page)).toBeEnabled();
  });

  test.describe("with a selection open", () => {
    // Phones hide the toggle while something is selected.
    test.beforeEach(({ isMobile }) => test.skip(isMobile, "desktop toolbar"));

    const alertId = "stub-delay-line-4";
    const otherAlertId = "stub-delay-st-george-curve";
    const viewAlert = (page: Page, id: string) => page.locator(`[data-impact-card-id="${id}"] .impact-card-map-btn`);
    /** Opens the Delays list with two delays that both maps draw, and selects the first. */
    const selectAlert = async (page: Page) => {
      await page.route("**/api/dashboard?network=ttc*", async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        const segments = new Map(body.map.segments.map((segment: { id: string }) => [segment.id, segment]));
        Object.assign(segments.get("line-4-sheppard-yonge-don-mills")!, { id: "line-1-tmu-college", lineId: "line-1" });
        Object.assign(segments.get("stub-line-1-spadina-st-george")!, { id: "line-1-spadina-st-george" });
        await route.fulfill({ response, json: body });
      });
      await page.goto(`${previewUrl}&panel=delays`);
      await expect(layer(page, "diagram").locator("[data-network-map-layer=ttc]")).toHaveAttribute("data-map-ready", "true");
      await viewAlert(page, alertId).click();
      await expect(page.locator(`[data-map-highlight-id="${alertId}"]`).first()).toBeAttached();
      await systemMapAtRest(page, "ttc");
    };

    async function systemMapAtRest(page: Page, network: "ttc" | "regional") {
      await page.waitForTimeout(150); // the flight has begun
      await expect(page.locator(`[data-system-map=${network}]`)).toHaveAttribute("data-map-camera-moving", "false");
    }

    /** Records both maps' cameras, every frame. */
    async function recordSwitch(page: Page) {
      await page.evaluate(() => {
        const first = !window.__mapSwitchFrames;
        window.__mapSwitchFrames = [];
        if (!first) return;
        const sample = () => {
          const system = document.querySelector("[data-network-map-layer]:not([data-preparing]) .system-map");
          const stage = system?.querySelector(".map-stage");
          const canvas = document.querySelector(".geographic-network-map[data-status=ready] canvas");
          const activeLayers = [...document.querySelectorAll("[data-map-view-layer]:not([data-map-view-parked])")];
          const geographic = window.__mapViewShare(canvas);
          const camera = canvas ? window.__linewatchGeographicMapLifecycle?.getCamera() ?? null : null;
          window.__mapSwitchFrames!.push({
            geographic,
            mapView: camera ? { lng: camera.lng, lat: camera.lat, zoom: camera.zoom } : null,
            systemMap: stage && stage.getAttribute("data-raster-map-ready") === "true" ? getComputedStyle(stage).transform : null,
            animations: [...(system?.querySelectorAll(".map-selection-attention") ?? [])]
              .flatMap((element) => element.getAnimations())
              .filter((animation) => animation.playState === "running")
              .map((animation) => (animation as CSSAnimation).animationName ?? ""),
            switching: activeLayers.length > 1,
          });
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      });
    }

    /** Toggles, and returns every frame from the press until well after the switch (a flight would be under way). */
    async function switchView(page: Page, view: "diagram" | "geographic") {
      await recordSwitch(page);
      await toggle(page).click();
      await expect(layer(page, view)).toHaveCount(1);
      await settled(page, view);
      await page.waitForTimeout(900);
      return page.evaluate(() => window.__mapSwitchFrames!.slice());
    }

    /** How far the Map View's camera moves over these frames, in degrees and zoom levels. */
    function mapViewTravel(frames: SwitchFrame[]) {
      const cameras = frames.filter((frame) => frame.geographic > 0.02 && frame.mapView).map((frame) => frame.mapView!);
      expect(cameras.length).toBeGreaterThan(10);
      const span = (values: number[]) => Math.max(...values) - Math.min(...values);
      return Math.max(span(cameras.map((c) => c.lng)), span(cameras.map((c) => c.lat)), span(cameras.map((c) => c.zoom)) / 100);
    }

    /** The Map View came up already framed on the selection, and stayed there. */
    function expectMapViewInPlace(frames: SwitchFrame[], minZoom: number) {
      expect(mapViewTravel(frames)).toBeLessThan(0.0002);
      expect(frames.at(-1)!.mapView!.zoom).toBeGreaterThan(minZoom);
    }

    /** The System Map came up already framed on the selection, and stayed there. */
    function expectSystemMapInPlace(frames: SwitchFrame[]) {
      // The Map View covers it until the edge starts to pass, and is gone at once with
      // reduced motion, so earlier frames are out of sight.
      const revealed = frames.findIndex((frame) => frame.geographic < 0.98 && frame.systemMap);
      expect(revealed).toBeGreaterThan(0);
      const transforms = frames.slice(revealed).map((frame) => frame.systemMap);
      expect(transforms.length).toBeGreaterThan(10);
      const cameras = transforms.map((transform) => transform!.match(/-?[\d.]+/g)!.map(Number));
      const last = cameras.at(-1)!;
      for (const camera of cameras) {
        expect(Math.abs(camera[0] - last[0])).toBeLessThan(0.001);
        expect(Math.hypot(camera[4] - last[4], camera[5] - last[5])).toBeLessThan(1);
      }
    }

    test("an alert stays framed as the maps change, in both directions", { tag: "@frame-timing" }, async ({ page }) => {
      await selectAlert(page);
      const framed = await page.locator("[data-system-map=ttc] .map-stage").evaluate((stage) => getComputedStyle(stage).transform);

      const toMapView = await switchView(page, "geographic");
      expectMapViewInPlace(toMapView, 13);
      const bounds = await page.evaluate((id) => window.__linewatchGeographicMapLifecycle!.getProjectedSelectionBounds(`delay:${id}`), alertId);
      expect(bounds).not.toBeNull();
      const sidebar = (await page.locator("#desktop-sidebar-container").boundingBox())!;
      expect(bounds!.left).toBeGreaterThan(sidebar.x + sidebar.width);
      expect(bounds!.right).toBeLessThan(1440);
      expect(bounds!.top).toBeGreaterThan(60);
      expect(bounds!.bottom).toBeLessThan(900);

      const back = await switchView(page, "diagram");
      expectSystemMapInPlace(back);
      const reframed = await page.locator("[data-system-map=ttc] .map-stage").evaluate((stage) => getComputedStyle(stage).transform);
      const numbers = (transform: string) => transform.match(/-?[\d.]+/g)!.map(Number);
      numbers(reframed).forEach((value, index) => expect(Math.abs(value - numbers(framed)[index])).toBeLessThan(2));
    });

    /** Parks the Map View on one alert, selects another, and points at the toggle to prepare it on that one. */
    async function prepareParkedMapView(page: Page) {
      const framed = (id: string) => page.evaluate(id => (window.__linewatchGeographicMapLifecycle?.events ?? [])
        .some(event => event.type === "focus" && Boolean(event.detail?.includes(id))), id);
      await selectAlert(page);
      await toggle(page).hover();
      await expect(layer(page, "geographic")).toHaveAttribute("data-map-view-parked", "true", { timeout: 15_000 });
      expect(await framed(alertId)).toBe(true);
      await page.mouse.move(700, 600);
      await viewAlert(page, otherAlertId).click();
      await expect(page.locator(`[data-map-highlight-id="${otherAlertId}"]`).first()).toBeAttached();
      await systemMapAtRest(page, "ttc");
      // Parked, it does nothing about a new selection until the rider goes for the toggle.
      expect(await framed(otherAlertId)).toBe(false);
      await toggle(page).hover();
      await expect.poll(() => framed(otherAlertId), { timeout: 15_000 }).toBe(true);
      await expect(layer(page, "geographic")).toHaveAttribute("data-map-view-parked", "true", { timeout: 15_000 });
    }

    test("pointing at the toggle prepares a parked Map View on a newly selected alert", async ({ page }) => {
      test.slow(); // Drawn without a GPU on GitHub.
      await prepareParkedMapView(page);
      await toggle(page).click();
      await settled(page, "geographic");
      expect(await page.evaluate(() => window.__linewatchGeographicMapLifecycle!.getCamera()!.zoom)).toBeGreaterThan(13);
    });

    test("a Map View prepared at the toggle comes up in place", { tag: "@frame-timing" }, async ({ page }) => {
      await prepareParkedMapView(page);
      expectMapViewInPlace(await switchView(page, "geographic"), 13);
    });

    test("the selection pulses on without the fast flash, in both directions", { tag: "@frame-timing" }, async ({ page }) => {
      await selectAlert(page);
      await switchView(page, "geographic");
      const frames = await switchView(page, "diagram");
      const animations = new Set(frames.flatMap((frame) => frame.animations));
      expect([...animations]).toEqual(["map-selection-path-breathe"]);
      // A selection made here still flashes.
      await viewAlert(page, otherAlertId).click();
      await expect.poll(() => page.locator(`[data-system-map=ttc] .map-selection-attention`).evaluateAll((elements) => elements
        .flatMap((element) => element.getAnimations()).some((animation) => (
          (animation as CSSAnimation).animationName === "map-selection-path-intro" && animation.playState === "running"
        )))).toBe(true);
    });

    for (const view of ["diagram", "geographic"] as const) {
      test(`viewing an alert that is already framed flashes at once (${view})`, { tag: "@frame-timing" }, async ({ page }) => {
        await selectAlert(page);
        if (view === "geographic") await switchView(page, "geographic");
        const button = viewAlert(page, alertId);
        // Back keeps the camera; View then has nothing to move.
        await button.click();
        await expect(button).toContainText("View");
        await page.waitForTimeout(600);
        const { waited, moved } = await button.evaluate((element, id) => new Promise<{ waited: number; moved: boolean }>((resolve) => {
          const started = performance.now();
          let moved = false;
          const check = () => {
            moved ||= Boolean(window.__linewatchGeographicMapLifecycle?.isMoving())
              || document.querySelector<HTMLElement>("[data-system-map=ttc]")?.dataset.mapCameraMoving === "true";
            // The card glows on the flash's clock (selection-intro-sync.ts).
            const glow = [...document.querySelectorAll(`[data-impact-card-id="${id}"]`)]
              .flatMap((card) => card.getAnimations({ subtree: true }))
              .find((animation) => (animation as CSSAnimation).animationName === "selection-card-glow");
            const waited = performance.now() - started;
            if (glow || waited > 3000) resolve({ waited, moved });
            else requestAnimationFrame(check);
          };
          (element as HTMLElement).click();
          requestAnimationFrame(check);
        }), alertId);
        expect(moved).toBe(false);
        expect(waited).toBeLessThan(400);
      });
    }

    test("a commute's View Alert on the Map View lands on the alert, then flashes", async ({ page }) => {
      test.slow(); // Drawn without a GPU on GitHub.
      await page.route("**/api/account/commutes", async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const response = await route.fetch();
        const body = await response.json();
        const stationIds = ["queen", "tmu", "college", "wellesley"];
        for (const commute of body.commutes ?? []) {
          const segmentIds = stationIds.slice(1).map((id, index) => `line-1-${stationIds[index]}-${id}`);
          const path = { ...commute.path, stationIds, segmentIds, segmentHops: segmentIds.map((segmentId, index) => ({
            segmentId, lineId: "line-1", fromStationId: stationIds[index], toStationId: stationIds[index + 1], travelDirection: "forward",
          })) };
          const [matched] = commute.outboundLeg.impact.matchedImpacts;
          const impact = { ...commute.outboundLeg.impact, matchedImpacts: [{ ...matched, id: alertId, kind: "delay", severity: "delay", title: "Delay", matchedSegmentIds: ["line-1-tmu-college"] }] };
          Object.assign(commute, { path, impact, outboundLeg: { ...commute.outboundLeg, path, impact } });
        }
        await route.fulfill({ response, json: body });
      });
      await selectAlert(page);
      await viewAlert(page, alertId).click(); // Back: nothing selected.
      await switchView(page, "geographic");
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("button", { name: "Demo Account", exact: true }).click();
      const button = page.getByRole("button", { name: /^View .* on the map for Morning commute$/ }).first();
      await expect(button).toBeVisible();
      const run = await button.evaluate((element, id) => new Promise<{ flashed: number | null; lastMoved: number; framesToFlash: number }>((resolve) => {
        const started = performance.now();
        let flashed: number | null = null;
        let lastMoved = 0;
        let framesToFlash = 0;
        const check = () => {
          const now = performance.now() - started;
          if (window.__linewatchGeographicMapLifecycle!.isMoving()) {
            lastMoved = now;
            framesToFlash = 0;
          } else if (flashed === null) framesToFlash += 1;
          const glow = [...document.querySelectorAll(`[data-impact-card-id="${id}"]`)]
            .flatMap((card) => card.getAnimations({ subtree: true }))
            .find((animation) => (animation as CSSAnimation).animationName === "selection-card-glow");
          if (glow && flashed === null) flashed = now;
          if (now > 4000) resolve({ flashed, lastMoved, framesToFlash });
          else requestAnimationFrame(check);
        };
        (element as HTMLElement).click();
        requestAnimationFrame(check);
      }), alertId);
      // The card glows on the flash's clock: it starts as the camera lands, not mid-flight.
      expect(run.lastMoved).toBeGreaterThan(200);
      expect(run.flashed).not.toBeNull();
      expect(run.flashed! - run.lastMoved).toBeGreaterThan(-50);
      // Without a GPU one frame can take over 500 ms, so there it is counted in frames.
      expect(run.flashed! - run.lastMoved < 400 || run.framesToFlash <= 3, JSON.stringify(run)).toBe(true);
      expect(await page.evaluate(() => window.__linewatchGeographicMapLifecycle!.getCamera()!.zoom)).toBeGreaterThan(13);
    });

    test("a station stays framed as the maps change, in both directions", { tag: "@frame-timing" }, async ({ page }) => {
      // The stub's station list has no Finch; without it the app keeps its built-in list.
      await page.route("**/api/stations", (route) => route.abort());
      await page.goto(`${previewUrl}&network=ttc&station=finch`);
      await expect(page.locator(".station-detail-panel")).toBeVisible();
      await expect(page.locator("[data-system-map=ttc] [data-map-selected-station-id=finch]")).toBeAttached();
      await systemMapAtRest(page, "ttc");
      expectMapViewInPlace(await switchView(page, "geographic"), 13);
      expectSystemMapInPlace(await switchView(page, "diagram"));
    });

    test("a commute preview stays framed as the maps change, in both directions", async ({ page }) => {
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("button", { name: "Demo Account", exact: true }).click();
      await page.locator('[data-commute-card-id="commute_demo_finch_union"] .commute-route-map-button').click();
      await expect(page.locator(".commute-path-preview-path")).toBeVisible();
      await systemMapAtRest(page, "ttc");
      expectMapViewInPlace(await switchView(page, "geographic"), 10.5);
      expectSystemMapInPlace(await switchView(page, "diagram"));
    });

    test("a GO/UP alert stays framed as the maps change, in both directions", { tag: "@frame-timing" }, async ({ page, request }) => {
      await setStubMode(request, "regional-live");
      await page.locator(".desktop-sidebar-container .network-btn-regional").first().click();
      await expect(page.locator(".linewatch-shell")).toHaveAttribute("data-network", "regional");
      await expect(page.locator(".network-map-transition-surface")).not.toHaveAttribute("data-map-surface-transition");
      await page.locator("[data-system-map=regional] [data-overlay-interaction-target]").first().press("Enter");
      await systemMapAtRest(page, "regional");
      const frames = await switchView(page, "geographic");
      expect(mapViewTravel(frames)).toBeLessThan(0.0002);
      expect(await page.evaluate(() => window.__linewatchGeographicMapLifecycle!.events.some((event) => event.type === "focus"))).toBe(true);
      expectSystemMapInPlace(await switchView(page, "diagram"));
    });

    test("a surface stop left open comes back framed on the Map View", { tag: "@frame-timing" }, async ({ page }) => {
      await page.goto(`${previewUrl}&stop=465`);
      await settled(page, "geographic");
      await expect(page.locator("[data-surface-stop-panel]")).toBeVisible();
      await expect.poll(() => page.evaluate(() => window.__linewatchGeographicMapLifecycle?.getCamera()?.zoom ?? 0)).toBeGreaterThan(15);
      await expect.poll(() => page.evaluate(() => window.__linewatchGeographicMapLifecycle!.isMoving())).toBe(false);
      await switchView(page, "diagram");
      await expect(page.locator("[data-surface-stop-panel]")).toBeVisible();
      expectMapViewInPlace(await switchView(page, "geographic"), 15);
    });

    test("an alert chosen while the Map View is being prepared is flown to", async ({ page }) => {
      await selectAlert(page);
      await recordSwitch(page);
      await toggle(page).click();
      await expect(layer(page, "geographic")).toHaveAttribute("data-map-view-handoff", "entering");
      await viewAlert(page, otherAlertId).click();
      await settled(page, "geographic");
      await expect.poll(() => page.evaluate(() => window.__linewatchGeographicMapLifecycle!.events
        .filter((event) => event.type === "focus").map((event) => event.detail).at(-1))).toContain(otherAlertId);
      // In steps: a flight, not a jump.
      await expect.poll(() => page.evaluate(() => window.__linewatchGeographicMapLifecycle!.isMoving())).toBe(false);
      const steps = await page.evaluate(() => new Set(window.__mapSwitchFrames!.flatMap((frame) => frame.mapView?.lng.toFixed(5) ?? [])).size);
      expect(steps).toBeGreaterThan(5);
    });

    test("with reduced motion an alert is framed without a flight or a fade", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await selectAlert(page);
      expectMapViewInPlace(await switchView(page, "geographic"), 13);
      expectSystemMapInPlace(await switchView(page, "diagram"));
    });
  });
});
