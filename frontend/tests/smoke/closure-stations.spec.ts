import { expect, test, type Page } from "@playwright/test";
import { installDismissedTransientUi, setStubMode } from "./test-support";

// The page's service worker would answer later loads itself, past the stubbed closures below.
test.use({ serviceWorkers: "block" });

const STOPS = ["Pape", "Donlands", "Greenwood", "Coxwell", "Woodbine", "Main Street", "Victoria Park", "Warden", "Kennedy"];
const id = (name: string) => name.toLowerCase().replaceAll(" ", "-");

test.beforeEach(async ({ page, request, isMobile }) => {
  test.skip(!isMobile, "the phone card's More Details");
  await setStubMode(request, "seeded");
  await installDismissedTransientUi(page);
  await page.setViewportSize({ width: 360, height: 780 });
});

/** Opens a planned Line 2 closure over the last `count` of STOPS in the phone card's More Details. */
async function openClosure(page: Page, count: number) {
  const stops = STOPS.slice(-count);
  await page.route("**/api/dashboard?network=ttc", async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    const segments = STOPS.slice(1).map((name, index) => ({
      ...payload.map.segments[0], id: `line-2-${id(STOPS[index])}-${id(name)}`, lineId: "line-2", label: `${STOPS[index]} to ${name}`,
      stationAId: id(STOPS[index]), stationBId: id(name), impacts: [], overlay: "clear", alertId: null,
    }));
    // One more stop, so the closure is never the whole of the line.
    segments.push({ ...segments[0], id: "line-2-chester-pape", label: "Chester to Pape", stationAId: "chester", stationBId: "pape" });
    const known = new Set([...STOPS, "Chester"].map(id));
    payload.map.stations = [
      ...payload.map.stations.filter((station: { id: string }) => !known.has(station.id)),
      ...[...STOPS, "Chester"].map((name) => ({ ...payload.map.stations[0], id: id(name), name })),
    ];
    payload.map.segments = [...payload.map.segments.filter((segment: { lineId: string }) => segment.lineId !== "line-2"), ...segments];
    payload.activeAlerts = [];
    payload.delays = [];
    payload.plannedClosures = [{
      ...payload.plannedClosures[0], id: "strip-closure", lineId: "line-2", lineNumber: "2", activeNow: false, timingStatus: "upcoming",
      serviceEffect: "suspension", displayDirection: "Eastbound & Westbound",
      location: count === 1 ? stops[0] : `${stops[0]} ⇄ ${stops[count - 1]}`,
      previewSegmentIds: segments.slice(STOPS.length - count, STOPS.length - 1).map((segment) => segment.id),
      previewStationIds: count === 1 ? [id(stops[0])] : [],
    }];
    await route.fulfill({ response, json: payload });
  });
  await page.goto("/?network=ttc&impactKind=planned-closure&impactId=strip-closure");
  const inspector = page.locator("[data-mobile-impact-inspector]");
  await expect(inspector.getByRole("button", { name: "Show more map" })).toBeVisible();
  return inspector;
}

test("a long closure opens a sideways strip of its stations from the direction line", async ({ page }) => {
  const inspector = await openClosure(page, 9);
  const heading = inspector.locator(".impact-route");
  const toggle = inspector.locator(".closure-stations > summary");
  const strip = inspector.getByRole("group", { name: "Stations in This Closure" });
  await expect(toggle).toHaveText("Eastbound & Westbound · 9 Stations");
  await expect(strip).toBeHidden();
  const closedHeight = (await heading.boundingBox())!.height;

  await toggle.click();
  await expect(strip).toBeVisible();
  await expect(strip.getByRole("listitem")).toHaveText(STOPS.map((name) => new RegExp(`^${name.replace(" ", "\\s+")}\\s*$`)));
  // Nine stops are wider than the phone: the row scrolls, fades where it continues, and the page does not move.
  await expect(strip).toHaveAttribute("data-scroll-more-right", "");
  await strip.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
  await expect(strip).not.toHaveAttribute("data-scroll-more-right");
  await expect(strip).toHaveAttribute("data-scroll-more-left", "");
  await expect(strip.getByRole("listitem").last()).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await toggle.click();
  await expect(strip).toBeHidden();
  // Closed, the line takes no more room than the plain direction text More Map shows.
  await inspector.getByRole("button", { name: "Show more map" }).click();
  await expect(toggle).toHaveCount(0);
  await expect(heading).toContainText("Eastbound & Westbound");
  expect(closedHeight).toBeCloseTo((await heading.boundingBox())!.height, 0);
});

test("two stations are counted without a strip", async ({ page }) => {
  const inspector = await openClosure(page, 2);
  await expect(inspector.locator(".impact-route__direction")).toHaveText("Eastbound & Westbound · 2 Stations");
  await expect(inspector.locator(".closure-stations")).toHaveCount(0);
});

test("one station keeps its plain direction line", async ({ page }) => {
  const inspector = await openClosure(page, 1);
  await expect(inspector.locator(".impact-route__direction")).toHaveText("Eastbound & Westbound");
});
