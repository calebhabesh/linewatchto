import { test, expect, type Page } from "@playwright/test";
import { installDismissedTransientUi, setStubMode } from "./test-support";

// Plan 18, N6: Alert History's mode selector, its remembered choice, notification
// taps, and View on recorded notices. The API stub serves each mode: rail alerts;
// TTC notices (one still listed, one past naming two Keele St poles, and 55 older
// fillers so the past one is on the second page); a past GO/UP train notice in
// GO/UP's train mode, with an advisory, both listed once Type picks notices.
test.use({ serviceWorkers: "block" });

const MODE_KEY = "linewatch-alert-history-mode-v1";

const LIVE_NOTICE = {
  id: "history-live-29",
  category: "no-service",
  routeType: "Bus",
  routeIds: ["29"],
  title: "29 Dufferin: Buses not stopping at College",
  description: "",
  location: "",
  stopIds: ["2034"],
  stops: [{ stopId: "2034", stopName: "Dufferin St at College St" }],
  direction: null,
  cause: null,
  startAt: null,
  endAt: null,
  updatedAt: "2026-08-25T15:40:00Z",
  url: null,
  source: "TTC Live Alerts + GTFS-RT",
};

async function stubTtcNotices(page: Page) {
  await page.route((url) => url.pathname === "/api/surface-notices" && url.searchParams.get("network") !== "regional", (route) => route.fulfill({
    headers: { "Access-Control-Allow-Origin": "*" },
    json: { generatedAt: "2026-08-25T16:00:00Z", fresh: true, source: "TTC Live Alerts + GTFS-RT", categories: [], notices: [LIVE_NOTICE] },
  }));
}

async function start(page: Page, { network = "ttc", mapView = "geographic", modes }: {
  network?: "ttc" | "regional";
  mapView?: "geographic" | "diagram";
  modes?: Record<string, string>;
} = {}) {
  await page.addInitScript(({ network, mapView, modes, key }) => {
    // Once per tab, so a reload keeps what the test chose since.
    if (sessionStorage.getItem("alert-history-modes-spec")) return;
    sessionStorage.setItem("alert-history-modes-spec", "1");
    localStorage.setItem("linewatch-default-network-v1", network);
    localStorage.setItem("linewatch-map-view-v1", mapView);
    if (modes) localStorage.setItem(key, JSON.stringify(modes));
  }, { network, mapView, modes: modes ?? null, key: MODE_KEY });
}

async function openHistory(page: Page, isMobile: boolean) {
  if (isMobile) {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByLabel("More LineWatchTO options").getByRole("button", { name: "Alert History", exact: true }).click();
  } else {
    await page.locator('.desktop-nav-rail [data-dest="alert-history"]').click();
  }
  await expect(page.getByRole("heading", { name: "Alert History", exact: true })).toBeVisible();
}

const selector = (page: Page) => page.getByRole("group", { name: "Alert History mode" });
const modeButton = (page: Page, mode: "all" | "rail" | "surface") => selector(page).locator(`button[data-mode="${mode}"]`);
const card = (page: Page, title: string) => page.locator(".alert-history-item").filter({ hasText: title });
const cardView = (page: Page, title: string) => card(page, title).locator("button.alert-history-map-btn");
const historyScroll = (page: Page) => page.locator(".alert-history-scroll");
const savedModes = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), MODE_KEY);
const mapSurface = (page: Page) => page.locator(".geographic-network-map > [role='region']");
const pastChip = (page: Page) => page.locator("[data-past-notice-chip]");
const typeFilter = (page: Page) => page.getByRole("button", { name: "Alert type", exact: true });
const pickType = async (page: Page, name: RegExp) => {
  await typeFilter(page).click();
  await page.locator(".alert-history-line-filter-options").getByRole("button", { name }).click();
};

