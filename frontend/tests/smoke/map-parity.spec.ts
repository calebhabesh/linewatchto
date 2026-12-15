import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { NetworkId } from "../../src/app/dashboard-contract";
import { MAP_MANIFESTS, NETWORK_MAPS } from "../../src/app/map-manifests";
import { regionalStationSummaries } from "../../src/app/regional-data";
import { installDismissedTransientUi, setStubMode } from "./test-support";
import {
  expectFadedThrough,
  expectNoFade,
  expectSettledHidden,
  expectSettledShown,
  startHoverFadeProbe,
} from "./map-hover-fade-probe";

/*
 * System Map parity suite (plan 09 phase 4): every case runs on every map and
 * expects the same behaviour. A case that passes on one map and fails on the
 * other is a parity bug, not a per-map expectation. Cases find their targets
 * on screen (whatever the map draws there) and check shared outcomes: overlay
 * attributes from components/map-overlays, the shared chooser, the station
 * details panel and the camera's stage transform.
 */

const MAPS = ["ttc", "regional"] as const;

const viewportSelector = (network: NetworkId) =>
  network === "ttc" ? "[data-system-map=ttc] .system-map-viewport" : "[data-system-map=regional] .system-map-viewport";
const stageSelector = (network: NetworkId) => `[data-system-map=${network}] .map-stage`;

type Point = { x: number; y: number };

async function openMap(page: Page, network: NetworkId, { reducedMotion = false } = {}) {
  await installDismissedTransientUi(page);
  if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((network) => {
    localStorage.setItem("linewatch-default-network-v1", network);
    localStorage.setItem("linewatch-map-view-v1", "diagram");
  }, network);
  await page.goto("/");
  await expect(page.locator(".linewatch-shell")).toHaveAttribute("data-network", network);
  await expect(page.locator(stageSelector(network))).toHaveAttribute("data-raster-map-ready", "true");
  await page.getByRole("button", { name: "Center map view", exact: true }).click();
  await settle(page);
}

/** Waits for any camera motion or gesture to end. */
async function settle(page: Page) {
  await expect.poll(() => page.evaluate(() =>
    document.querySelector('[data-map-gesture-active="true"], [data-map-camera-moving="true"]') === null,
  ), { timeout: 4_000 }).toBe(true);
  await page.waitForTimeout(250);
}

/** The stage's committed camera: scale and translation. */
function camera(page: Page, network: NetworkId) {
  return page.locator(stageSelector(network)).evaluate((stage) => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(stage).transform);
    return { scale: matrix.a, x: matrix.e, y: matrix.f };
  });
}

/** Where a screen point falls across the stage's box, as fractions: fixed by a zoom about that point. */
function stageFractionAt(page: Page, network: NetworkId, point: Point) {
  return page.locator(stageSelector(network)).evaluate((stage, point) => {
    const box = stage.getBoundingClientRect();
    return { x: (point.x - box.left) / box.width, y: (point.y - box.top) / box.height, width: box.width, height: box.height };
  }, point);
}

const SKIP_TARGETS = "button, a, input, [role='button'], [data-map-impact-kind], [data-station-id], [data-station-label-id], .overlap-indicator, .map-segment-hit-target, [data-overlay-interaction-target]";

/** A point on open map, clear of targets and controls, with room around it. */
function blankPoint(page: Page, network: NetworkId): Promise<Point> {
  return page.evaluate(({ selector, skip }) => {
    const viewport = document.querySelector(selector)!;
    const box = viewport.getBoundingClientRect();
    for (const y of [0.5, 0.35, 0.65, 0.25, 0.75]) {
      for (const x of [0.6, 0.7, 0.5, 0.8, 0.4]) {
        const point = { x: box.left + box.width * x, y: box.top + box.height * y };
        const hit = document.elementFromPoint(point.x, point.y);
        if (hit && viewport.contains(hit) && !hit.closest(skip)) return point;
      }
    }
    throw new Error("no open map point");
  }, { selector: viewportSelector(network), skip: SKIP_TARGETS });
}

/**
 * A visible point on a line alert whose target is on top there. `horizontal`
 * keeps sideways drags on it; `clearOfStations` keeps a tap's touch
 * adjustment from snapping to a nearby station target.
 */
function alertPoint(page: Page, network: NetworkId, { horizontal = false, clearOfStations = false } = {}) {
  return page.evaluate(({ selector, horizontal, clearOfStations }) => {
    const viewport = document.querySelector(selector)!;
    const box = viewport.getBoundingClientRect();
    const stationBoxes = [...viewport.querySelectorAll(".station-hit-target")]
      .map((target) => target.getBoundingClientRect());
    const nearStation = (point: { x: number; y: number }) => stationBoxes.some((rect) =>
      point.x > rect.left - 24 && point.x < rect.right + 24 && point.y > rect.top - 24 && point.y < rect.bottom + 24);
    for (const path of document.querySelectorAll<SVGPathElement>(`${selector} .map-segment-hit-target`)) {
      const length = path.getTotalLength();
      const at = (fraction: number) => path.getPointAtLength(length * fraction).matrixTransform(path.getScreenCTM()!);
      for (let step = 4; step <= 36; step += 1) {
        const point = at(step / 40);
        if (horizontal) {
          const before = at((step - 4) / 40);
          const after = at((step + 4) / 40);
          if (Math.abs(after.y - before.y) > Math.abs(after.x - before.x) * 0.2) continue;
        }
        const mx = Math.min(200, box.width * 0.15), my = Math.min(150, box.height * 0.15);
        if (point.x < box.left + mx || point.x > box.right - mx || point.y < box.top + my || point.y > box.bottom - my) continue;
        if (clearOfStations && nearStation(point)) continue;
        if (document.elementFromPoint(point.x, point.y) === path) {
          return { x: point.x, y: point.y, id: path.dataset.mapImpactId!, kind: path.dataset.mapImpactKind! };
        }
      }
    }
    throw new Error("no visible line alert");
  }, { selector: viewportSelector(network), horizontal, clearOfStations });
}

/**
 * A visible station target on top at its centre, away from the viewport's
 * edges, with its name. `named` takes only a station whose name is drawn on
 * the map (it has a name target).
 */
