import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import type { DashboardApiResponse, NetworkId } from "../../src/app/dashboard-contract";
import { installDismissedTransientUi, setStubMode, stubBasemapStyle } from "./test-support";

type MapMode = "diagram" | "rotated diagram" | "geographic";

async function flushFrames(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

async function waitForActiveMapView(page: Page, network: NetworkId, mode: MapMode) {
  const activeView = mode === "geographic" ? "geographic" : "diagram";
  // Wait for the view-switch handoff to settle before interacting: a parked
  // diagram keeps data-raster-map-ready="true", and a geographic view can mark
  // data-status="ready" before its handoff completes.
  await expect.poll(() => page.evaluate(() => {
    const active = [...document.querySelectorAll("[data-map-view-layer]:not([data-map-view-parked])")];
    return active.length === 1 && !active[0].hasAttribute("data-map-view-handoff")
      ? active[0].getAttribute("data-map-view-layer")
      : null;
  }), { timeout: 15_000 }).toBe(activeView);
  if (mode === "geographic") {
    await expect(page.locator(".geographic-network-map")).toHaveAttribute("data-status", "ready", { timeout: 15_000 });
  } else {
    await expect(page.locator(`[data-system-map=${network}] .map-stage`)).toHaveAttribute("data-raster-map-ready", "true");
  }
}

async function openMap(page: Page, request: APIRequestContext, network: NetworkId, mode: MapMode, isMobile: boolean) {
  await setStubMode(request, "regional-live");
  await installDismissedTransientUi(page);
  await page.setViewportSize(isMobile ? { width: 360, height: 800 } : { width: 2048, height: 1164 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(({ network, view }) => {
    localStorage.setItem("linewatch-default-network-v1", network);
    localStorage.setItem("linewatch-map-view-v1", view);
  }, { network, view: mode === "geographic" ? "geographic" : "diagram" });
  await stubBasemapStyle(page);
  await page.goto("/");
  await expect(page.locator(".linewatch-shell")).toHaveAttribute("data-network", network);
  await waitForActiveMapView(page, network, mode);
  if (mode === "rotated diagram") {
    await page.getByRole("button", { name: /^Rotate map$/i }).click();
    await expect(page.locator(".linewatch-shell")).toHaveClass(/mobile-map-rotated/);
    await expect(page.locator(`[data-system-map=${network}]`)).toHaveAttribute("data-map-camera-moving", "false");
    await flushFrames(page);
  }
  await centerMap(page, mode);
}

function mapViewport(page: Page, network: NetworkId, mode: MapMode) {
  return mode === "geographic"
    ? page.getByRole("region", { name: network === "ttc" ? "TTC Geographic Map" : "Regional Rail Geographic Map", exact: true })
    : page.locator(network === "ttc" ? "[data-system-map=ttc] .system-map-viewport" : "[data-system-map=regional] .system-map-viewport");
}

async function camera(page: Page, network: NetworkId, mode: MapMode) {
  if (mode !== "geographic") return page.locator(`[data-system-map=${network}] .map-stage`).evaluate(el => el.style.transform);
  return page.evaluate(() => {
    const value = window.__linewatchGeographicMapLifecycle?.getCamera();
    if (!value) return null;
    return { lng: Number(value.lng.toFixed(8)), lat: Number(value.lat.toFixed(8)), zoom: Number(value.zoom.toFixed(8)) };
  });
}

async function settleCamera(page: Page, mode: MapMode) {
  if (mode === "geographic") {
    await expect.poll(() => page.evaluate(() => window.__linewatchGeographicMapLifecycle?.isMoving())).toBe(false);
  }
  await flushFrames(page);
}

async function centerMap(page: Page, mode: MapMode) {
  const name = mode === "rotated diagram" ? "Center map" : "Center map view";
  await page.getByRole("button", { name, exact: true }).filter({ visible: true }).first().click();
  await settleCamera(page, mode);
}

async function beginDrag(page: Page, viewport: Locator, isMobile: boolean) {
  const start = await viewport.evaluate(element => {
    const box = element.getBoundingClientRect();
    const obstacles = [...document.querySelectorAll("button, [data-overlap-chooser]")]
      .filter(control => {
        const rect = control.getBoundingClientRect();
        const centerHit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return centerHit && control.contains(centerHit);
      })
      .map(control => control.getBoundingClientRect())
      .filter(rect => rect.width > 0 && rect.height > 0);
    // Chromium expands touch hit targets around nearby controls. Leave enough
    // room that a native drag cannot be redirected into the chooser or HUD.
    for (const y of [0.2, 0.8, 0.35, 0.65, 0.5, 0.12, 0.9]) {
      for (const x of [0.5, 0.25, 0.75, 0.12, 0.9]) {
        const point = { x: box.left + box.width * x, y: box.top + box.height * y };
        const hit = document.elementFromPoint(point.x, point.y);
        const nearControl = obstacles.some(rect => point.x > rect.left - 36 && point.x < rect.right + 36 && point.y > rect.top - 36 && point.y < rect.bottom + 36);
        if (hit && element.contains(hit) && !nearControl && !hit.closest("button, [role='button'], [data-overlap-chooser]")) return point;
      }
    }
    throw new Error("No unobscured map point is available for a native drag");
  });
  const session = isMobile ? await page.context().newCDPSession(page) : null;
  const move = async (dx: number, dy: number) => {
    const point = { x: start.x + dx, y: start.y + dy };
    if (session) await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...point, id: 1 }] });
    else await page.mouse.move(point.x, point.y);
    await flushFrames(page);
  };
  if (session) await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...start, id: 1 }] });
  else {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
  }
  return {
    move,
    async end() {
      if (session) {
        await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await session.detach();
      } else await page.mouse.up();
    },
  };
}

