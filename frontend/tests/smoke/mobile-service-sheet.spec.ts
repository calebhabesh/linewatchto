import { expect, test } from "@playwright/test";
import { installDismissedTransientUi, stubUrl } from "./test-support";

test("mobile service sheet only scrolls vertically and fits its content", async ({ page, isMobile, request }) => {
  test.skip(!isMobile);
  await request.post(`${stubUrl}/__test/mode`, { data: { mode: "seeded" } });
  await installDismissedTransientUi(page);
  await page.addInitScript(() => {
    localStorage.setItem("linewatch-mobile-service-sheet-snap-v1", "halfway");
  });
  await page.goto("/?previewTime=2026-08-14T16:00:00.000Z");

  const sheet = page.locator(".mobile-service-sheet");
  const details = sheet.locator(".mobile-service-sheet-details");
  await expect(details).toBeVisible();

  for (const network of ["TTC", "GO/UP"] as const) {
    await page.locator(".mobile-map-network-switch").getByRole("button", { name: network, exact: true }).dispatchEvent("click");
    await expect(page.locator(".linewatch-shell")).toHaveAttribute("data-network", network === "TTC" ? "ttc" : "regional");
    await expect(details.locator(".current-service-columns")).toBeVisible();

    for (const width of [360, 393, 412]) {
      await page.setViewportSize({ width, height: 852 });
      for (const snap of ["halfway", "expanded"] as const) {
        await sheet.locator(".mobile-service-sheet-handle").press(snap === "expanded" ? "End" : "Home");
        if (snap === "halfway") await sheet.locator(".mobile-service-sheet-handle").press("ArrowUp");
        await expect(sheet).toHaveAttribute("data-snap", snap);
        await expect.poll(() => details.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
        const scroll = await details.evaluate(element => {
          element.scrollLeft = 100;
          element.scrollTop = element.scrollHeight;
          return {
            left: element.scrollLeft,
            top: element.scrollTop,
            maxTop: element.scrollHeight - element.clientHeight,
          };
        });
        expect(scroll.left).toBe(0);
        if (network === "TTC" && snap === "halfway") expect(scroll.maxTop).toBeGreaterThan(0);
        expect(scroll.top).toBeCloseTo(scroll.maxTop, 0);
        await expect(details.locator(".current-service-all").last()).toBeInViewport();
      }
    }
  }
});

test("multiple rail incidents stack without overlapping", async ({ page, isMobile, request }) => {
  test.skip(!isMobile);
  await request.post(`${stubUrl}/__test/mode`, { data: { mode: "seeded" } });
  await installDismissedTransientUi(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.addInitScript(() => {
    localStorage.setItem("linewatch-mobile-service-sheet-snap-v1", "expanded");
  });
  await page.goto("/?previewTime=2026-08-14T16:00:00.000Z");

  const incidentGroup = page.locator(".current-service-line-copy-main[data-has-impacts='true']")
    .filter({ has: page.locator(".current-service-impact--compact") })
    .filter({ hasText: /Planned Advisory|Planned Closure|Planned Limited Service/i })
    .first();
  const incidents = incidentGroup.locator(".current-service-impact--compact");
  await expect.poll(() => incidents.count()).toBeGreaterThanOrEqual(2);

  const boxes = await incidents.evaluateAll(elements => elements.map(element => {
    const box = element.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
  }));
  for (let index = 1; index < boxes.length; index += 1) {
    expect(boxes[index].top).toBeGreaterThanOrEqual(boxes[index - 1].bottom);
    expect(boxes[index].left).toBeCloseTo(boxes[0].left, 0);
    expect(boxes[index].right).toBeCloseTo(boxes[0].right, 0);
  }
});

test("service sheet expands by tap, keyboard and drag without moving the map", async ({ page, isMobile, request }) => {
  test.skip(!isMobile);
  await request.post(`${stubUrl}/__test/mode`, { data: { mode: "seeded" } });
  await installDismissedTransientUi(page);
  await page.goto("/?previewTime=2026-08-14T16:00:00.000Z");
  const sheet = page.locator(".mobile-service-sheet");
  const nav = page.getByRole("navigation", { name: "Primary mobile navigation" });
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveAttribute("data-expanded", "false");
  const navBox = (await nav.boundingBox())!;
  expect(Math.abs(navBox.y + navBox.height - page.viewportSize()!.height)).toBeLessThan(2);
  await expect(page.locator("[data-system-map=ttc] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");
  await page.waitForTimeout(500);
  const overviewHeight = await sheet.locator(".mobile-service-sheet-minimum").evaluate(node => node.getBoundingClientRect().height);
  expect(navBox.y - (await sheet.boundingBox())!.y).toBeCloseTo(overviewHeight, 0);
  await expect(page.locator("#mobile-service-sheet-details")).toHaveAttribute("inert");
  const camera = page.locator("[data-system-map=ttc] .map-stage");
  const before = await camera.getAttribute("style");
  await page.getByRole("button", { name: "Expand service sheet" }).click();
  await expect(sheet).toHaveAttribute("data-snap", "halfway");
  for (const selector of [".mobile-app-shortcuts", ".mobile-app-chip-scroll .site-guide-trigger", ".mobile-map-network-switch", ".mobile-train-toggle:not(.mobile-layers-toggle)", ".mobile-map-controls-group"]) {
    await expect(page.locator(selector)).toBeVisible();
    expect(await page.locator(selector).evaluate(node => getComputedStyle(node).display)).not.toBe("none");
  }
  expect(await page.locator(".mobile-app-topbar").evaluate(node => Number(getComputedStyle(node).zIndex)))
    .toBeLessThan(await sheet.evaluate(node => Number(getComputedStyle(node).zIndex)));
  await expect(page.locator("#mobile-service-sheet-details")).not.toHaveAttribute("inert");
  await page.waitForTimeout(300);
  expect(await camera.getAttribute("style")).toBe(before);
  expect((navBox.y - (await sheet.boundingBox())!.y) / page.viewportSize()!.height).toBeCloseTo(.65, 2);
  const handle = page.locator(".mobile-service-sheet-handle");
  await handle.focus();
  await page.keyboard.press("ArrowDown");
  await expect(sheet).toHaveAttribute("data-expanded", "false");
  await page.waitForTimeout(300);
  const box = (await page.getByRole("button", { name: "Expand service sheet" }).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const layoutHeight = await sheet.evaluate(node => (node as HTMLElement).offsetHeight);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 330, { steps: 12 });
  await expect(sheet).toHaveAttribute("data-dragging", "true");
  expect(await sheet.evaluate(node => (node as HTMLElement).offsetHeight)).toBe(layoutHeight);
  const details = page.locator("#mobile-service-sheet-details");
  await expect(details).not.toHaveAttribute("inert");
  expect(await details.evaluate(node => node.clientHeight)).toBeGreaterThan(300);
  const text = details.getByRole("heading", { name: /Subway & Light Rail/ });
  await expect(text).toBeInViewport();
  await page.mouse.up();
  await expect(sheet).toHaveAttribute("data-snap", "halfway");
  await handle.press("End");
  await expect(sheet).toHaveAttribute("data-snap", "expanded");
  await page.reload();
  await expect(sheet).toHaveAttribute("data-snap", "expanded");
  await expect.poll(async () => (await sheet.boundingBox())!.y).toBeLessThan(10);
  await page.getByRole("button", { name: "Stub Station station details" }).dispatchEvent("click");
  await expect(page.locator(".station-detail-panel")).toBeVisible();
  await page.getByRole("button", { name: "Close station details" }).click();
  await expect(sheet).toHaveAttribute("data-snap", "expanded");
  await page.locator(".mobile-service-sheet-handle").press("Home");
  await expect(sheet).toHaveAttribute("data-snap", "overview");
  await page.locator(".mobile-service-sheet-handle").press("ArrowDown");
  await expect(sheet).toHaveAttribute("data-snap", "overview");
  await expect(page.locator("#mobile-service-sheet-details")).toHaveAttribute("inert");
  await page.locator(".mobile-service-sheet-handle").press("ArrowUp");
  await page.locator(".mobile-map-network-switch").getByRole("button", { name: "GO/UP", exact: true }).dispatchEvent("click");
  await expect(page.locator(".linewatch-shell")).toHaveAttribute("data-network", "regional");
  await expect(sheet).toHaveAttribute("data-snap", "halfway");
});

for (const preference of ["system", "app"] as const) {
  test(`station sheet remains draggable with ${preference} reduced motion`, async ({ page, request, isMobile }) => {
    test.skip(!isMobile);
    await installDismissedTransientUi(page);
    await request.post(`${stubUrl}/__test/mode`, { data: { mode: "seeded" } });
    if (preference === "system") await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    if (preference === "app") await page.locator(".linewatch-shell").evaluate(el => el.classList.add("motion-paused"));
    await page.getByRole("button", { name: "Stub Station station details" }).dispatchEvent("click");
    const panel = page.locator(".station-detail-panel");
    await expect(panel).toBeVisible();
    const before = (await panel.boundingBox())!;
    expect(before.y).toBeGreaterThan(page.viewportSize()!.height * .2);
    const handle = page.getByRole("slider", { name: "Adjust station panel height" });
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y - 120, { steps: 10 });
    await page.mouse.up();
    await expect.poll(async () => (await panel.boundingBox())!.y).toBeLessThan(before.y - 60);
    await handle.press("Home");
    await expect.poll(async () => Math.abs((await panel.boundingBox())!.y - before.y)).toBeLessThan(8);
  });
}
