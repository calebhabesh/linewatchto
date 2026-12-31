import { expect, test, type Page } from "@playwright/test";
import { installDismissedTransientUi, setStubMode } from "./test-support";

const WEIGHT = 10_000;

type TraceEvent = { name: string; args?: { elementCount?: number } };

/** The most elements any one style recalculation touched while `run` ran. A count, so a slow machine does not change it. */
async function largestRestyle(page: Page, run: () => Promise<void>) {
  const session = await page.context().newCDPSession(page);
  const events: TraceEvent[] = [];
  session.on("Tracing.dataCollected", ({ value }) => events.push(...(value as unknown as TraceEvent[])));
  await session.send("Tracing.start", {
    transferMode: "ReportEvents",
    traceConfig: { includedCategories: ["devtools.timeline"] },
  });
  await run();
  const complete = new Promise((resolve) => session.once("Tracing.tracingComplete", resolve));
  await session.send("Tracing.end");
  await complete;
  await session.detach();
  return Math.max(0, ...events.filter(({ name }) => name === "UpdateLayoutTree").map(({ args }) => args?.elementCount ?? 0));
}

test("opening and closing a station does not restyle the whole map", async ({ page, request }) => {
  await installDismissedTransientUi(page);
  await setStubMode(request, "seeded");
  const sheet = page.locator(".station-detail-panel");
  const openAndClose = async () => {
    await page.goto("/");
    await expect(page.locator('.map-stage[data-raster-map-ready="true"]').first()).toBeAttached();
    // Weight inside the stage, so a restyle of the whole map stands out whatever the stub's map draws.
    await page.evaluate((count) => {
      for (const stage of document.querySelectorAll(".map-stage")) {
        const weight = document.createElement("div");
        weight.style.cssText = "position: absolute; visibility: hidden";
        weight.append(...Array.from({ length: count }, () => document.createElement("i")));
        stage.append(weight);
      }
    }, WEIGHT);
    const open = await largestRestyle(page, async () => {
      await page.getByRole("button", { name: "Stub Station station details", exact: true }).dispatchEvent("click");
      await expect(sheet).toBeVisible();
      await expect.poll(() => sheet.evaluate((element) => element.getAnimations().length)).toBe(0);
    });
    const close = await largestRestyle(page, async () => {
      await sheet.getByRole("button", { name: "Close station details" }).click();
      await expect(sheet).toHaveCount(0);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    });
    return { open, close };
  };
  // Chromium ignores .map-stage's pinned variables on a few page loads (base-map.css), so the best of three
  // loads counts. A rule or variable that restyles the map does it on every load.
  const runs = [];
  for (let load = 0; load < 3; load += 1) runs.push(await openAndClose());
  console.log("station restyle", runs);
  expect(Math.min(...runs.map(({ open }) => open))).toBeGreaterThan(0);
  for (const step of ["open", "close"] as const) {
    expect(Math.min(...runs.map((run) => run[step])), step).toBeLessThan(WEIGHT);
  }
});