async function installGeographicOverlap(page: Page, network: NetworkId) {
  const segmentId = network === "ttc" ? "line-1-tmu-college" : "segment-lw-union-exhibition";
  await page.route(`**/api/dashboard?network=${network}*`, async route => {
    const response = await route.fetch();
    const body: DashboardApiResponse = await response.json();
    const base = body.delays[0];
    const lineId = network === "ttc" ? "line-1" : "regional-lw";
    body.delays = ["first", "second"].map(suffix => ({
      ...base, id: `mode-test-${suffix}`, lineId, lineNumber: network === "ttc" ? "1" : "LW",
      title: `Synthetic overlapping delay ${suffix}`, source: "Synthetic test fixture",
      location: network === "ttc" ? "TMU to College" : "Union to Exhibition", affectedSegmentIds: [segmentId],
    }));
    body.activeAlerts = [];
    body.plannedClosures = [];
    body.reducedSpeedZones = [];
    body.map.stationNodeImpacts = [];
    const existingIndex = body.map.segments.findIndex(segment => segment.id === segmentId);
    const replacementIndex = Math.max(0, existingIndex);
    // Regional freshness requires a complete segment catalog. Keep its shape
    // while making this fixture's only active overlay the two-alert segment.
    body.map.segments = body.map.segments.map((segment, index) => index === replacementIndex ? {
      ...segment, id: segmentId, lineId, overlay: "delay",
      stationAId: network === "ttc" ? "tmu" : "union", stationBId: network === "ttc" ? "college" : "exhibition",
      impacts: body.delays.map(delay => ({ kind: "delay", cardId: delay.id, travelDirection: "bidirectional", sourceAlertIds: [delay.id] })),
    } : { ...segment, overlay: "clear", impacts: [] });
    await route.fulfill({ response, json: body });
  });
  return segmentId;
}

