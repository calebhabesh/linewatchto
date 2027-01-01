import { expect, test } from "@playwright/test";
import { installDismissedTransientUi, setStubMode, waitForNetworkTransition } from "./test-support";

test.beforeEach(async ({ page, request }) => {
  await setStubMode(request, "seeded");
  await installDismissedTransientUi(page);
});

test("search clears station inspection and fits above the visual keyboard", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  await page.goto("/");
  await page.getByRole("button", { name: "Stub Station station details" }).dispatchEvent("click");
  await expect(page.locator(".station-detail-panel")).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Station Search" });
  await search.fill("Stub");
  await expect(page.locator(".station-detail-panel")).toHaveCount(0);
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport, "height", { configurable: true, get: () => 420 });
    window.visualViewport?.dispatchEvent(new Event("resize"));
  });
  await expect(page.getByRole("navigation", { name: "Primary mobile navigation" })).toBeHidden();
  await expect(search).toBeVisible();
  await expect.poll(async () => {
    const panel = (await page.locator(".station-search-panel").boundingBox())!;
    return panel.y + panel.height;
  }).toBeLessThanOrEqual(421);
  await page.getByRole("button", { name: "Stub Station TTC station search result" }).click();
  await expect(page.locator(".station-detail-panel")).toBeVisible();
  await expect(search).not.toBeFocused();
});

test("Saved remembers the last section across navigation and reloads", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Primary mobile navigation" });
  const saved = page.getByRole("navigation", { name: "Saved sections" });
  await nav.getByRole("button", { name: "Saved", exact: true }).click();
  await expect(saved.getByRole("button", { name: "My Commutes" })).toHaveAttribute("aria-current", "page");

  for (const section of ["My Stations", "My Commutes"]) {
    await saved.getByRole("button", { name: section }).click();
    await nav.getByRole("button", { name: "Map", exact: true }).click();
    await nav.getByRole("button", { name: "Saved", exact: true }).click();
    await expect(saved.getByRole("button", { name: section })).toHaveAttribute("aria-current", "page");
    await page.reload();
    await nav.getByRole("button", { name: "Saved", exact: true }).click();
    await expect(saved.getByRole("button", { name: section })).toHaveAttribute("aria-current", "page");
  }
});

test("hides portrait station detail sheets while rotated mode is active on both TTC and GO/UP", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await expect(page.locator("[data-system-map=ttc] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");

  // TTC rotated mode: tapping a station shows the rotated selection card instead of the portrait sheet.
  await page.getByRole("button", { name: "Rotate map" }).click();
  await expect(page.locator(".linewatch-shell")).toHaveClass(/mobile-map-rotated/);
  await page.getByRole("button", { name: "Stub Station station details" }).dispatchEvent("click");
  await expect(page.locator("[data-rotated-map-selection-card]")).toContainText("Stub Station");
  await expect(page.locator(".station-detail-panel")).toHaveCount(0);
  await page.locator("[data-rotated-map-selection-card]").getByRole("button", { name: "Details" }).click();
  await expect(page.locator(".linewatch-shell")).not.toHaveClass(/mobile-map-rotated/);
  await expect(page.getByRole("complementary", { name: "Stub Station station details" })).toBeVisible();
  await page.getByRole("button", { name: "Close station details" }).click();
  await expect(page.getByRole("complementary", { name: "Stub Station station details" })).toHaveCount(0);

  // GO/UP rotated mode: same behavior for regional station details.
  await page.locator(".mobile-map-network-switch").getByRole("button", { name: "GO/UP", exact: true }).click();
  await waitForNetworkTransition(page, "regional");
  await expect(page.locator("[data-system-map=regional] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");
  await page.getByRole("button", { name: "Rotate map" }).click();
  await expect(page.locator(".linewatch-shell")).toHaveClass(/mobile-map-rotated/);
  await page.locator('.station-hit-target[data-station-id="weston"]').dispatchEvent("click");
  await expect(page.locator("[data-rotated-map-selection-card]")).toContainText("Weston");
  await expect(page.locator(".station-detail-panel")).toHaveCount(0);
  await page.locator("[data-rotated-map-selection-card]").getByRole("button", { name: "Details" }).click();
  await expect(page.locator(".linewatch-shell")).not.toHaveClass(/mobile-map-rotated/);
  await expect(page.getByRole("complementary", { name: "Weston regional station details" })).toBeVisible();
});