function stationPoint(page: Page, network: NetworkId, { named = false } = {}) {
  return page.evaluate(({ selector, named }) => {
    const viewport = document.querySelector(selector)!;
    const box = viewport.getBoundingClientRect();
    const targets = viewport.querySelectorAll<SVGGraphicsElement>(".station-hit-target");
    for (const target of targets) {
      const rect = target.getBoundingClientRect();
      const point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      const mx = Math.min(300, box.width * 0.15), my = Math.min(200, box.height * 0.15);
      if (point.x < box.left + mx || point.x > box.right - mx || point.y < box.top + my || point.y > box.bottom - my) continue;
      const hit = document.elementFromPoint(point.x, point.y);
      if (hit !== target && !target.contains(hit)) continue;
      const id = target.dataset.stationId ?? "";
      if (named && !viewport.querySelector(`[data-station-label-id="${CSS.escape(id)}"]`)) continue;
      const name = (target.getAttribute("aria-label") ?? "").replace(/ station details$/, "");
      return { ...point, name };
    }
    throw new Error("no visible station target");
  }, { selector: viewportSelector(network), named });
}

/** A visible overlap badge on top at its centre. */
function badgePoint(page: Page, network: NetworkId) {
  return page.evaluate((selector) => {
    for (const badge of document.querySelectorAll<SVGGraphicsElement>(`${selector} .overlap-indicator`)) {
      const rect = badge.getBoundingClientRect();
      const point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      const hit = document.elementFromPoint(point.x, point.y);
      if (hit?.closest(".overlap-indicator") === badge) return { ...point, label: badge.getAttribute("aria-label") ?? "" };
    }
    throw new Error("no visible overlap badge");
  }, viewportSelector(network));
}

/**
 * Drags left and releases while still moving. The last move and the release
 * go out together over CDP: Playwright's mouse steps can arrive 70 ms apart,
 * and a release that late after the last move is a stop, not a fling.
 */
async function fling(page: Page, from: Point, steps = 10, stepPx = 30) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "mousePressed" | "mouseMoved" | "mouseReleased", x: number) =>
    cdp.send("Input.dispatchMouseEvent", {
      type, x, y: from.y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1,
    });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x, y: from.y, button: "none" });
  await send("mousePressed", from.x);
  for (let i = 1; i < steps; i += 1) await send("mouseMoved", from.x - i * stepPx);
  const last = from.x - steps * stepPx;
  await Promise.all([send("mouseMoved", last), send("mouseReleased", last)]);
  await cdp.detach();
}

/** One wheel event at a point; `ctrlKey` is how browsers report a trackpad pinch. */
async function wheelAt(page: Page, point: Point, deltaY: number, ctrlKey = false) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseWheel", x: point.x, y: point.y, deltaX: 0, deltaY, modifiers: ctrlKey ? 2 : 0,
  });
  await cdp.detach();
}

const gestureActive = (page: Page) =>
  page.evaluate(() => document.querySelector('[data-map-gesture-active="true"]') !== null);

/**
 * The smoke stub's TTC stations are fixtures, none of them drawn on the
 * authored map. This adds the authored stations, at their prepared dots, so
 * TTC has station names to hover as GO/UP does.
 */
async function withAuthoredTtcStations(page: Page) {
  const geometry = JSON.parse(readFileSync(new URL("../../src/app/map-geometry/ttc.json", import.meta.url), "utf8")) as {
    labels: { stationId: string; name: string }[];
    stations: { id: string; anchors: { x: number; y: number }[] }[];
  };
  const dots = new Map(geometry.stations.map((station) => [station.id, station.anchors[0]]));
  const authored = geometry.labels.flatMap(({ stationId, name }) => {
    const dot = dots.get(`station-${stationId}`);
    return dot ? [{ id: stationId, name, x: dot.x, y: dot.y }] : [];
  });
  await page.route("**/api/stations", async (route) => {
    const data = await (await route.fetch()).json();
    const [template] = data.stations;
    data.stations = [
      ...data.stations,
      ...authored.map(({ id, name, x, y }) => ({
        ...template, id, name, mapX: x, mapY: y, interchange: false,
        hasActiveImpact: false, accessStatus: "available", accessOutageCounts: { elevator: 0, escalator: 0 },
      })),
    ];
    await route.fulfill({ json: data });
  });
}

