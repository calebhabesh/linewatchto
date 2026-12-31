import { expect, test, type Page } from "@playwright/test";
import { installDismissedTransientUi, setStubMode } from "./test-support";

// The service worker reads station details past page.route.
test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page, request }) => {
  await setStubMode(request, "seeded");
  await installDismissedTransientUi(page);
  // The stub lists one made-up station; the alert names these two.
  const named = [{ id: "sheppard-yonge", name: "Sheppard-Yonge" }, { id: "don-mills", name: "Don Mills" }];
  await page.route("**/api/stations", async (route) => {
    const body = await (await route.fetch()).json();
    await route.fulfill({ json: { ...body, stations: [...body.stations, ...named.map((station) => ({ ...body.stations[0], ...station }))] } });
  });
  for (const station of named) {
    await page.route((url) => url.pathname === `/api/stations/${station.id}`, async (route) => {
      const response = await route.fetch({ url: route.request().url().replace(station.id, "stub-station") });
      await route.fulfill({ json: { ...await response.json(), ...station } });
    });
  }
});

const card = (page: Page) => page.locator('[data-impact-card-id="stub-delay-line-4"]');
const link = (page: Page, name: string) => page.getByRole("button", { name: `${name}, view station` });
const station = (page: Page) => page.locator(".station-detail-panel:not([data-closing])");

async function openDelays(page: Page, isMobile: boolean) {
  await page.goto("/");
  if (isMobile) {
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await page.locator(".mobile-status-actions").getByRole("button", { name: /Delay/ }).click();
  } else {
    await page.locator(".desktop-status-overview").getByRole("button", { name: /Delays/ }).first().click();
  }
  await expect(card(page)).toBeVisible();
}

test("both stations on an alert card open, and Back returns to the filtered list", async ({ page, isMobile }) => {
  await openDelays(page, isMobile);
  const search = page.getByRole("searchbox", { name: /Delays/i }).first();
  await search.fill("Don Mills");
  for (const name of ["Sheppard-Yonge", "Don Mills"]) {
    await card(page).getByRole("button", { name: `${name}, view station` }).click();
    await expect(station(page)).toContainText(name);
    const back = page.getByRole("button", { name: "Back to Delays" });
    if (name === "Don Mills") await page.goBack();
    else await back.click();
    await expect(back).toHaveCount(0);
    await expect(card(page)).toBeVisible();
    await expect(search).toHaveValue("Don Mills");
  }
  // One more Back leaves the list: opening stations left no steps behind.
  await page.goBack();
  await expect(card(page)).toHaveCount(0);
});

test("Back to a selected card keeps it selected, and Close goes to the map", async ({ page, isMobile }) => {
  if (isMobile) {
    await page.goto("/");
    await page.getByRole("button", { name: "delay: Sheppard-Yonge to Don Mills", exact: true }).dispatchEvent("click");
  } else {
    await openDelays(page, false);
    await card(page).getByRole("button", { name: /^View .* on map$/ }).click();
    await expect(card(page)).toHaveClass(/is-active/);
  }
  const highlight = page.locator('[data-map-highlight-id="stub-delay-line-4"]');
  await expect(highlight).toBeAttached();
  await link(page, "Don Mills").click();
  await expect(station(page)).toContainText("Don Mills");
  await expect(highlight).toHaveCount(0);
  await page.getByRole("button", { name: isMobile ? "Back to Alert" : "Back to Delays" }).click();
  await expect(highlight).toBeAttached();
  if (isMobile) await expect(page.locator("[data-mobile-impact-inspector]")).toBeVisible();
  else await expect(card(page)).toHaveClass(/is-active/);

  await link(page, "Don Mills").click();
  await page.getByRole("button", { name: "Close station details" }).click();
  await expect(station(page)).toHaveCount(0);
  await expect(highlight).toHaveCount(0);
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator("[data-mobile-impact-inspector]")).toHaveCount(0);
});

test("a station name lifts on hover, and the keyboard opens it and returns to it", async ({ page, isMobile }) => {
  test.skip(isMobile, "hover and keyboard");
  await openDelays(page, false);
  const name = link(page, "Don Mills");
  await name.hover();
  await expect.poll(() => name.evaluate((element) => getComputedStyle(element).transform)).toBe("matrix(1, 0, 0, 1, 0, -1)");
  await name.press("Enter");
  await expect(station(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(name).toBeFocused();
});

test("Back keeps an unselected card where the list was scrolled", async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 360, height: 560 } : { width: 1280, height: 560 });
  await openDelays(page, isMobile);
  const list = page.locator(".alert-stack").filter({ has: card(page) });
  await link(page, "Don Mills").scrollIntoViewIfNeeded();
  await list.evaluate((element) => { element.scrollTop += 24; });
  const scrollTop = await list.evaluate((element) => element.scrollTop);
  expect(scrollTop).toBeGreaterThan(0);
  await link(page, "Don Mills").click();
  await page.getByRole("button", { name: "Back to Delays" }).click();
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(scrollTop);
});

test("card, station, its alert, and a second station unwind one Back at a time", async ({ page, isMobile }) => {
  test.skip(isMobile, "the desktop card carries every Back");
  await openDelays(page, false);
  await link(page, "Don Mills").click();
  const details = station(page).getByRole("button", { name: /^Open .* details$/ }).first();
  if (!await details.isVisible()) await station(page).locator("summary").filter({ hasText: /Impact|Alert|Disruption/ }).first().click();
  await details.click();
  const opened = page.locator(".alert-card.is-active, .closure-card.is-active").first();
  await expect(opened).toBeVisible();
  await opened.locator("[data-impact-station-link]").first().click();
  await expect(station(page)).toContainText("Stub Station");
  await page.getByRole("button", { name: /^Back to (Delays|Suspensions|Reduced Speed Zones|Planned Advisories)$/ }).click();
  await expect(opened).toBeVisible();
  await page.goBack();
  await expect(station(page)).toContainText("Don Mills");
  await page.getByRole("button", { name: "Back to Delays" }).click();
  await expect(card(page)).toBeVisible();
});
