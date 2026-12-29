import { test, expect, type Page } from "@playwright/test";
import { installDismissedTransientUi, setStubMode } from "./test-support";

// Which controls a phone shows over the map in each view (`mobile-map-view.ts`).
test.use({ serviceWorkers: "block" });

const CONTROLS = {
  legend: ".mobile-legend-pill",
  trains: ".mobile-train-toggle:not(.mobile-layers-toggle)",
  layers: ".mobile-layers-toggle",
  mapSwitch: ".mobile-map-view-toggle",
  zoom: ".mobile-map-controls-group",
  statusSheet: ".mobile-status-peek",
  networkSwitch: ".mobile-network-selector-slot",
  bottomNav: ".mobile-bottom-nav",
} as const;
type Control = keyof typeof CONTROLS;

/** Exactly these controls show; the rest are not in the page, so nothing under a panel can be reached. */
async function expectControls(page: Page, shown: Control[]) {
  await expect(page.locator(".mobile-app-topbar")).toBeVisible();
  for (const [name, selector] of Object.entries(CONTROLS) as Array<[Control, string]>) {
    if (shown.includes(name)) await expect(page.locator(selector).filter({ visible: true }), name).toHaveCount(1);
    else await expect(page.locator(selector), name).toHaveCount(0);
  }
}

type Network = "ttc" | "regional";
type MapView = "diagram" | "geographic";

const homeControls = (mapView: MapView) => (Object.keys(CONTROLS) as Control[]).filter((name) => name !== "layers" || mapView === "geographic");

async function openHome(page: Page, network: Network, mapView: MapView) {
  await page.addInitScript(({ network, mapView }) => {
    localStorage.setItem("linewatch-default-network-v1", network);
    localStorage.setItem("linewatch-map-view-v1", mapView);
  }, { network, mapView });
  await page.goto("/");
  if (mapView === "geographic") {
    await expect(page.locator(".geographic-network-map")).toHaveAttribute("data-status", "ready", { timeout: 20_000 });
  }
  await expectControls(page, homeControls(mapView));
}

async function openHistory(page: Page) {
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByLabel("More LineWatchTO options").getByRole("button", { name: "Alert History", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Alert History", exact: true })).toBeVisible();
}

async function searchFor(page: Page, text: string) {
  const input = page.getByRole("searchbox", { name: "Station Search" });
  await input.click();
  await input.fill(text);
}

const view = (page: Page, title: string) => page.locator(".alert-history-item").filter({ hasText: title }).locator(".alert-history-map-btn");
const chip = (page: Page) => page.locator(".commute-path-preview-chip");

/** History lists an incident by its events' times, and titles it from the latest. */
const pastEvents = ({ title, location, displayDirection, cause, source }: typeof PAST_GO_ALERT) => [
  { id: 2, state: "cleared", label: "Service restored", happenedAt: "2026-08-25T10:27:00-04:00", description: "Service restored.", title, location, displayDirection, cause, source },
  { id: 1, state: "opened", label: "Alert opened", happenedAt: "2026-08-25T09:52:00-04:00", description: "Delays.", title, location, displayDirection, cause, source },
];
const PAST_GO_ALERT = {
  incidentId: "past-go:occurrence:1",
  alertId: "past-go",
  sourceId: "past-go",
  lineId: "regional-br",
  lineNumber: "BR",
  lineName: "Barrie",
  eventType: "delay",
  title: "Signal problem near Maple",
  location: "Maple to King City",
  stationIds: ["maple", "king-city"],
  displayDirection: "Both Ways",
  source: "Metrolinx",
  cause: "Signal Problem",
  status: "cleared",
  latestState: "cleared",
  latestEventAt: "2026-08-25T10:27:00-04:00",
  firstSeenAt: "2026-08-25T09:52:00-04:00",
  lastUpdatedAt: "2026-08-25T10:27:00-04:00",
  clearedAt: "2026-08-25T10:27:00-04:00",
  durationMinutes: 35,
};
const PAST_TTC_ALERT = {
  ...PAST_GO_ALERT,
  incidentId: "past-ttc:occurrence:1",
  alertId: "past-ttc",
  sourceId: "past-ttc",
  lineId: "line-1",
  lineNumber: "1",
  lineName: "Yonge-University",
  title: "Track issue at Davisville",
  location: "Eglinton to Davisville",
  stationIds: ["stub-eglinton", "stub-davisville"],
  source: "TTC Live Alerts",
};

async function stubPastAlert(page: Page, incident: typeof PAST_GO_ALERT) {
  await page.route((url) => url.pathname === "/api/alert-history", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), incidents: [{ ...incident, events: pastEvents(incident) }] } });
  });
}