/** The station details panel; GO/UP's names itself a regional station. */
const stationDetails = (page: Page, name: string) =>
  page.getByRole("complementary", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( regional)? station details$`) });

/**
 * Gives the demo account a commute on the map's network and returns its label.
 * The account's own commute is on TTC; GO/UP gets Union to Long Branch.
 */
async function withMapCommute(page: Page, network: NetworkId, regionalAlerts: { id: string; lineId: string; title: string }[] = []) {
  if (network === "ttc") return "Morning commute";
  const stationIds = ["union", "exhibition", "mimico", "long-branch"];
  const segmentIds = stationIds.slice(1).map((stationId, index) => `segment-lw-${stationIds[index]}-${stationId}`);
  await page.route("**/api/account/commutes", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = await response.json();
    const [template] = body.commutes ?? [];
    if (template) {
      const path = {
        ...template.outboundLeg.path,
        stationIds,
        segmentIds,
        segmentHops: segmentIds.map((segmentId, index) => ({
          segmentId, lineId: "regional-lw", fromStationId: stationIds[index], toStationId: stationIds[index + 1],
        })),
        lineIds: ["regional-lw"],
        transferStationIds: [],
        weightSource: "regional-topology-estimate",
      };
      const [matched] = template.outboundLeg.impact.matchedImpacts;
      const impact = regionalAlerts.length === 0
        ? { ...template.outboundLeg.impact, status: "clear", severity: "none", matchedImpacts: [] }
        : {
          ...template.outboundLeg.impact,
          matchedImpacts: regionalAlerts.map((alert) => ({
            ...matched, ...alert, kind: "delay", severity: "delay", lineNumber: null, matchedSegmentIds: [segmentIds[0]],
          })),
        };
      const leg = {
        ...template.outboundLeg,
        routeLabel: "Union -> Long Branch",
        fromStationId: "union",
        fromStationName: "Union",
        toStationId: "long-branch",
        toStationName: "Long Branch",
        path,
        impact,
      };
      body.commutes.push({
        ...template,
        id: "commute_regional_union_long_branch",
        label: "Lakeshore commute",
        networkId: "regional",
        originStationId: "union",
        originStationName: "Union",
        destinationStationId: "long-branch",
        destinationStationName: "Long Branch",
        routeLabel: "Union -> Long Branch",
        watchReturnTrip: false,
        outboundLeg: leg,
        returnLeg: undefined,
        path,
        impact,
      });
    }
    await route.fulfill({ response, json: body });
  });
  return "Lakeshore commute";
}

async function openCommutes(page: Page) {
  await page.locator('.desktop-nav-rail [data-dest="more"]').click();
  await page.locator(".desktop-more-panel").getByRole("button", { name: "Demo Account" }).click();
  await expect(page.locator('.desktop-nav-rail [data-dest="sign-in"]')).toHaveAttribute("aria-label", "Account, Signed in");
  await page.locator('.desktop-nav-rail [data-dest="commutes"]').click();
}

/** The fast flash is playing on these overlays, then they settle into breathing. */
async function expectFlashThenBreathe(page: Page, selector: string) {
  const animations = () => page.locator(selector).evaluateAll((elements) => elements.flatMap((element) => element.getAnimations())
    .filter((animation) => animation.playState === "running")
    .map((animation) => (animation as CSSAnimation).animationName));
  await expect.poll(async () => (await animations()).some((name) => /^map-selection-(path|station)-intro$/.test(name)), { timeout: 4_000, intervals: [50] }).toBe(true);
  await expect(page.locator(selector).first()).toHaveClass(/selection-intro-complete/, { timeout: 4_000 });
  expect((await animations()).every((name) => name.endsWith("-breathe"))).toBe(true);
  expect(await animations()).not.toEqual([]);
}

const selectedEmphasis = (page: Page, id?: string) =>
  page.locator(id ? `[data-selected-impact-emphasis="${id}"]` : "[data-selected-impact-emphasis]");

/** The ids of the stations the map's viewport has targets for. */
function stationTargetIds(page: Page, network: NetworkId) {
  return page.evaluate((selector) => [...new Set(
    [...document.querySelectorAll<SVGElement>(`${selector} .station-hit-target`)].map((target) => target.dataset.stationId ?? ""),
  )].sort(), viewportSelector(network));
}

/**
 * The hovered alert's outline cutouts, as the screen centres of each mask's
 * cutout rectangles, with the screen centres of the stations they belong to.
 */
function hoveredOutlineCutouts(page: Page, network: NetworkId, impactId: string, stationIds: readonly string[]) {
  return page.evaluate(({ selector, impactId, stationIds }) => {
    const viewport = document.querySelector(selector)!;
    const outline = viewport.querySelector<SVGGraphicsElement>(
      `.map-impact-hover-foreground[data-map-hover-impact-id="${CSS.escape(impactId)}"]:has(mask)`,
    )!;
    const toScreen = outline.getScreenCTM()!;
    const masks = [...outline.querySelectorAll("mask")].map((mask) => (
      [...mask.querySelectorAll<SVGRectElement>(".map-impact-hover-outline-cutout")].map((rect) => {
        const box = rect.getBBox();
        const point = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(toScreen);
        return { x: point.x, y: point.y };
      })
    ));
    const stations = stationIds.map((stationId) => {
      const rect = viewport.querySelector(`.station-hit-target[data-station-id="${CSS.escape(stationId)}"]`)!.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    return { masks, stations };
  }, { selector: viewportSelector(network), impactId, stationIds });
}

for (const network of MAPS) {
  test.describe(`${network} System Map parity`, () => {
    test.beforeEach(async ({ request }) => {
      await setStubMode(request, "regional-live");
    });

    test.describe("pointer", () => {
      test.skip(({ isMobile }) => isMobile, "mouse hover and wheel");
      test.use({ viewport: { width: 2048, height: 1164 } });

      test("hovering a line alert lights its hover copy; leaving ends it", async ({ page }) => {
        await openMap(page, network);
        const alert = await alertPoint(page, network);
        await page.mouse.move(alert.x, alert.y);
        const hovered = page.locator(`[data-map-hover-impact-id="${alert.id}"][data-map-impact-hovered="true"]`);
        await expect(hovered.first()).toBeAttached();
        const blank = await blankPoint(page, network);
        await page.mouse.move(blank.x, blank.y);
        await expect(page.locator('[data-map-impact-hovered="true"]')).toHaveCount(0);
      });

      test("a line alert's hover fades in and out by a written opacity, then leaves rendering", async ({ page }) => {
        // The outline and raised copy used to appear and vanish in one frame.
        // They fade (map-overlays/hover-fade.ts) without a CSS animation, which
        // would give the group a map-sized GPU layer (rule 5).
        await openMap(page, network);
        const alert = await alertPoint(page, network);
        const foreground = { alert: `[data-system-map=${network}] .map-impact-hover-foreground[data-map-hover-impact-id="${alert.id}"]` };
        let stop = await startHoverFadeProbe(page, foreground);
        await page.mouse.move(alert.x, alert.y);
        let frames = (await stop()).map((frame) => frame.alert);
        expectFadedThrough(frames, "fading in");
        expectSettledShown(frames, "hovered");

        const blank = await blankPoint(page, network);
        stop = await startHoverFadeProbe(page, foreground);
        await page.mouse.move(blank.x, blank.y);
        frames = (await stop()).map((frame) => frame.alert);
        expectFadedThrough(frames, "fading out");
        expect(frames.flat().filter((sample) => sample.fading === "out" && !sample.displayed), "shown while fading out").toEqual([]);
        expectSettledHidden(frames, "left");
      });

      test("moving between chooser rows crossfades their alerts, and the group outline fades out", async ({ page }) => {
        await openMap(page, network);
        const group = `[data-system-map=${network}] .map-impact-preview-outline`;
        let stop = await startHoverFadeProbe(page, { group });
        const badge = await badgePoint(page, network);
        await page.mouse.click(badge.x, badge.y);
        const chooser = page.getByRole("dialog", { name: /^Choose Alert on / });
        await expect(chooser).toBeVisible();
        let frames = await stop();
        expectFadedThrough(frames.map((frame) => frame.group), "the group outline fading in");
        expectSettledShown(frames.map((frame) => frame.group), "the group outline");

        // Two rows whose alerts draw line hover copies (station alerts light rings instead).
        const ids = await chooser.locator(".overlap-chooser-choice").evaluateAll((rows, network) => rows
          .map((row) => row.getAttribute("data-overlap-choice-id")!)
          .filter((id) => document.querySelector(`[data-system-map=${network}] .map-impact-hover-foreground[data-map-hover-impact-id="${CSS.escape(id)}"]`)), network);
        expect(ids.length, "two line alerts in the chooser").toBeGreaterThanOrEqual(2);
        const row = (id: string) => chooser.locator(`.overlap-chooser-choice[data-overlap-choice-id="${id}"]`);
        const foreground = (id: string) => `[data-system-map=${network}] .map-impact-hover-foreground[data-map-hover-impact-id="${id}"]`;
        stop = await startHoverFadeProbe(page, { first: foreground(ids[0]), group });
        await row(ids[0]).hover();
        frames = await stop();
        expectSettledShown(frames.map((frame) => frame.first), "the first row's alert");
        expectFadedThrough(frames.map((frame) => frame.group), "the group outline fading out");
        expectSettledHidden(frames.map((frame) => frame.group), "the group outline");

        stop = await startHoverFadeProbe(page, { first: foreground(ids[0]), second: foreground(ids[1]) });
        await row(ids[1]).hover();
        frames = await stop();
        expect(frames.flat().flatMap((frame) => [...frame.first, ...frame.second]).filter((sample) => sample.animations > 0)).toEqual([]);
        expect(frames.some((frame) => (
          frame.first.length > 0 && frame.second.length > 0
          && frame.first.every((sample) => sample.displayed && sample.opacity > 0.02 && sample.opacity < 0.98)
          && frame.second.every((sample) => sample.displayed && sample.opacity > 0.02 && sample.opacity < 0.98)
        )), "both alerts drawn part way through one crossfade").toBe(true);
        expectSettledHidden(frames.map((frame) => frame.first), "the first row's alert");
        expectSettledShown(frames.map((frame) => frame.second), "the second row's alert");
      });

      test("a hovered alert's outline stops at the manifest's outline cutouts, over their stations", async ({ page }) => {
        // GO/UP cuts out Union's pill; TTC names none, so its outlines have none.
        const stationIds = MAP_MANIFESTS[NETWORK_MAPS[network]].outlineCutouts?.stationIds ?? [];
        await openMap(page, network);
        const alert = await alertPoint(page, network);
        await page.mouse.move(alert.x, alert.y);
        await expect(page.locator(`[data-map-hover-impact-id="${alert.id}"][data-map-impact-hovered="true"]`).first()).toBeAttached();
        const { masks, stations } = await hoveredOutlineCutouts(page, network, alert.id, stationIds);
        // The outline's two masks (core and edge) each cut out every named station.
        expect(masks).toHaveLength(2);
        for (const cutouts of masks) {
          expect(cutouts).toHaveLength(stationIds.length);
          cutouts.forEach((cutout, index) => {
            expect(Math.hypot(cutout.x - stations[index].x, cutout.y - stations[index].y)).toBeLessThan(4);
          });
        }
      });

      test("pressing a line alert selects it; pressing open map clears it", async ({ page }) => {
        await openMap(page, network);
        const alert = await alertPoint(page, network);
        await page.mouse.click(alert.x, alert.y);
        await expect(selectedEmphasis(page, alert.id).first()).toBeAttached();
        await settle(page);
        const blank = await blankPoint(page, network);
        await page.mouse.click(blank.x, blank.y);
        await expect(selectedEmphasis(page)).toHaveCount(0);
      });

      test("selecting a line alert leaves the map's drawing still while the camera flies; its emphasis follows the landing", async ({ page }) => {
        // Drawing a long alert's emphasis as the flight started repainted it
        // across the whole map and made the flight hitch and flicker (worse
        // the longer the alert). Overlays now change only while the camera is
        // still, as they do for a station.
        await openMap(page, network);
        await page.evaluate((network) => {
          const root = document.querySelector(`[data-system-map=${network}]`)!;
          const plane = root.querySelector(".map-overlay-plane")!;
          const record = { flights: 0, changesInFlight: [] as string[] };
          (window as unknown as { __flight: typeof record }).__flight = record;
          let moving = false;
          new MutationObserver(() => {
            const next = root.getAttribute("data-map-camera-moving") === "true";
            if (next && !moving) record.flights += 1;
            moving = next;
          }).observe(root, { attributes: true, attributeFilter: ["data-map-camera-moving"] });
          new MutationObserver((mutations) => {
            if (!moving) return;
            for (const mutation of mutations) {
              const target = mutation.target as Element;
              record.changesInFlight.push(`${mutation.type}:${mutation.attributeName ?? ""}:${target.getAttribute?.("class") ?? target.nodeName}`);
            }
          }).observe(plane, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "d"] });
        }, network);
        const alert = await alertPoint(page, network);
        await page.mouse.click(alert.x, alert.y);
        await settle(page);
        await expect(selectedEmphasis(page, alert.id).first()).toBeAttached();
        const record = await page.evaluate(() => (window as unknown as { __flight: { flights: number; changesInFlight: string[] } }).__flight);
        expect(record.flights, "selecting the alert flew the camera").toBeGreaterThan(0);
        expect(record.changesInFlight).toEqual([]);
      });

      test("moving the selection to another alert replays the fast intro on the new alert's flash", async ({ page }) => {
        // The intro key used to switch as soon as the selection did, while the
        // previous alert's flash was still drawn; that flash finished the new
        // key's intro and the new alert went straight to breathing.
        await openMap(page, network);
        const chooser = page.getByRole("dialog", { name: /^Choose Alert on / });
        const choose = async (index: number) => {
          const badge = await badgePoint(page, network);
          await page.mouse.click(badge.x, badge.y);
          await expect(chooser).toBeVisible();
          await chooser.locator(".overlap-chooser-choice").nth(index).click();
          await expect(chooser).toHaveCount(0);
        };
        const introState = () => page.evaluate(() => {
          const flash = document.querySelector<SVGPathElement>(".asset-alert-path.map-selection-flash");
          if (!flash) return null;
          return {
            id: flash.dataset.selectedImpactEmphasis,
            complete: flash.classList.contains("selection-intro-complete"),
            intro: flash.getAnimations().some((animation) => (animation as CSSAnimation).animationName === "map-selection-path-intro"),
          };
        });
        await choose(0);
        await settle(page);
        await expect.poll(introState).toMatchObject({ complete: false, intro: true });
        const first = (await introState())!.id;
        await choose(1);
        await settle(page);
        await expect.poll(async () => (await introState())?.id).not.toBe(first);
        await expect.poll(introState).toMatchObject({ complete: false, intro: true });
      });

      test("the selected alert's card glows in step with its map flash", async ({ page }) => {
        // Same four fast pulses on both; the card used to start when the
        // alert was selected and the flash only when the camera landed.
        await openMap(page, network);
        const alert = await alertPoint(page, network);
        await page.mouse.click(alert.x, alert.y);
        await settle(page);
        const phase = () => page.evaluate((id) => {
          const flash = document.querySelector(`[data-selected-impact-emphasis="${CSS.escape(id)}"]`);
          const flashIntro = flash?.getAnimations().find((animation) => (animation as CSSAnimation).animationName === "map-selection-path-intro");
          const card = document.querySelector(`.highlight-active-card[data-impact-card-id="${CSS.escape(id)}"]`);
          const glow = document.getAnimations().find((animation) => {
            const effect = animation.effect as KeyframeEffect | null;
            return effect?.target === card && effect?.pseudoElement === "::after";
          });
          if (!flashIntro || !glow) return null;
          const glowDelay = Number((glow.effect as KeyframeEffect).getTiming().delay ?? 0);
          // Time into each one's pulses, read at the same instant.
          return Math.abs((Number(glow.currentTime) - glowDelay) - Number(flashIntro.currentTime));
        }, alert.id);
        await expect.poll(phase, { timeout: 4_000 }).not.toBeNull();
        expect(await phase()).toBeLessThan(20);
      });

      test("a pressed line alert shows no hover outline once the cursor leaves it", async ({ page }) => {
        await openMap(page, network);
        const alert = await alertPoint(page, network);
        await page.mouse.click(alert.x, alert.y);
        await expect(selectedEmphasis(page, alert.id).first()).toBeAttached();
        // The press focused the alert's target; that focus is not a hover,
        // so leaving the alert ends its outline while the selection flashes.
        await settle(page);
        const blank = await blankPoint(page, network);
        await page.mouse.move(blank.x, blank.y, { steps: 6 });
        await expect(page.locator('[data-map-impact-hovered="true"]')).toHaveCount(0);
      });

      test("hovering a station rings it; pressing it opens its details", async ({ page }) => {
        await openMap(page, network);
        const station = await stationPoint(page, network);
        await page.mouse.move(station.x, station.y);
        await expect(page.locator(`${stageSelector(network)} .station-hover-indicator.active`).first()).toBeAttached();
        await page.mouse.click(station.x, station.y);
        await expect(stationDetails(page, station.name)).toBeVisible();
        await expect(page.locator(`${stageSelector(network)} .station-hover-indicator.active`)).toHaveCount(0);
      });


      test("pressing an overlap badge opens the chooser; a choice selects its alert; Escape closes it", async ({ page }) => {
        await openMap(page, network);
        const badge = await badgePoint(page, network);
        await page.mouse.click(badge.x, badge.y);
        const chooser = page.getByRole("dialog", { name: /^Choose Alert on / });
        await expect(chooser).toBeVisible();
        const choices = chooser.locator(".overlap-chooser-choice");
        expect(await choices.count()).toBeGreaterThan(1);
        await page.keyboard.press("Escape");
        await expect(chooser).toHaveCount(0);

        // Focus returns to the badge, which pans it clear of the map's controls if they cover it.
        await settle(page);
        const again = await badgePoint(page, network);
        await page.mouse.click(again.x, again.y);
        await expect(chooser).toBeVisible();
        await chooser.locator(".overlap-chooser-choice").first().click();
        await expect(chooser).toHaveCount(0);
        await expect(selectedEmphasis(page).first()).toBeAttached();
      });

      test("a chooser's kind filter narrows its rows and the group outline; the card holds still", async ({ page }) => {
        // Two more delays on the map's first overlap of two kinds give its badge four or more alerts.
        await page.route(`**/api/dashboard?network=${network}*`, async (route) => {
          const response = await route.fetch();
          const body = await response.json();
          type Impact = { kind: string; cardId: string };
          const segment = body.map.segments.find((candidate: { impacts?: Impact[] }) => (
            new Set((candidate.impacts ?? []).map((impact) => impact.kind)).size > 1
          ));
          const lineNumber = [...body.activeAlerts, ...body.delays, ...body.plannedClosures]
            .find((record: { lineId: string }) => record.lineId === segment.lineId)?.lineNumber;
          for (const index of [1, 2]) {
            const id = `parity-filter-delay-${index}`;
            segment.impacts.push({ kind: "delay", cardId: id, travelDirection: "bidirectional", sourceAlertIds: [id] });
            body.delays.push({ ...body.delays[0], id, title: `Parity delay ${index}`, lineId: segment.lineId, lineNumber, affectedSegmentIds: [segment.id] });
          }
          await route.fulfill({ response, json: body });
        });
        await openMap(page, network);
        const badgeOfFour = () => page.evaluate((selector) => {
          for (const indicator of document.querySelectorAll<SVGGraphicsElement>(`${selector} .overlap-indicator`)) {
            const kinds = [...indicator.querySelectorAll("[data-overlap-kind]")];
            const total = kinds.reduce((sum, kind) => sum + Number(kind.getAttribute("data-overlap-kind-count")), 0);
            const rect = indicator.getBoundingClientRect();
            const point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            if (kinds.length > 1 && total >= 4 && document.elementFromPoint(point.x, point.y)?.closest(".overlap-indicator") === indicator) return point;
          }
          throw new Error("no visible overlap badge of two kinds and four alerts");
        }, viewportSelector(network));
        const badge = await badgeOfFour();
        await page.mouse.click(badge.x, badge.y);
        const chooser = page.getByRole("dialog", { name: /^Choose Alert on / });
        await expect(chooser).toBeVisible();
        await expect(chooser.locator(".overlap-chooser-choice").first()).toBeFocused();
        const rows = chooser.locator(".overlap-chooser-choice");
        const total = await rows.count();
        const filters = chooser.getByRole("group", { name: "Filter Alerts" }).getByRole("button");
        await expect(filters.first()).toHaveAccessibleName(`All Alerts, ${total}`);
        await expect(filters.first()).toHaveAttribute("aria-pressed", "true");
        const delays = chooser.getByRole("button", { name: /^Delays, \d+$/ });
        const delayCount = await rows.and(page.locator('[data-overlap-choice-kind="delay"]')).count();
        await expect(delays).toHaveAccessibleName(`Delays, ${delayCount}`);
        const group = page.locator(`[data-system-map=${network}] .map-impact-preview-outline:not([data-map-preview-leaving])`);
        await expect(group).toHaveCount(1);
        expect((await group.getAttribute("data-map-preview-impacts"))!.split(" ")).toHaveLength(total);

        // Measured once the opening scale has finished.
        await expect.poll(() => chooser.evaluate((element) => element.getAnimations().length)).toBe(0);
        const cardBefore = await chooser.boundingBox();
        const sizes = () => filters.evaluateAll((buttons) => buttons.map((button) => {
          const rect = button.getBoundingClientRect();
          return `${rect.width}x${rect.height}`;
        }));
        const sizesBefore = await sizes();
        await delays.click();
        await expect(delays).toHaveAttribute("aria-pressed", "true");
        await expect(rows).toHaveCount(delayCount);
        await expect(rows.and(page.locator('[data-overlap-choice-kind="delay"]'))).toHaveCount(delayCount);
        // The map outlines only the shown alerts.
        await expect.poll(async () => (await group.getAttribute("data-map-preview-impacts"))?.split(" ")
          .every((key) => key.startsWith("delay:"))).toBe(true);
        expect((await group.getAttribute("data-map-preview-impacts"))!.split(" ")).toHaveLength(delayCount);
        expect(await chooser.boundingBox(), "the card keeps its place and size").toEqual(cardBefore);
        expect(await sizes(), "chips keep their size when picked").toEqual(sizesBefore);

        // Picking it again shows every alert; closing ends the filter.
        await delays.click();
        await expect(rows).toHaveCount(total);
        await delays.click();
        await page.keyboard.press("Escape");
        await expect(chooser).toHaveCount(0);
        await expect(group).toHaveCount(0);
        await settle(page);
        const again = await badgeOfFour();
        await page.mouse.click(again.x, again.y);
        await expect(chooser).toBeVisible();
        await expect(rows).toHaveCount(total);
        await expect(filters.first()).toHaveAttribute("aria-pressed", "true");
      });

      test("a wheel notch zooms 1.1 times about the pointer, and a notch back undoes it", async ({ page }) => {
        await openMap(page, network);
        const point = await blankPoint(page, network);
        const before = await camera(page, network);
        const anchor = await stageFractionAt(page, network, point);
        await wheelAt(page, point, -100);
        await settle(page);
        const zoomed = await camera(page, network);
        expect(zoomed.scale / before.scale).toBeCloseTo(1.1, 2);
        // The map point under the pointer stays under it (within 1.5 screen px).
        const anchorAfter = await stageFractionAt(page, network, point);
        expect(Math.abs(anchorAfter.x - anchor.x) * anchorAfter.width).toBeLessThan(1.5);
        expect(Math.abs(anchorAfter.y - anchor.y) * anchorAfter.height).toBeLessThan(1.5);
        await wheelAt(page, point, 100);
        await settle(page);
        const back = await camera(page, network);
        expect(back.scale / before.scale).toBeCloseTo(1, 3);
        expect(Math.abs(back.x - before.x)).toBeLessThan(1.5);
        expect(Math.abs(back.y - before.y)).toBeLessThan(1.5);
      });

      test("a trackpad pinch zooms the map, not the page", async ({ page }) => {
        await openMap(page, network);
        const point = await blankPoint(page, network);
        const before = await camera(page, network);
        await wheelAt(page, point, -40, true);
        await settle(page);
        const after = await camera(page, network);
        expect(after.scale / before.scale).toBeGreaterThan(1.05);
        expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1);
      });

      test("a slow drag pans by the drag distance and does not glide", async ({ page }) => {
        await openMap(page, network);
        const from = await blankPoint(page, network);
        const before = await camera(page, network);
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(from.x - 120, from.y - 60, { steps: 8 });
        await page.waitForTimeout(200);
        await page.mouse.up();
        await settle(page);
        const after = await camera(page, network);
        expect(after.x - before.x).toBeCloseTo(-120, 0);
        expect(after.y - before.y).toBeCloseTo(-60, 0);
        await expect(selectedEmphasis(page)).toHaveCount(0);
      });

      test("a drag released while moving glides on, then ends the gesture", { tag: "@frame-timing" }, async ({ page }) => {
        await openMap(page, network);
        await fling(page, await blankPoint(page, network));
        const released = await camera(page, network);
        expect(await gestureActive(page)).toBe(true);
        await expect.poll(() => gestureActive(page), { timeout: 4_000 }).toBe(false);
        const settled = await camera(page, network);
        expect(released.x - settled.x).toBeGreaterThan(40);
        await page.waitForTimeout(200);
        // The final commit may round to a device pixel; nothing keeps moving.
        expect(Math.abs((await camera(page, network)).x - settled.x)).toBeLessThanOrEqual(1);
      });

      test("a press during a glide stops it and selects nothing", async ({ page }) => {
        await openMap(page, network);
        await fling(page, await blankPoint(page, network));
        expect(await gestureActive(page)).toBe(true);
        const target = await alertPoint(page, network, { horizontal: true });
        await page.mouse.click(target.x, target.y);
        const stopped = await camera(page, network);
        await page.waitForTimeout(300);
        expect(Math.abs((await camera(page, network)).x - stopped.x)).toBeLessThan(0.5);
        expect(await gestureActive(page)).toBe(false);
        await expect(selectedEmphasis(page)).toHaveCount(0);

        // The same press with the map at rest selects the alert.
        const atRest = await alertPoint(page, network, { horizontal: true });
        await page.mouse.click(atRest.x, atRest.y);
        await expect(selectedEmphasis(page, atRest.id).first()).toBeAttached();
      });

      test("with reduced motion, a released drag stops where it is released", async ({ page }) => {
        await openMap(page, network, { reducedMotion: true });
        await fling(page, await blankPoint(page, network));
        const released = await camera(page, network);
        await settle(page);
        expect(Math.abs((await camera(page, network)).x - released.x)).toBeLessThan(0.5);
      });

      test("with reduced motion, a line alert's hover shows and hides at once", async ({ page }) => {
        await openMap(page, network, { reducedMotion: true });
        const alert = await alertPoint(page, network);
        const foreground = { alert: `[data-system-map=${network}] .map-impact-hover-foreground[data-map-hover-impact-id="${alert.id}"]` };
        let stop = await startHoverFadeProbe(page, foreground);
        await page.mouse.move(alert.x, alert.y);
        let frames = (await stop(250)).map((frame) => frame.alert);
        expectNoFade(frames, "shown at once");
        expectSettledShown(frames, "hovered");
        const blank = await blankPoint(page, network);
        stop = await startHoverFadeProbe(page, foreground);
        await page.mouse.move(blank.x, blank.y);
        frames = (await stop(250)).map((frame) => frame.alert);
        expectNoFade(frames, "hidden at once");
        expectSettledHidden(frames, "left");
      });
    });

    test.describe("station names", () => {
      test.skip(({ isMobile }) => isMobile, "mouse hover");
      // The service worker would answer the station requests before the route.
      test.use({ serviceWorkers: "block", viewport: { width: 2048, height: 1164 } });

        test("hovering a station lifts its name", async ({ page }) => {
          if (network === "ttc") await withAuthoredTtcStations(page);
          await openMap(page, network);
          await expect(page.locator(".station-label-hit-target").first()).toBeAttached();
          const station = await stationPoint(page, network, { named: true });
          await page.mouse.move(station.x, station.y);
          await expect(page.locator(`${stageSelector(network)} .raster-station-label-text-hover`)).toHaveAttribute("data-hover-active", "true");
        });
    });

    test.describe("station catalog", () => {
      // The service worker would answer the station requests before the route.
      test.use({ serviceWorkers: "block" });

      test("every station in the network's catalog gets a target", async ({ page }) => {
        // TTC's catalog is the stations API (the stub's undrawn fixtures plus
        // its authored stations); GO/UP's is bundled with the app.
        let catalog = regionalStationSummaries.stations.map(({ id }) => id);
        if (network === "ttc") {
          await withAuthoredTtcStations(page);
          const stations = page.waitForResponse("**/api/stations");
          await openMap(page, network);
          catalog = ((await (await stations).json()) as { stations: { id: string }[] }).stations.map(({ id }) => id);
        } else {
          await openMap(page, network);
        }
        expect(catalog.length).toBeGreaterThan(10);
        await expect.poll(() => stationTargetIds(page, network)).toEqual([...new Set(catalog)].sort());
      });
    });

    test.describe("keyboard", () => {
      test.skip(({ isMobile }) => isMobile, "desktop keyboard");

      test("a station target takes focus, and Enter opens its details", async ({ page }) => {
        await openMap(page, network);
        const station = await stationPoint(page, network);
        const target = page.locator(`${stageSelector(network)} [aria-label="${station.name} station details"]`).first();
        await target.focus();
        await expect(target).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(stationDetails(page, station.name)).toBeVisible();
      });

      test("keyboard focus on a line alert lights its hover copy", async ({ page }) => {
        await openMap(page, network);
        const alert = await alertPoint(page, network);
        // A key press first, so the focus that follows is keyboard focus.
        await page.keyboard.press("Shift");
        await page.locator(`${stageSelector(network)} .map-segment-hit-target[data-map-impact-id="${alert.id}"]`).first().focus();
        await expect(page.locator(`[data-map-hover-impact-id="${alert.id}"][data-map-impact-hovered="true"]`).first()).toBeAttached();
      });

      test("an overlap badge opens its chooser with Enter, and Escape returns focus to it", async ({ page }) => {
        await openMap(page, network);
        const badge = await badgePoint(page, network);
        const indicator = page.locator(`${stageSelector(network)} .overlap-indicator[aria-label="${badge.label}"]`).first();
        await indicator.focus();
        await page.keyboard.press("Enter");
        const chooser = page.getByRole("dialog", { name: /^Choose Alert on / });
        await expect(chooser).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(chooser).toHaveCount(0);
        await expect(page.locator(`${stageSelector(network)} .overlap-indicator:focus`)).toHaveCount(1);
      });
    });

    test.describe("commute preview", () => {
      test.skip(({ isMobile }) => isMobile, "desktop sign-in path");
      // The service worker would answer the commutes request before the route.
      test.use({ serviceWorkers: "block", viewport: { width: 2048, height: 1164 } });

      test("viewing a commute on the map draws its route, endpoint dots and blips", async ({ page }) => {
        const commute = await withMapCommute(page, network);
        await openMap(page, network);
        await openCommutes(page);
        await page.getByRole("button", { name: `View on map for ${commute}` }).click();

        const layer = page.locator(`[data-network-map-layer="${network}"]`);
        const preview = layer.locator("[data-commute-path-preview]");
        await expect(preview).toBeAttached();
        await expect(preview.locator(".commute-path-preview-path")).toHaveAttribute("d", /M/);
        await expect(preview.locator(".commute-path-preview-endpoint")).toHaveCount(2);
        await expect(layer.locator('.station-endpoint-blip[data-commute-path-endpoint="origin"]')).toHaveCount(1);
        await expect(layer.locator('.station-endpoint-blip[data-commute-path-endpoint="destination"]')).toHaveCount(1);
        await page.getByRole("button", { name: /^Back( to My Commutes)?$/ }).first().click();
        await expect(preview).toHaveCount(0);
      });

      test("a commute's View Alert flashes the alert over its route, then breathes, each time", async ({ page }) => {
        // The route used to replace the selection's flash with a still copy.
        const alert = network === "ttc"
          ? { id: "stub-alert-line-1", title: "Suspension" }
          : { id: "regional-demo-lw-corridor-delay", title: "Delay" };
        const commute = await withMapCommute(page, network, [{ id: alert.id, lineId: "regional-lw", title: alert.title }]);
        await openMap(page, network);
        await openCommutes(page);
        const view = page.getByRole("button", { name: new RegExp(`^View .*${alert.title}.* on the map for ${commute}$`) }).first();
        const flash = `[data-network-map-layer="${network}"] [data-selected-impact-emphasis="${alert.id}"]`;
        for (let visit = 0; visit < 2; visit += 1) {
          await view.click();
          await expectFlashThenBreathe(page, flash);
          // Route, then the alert's own artwork, then its flash.
          expect(await page.locator(flash).first().evaluate((element, id) => {
            const layer = element.closest("[data-network-map-layer]")!;
            const after = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
            const tube = layer.querySelector(`[data-selected-commute-impact-overlay="${id}"]`)!;
            return after(layer.querySelector(".commute-path-preview-path")!, tube) && after(tube, element);
          }, alert.id)).toBe(true);
          await page.getByRole("button", { name: /^Back( to My Commutes)?$/ }).first().click();
          await expect(page.locator(flash)).toHaveCount(0);
        }
      });

      test("a commute's View Alert pans, fades the alert in over its route, then flashes, with no jump", { tag: "@frame-timing" }, async ({ page }) => {
        // The alert jumped above the route in one frame, then waited for its flash.
        const id = network === "ttc" ? "stub-alert-line-1" : "regional-demo-lw-corridor-delay";
        const commute = await withMapCommute(page, network, [{ id, lineId: "regional-lw", title: "Delay" }]);
        await openMap(page, network);
        await openCommutes(page);
        const view = page.getByRole("button", { name: new RegExp(`^View (Suspension|Delay) on the map for ${commute}$`) }).first();
        const run = await view.evaluate((element, { id, network }) => new Promise<{
          travelLeft: number; restingGone: boolean; raise: number[]; raiseEnd: number; flashStart: number; cardOffset: number | null;
        }>((resolve) => {
          const map = document.querySelector<HTMLElement>(`[data-system-map=${network}]`)!;
          const stage = map.querySelector(".map-stage")!;
          const place = () => { const m = new DOMMatrixReadOnly(getComputedStyle(stage).transform); return { x: m.e, y: m.f }; };
          const from = place();
          let raisedAt: { x: number; y: number } | null = null;
          const raise: number[] = [];
          let restingGone = false;
          // Read while the fade runs: getAnimations() leaves out a finished one.
          let raiseEnd: number | null = null;
          const started = performance.now();
          const named = (target: Element | null, name: string) => target?.getAnimations({ subtree: true })
            .find((animation) => (animation as CSSAnimation).animationName === name);
          const startOf = (animation: Animation) => Number(animation.startTime) + Number(animation.effect!.getTiming().delay ?? 0);
          const check = () => {
            const copy = map.querySelector(`[data-selected-commute-impact-overlay="${id}"]`);
            restingGone ||= !map.querySelector(`[data-map-alert-line] [data-map-impact-id="${id}"]`);
            if (copy) {
              raisedAt ??= place();
              const fade = named(copy, "commute-alert-raise");
              if (fade && fade.startTime !== null) raiseEnd = startOf(fade) + Number(fade.effect!.getTiming().duration);
              raise.push(Number(getComputedStyle(copy).opacity));
              const flash = named(map.querySelector(`[data-selected-impact-emphasis="${id}"]`), "map-selection-path-intro");
              const glow = named(document.querySelector(`.highlight-active-card[data-impact-card-id="${id}"]`), "selection-card-glow");
              if (raiseEnd !== null && flash && glow && raise.at(-1) === 1 && map.dataset.mapCameraMoving !== "true") {
                const to = place();
                const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
                resolve({
                  travelLeft: distance(raisedAt, to) / distance(from, to), restingGone, raise, raiseEnd,
                  flashStart: startOf(flash), cardOffset: startOf(glow) - startOf(flash),
                });
                return;
              }
            }
            if (performance.now() - started > 5000) resolve({ travelLeft: 1, restingGone, raise, raiseEnd: 0, flashStart: 0, cardOffset: null });
            else requestAnimationFrame(check);
          };
          (element as HTMLElement).click();
          requestAnimationFrame(check);
        }), { id, network });
        // The route's alert keeps its resting artwork, and nothing is raised until the camera looks still.
        expect(run.travelLeft).toBeLessThan(0.02);
        expect(run.restingGone).toBe(false);
        // It fades in from nothing...
        expect(run.raise[0]).toBeLessThan(0.3);
        expect(run.raise.filter((opacity) => opacity > 0.05 && opacity < 0.95).length).toBeGreaterThan(4);
        // ...and flashes a beat after it has appeared, the card's glow with it.
        expect(run.flashStart).toBeGreaterThan(run.raiseEnd);
        expect(run.flashStart - run.raiseEnd).toBeLessThan(250);
        expect(run.cardOffset).not.toBeNull();
        expect(Math.abs(run.cardOffset!)).toBeLessThan(20);
      });

      if (network === "regional") {
        test("a commute's View Alert flashes a station alert", async ({ page }) => {
          const id = "regional-demo-bloor-station-delay";
          const commute = await withMapCommute(page, network, [{ id, lineId: "regional-up", title: "Delay" }]);
          await openMap(page, network);
          await openCommutes(page);
          await page.getByRole("button", { name: new RegExp(`^View .* on the map for ${commute}$`) }).first().click();
          await expectFlashThenBreathe(page, `[data-station-impact-selection-id="${id}"]`);
        });
      }
    });

    test.describe("touch", () => {
      test.skip(({ isMobile }) => !isMobile, "phone taps");

      test("tapping a line alert selects it", async ({ page }) => {
        await openMap(page, network);
        const alert = await alertPoint(page, network, { clearOfStations: true });
        await page.touchscreen.tap(alert.x, alert.y);
        await expect(selectedEmphasis(page, alert.id).first()).toBeAttached();
      });

      test("tapping a station opens its details", async ({ page }) => {
        await openMap(page, network);
        const station = await stationPoint(page, network);
        await page.touchscreen.tap(station.x, station.y);
        await expect(stationDetails(page, station.name)).toBeVisible();
      });

      test("tapping a line alert's status row opens the impact inspector, and View in List its card", async ({ page }) => {
        await openMap(page, network);
        await page.locator(".mobile-service-sheet-handle").press("End");
        const row = page.locator('.current-service-impact:is([data-impact-kind="suspension"], [data-impact-kind="delay"])').first();
        // The stretch's first station: the row, the inspector and the card all name it.
        const from = (await row.locator(".current-service-impact-location > span > span").first().innerText()).trim();
        expect(from).not.toBe("");
        await row.click();
        const inspector = page.getByRole("complementary", { name: "Selected map impact details" });
        await expect(inspector).toBeVisible();
        await expect(inspector).toContainText(from);
        await expect(selectedEmphasis(page).first()).toBeAttached();
        await inspector.getByRole("button", { name: "View in List", exact: true }).click();
        await expect(page.locator(".alert-card.is-active")).toContainText(from);
      });

      test("tapping an overlap badge opens the chooser", async ({ page }) => {
        await openMap(page, network);
        const badge = await badgePoint(page, network);
        await page.touchscreen.tap(badge.x, badge.y);
        await expect(page.getByRole("dialog", { name: /^Choose Alert on / })).toBeVisible();
      });
    });
  });
}
