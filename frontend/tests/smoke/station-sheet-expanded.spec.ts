import { test, expect } from "@playwright/test";
import { installDismissedTransientUi, setStubMode, waitForNetworkTransition } from "./test-support";

for (const network of ["ttc", "regional"] as const) {
  test(`${network} station title can drag sheet above search and close still works`, async ({ page, request, isMobile }) => {
    test.skip(!isMobile);
    await installDismissedTransientUi(page);
    await setStubMode(request, network === "ttc" ? "seeded" : "regional-live");
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/");
    if (network === "regional") {
      await page.locator(".mobile-map-network-switch").getByRole("button", { name: "GO/UP", exact: true }).click();
      await waitForNetworkTransition(page, "regional");
      await expect(page.locator('[data-network-map-layer="regional"]')).toHaveAttribute("data-map-ready", "true");
      await page.locator('[data-system-map=regional] [role="button"][aria-label$="station details"]').first().dispatchEvent("click");
    } else {
      await page.getByRole("button", { name: "Stub Station station details", exact: true }).dispatchEvent("click");
    }
    const sheet = page.locator(".station-detail-panel");
    const handle = sheet.getByRole("slider");
    await expect(handle).toBeVisible();
    await expect.poll(() => sheet.evaluate(el => el.getAnimations().length)).toBe(0);
    expect((await handle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const title = (await sheet.locator("h2").first().boundingBox())!;
    await page.mouse.move(title.x + 10, title.y + 10);
    await page.mouse.down();
    await page.mouse.move(title.x + 10, 0, { steps: 20 });
    await page.mouse.up();
    await expect.poll(async () => (await sheet.boundingBox())!.y).toBeLessThan(100);
    await handle.press("End");
    await expect.poll(async () => (await sheet.boundingBox())!.y).toBeLessThan(2);
    expect(await sheet.evaluate(el => {
      const header = el.querySelector(".station-detail-header")!.getBoundingClientRect();
      return el.contains(document.elementFromPoint(header.left + 10, header.top + 10));
    })).toBe(true);
    await handle.press("Home");
    await expect.poll(async () => (await sheet.boundingBox())!.y).toBeGreaterThan(390);
    await sheet.getByRole("button", { name: "Close station details" }).click();
    await expect(sheet).toHaveCount(0);
  });
}

test("TTC station names open on release, not on press", async ({ page, request, isMobile }) => {
  test.skip(!isMobile);
  await installDismissedTransientUi(page);
  await setStubMode(request, "unavailable");
  await page.goto("/");
  await expect(page.locator('[data-network-map-layer="ttc"]')).toHaveAttribute("data-map-ready", "true");
  const label = page.locator('.station-label-hit-target[data-station-label-id="finch"]');
  await expect(label).toBeAttached();
  const sheet = page.locator(".station-detail-panel");
  for (let attempt = 0; attempt < 3; attempt++) {
    const touch = { pointerType: "touch", pointerId: 45, button: 0, isPrimary: true };
    await label.dispatchEvent("pointerdown", touch);
    await expect(sheet).toHaveCount(0);
    await label.dispatchEvent("pointerup", touch);
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Close station details" }).click();
    await expect(sheet).toHaveCount(0);
  }
});
