import { expect, test } from "@playwright/test";
import { installDismissedTransientUi, setStubMode, stubUrl } from "./test-support";

// The service worker would answer some API reads before page.route sees them.
test.use({ serviceWorkers: "block" });

test("a GO line with no trains today says so quietly, and a reported delay outranks it", async ({ page, request, isMobile }) => {
  await setStubMode(request, "regional-live");
  await installDismissedTransientUi(page);
  await page.setViewportSize({ width: isMobile ? 360 : 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("linewatch-default-network-v1", "regional"));
  const schedule = { serviceDate: "2026-12-27", runsToday: true, nextServiceDate: null, rushHourOnly: false, stationsWithoutTrains: [] };
  const off = { ...schedule, runsToday: false, nextServiceDate: "2026-12-29", noWeekendService: true };
  await page.route("**/api/dashboard?network=regional", async (route) => {
    const response = await request.get(`${stubUrl}/api/dashboard?network=regional`);
    const payload = await response.json();
    const delay = { ...payload.delays[0], id: "delay-rh", lineId: "regional-rh", lineNumber: "RH" };
    payload.activeAlerts = [];
    payload.plannedClosures = [];
    payload.delays = [delay];
    payload.status.lines = payload.status.lines.map((line: { id: string }) => ({
      ...line,
      status: line.id === "regional-rh" ? "delay" : "normal",
      statusLabel: line.id === "regional-rh" ? "Service change" : "Normal",
      schedule: ["regional-mi", "regional-rh"].includes(line.id) ? off
        : line.id === "regional-br" ? { ...schedule, rushHourOnly: true } : schedule,
    }));
    await route.fulfill({ response, json: payload });
  });

  await page.goto("/?previewTime=2026-12-27T17:00:00.000Z");
  if (isMobile) await page.getByRole("button", { name: "Expand service sheet" }).click();
  const service = isMobile
    ? page.getByRole("region", { name: "Current Service", exact: true })
    : page.locator(".desktop-status-overview");

  const milton = service.getByRole("button", { name: /Milton.*No Weekend Service/ });
  await expect(milton).toBeVisible();
  await expect(milton.locator(".line-service-not-scheduled")).toHaveCount(1);
  await expect(milton.locator(".no-service-icon")).toHaveCount(1);
  await expect(milton.locator(".current-service-good-service-icon")).toHaveCount(0);
  await expect(service.getByRole("button", { name: /Barrie.*Normal Service, Rush Hour Only/ })).toBeVisible();
  // Richmond Hill has a delay card, and no word of the timetable.
  await expect(service.locator(".line-service-not-scheduled")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
