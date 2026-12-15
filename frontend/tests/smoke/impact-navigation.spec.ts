import { expect, test } from "@playwright/test";
import { installDismissedTransientUi, setStubMode } from "./test-support";

test.beforeEach(async ({ page, request }) => {
  await setStubMode(request, "seeded");
  await installDismissedTransientUi(page);
});

for (const back of ["card", "browser", "header"] as const) {
  test(`mobile ${back} Back from View in List restores the selected split view`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "mobile split inspector");
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto("/");
    await page.getByRole("button", { name: "delay: Sheppard-Yonge to Don Mills", exact: true }).dispatchEvent("click");
    const inspector = page.locator("[data-mobile-impact-inspector]");
    await expect(inspector).toContainText("Sheppard-Yonge");
    await inspector.getByRole("button", { name: "Show more map" }).click();
    await inspector.getByRole("button", { name: "View in List" }).click();
    const card = page.locator('[data-impact-card-id="stub-delay-line-4"]');
    await expect(card).toHaveClass(/is-active/);
    for (const theme of ["dark", "light"]) {
      // Polled, in one read: the button's colour fades when the theme changes.
      await expect.poll(() => card.locator(".impact-card-map-btn").evaluate((button) => {
        const strokes = [...button.querySelectorAll(".impact-card-back-icon path")].map(path => getComputedStyle(path).stroke);
        return strokes.length > 0 && strokes.every(stroke => stroke === getComputedStyle(button).color);
      })).toBe(true);
      if (theme === "dark") await page.getByRole("button", { name: "Switch to light theme" }).click();
    }
    if (back === "card") await card.getByRole("button", { name: /^Back to Map:/ }).click();
    else if (back === "header") await page.getByRole("button", { name: "Back", exact: true }).click();
    else await page.goBack();
    await expect(inspector).toContainText("Sheppard-Yonge");
    await expect(inspector.getByRole("button", { name: "Show more details" })).toBeVisible();
    await expect(page.locator('[data-map-highlight-id="stub-delay-line-4"]')).toBeAttached();
    await expect(page.getByRole("heading", { name: "Delays", exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  });
}

test("Current Service selection shows Back on its card and returns to its origin", async ({ page, isMobile }) => {
  test.skip(isMobile, "Mobile service selections open the split inspector");
  if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  if (isMobile) await page.getByRole("button", { name: "Expand service sheet" }).click();
  const service = isMobile
    ? page.getByRole("region", { name: "Current Service", exact: true })
    : page.locator(".desktop-status-overview");
  await service.locator('[data-impact-kind="delay"]').first().click();
  const card = page.locator(".alert-card.is-active").first();
  await expect(card).toBeVisible();
  const map = card.locator(".impact-card-map-btn");
  await expect(map).toHaveText("Back");
  await expect(map).not.toHaveClass(/is-active/);
  await expect(map).not.toHaveAttribute("aria-pressed");
  const background = await map.evaluate(el => getComputedStyle(el).backgroundColor);
  expect(background).not.toBe("rgb(29, 78, 216)");
  expect(background).not.toBe("rgb(37, 99, 235)");
  await page.screenshot({ path: `/tmp/linewatch-impact-map-button-${isMobile ? "mobile" : "desktop"}.png` });
  await map.click();
  await expect(service).toBeVisible();
  await expect(page.locator("[data-mobile-impact-inspector]")).toHaveCount(0);
});

for (const back of ["close", "browser"] as const) {
  test(`mobile service selection opens the split map and ${back} restores the sheet`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "Mobile service sheet");
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto("/");
    await page.getByRole("button", { name: "Expand service sheet" }).click();
    const sheetSnap = await page.locator(".mobile-service-sheet").getAttribute("data-snap");
    const service = page.getByRole("region", { name: "Current Service", exact: true });
    await service.locator('[data-impact-kind="delay"]').first().click();
    const inspector = page.locator("[data-mobile-impact-inspector]");
    await expect(inspector).toBeVisible();
    await expect(inspector.getByRole("button", { name: "Show more map" })).toBeVisible();
    await expect(page.locator('[data-map-highlight-id]').first()).toBeAttached();
    const controls = inspector.getByRole("group", { name: "Impact navigation" });
    // Opened on the map: Back would only repeat Close, so Close stands alone.
    await expect(controls.getByRole("button", { name: /^Back/ })).toHaveCount(0);
    await expect(controls.getByRole("button", { name: "Close Details" })).toBeVisible();
    const mapBox = await page.locator('[data-system-map=ttc] .system-map-viewport').first().boundingBox();
    const inspectorBox = await inspector.boundingBox();
    expect(mapBox && inspectorBox && inspectorBox.y > mapBox.y + 100).toBeTruthy();
    if (back === "close") await page.screenshot({ path: "/tmp/linewatch-mobile-service-split.png" });
    if (back === "browser") await page.goBack();
    else await controls.getByRole("button", { name: "Close Details", exact: true }).click();
    await expect(inspector).toHaveCount(0);
    await expect(service).toBeVisible();
    await expect(page.locator(".mobile-service-sheet")).toHaveAttribute("data-snap", sheetSnap!);
    await expect(page.locator('[data-map-highlight-id]')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  });
}

