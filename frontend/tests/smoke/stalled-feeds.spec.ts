import { expect, test, type Page } from "@playwright/test";
import { API_READ_TIMEOUT_MS } from "../../src/app/api-read";
import { installDismissedTransientUi, setStubMode } from "./test-support";

// Requests a service worker handles bypass page.route; this spec stalls and counts them itself.
test.use({ serviceWorkers: "block" });

const NOW = "2026-08-14T16:00:00.000Z";
const never = () => new Promise<void>(() => {});

test.beforeEach(async ({ page, request }) => {
  await setStubMode(request, "seeded");
  await installDismissedTransientUi(page, NOW);
  // Installed last, so its moving clock replaces the fixed one above.
  await page.clock.install({ time: new Date(NOW) });
});

/** Counts reads of `pattern`; the ones `stalls` names (from 1) never get a reply. */
async function countReads(page: Page, pattern: string | RegExp, stalls: readonly number[] = []) {
  let reads = 0;
  await page.route(pattern, async (route) => {
    reads += 1;
    if (stalls.includes(reads)) await never();
    else await route.continue();
  });
  return () => reads;
}

test("a stalled notices feed is given up, then read again on the next poll", async ({ page }) => {
  const outages = await countReads(page, "**/api/accessibility-outages", [2]);
  const announcements = await countReads(page, "**/api/announcements");
  await page.goto("/");
  await expect.poll(outages).toBe(1);
  await expect.poll(announcements).toBe(1);

  await page.clock.runFor(31_000);
  await expect.poll(outages).toBe(2);
  // The next poll joins the stalled read instead of adding one.
  await page.clock.runFor(30_000);
  expect(outages()).toBe(2);
  expect(announcements()).toBe(2);

  await page.clock.runFor(API_READ_TIMEOUT_MS - 30_000);
  await page.clock.runFor(30_000);
  await expect.poll(outages).toBe(3);
  await expect.poll(announcements).toBe(3);
});

test("an open station reads its times once when the connection returns", async ({ page }) => {
  const detail = await countReads(page, "**/api/stations/union");
  await page.goto("/?network=ttc&station=union");
  await expect(page.locator(".station-detail-panel")).toBeVisible();
  await expect.poll(detail).toBeGreaterThan(0);
  await page.clock.pauseAt(new Date(Date.parse(NOW) + 60_000));
  const before = detail();

  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(detail).toBe(before + 1);
  // The poll that was due starts its interval over.
  await page.clock.runFor(14_000);
  expect(detail()).toBe(before + 1);
  await page.clock.runFor(1_000);
  await expect.poll(detail).toBe(before + 2);
});

test("a stalled Alert History says it is unavailable, never that nothing happened", async ({ page }) => {
  const history = await countReads(page, "**/api/alert-history*", [1, 2, 3]);
  await page.goto("/?panel=alert-history");
  await expect.poll(history).toBeGreaterThan(0);
  const incidents = page.getByLabel("Alert history incidents");
  await expect(incidents).toContainText("Loading alert history");
  await page.clock.runFor(API_READ_TIMEOUT_MS);
  await expect(incidents).toContainText("Alert history couldn't be loaded.");
  await expect(incidents).not.toContainText(/^No /);
});