async function openChooser(page: Page, network: NetworkId, mode: MapMode, isMobile: boolean, segmentId: string | null) {
  if (mode !== "geographic") {
    const marker = network === "ttc"
      ? page.locator('[data-overlap-segment-id="stub-line-1-segment"]')
      : page.getByRole("button", { name: /Overlapping alerts: Delay x2 on Union to Niagara Falls/ });
    await marker.dispatchEvent("click");
  } else {
    await expect.poll(() => page.evaluate(key => window.__linewatchGeographicMapLifecycle?.getProjectedImpactAnchor(key), `segment:${segmentId}`)).not.toBeNull();
    const anchor = await page.evaluate(key => window.__linewatchGeographicMapLifecycle!.getProjectedImpactAnchor(key)!, `segment:${segmentId}`);
    const box = (await mapViewport(page, network, mode).boundingBox())!;
    if (isMobile) await page.touchscreen.tap(box.x + anchor.x, box.y + anchor.y);
    else await page.mouse.click(box.x + anchor.x, box.y + anchor.y);
  }
  await expect(page.locator("[data-overlap-chooser]")).toBeVisible();
  await flushFrames(page);
  if (mode === "geographic") {
    await expect(page.getByRole("complementary", { name: /station details/i })).toHaveCount(0);
  }
}

async function chooserAndBadgeCenters(page: Page, network: NetworkId, mode: MapMode, segmentId: string | null) {
  return page.evaluate(({ network, mode, key }) => {
    const center = (element: Element | null | undefined) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    };
    const card = center(document.querySelector(".overlap-chooser-portal"));
    let badge: { x: number; y: number } | null = null;
    if (mode === "geographic") {
      const anchor = window.__linewatchGeographicMapLifecycle?.getProjectedImpactAnchor(key);
      const canvas = document.querySelector(".geographic-network-map canvas")?.getBoundingClientRect();
      badge = anchor && canvas ? { x: canvas.left + anchor.x, y: canvas.top + anchor.y } : null;
    } else {
      badge = center(network === "ttc"
        ? document.querySelector('[data-overlap-segment-id="stub-line-1-segment"]')
        : document.querySelector("[data-system-map=regional] .map-stage .overlap-indicator.open"));
    }
    return { card, badge };
  }, { network, mode, key: `segment:${segmentId}` });
}

