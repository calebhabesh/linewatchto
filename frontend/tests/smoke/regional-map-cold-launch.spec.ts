import { expect, test } from "@playwright/test";
import { installDismissedTransientUi, setStubMode } from "./test-support";

test("GO/UP default map retains overlay interactions after a cold asset load and reload", async ({ page, request, isMobile }) => {
  await installDismissedTransientUi(page);
  await setStubMode(request, "regional-live");
  await page.addInitScript(() => localStorage.setItem("linewatch-default-network-v1", "regional"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  // Make the SVG arrive after the other initialization effects have settled.
  await page.route("**/regional-rail-map.svg*", async (route) => {
    await expect(page.locator("[data-system-map=regional] .map-stage")).toHaveAttribute("data-map-label-font-ready", "true");
    await expect(page.locator("[data-system-map=regional] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");
    await route.continue();
  });
  for (let load = 0; load < 2; load++) {
    if (load === 0) await page.goto("/");
    else await page.reload();
    // Danforth stays clear of the map toolbar and legend at the default desktop framing.
    const stationId = isMobile ? "pearson-airport" : "danforth";
    const station = page.locator(`.station-hit-target[data-station-id="${stationId}"]`);
    await expect(station).toBeAttached();
    if (isMobile) {
      await station.tap({ force: true });
      await expect(page.locator('.station-selection-flash[data-map-selected-station-id="pearson-airport"]')).toBeAttached();
    } else {
      await station.hover({ force: true });
      await expect(page.locator(".raster-station-label-text-hover")).toHaveAttribute("data-hover-active", "true");
    }
  }
});