test.describe("Phone map controls", () => {
  test.beforeEach(async ({ page, request, isMobile }) => {
    test.skip(!isMobile, "Phones only");
    await setStubMode(request, "seeded");
    await installDismissedTransientUi(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
  });

  for (const network of ["ttc", "regional"] as const) {
    for (const mapView of ["diagram", "geographic"] as const) {
      test(`a past alert keeps only the bottom nav (${network}, ${mapView})`, async ({ page, request }) => {
        if (network === "regional") await setStubMode(request, "regional-live");
        const incident = network === "ttc" ? PAST_TTC_ALERT : PAST_GO_ALERT;
        await stubPastAlert(page, incident);
        await openHome(page, network, mapView);
        await openHistory(page);
        await view(page, incident.title).click();
        await expect(chip(page)).toContainText("Cleared Alert");
        await expectControls(page, ["bottomNav"]);

        await chip(page).getByRole("button").click();
        await expect(page.getByRole("heading", { name: "Alert History", exact: true })).toBeVisible();
        await page.locator(".mobile-bottom-nav").getByRole("button", { name: /^Map/ }).click();
        await expectControls(page, homeControls(mapView));
      });
    }
  }

  test("a past notice keeps only the bottom nav", async ({ page }) => {
    await openHome(page, "ttc", "geographic");
    await openHistory(page);
    await page.locator('button[data-mode="surface"]').click();
    await page.getByRole("searchbox", { name: "Search alert history" }).fill("Keele");
    const past = view(page, "41 Keele: Detour via Sheppard");
    await expect(past).toBeEnabled({ timeout: 15_000 });
    await past.click();
    await expect(page.locator("[data-past-notice-chip]")).toBeVisible();
    await expectControls(page, ["bottomNav"]);
  });

  test("a listed notice's strip takes the bottom nav's place", async ({ page }) => {
    await page.route((url) => url.pathname === "/api/surface-notices" && url.searchParams.get("network") !== "regional", (route) => route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: {
        generatedAt: "2026-08-14T15:50:00Z", fresh: true, source: "TTC Live Alerts + GTFS-RT", categories: [],
        notices: [{
          id: "route-only", category: "no-service", routeType: "Bus", routeIds: ["29C"], title: "29 Dufferin: Temporary route change",
          description: "", location: "", stopIds: [], stops: [], direction: null, cause: null, startAt: null, endAt: null,
          updatedAt: "2026-08-14T15:40:00Z", url: null, source: "TTC Live Alerts + GTFS-RT",
        }],
      },
    }));
    await openHome(page, "ttc", "geographic");
    await searchFor(page, "Temporary route change");
    const show = page.locator('.global-search-notice-row[data-notice-map-action="route-only"] .impact-card-map-btn');
    await expect(show).toBeEnabled({ timeout: 15_000 });
    await show.click();
    await expect(page.locator("[data-surface-notice-strip]")).toBeVisible();
    await expectControls(page, []);
  });

  test("a bus route's panel, and a stop opened from it, clear the map controls", async ({ page }) => {
    await openHome(page, "ttc", "geographic");
    await searchFor(page, "29");
    await page.locator("[data-search-group='routes']:visible [data-surface-route-result='ttc:29']").click();
    const route = page.locator("[data-surface-route-panel='ttc:29']");
    await expect(route).toBeVisible();
    await expectControls(page, []);
    // The bottom nav covered the end of the panel.
    await expect.poll(async () => {
      const box = (await route.locator(".station-detail-scroll").boundingBox())!;
      return page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest("[data-surface-route-panel]")), {
        x: box.x + box.width / 2,
        y: page.viewportSize()!.height - 24,
      });
    }).toBe(true);

    await route.locator("[data-surface-route-stop='2034']").click();
    await expect(page.locator("[data-surface-stop-panel='2034']")).toBeVisible();
    await expectControls(page, []);
    await page.goBack();
    await expect(route).toBeVisible();
    await expectControls(page, []);

    await route.getByRole("button", { name: "Close route" }).click();
    await expect(route).toHaveCount(0);
    await expectControls(page, homeControls("geographic"));
  });

  test("a station and a live alert keep the legend", async ({ page }) => {
    await openHome(page, "ttc", "diagram");
    await page.locator("[data-system-map=ttc]").getByRole("button", { name: "Union station details" }).press("Enter");
    await expect(page.locator(".station-detail-panel")).toBeVisible();
    await expectControls(page, ["legend"]);

    await page.goto("/");
    await expect(page.locator("[data-system-map=ttc] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");
    await page.locator("[data-system-map=ttc]").getByRole("button", { name: "reduced-speed-zone: Eglinton to Davisville", exact: true }).press("Enter");
    await expect(page.locator(".mobile-impact-inspector")).toBeVisible();
    await expectControls(page, ["legend"]);
  });

  test("a commute's path keeps only the bottom nav, and Back brings the controls back", async ({ page }) => {
    await openHome(page, "ttc", "diagram");
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Demo Account", exact: true }).click();
    await page.locator('[data-commute-card-id="commute_demo_finch_union"] .commute-route-map-button').click();
    await expect(chip(page)).toBeVisible();
    await expectControls(page, ["bottomNav"]);
    await page.locator(".mobile-bottom-nav").getByRole("button", { name: /^Map/ }).click();
    await expect(chip(page)).toHaveCount(0);
    await expectControls(page, homeControls("diagram"));
  });
});