for (const network of ["ttc", "regional"] as const) {
  for (const mode of ["diagram", "rotated diagram", "geographic"] as const) {
    test(`${network} ${mode} chooser rides with panning, closes via button and Escape, and opens from badges`, async ({ page, request, isMobile }) => {
      test.skip(!isMobile && mode === "rotated diagram", "Rotation is a mobile Diagram feature.");
      const segmentId = mode === "geographic" ? await installGeographicOverlap(page, network) : null;
      await openMap(page, request, network, mode, isMobile);

      // 1. Chooser rides with its badge while panning and keeps its spot (desktop) or stays on screen (mobile).
      await openChooser(page, network, mode, isMobile, segmentId);
      const start = await chooserAndBadgeCenters(page, network, mode, segmentId);
      expect(start.card).not.toBeNull();
      expect(start.badge).not.toBeNull();
      const offsetFromBadge = (sample: typeof start) => ({
        x: sample.card!.x - sample.badge!.x,
        y: sample.card!.y - sample.badge!.y,
      });
      const startOffset = offsetFromBadge(start);
      const expectAttached = (sample: typeof start, label: string) => {
        const offset = offsetFromBadge(sample);
        expect(Math.abs(offset.x - startOffset.x), `${label}: horizontal drift`).toBeLessThanOrEqual(1.5);
        expect(Math.abs(offset.y - startOffset.y), `${label}: vertical drift`).toBeLessThanOrEqual(1.5);
      };

      const rideDrag = await beginDrag(page, mapViewport(page, network, mode), isMobile);
      // Pan away from the sidebar, so a card beside it can keep its spot.
      for (const [dx, dy] of [[8, 6], [20, 14], [32, 22]]) {
        await rideDrag.move(dx, dy);
        if (mode === "geographic") await flushFrames(page);
        expectAttached(await chooserAndBadgeCenters(page, network, mode, segmentId), `mid-drag ${dx},${dy}`);
      }
      const moved = await chooserAndBadgeCenters(page, network, mode, segmentId);
      expect(Math.hypot(moved.badge!.x - start.badge!.x, moved.badge!.y - start.badge!.y)).toBeGreaterThan(20);
      await rideDrag.end();
      await settleCamera(page, mode);
      await flushFrames(page);
      if (!isMobile) {
        expectAttached(await chooserAndBadgeCenters(page, network, mode, segmentId), "after release");
      } else {
        const card = await page.locator(".overlap-chooser-portal").evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
        });
        const viewport = page.viewportSize()!;
        expect(card.left).toBeGreaterThanOrEqual(0);
        expect(card.top).toBeGreaterThanOrEqual(0);
        expect(card.right).toBeLessThanOrEqual(viewport.width);
        expect(card.bottom).toBeLessThanOrEqual(viewport.height);
      }

      // Close via close button after panning.
      const chooser = page.locator("[data-overlap-chooser]");
      if (isMobile) await chooser.getByRole("button", { name: "Close alert chooser" }).tap();
      else await chooser.getByRole("button", { name: "Close alert chooser" }).click();
      await expect(chooser, "close button").toHaveCount(0);

      // 2. Reopen, pan natively, and verify Escape closes it.
      await centerMap(page, mode);
      await openChooser(page, network, mode, isMobile, segmentId);
      const beforePan = await camera(page, network, mode);
      const panDrag = await beginDrag(page, mapViewport(page, network, mode), isMobile);
      await panDrag.move(-15, 10);
      const firstMove = await camera(page, network, mode);
      await panDrag.move(-35, 25);
      expect(await camera(page, network, mode)).not.toEqual(firstMove);
      await panDrag.end();
      await settleCamera(page, mode);
      expect(await camera(page, network, mode)).not.toEqual(beforePan);
      await expect(chooser).toBeVisible();
      await chooser.getByRole("button", { name: "Close alert chooser" }).focus();
      await page.keyboard.press("Escape");
      await expect(chooser, "Escape").toHaveCount(0);

      // 3. Diagram badges own the trailing-click guard: verify a real click/tap opens after panning.
      if (mode === "diagram") {
        await centerMap(page, mode);
        const badgeDrag = await beginDrag(page, mapViewport(page, network, mode), isMobile);
        await badgeDrag.move(-15, 10);
        await badgeDrag.move(-35, 25);
        await badgeDrag.end();
        await settleCamera(page, mode);
        const center = await page.evaluate(() => {
          for (const marker of document.querySelectorAll(".overlap-indicator-group .overlap-indicator")) {
            const rect = marker.getBoundingClientRect();
            const point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            const hit = document.elementFromPoint(point.x, point.y);
            if (hit && marker.contains(hit)) return point;
          }
          return null;
        });
        expect(center, "an unobscured overlap badge").not.toBeNull();
        if (isMobile) await page.touchscreen.tap(center!.x, center!.y);
        else await page.mouse.click(center!.x, center!.y);
        await expect(chooser, "badge click after pan").toBeVisible();
        await chooser.getByRole("button", { name: "Close alert chooser" }).focus();
        await page.keyboard.press("Escape");
        await expect(chooser).toHaveCount(0);
      }
    });

    test(`${network} ${mode} preserves camera across background refresh and discards interrupted drags`, async ({ page, request, isMobile }) => {
      test.skip(!isMobile && mode === "rotated diagram", "Rotation is a mobile Diagram feature.");
      if (mode === "geographic") test.setTimeout(60_000);
      await openMap(page, request, network, mode, isMobile);

      // 1. Fitted and panned cameras survive background refresh.
      for (const explored of [false, true]) {
        await centerMap(page, mode);
        if (explored) {
          const drag = await beginDrag(page, mapViewport(page, network, mode), isMobile);
          await drag.move(-35, 25);
          await drag.end();
          await settleCamera(page, mode);
        }
        const before = await camera(page, network, mode);
        expect(before).not.toBeNull();
        await page.evaluate(() => {
          Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
          document.dispatchEvent(new Event("visibilitychange"));
          window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
        });
        await setStubMode(request, explored ? "regional-live" : "seeded");
        await flushFrames(page);
        expect(await camera(page, network, mode)).toEqual(before);
        const refresh = page.waitForResponse(response => response.url().includes(`/api/dashboard?network=${network}`));
        await page.evaluate(() => {
          delete (document as unknown as Record<string, unknown>).visibilityState;
          document.dispatchEvent(new Event("visibilitychange"));
          window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
          window.dispatchEvent(new Event("focus"));
        });
        await refresh;
        await settleCamera(page, mode);
        expect(await camera(page, network, mode)).toEqual(before);
      }

      // 2. Native drags interrupted by blur, hidden, or pagehide are discarded cleanly.
      await centerMap(page, mode);
      for (const interruption of ["blur", "hidden", "pagehide"]) {
        const drag = await beginDrag(page, mapViewport(page, network, mode), isMobile);
        await drag.move(-20, 15);
        const before = await camera(page, network, mode);
        await page.evaluate(interruption => {
          if (interruption === "hidden") {
            Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
            document.dispatchEvent(new Event("visibilitychange"));
          } else window.dispatchEvent(new Event(interruption));
        }, interruption);
        await drag.move(-45, 40);
        expect(await camera(page, network, mode), interruption).toEqual(before);
        await page.evaluate(() => {
          delete (document as unknown as Record<string, unknown>).visibilityState;
          document.dispatchEvent(new Event("visibilitychange"));
          window.dispatchEvent(new Event("focus"));
        });
        await drag.move(-60, 50);
        expect(await camera(page, network, mode)).toEqual(before);
        await drag.end();
        const fresh = await beginDrag(page, mapViewport(page, network, mode), isMobile);
        await fresh.move(-25, 20);
        await fresh.end();
        await settleCamera(page, mode);
        expect(await camera(page, network, mode)).not.toEqual(before);
      }
    });
  }

  test(`${network} view switching keeps native panning and background camera recovery usable`, async ({ page, request, isMobile }) => {
    await openMap(page, request, network, "diagram", isMobile);
    const views = ["diagram", "geographic", "diagram"] as const;
    for (const [index, mode] of views.entries()) {
      await waitForActiveMapView(page, network, mode);
      await centerMap(page, mode);
      const before = await camera(page, network, mode);
      const drag = await beginDrag(page, mapViewport(page, network, mode), isMobile);
      await drag.move(-15, 10);
      await drag.move(-35, 25);
      await drag.end();
      await settleCamera(page, mode);
      const panned = await camera(page, network, mode);
      expect(panned).not.toEqual(before);
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("blur"));
        delete (document as unknown as Record<string, unknown>).visibilityState;
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("focus"));
      });
      await flushFrames(page);
      expect(await camera(page, network, mode)).toEqual(panned);
      if (index === views.length - 1) break;
      const toggle = page.getByRole("button", {
        name: mode === "diagram" ? "Switch to geographic map view" : "Switch to schematic system map",
        exact: true,
      }).filter({ visible: true }).first();
      if (isMobile) await toggle.tap();
      else await toggle.click();
    }
  });
}