test("mobile overlapping map details group Back and Close and restore the prior alert", async ({ page, request, isMobile }) => {
  test.skip(!isMobile, "mobile inspector header");
  await setStubMode(request, "map-authoritative-overlap");
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/");
  await page.getByRole("button", { name: "delay: Stub Station to Stub Terminal", exact: true }).dispatchEvent("click");
  const inspector = page.locator("[data-mobile-impact-inspector]");
  await expect(inspector.getByRole("heading", { name: "Delay", exact: true })).toBeVisible();
  await inspector.locator(".overlap-impact-ref").first().click();
  const controls = inspector.getByRole("group", { name: "Impact navigation" });
  const back = controls.getByRole("button", { name: "Back to Previous Impact" });
  const close = controls.getByRole("button", { name: "Close Details" });
  await expect(back).toBeVisible();
  await expect(close).toBeVisible();
  // Back arrives with a short entrance; measure once it has settled.
  await expect.poll(async () => Math.abs((await back.boundingBox())!.y - (await close.boundingBox())!.y)).toBeLessThan(0.5);
  const backBox = await back.boundingBox();
  const closeBox = await close.boundingBox();
  const titleBox = await inspector.locator(".mobile-impact-inspector-title-row").boundingBox();
  expect(backBox && closeBox && titleBox).toBeTruthy();
  expect(closeBox!.x - backBox!.x - backBox!.width).toBeCloseTo(8, 0);
  expect(backBox!.y).toBeCloseTo(closeBox!.y, 0);
  expect(titleBox!.x + titleBox!.width).toBeLessThanOrEqual(backBox!.x);
  await page.screenshot({ path: "/tmp/linewatch-impact-grouped-controls.png" });
  await back.click();
  await expect(inspector.getByRole("heading", { name: "Delay", exact: true })).toBeVisible();
  await expect(page.locator('[data-map-highlight-id="stub-delay-line-1-overlap"]')).toBeAttached();
  await expect(controls.getByRole("button", { name: "Back to Previous Impact" })).toHaveCount(0);
});