test.describe("Alert History modes", () => {
  test.beforeEach(async ({ page, request, isMobile }) => {
    await setStubMode(request, "seeded");
    await installDismissedTransientUi(page);
    if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("opens in the train mode, and each network remembers its own choice across reloads", async ({ page, isMobile }) => {
    await start(page);
    await page.goto("/");
    await openHistory(page, isMobile);
    await expect(modeButton(page, "rail")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".alert-history-item")).toHaveCount(2);
    expect(await savedModes(page)).toBeNull();

    await modeButton(page, "surface").click();
    await expect(modeButton(page, "surface")).toHaveAttribute("aria-pressed", "true");
    await expect(card(page, LIVE_NOTICE.title)).toBeVisible();
    expect(await savedModes(page)).toEqual({ ttc: "surface" });

    await page.evaluate(() => localStorage.setItem("linewatch-default-network-v1", "regional"));
    await page.reload();
    await openHistory(page, isMobile);
    // GO/UP has no saved choice: the train mode, its alerts only.
    await expect(modeButton(page, "rail")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".alert-history-item")).toHaveCount(2);
    await expect(card(page, "Barrie station construction notice")).toHaveCount(0);
    await modeButton(page, "all").click();
    await expect(card(page, "Route 31 buses detoured")).toBeVisible();
    expect(await savedModes(page)).toEqual({ ttc: "surface", regional: "all" });

    await page.evaluate(() => localStorage.setItem("linewatch-default-network-v1", "ttc"));
    await page.reload();
    await openHistory(page, isMobile);
    await expect(modeButton(page, "surface")).toHaveAttribute("aria-pressed", "true");
    await expect(card(page, LIVE_NOTICE.title)).toBeVisible();
    await expect(page.locator(".alert-history-item").filter({ hasText: "Track issue at Warden" })).toHaveCount(0);
  });

  test("a notification tap opens the train mode holding its alert without changing a saved choice", async ({ page, isMobile }) => {
    await start(page, { modes: { ttc: "surface" } });
    await page.goto("/?network=ttc&impactKind=delay&impactId=ttc-route-history-1&state=cleared");
    await expect(page.getByRole("heading", { name: "Alert History", exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(modeButton(page, "rail")).toHaveAttribute("aria-pressed", "true");
    await expect(card(page, "Track issue at Warden")).toHaveClass(/notification-target-highlight/);
    expect(await savedModes(page)).toEqual({ ttc: "surface" });

    // Opened again without a tap, the saved choice holds.
    await page.goto("/");
    await openHistory(page, isMobile);
    await expect(modeButton(page, "surface")).toHaveAttribute("aria-pressed", "true");
  });

  test("a listed notice's View opens its Service Notices card, and Back returns to the history as it was", async ({ page, isMobile }) => {
    await stubTtcNotices(page);
    await start(page, { modes: { ttc: "surface" } });
    await page.goto("/");
    await openHistory(page, isMobile);
    const search = page.getByRole("searchbox", { name: "Search alert history" });
    await search.fill("Dufferin");
    await expect(page.locator(".alert-history-item")).toHaveCount(1);

    await expect(cardView(page, LIVE_NOTICE.title)).toHaveText("View");
    await cardView(page, LIVE_NOTICE.title).click();
    const notices = page.locator(".surface-notices-panel");
    await expect(notices.locator(`[data-notice-map-action="${LIVE_NOTICE.id}"]`)).toBeVisible();
    await expect(notices.locator(".surface-notice-selection-glow")).toContainText(LIVE_NOTICE.title);

    await notices.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Alert History", exact: true })).toBeVisible();
    await expect(modeButton(page, "surface")).toHaveAttribute("aria-pressed", "true");
    await expect(search).toHaveValue("Dufferin");
    await expect(page.locator(".alert-history-item")).toHaveCount(1);
  });

  test("a notice history still lists but Service Notices no longer does is shown as a past notice", async ({ page, isMobile }) => {
    // The stub's TTC Service Notices list is fresh and empty.
    await start(page, { modes: { ttc: "surface" } });
    await page.goto("/");
    await openHistory(page, isMobile);
    await cardView(page, LIVE_NOTICE.title).click();
    await expect(pastChip(page)).toContainText(LIVE_NOTICE.title, { timeout: 15_000 });
    await expect(mapSurface(page)).toHaveAttribute("data-surface-selection-layers", /transit-bus-selected-stops/, { timeout: 15_000 });
    await expect(page.locator(".surface-notices-panel")).toHaveCount(0);
    await pastChip(page).getByRole("button", { name: "Back to Alert History" }).click();
    await expect(cardView(page, LIVE_NOTICE.title)).toHaveText("View");
  });

  test("a past notice's View frames its stops from a System Map with a Past Notice chip, and Back restores the history and the System Map", { tag: "@frame-timing" }, async ({ page, isMobile }) => {
    const past = "41 Keele: Detour via Sheppard";
    await start(page, { mapView: "diagram", modes: { ttc: "surface" } });
    await page.goto("/");
    await openHistory(page, isMobile);
    // Second page: 57 notices, 50 a page.
    await expect(page.locator(".alert-history-item")).toHaveCount(50);
    await page.getByRole("button", { name: "Show 7 More" }).click();
    await expect(page.locator(".alert-history-item")).toHaveCount(57);

    const view = cardView(page, past);
    await expect(view).toHaveText("View");
    await expect(view).toBeEnabled({ timeout: 15_000 });
    await view.evaluate((element) => element.scrollIntoView({ block: "center" }));
    expect(await historyScroll(page).evaluate((element) => element.scrollTop)).toBeGreaterThan(200);
    // Cards off screen render at a placeholder height (content-visibility), so the
    // list comes back by where its cards sit, not by scrollTop.
    const cardOffset = () => card(page, past).evaluate((element) => (
      element.getBoundingClientRect().top - element.closest(".alert-history-scroll")!.getBoundingClientRect().top
    ));
    // Read at the press: the click itself can scroll the list a few pixels first.
    await view.evaluate((element) => element.addEventListener("click", () => {
      const list = element.closest(".alert-history-scroll")!;
      const top = element.closest(".alert-history-item")!.getBoundingClientRect().top - list.getBoundingClientRect().top;
      document.documentElement.dataset.leftCardAt = String(top);
    }, { capture: true, once: true }));
    await view.click();
    const offset = Number(await page.evaluate(() => document.documentElement.dataset.leftCardAt));

    await expect(page.locator(".geographic-network-map")).toHaveAttribute("data-status", "ready", { timeout: 20_000 });
    await expect(mapSurface(page)).toHaveAttribute("data-surface-selection-layers", /transit-bus-selected-stops/, { timeout: 15_000 });
    // Never in service colours: the selection draws nothing about service.
    expect(await mapSurface(page).getAttribute("data-surface-selection-layers")).not.toMatch(/detour|alert|service/);
    await expect(pastChip(page)).toContainText("Past Notice");
    await expect(pastChip(page)).toContainText(past);
    await expect(page.locator("[data-surface-notice-strip]")).toHaveCount(0);
    // One stop panel would say what serves it now; a past notice opens none.
    await expect(page.locator("[data-surface-stop-panel]")).toHaveCount(0);
    if (isMobile) await expect(historyScroll(page)).toHaveCount(0);
    else await expect(view).toHaveText("Back");

    await pastChip(page).getByRole("button", { name: "Back to Alert History" }).click();
    await expect(pastChip(page)).toHaveCount(0);
    await expect(page.locator('[data-map-view-layer="geographic"]')).toHaveAttribute("data-map-view-parked", "true");
    await expect(page.locator(".geographic-network-map")).toBeHidden();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("linewatch-map-view-v1"))).toBe("diagram");
    await expect(modeButton(page, "surface")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".alert-history-item")).toHaveCount(57);
    await expect(cardView(page, past)).toHaveText("View");
    await expect.poll(async () => Math.abs(await cardOffset() - offset)).toBeLessThan(2);
  });

  test("browser Back ends a past notice's View and leaves no entry behind", async ({ page, isMobile }) => {
    const past = "41 Keele: Detour via Sheppard";
    await start(page, { modes: { ttc: "surface" } });
    await page.goto("/");
    await openHistory(page, isMobile);
    await page.getByRole("searchbox", { name: "Search alert history" }).fill("Keele");
    const depth = () => page.evaluate(() => window.history.state?.linewatchNavigation?.depth);
    const historyDepth = await depth();
    await expect(cardView(page, past)).toBeEnabled({ timeout: 15_000 });
    await cardView(page, past).click();
    await expect(mapSurface(page)).toHaveAttribute("data-surface-selection-layers", /selected-stops/, { timeout: 15_000 });
    expect(await depth()).toBe(historyDepth + 1);

    await page.goBack();
    await expect(pastChip(page)).toHaveCount(0);
    await expect(mapSurface(page)).not.toHaveAttribute("data-surface-selection-layers");
    await expect(cardView(page, past)).toHaveText("View");
    await expect(page.getByRole("searchbox", { name: "Search alert history" })).toHaveValue("Keele");
    expect(await depth()).toBe(historyDepth);
  });

  test("GO/UP's train mode opens on its alerts, with every notice under Type", async ({ page, isMobile }) => {
    await start(page, { network: "regional" });
    await page.goto("/");
    await openHistory(page, isMobile);
    const summary = page.locator(".filter-result-count");
    const options = page.locator(".alert-history-line-filter-options");
    await expect(page.locator(".alert-history-item")).toHaveCount(2);
    await expect(card(page, "Barrie station construction notice")).toHaveCount(0);
    await expect(card(page, "Ride into the new year")).toHaveCount(0);
    await expect(summary).toHaveText("Showing 2 of 2 matching GO/UP Rail alerts");
    await expect(typeFilter(page)).toHaveText("All Alerts2");

    await typeFilter(page).click();
    await expect(options.locator(".alert-history-type-group-header")).toHaveText(["Alerts", "Notices"]);
    await expect(options.getByRole("button")).toHaveText([
      "All Alerts2", "Delay1", "Reduced Speed Zone1", "All Notices2", "Advisory1", "Service Change1",
    ]);
    await options.getByRole("button", { name: /^All Notices/ }).click();
    await expect(typeFilter(page)).toHaveText("All Notices2");
    await expect(page.locator(".alert-history-item")).toHaveCount(2);
    await expect(card(page, "Barrie station construction notice")).toBeVisible();
    await expect(card(page, "Ride into the new year").locator(".alert-history-status-label")).toHaveText("No Longer Listed");
    await expect(summary).toHaveText("Showing 2 of 2 matching GO/UP Rail notices");

    // All lists both together, so it has no All Notices: the choice falls back to everything.
    await modeButton(page, "all").click();
    await expect(typeFilter(page)).toContainText("All Types");
    await expect(card(page, "Ride into the new year")).toBeVisible();
    await expect(card(page, "Track issue at Warden")).toBeVisible();
    await modeButton(page, "rail").click();
    await expect(typeFilter(page)).toHaveText("All Alerts2");
  });

  for (const network of ["ttc", "regional"] as const) {
    test(`switching the ${network} mode keeps the filters as they are until its records arrive`, async ({ page, isMobile }) => {
      await start(page, { network });
      await page.goto("/");
      await openHistory(page, isMobile);
      await expect(page.locator(".alert-history-item")).toHaveCount(2);
      const chips = page.locator(".alert-history-filter-chip");
      const type = typeFilter(page);
      const before = { chips: await chips.allTextContents(), type: await type.textContent() };
      expect(before.chips[0]).toBe("All2");

      let release = () => {};
      const held = new Promise<void>((resolve) => { release = resolve; });
      await page.route((url) => url.pathname === "/api/alert-history" && url.searchParams.get("mode") === "all", async (route) => {
        await held;
        await route.continue();
      });
      await modeButton(page, "all").click();
      await expect(modeButton(page, "all")).toHaveAttribute("aria-pressed", "true");
      // A slow answer says so in the list; the filters hold their counts and size.
      await expect(page.locator(".alert-history-loading")).toBeVisible();
      await expect(page.locator(".alert-history-item")).toHaveCount(0);
      expect(await chips.allTextContents()).toEqual(before.chips);
      expect(await type.textContent()).toBe(before.type);

      release();
      await expect(page.locator(".alert-history-loading")).toHaveCount(0);
      await expect(chips.first()).not.toHaveText(before.chips[0]);
    });
  }

  test("a quiet 24 hours offers a longer range, and a failed request offers a retry and never reads as quiet", async ({ page, isMobile }) => {
    await start(page);
    let failing = false;
    await page.route((url) => url.pathname === "/api/alert-history", async (route) => {
      if (failing) return route.fulfill({ status: 503, body: "" });
      if (new URL(route.request().url()).searchParams.get("period") !== "24h") return route.continue();
      const response = await route.fetch();
      return route.fulfill({ response, json: { ...await response.json(), incidents: [] } });
    });
    await page.goto("/");
    await openHistory(page, isMobile);
    await expect(page.getByRole("button", { name: "24 Hours", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("No Subway & LRT alerts in the last 24 hours.")).toBeVisible();
    await page.getByRole("button", { name: "Show Last 7 Days", exact: true }).click();
    await expect(page.locator(".alert-history-item")).toHaveCount(2);
    await expect(page.locator(".alert-history-day").first()).toBeVisible();

    const search = page.getByRole("searchbox", { name: "Search alert history" });
    await search.fill("nothing matches this");
    await page.getByRole("button", { name: "Clear Filters", exact: true }).click();
    await expect(search).toHaveValue("");
    await expect(page.locator(".alert-history-item")).toHaveCount(2);

    failing = true;
    await page.getByRole("button", { name: "30 Days", exact: true }).click();
    await expect(page.getByText("Alert history couldn't be loaded.")).toBeVisible();
    await expect(page.locator(".alert-history-filter-chip").first()).toHaveText("All");
    failing = false;
    await page.getByRole("button", { name: "Try Again", exact: true }).click();
    await expect(page.locator(".alert-history-item")).toHaveCount(2);
  });

  test("anywhere in a dropdown's box opens it", async ({ page, isMobile }) => {
    await start(page);
    await page.goto("/");
    await openHistory(page, isMobile);
    await expect(page.locator(".alert-history-item")).toHaveCount(2);
    await page.locator(".alert-history-line-filter").first().click({ position: { x: 4, y: 4 } });
    await expect(page.locator(".alert-history-line-filter-options")).toBeVisible();
  });

  test("GO/UP train notices have no View", async ({ page, isMobile }) => {
    await start(page, { network: "regional" });
    await page.goto("/");
    await openHistory(page, isMobile);
    await pickType(page, /^All Notices/);
    await expect(card(page, "Barrie station construction notice")).toBeVisible();
    await expect(cardView(page, "Barrie station construction notice")).toHaveCount(0);
  });

  test("no page overflow in any mode", async ({ page, isMobile }) => {
    await page.setViewportSize(isMobile ? { width: 360, height: 740 } : { width: 1440, height: 900 });
    await start(page);
    await page.goto("/");
    await openHistory(page, isMobile);
    for (const mode of ["all", "rail", "surface"] as const) {
      await modeButton(page, mode).click();
      await expect(modeButton(page, mode)).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator(".alert-history-item").first()).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${mode} at ${isMobile ? 360 : 1440}px`).toBeLessThanOrEqual(0);
      const title = page.getByRole("heading", { name: "Alert History", exact: true });
      expect(await title.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    }
  });
});