test("the first GO/UP overlay click after a network swap keeps its focus", async ({ page, request, isMobile }) => {
  test.skip(isMobile, "Desktop viewport reconciliation regression");
  await setStubMode(request, "regional-live");
  await installDismissedTransientUi(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("group", { name: "Select transit network" })
    .getByRole("button", { name: "GO/UP", exact: true }).click();
  const map = page.locator("[data-system-map=regional]");
  const stage = page.locator("[data-system-map=regional] .map-stage");
  await expect(stage).toHaveAttribute("data-raster-map-ready", "true");
  await expect(map).toHaveAttribute("data-map-camera-moving", "false");
  const scale = () => stage.evaluate(el => new DOMMatrixReadOnly(getComputedStyle(el).transform).a);
  await expect.poll(scale).toBeGreaterThan(0);
  await flushFrames(page);
  const fitted = await scale();

  const target = page.locator(
    '[data-system-map=regional] .map-segment-hit-target[data-map-impact-kind="delay"][data-map-impact-id="regional-demo-delay"]',
  );
  await target.dispatchEvent("click");
  await expect.poll(scale, { timeout: 3_000 }).toBeGreaterThan(fitted * 1.2);
  await expect(map).toHaveAttribute("data-map-camera-moving", "false");
  await page.waitForTimeout(250);
  expect(await scale()).toBeGreaterThan(fitted * 1.2);
});