test("mobile planned advisory hops keep their context and Back and Close never match", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile split inspector");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Status", exact: true }).click();
  await page.locator(".mobile-status-actions").getByRole("button", { name: /Planned Advisor/ }).click();
  const advisories = page.getByRole("heading", { name: "Planned Advisories" });
  const advisoryCard = page.locator('[data-impact-card-id="stub-closure-line-1"]');
  const inspector = page.locator("[data-mobile-impact-inspector]");

  // In a list, both hops swap lists in place; Back unwinds without stacking repeats.
  await advisoryCard.getByRole("button", { name: "View current impact", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Suspensions" })).toBeVisible();
  await expect(inspector).toHaveCount(0);
  const currentCard = page.locator('[data-impact-card-id="stub-active-closure-child-line-1"]');
  await currentCard.getByRole("button", { name: "View related planned advisory details" }).click();
  await expect(advisories).toBeVisible();
  await advisoryCard.getByRole("button", { name: "View current impact", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Suspensions" })).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(advisories).toBeVisible();

  // In the split view, both hops stay in the split view.
  await advisoryCard.getByRole("button", { name: /^View .* on map$/ }).click();
  const controls = inspector.getByRole("group", { name: "Impact navigation" });
  await expect(controls.getByRole("button", { name: "Back to Planned Advisories", exact: true })).toBeVisible();
  await expect(controls.getByRole("button", { name: "Close Details", exact: true })).toBeVisible();
  await inspector.getByRole("button", { name: "View current impact", exact: true }).click();
  await expect(inspector.getByRole("heading", { name: "Suspension", exact: true })).toBeVisible();
  await controls.getByRole("button", { name: "Back to Previous Impact", exact: true }).click();
  await expect(inspector.getByRole("heading", { name: "Planned Advisory", exact: true })).toBeVisible();
  await inspector.getByRole("button", { name: "View current impact", exact: true }).click();

  // Close leaves the whole trail for the plain map; Back would have stepped once.
  await controls.getByRole("button", { name: "Close Details", exact: true }).click();
  await expect(inspector).toHaveCount(0);
  await expect(advisories).toHaveCount(0);
  await expect(page.locator(".mobile-status-peek")).toBeVisible();
});

test("mobile split description hints only while more content remains below", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Mobile split inspector");
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/");
  await page.getByRole("button", { name: "delay: Sheppard-Yonge to Don Mills", exact: true }).dispatchEvent("click");
  const inspector = page.locator("[data-mobile-impact-inspector]");
  const scroll = inspector.locator(".mobile-impact-inspector-scroll");
  const hint = inspector.locator(".mobile-impact-inspector-scroll-hint");
  for (const theme of ["dark", "light"]) {
    await expect(hint).toBeVisible();
    await expect(hint).toHaveAttribute("aria-hidden", "true");
    await expect(hint).toHaveCSS("pointer-events", "none");
    await page.screenshot({ path: `/tmp/linewatch-mobile-scroll-hint-${theme}.png` });
    await scroll.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect(hint).toBeHidden();
    await scroll.evaluate(element => { element.scrollTop = 0; });
    await expect(hint).toBeVisible();
    if (theme === "dark") await page.getByRole("button", { name: "Switch to light theme" }).click();
  }
});

test("overlapping detail Back restores the previous alert", async ({ page, request, isMobile }) => {
  await setStubMode(request, "map-authoritative-overlap");
  if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  if (isMobile) await page.getByRole("button", { name: "Expand service sheet" }).click();
  const service = isMobile
    ? page.getByRole("region", { name: "Current Service", exact: true })
    : page.locator(".desktop-status-overview");
  await service.locator('[data-impact-kind="delay"]').filter({ hasText: "Stub Station" }).first().click();
  if (isMobile) {
    const inspector = page.locator("[data-mobile-impact-inspector]");
    await expect(inspector.getByRole("heading", { name: "Delay", exact: true })).toBeVisible();
    await inspector.locator(".overlap-impact-ref").first().click();
    await inspector.getByRole("button", { name: "Back to Previous Impact" }).click();
    await expect(inspector.getByRole("heading", { name: "Delay", exact: true })).toBeVisible();
    await expect(page.locator('[data-map-highlight-id="stub-delay-line-1-overlap"]')).toBeAttached();
    return;
  }
  const original = page.locator(".alert-card.is-active").first();
  const originalId = await original.getAttribute("data-impact-card-id");
  await original.locator(".overlap-impact-ref").first().click();
  await expect(page.locator("[data-impact-card-id].is-active").first()).not.toHaveAttribute("data-impact-card-id", originalId!);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.locator(`[data-impact-card-id="${originalId}"]`)).toHaveClass(/is-active/);
  await expect(page.locator(`[data-impact-card-id="${originalId}"] .impact-card-map-btn`)).toHaveText("Back");
});

for (const view of ["cards", "list"] as const) {
  test(`desktop ${view} View action becomes Back and clears impact focus`, async ({ page, isMobile }) => {
    test.skip(isMobile, "Desktop card focus behavior");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(view => localStorage.setItem("linewatch-impact-list-view-v1", view), view);
    await page.goto("/?panel=closures");
    const id = "stub-upcoming-closure-line-1";
    const card = page.locator(`[data-impact-card-id="${id}"]`);
    const mapAction = view === "cards" ? card.locator(".impact-card-map-btn") : card;
    await expect(mapAction).toContainText("View");
    await mapAction.click();
    await expect(mapAction).toContainText("Back");
    await expect(page.locator(`[data-map-highlight-id="${id}"]`).first()).toBeAttached();
    await expect(card).toHaveClass(/is-active/);
    const camera = page.locator("[data-system-map=ttc] .map-stage");
    await expect(page.locator("[data-system-map=ttc]")).toHaveAttribute("data-map-camera-moving", "false");
    const focusedCamera = await camera.getAttribute("style");
    await mapAction.click();
    await expect(mapAction).toContainText("View");
    await expect(card).not.toHaveClass(/is-active/);
    await expect(page.locator('[data-map-highlight-id]')).toHaveCount(0);
    await expect(page.locator('[data-selected-impact-emphasis]')).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Planned Advisories", exact: true })).toBeVisible();
    await expect(camera).toHaveAttribute("style", focusedCamera!);
    await mapAction.click();
    await expect(mapAction).toContainText("Back");
    await expect(page.locator(`[data-map-highlight-id="${id}"]`).first()).toBeAttached();
  });
}
