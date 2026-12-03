import { expect, test, type Page } from "@playwright/test";

import { installDismissedTransientUi, setStubMode } from "./test-support";

// Routed requests must reach the page's own fetches, not the service worker's.
test.use({ serviceWorkers: "block" });

/** The demo commute with upcoming work outside its trip times, folded into a line: two on the way out, four on the way back. */
async function openCommuteWithAlertsBothWays(page: Page) {
  await page.route("**/api/account/commutes", async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    for (const commute of payload.commutes ?? []) {
      if (!commute.returnLeg) continue;
      const [alert] = commute.outboundLeg.impact.matchedImpacts;
      const outside = (count: number) => Array.from({ length: count }, (_, index) => ({
        ...alert, id: `${alert.id}-outside-${index}`, kind: "planned-closure", serviceEffect: null, status: "planned", outsideTripTimes: true,
      }));
      commute.returnLeg.impact = { ...commute.outboundLeg.impact, matchedImpacts: [alert, ...outside(4)] };
      commute.outboundLeg.impact = { ...commute.outboundLeg.impact, matchedImpacts: [alert, ...outside(2)] };
    }
    await route.fulfill({ response, json: payload });
  });
  await installDismissedTransientUi(page);
  await page.goto("/");
  await page.getByRole("button", { name: "More", exact: true }).or(page.locator('[data-dest="more"]')).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "Demo Account", exact: true }).click();
  const card = page.locator(".commute-card").first();
  await expect(card).toBeVisible();
  const list = card.locator(".commute-leg-panel:not([inert]) .commute-alerts > .commute-alert-fold");
  const leaving = card.locator(".commute-leg-panel[inert]");
  const show = async (direction: "To Union" | "To Stub Station") => {
    await card.getByRole("tab", { name: direction }).click();
    await expect(leaving).toHaveCount(0);
  };
  const openList = async () => {
    await list.locator("summary").click();
    await expect(list).toHaveAttribute("open", "");
  };
  return { card, leaving, list, openList, show };
}

test.beforeEach(async ({ request }) => {
  await setStubMode(request, "seeded");
});

test("each direction of a commute keeps its own list, and a switch eases between them", async ({ page }) => {
  const { card, leaving, list, openList, show } = await openCommuteWithAlertsBothWays(page);
  await show("To Union");
  await openList();
  await expect(list.locator("li")).toHaveCount(2);
  await show("To Stub Station");
  // Opened on one direction only.
  await expect(list).not.toHaveAttribute("open", "");
  await openList();
  await expect(list.locator("li")).toHaveCount(4);
  await page.waitForTimeout(400);

  // Held at the start of the switch: the direction left is still drawn, out of reach, and the card
  // has not changed height. The list arriving is another element, already open.
  const start = await card.evaluate((element) => {
    const stage = element.querySelector<HTMLElement>(".commute-leg-stage")!;
    const before = stage.getBoundingClientRect().height;
    element.querySelector<HTMLElement>(".commute-alert-fold")!.dataset.direction = "return";
    element.querySelector<HTMLElement>('[role="tab"][aria-selected="false"]')!.click();
    return new Promise<{ before: number; during: number; after: number; panels: number; reused: boolean; open: boolean }>((resolve) => {
      const check = () => {
        const [resize] = stage.getAnimations();
        if (!resize) return requestAnimationFrame(check);
        resize.pause();
        resize.currentTime = 0;
        const arriving = stage.querySelector<HTMLElement>(".commute-leg-panel:not([inert])")!;
        const details = arriving.querySelector<HTMLDetailsElement>("details")!;
        const result = {
          before,
          during: stage.getBoundingClientRect().height,
          after: arriving.getBoundingClientRect().height,
          panels: stage.children.length,
          reused: details.dataset.direction === "return",
          open: details.open,
        };
        resize.play();
        resolve(result);
      };
      check();
    });
  });
  expect(start.panels).toBe(2);
  expect(start.reused).toBe(false);
  expect(start.open).toBe(true);
  expect(Math.abs(start.during - start.before)).toBeLessThanOrEqual(1);
  expect(start.after).toBeLessThan(start.before - 40);
  await expect(leaving).toHaveCount(0);
  await expect(list.locator("li")).toHaveCount(2);

  // Back and forth faster than a switch takes: it settles on the last one asked for.
  for (const index of [1, 0, 1, 0, 1]) {
    await card.getByRole("tab").nth(index).evaluate((tab: HTMLElement) => tab.click());
    await page.waitForTimeout(60);
  }
  await expect(leaving).toHaveCount(0);
  await expect(list.locator("li")).toHaveCount(4);

  // Closed, then a switch before it has closed: only the direction it was pressed on closes.
  await list.locator("summary").click();
  await show("To Union");
  await expect(list).toHaveAttribute("open", "");
  await show("To Stub Station");
  await expect(list).not.toHaveAttribute("open", "");
});

test("a commute's list closes as it opens, played backwards", async ({ page }) => {
  const { card, list, openList, show } = await openCommuteWithAlertsBothWays(page);
  await show("To Stub Station");
  await openList();
  await page.waitForTimeout(400);
  // Height and fade at set points of the motion, held there.
  const sample = () => card.evaluate((element) => {
    const details = element.querySelector<HTMLDetailsElement>(".commute-leg-panel:not([inert]) details")!;
    const body = details.querySelector<HTMLElement>(".saved-commute-impact-content-wrapper")!;
    details.querySelector("summary")!.click();
    const motions = details.getAnimations({ subtree: true });
    const duration = Number(body.getAnimations()[0].effect!.getTiming().duration);
    const points = [0.1, 0.25, 0.5, 0.75, 0.9].map((progress) => {
      for (const motion of motions) {
        motion.pause();
        motion.currentTime = duration * progress;
      }
      return {
        height: Math.round(details.getBoundingClientRect().height),
        opacity: Number(Number(getComputedStyle(body.firstElementChild!).opacity).toFixed(2)),
      };
    });
    for (const motion of motions) motion.play();
    return points;
  });
  const closing = await sample();
  await expect(list).not.toHaveAttribute("open", "");
  await page.waitForTimeout(400);
  const opening = (await sample()).reverse();
  expect(closing[0].height).toBeGreaterThan(closing[4].height + 40);
  for (const [index, point] of closing.entries()) {
    expect(Math.abs(point.height - opening[index].height)).toBeLessThanOrEqual(1);
    expect(Math.abs(point.opacity - opening[index].opacity)).toBeLessThanOrEqual(0.02);
  }

  // Pressed again part way shut, it opens back up and stays open.
  await expect(list).toHaveAttribute("open", "");
  await page.waitForTimeout(400);
  await list.locator("summary").evaluate((summary: HTMLElement) => summary.click());
  await page.waitForTimeout(80);
  await list.locator("summary").evaluate((summary: HTMLElement) => summary.click());
  await page.waitForTimeout(500);
  await expect(list).toHaveAttribute("open", "");
});

test("with reduced motion a commute's directions and lists change at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { card, list, openList, show } = await openCommuteWithAlertsBothWays(page);
  await show("To Union");
  await openList();
  const panels = await card.evaluate(async (element) => {
    element.querySelector<HTMLElement>('[role="tab"][aria-selected="false"]')!.click();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return element.querySelector(".commute-leg-stage")!.children.length;
  });
  expect(panels).toBe(1);
  await expect(list).not.toHaveAttribute("open", "");
});
