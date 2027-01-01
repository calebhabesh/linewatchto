import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  appUrl,
  installDismissedTransientUi,
  reportBrowserErrors,
  setStubMode,
  stubUrl,
  waitForNetworkTransition,
} from "./test-support";
import { currentReleaseNote, RELEASE_NOTES_SEEN_STORAGE_KEY } from "../../src/app/release-notes";

const welcomeStorageKey = "linewatch-welcome-seen-v1";
const disclaimerStorageKey = "linewatch-unofficial-notice-ack-v1";

// Mobile opens the More tab. Desktop has no menu: the sidebar opens on Status,
// and its rail reaches every other destination (see openDesktopDestination).
async function openDashboardMenu(page: Page, isMobile = false) {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" }).first()).toBeVisible();
  if (isMobile) {
    await page.getByRole("button", { name: "More", exact: true }).click();
  } else {
    await expect(page.locator("#desktop-sidebar-container")).toBeVisible();
  }
}

/** Alert-toned cards draw one shared rim light in their --edge tone (card-elevation.css). */
async function expectAlertEdge(card: Locator, tone: string) {
  await expect.poll(() => card.evaluate((element) => {
    const style = getComputedStyle(element);
    return { tone: style.getPropertyValue("--edge").trim(), drawn: style.backgroundImage.includes("linear-gradient") };
  })).toEqual({ tone, drawn: true });
}

type DesktopDestination =
  | "status" | "sign-in" | "stations" | "commutes" | "alert-history" | "more" | "source-status" | "analytics"
  | "accessibility-outages" | "surface-notices" | "announcements"
  | "alerts" | "delays" | "reduced-speed-zones" | "closures" | "trip-changes";

async function openDesktopDestination(page: Page, destination: DesktopDestination) {
  await page.locator(`.desktop-nav-rail [data-dest="${destination}"]`).click();
}

async function signInDesktopDemoAccount(page: Page) {
  await openDesktopDestination(page, "more");
  await page.locator(".desktop-more-panel").getByRole("button", { name: "Demo Account" }).click();
  await expect(page.locator(".desktop-nav-rail [data-dest=\"sign-in\"]")).toHaveAttribute("aria-label", "Account, Signed in");
}

// Desktop shows a switch; mobile shows a pressed-state "View Trains" button.
function estimatedTrainToggle(page: Page) {
  const name = /Toggle estimated train markers/;
  return page.getByRole("switch", { name }).or(page.getByRole("button", { name })).filter({ visible: true });
}

function serviceCategoryDestination(name: RegExp | string): DesktopDestination {
  const label = typeof name === "string" ? name : name.source;
  if (/Delay/i.test(label)) return "delays";
  if (/Reduced Speed/i.test(label)) return "reduced-speed-zones";
  if (/Suspension/i.test(label)) return "alerts";
  if (/Closure|Planned/i.test(label)) return "closures";
  if (/Trip Change/i.test(label)) return "trip-changes";
  throw new Error(`No desktop rail shortcut for ${label}`);
}

async function openServiceCategory(page: Page, isMobile: boolean, name: RegExp | string) {
  if (isMobile) {
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await page.locator(".mobile-status-actions").getByRole("button", { name }).click();
  } else {
    await openDesktopDestination(page, serviceCategoryDestination(name));
  }
}

async function expectActiveWelcomeSlideToFit(carousel: Locator) {
  await expect.poll(async () => carousel.evaluate((element) => {
    const viewport = element.querySelector<HTMLElement>(".opening-welcome-carousel-viewport");
    const activeSlide = element.querySelector<HTMLElement>(".opening-welcome-slide-item--active");
    const controls = element.querySelector<HTMLElement>(".opening-welcome-controls");
    const legend = activeSlide?.querySelector<HTMLElement>(".opening-welcome-map-legend");
    if (!viewport || !activeSlide || !controls) return false;

    const viewportRect = viewport.getBoundingClientRect();
    const activeSlideRect = activeSlide.getBoundingClientRect();
    const controlsRect = controls.getBoundingClientRect();
    const legendRect = legend?.getBoundingClientRect();
    return activeSlideRect.top >= viewportRect.top - 1
      && activeSlideRect.bottom <= viewportRect.bottom + 1
      && (!legendRect || legendRect.bottom <= viewportRect.bottom + 1)
      && controlsRect.top >= viewportRect.bottom;
  })).toBe(true);
}

async function freezeBrowserTime(page: Page, isoTime: string) {
  await page.addInitScript(`
    {
      const fixedTime = new Date("${isoTime}").getTime();
      const RealDate = Date;
      class MockDate extends RealDate {
        constructor(...args) {
          if (args.length === 0) {
            super(fixedTime);
          } else {
            super(...args);
          }
        }
        static now() {
          return fixedTime;
        }
      }
      MockDate.UTC = RealDate.UTC;
      MockDate.parse = RealDate.parse;
      window.Date = MockDate;
    }
  `);
}

test.beforeEach(async ({ page }) => {
  reportBrowserErrors(page);
  await freezeBrowserTime(page, "2026-06-04T12:00:00-04:00");
  await page.addInitScript(({ disclaimerKey, welcomeKey, releaseNotesKey, releaseVersion }) => {
    window.localStorage.setItem(welcomeKey, "true");
    window.localStorage.setItem(disclaimerKey, "true");
    if (releaseVersion) window.localStorage.setItem(releaseNotesKey, releaseVersion);
    // Suppress the PWA install nudge during smoke tests to avoid UI layout conflicts
    window.localStorage.setItem("linewatch-pwa-install-dismissed-at-v1", String(Date.now()));
  }, {
    disclaimerKey: disclaimerStorageKey,
    welcomeKey: welcomeStorageKey,
    releaseNotesKey: RELEASE_NOTES_SEEN_STORAGE_KEY,
    releaseVersion: currentReleaseNote?.version,
  });
});

test("introduces first-time riders before showing the unofficial-project notice", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  if (!isMobile) {
    await page.setViewportSize({ width: 900, height: 846 });
  }
  await page.addInitScript(({ disclaimerKey, welcomeKey }) => {
    if (!window.sessionStorage.getItem("linewatch-onboarding-smoke-initialized")) {
      window.localStorage.removeItem(welcomeKey);
      window.localStorage.removeItem(disclaimerKey);
      window.sessionStorage.setItem("linewatch-onboarding-smoke-initialized", "true");
    }
  }, { disclaimerKey: disclaimerStorageKey, welcomeKey: welcomeStorageKey });

  await page.goto(appUrl);

  const welcome = page.getByRole("dialog", { name: "Welcome to LineWatchTO" });
  await expect(welcome).toBeVisible();
  await expect(welcome).toContainText(/Read the live map/i);

  const carousel = welcome.locator(isMobile
    ? ".opening-welcome-carousel--mobile"
    : ".opening-welcome-carousel--desktop");
  const activeSlide = carousel.locator(".opening-welcome-slide-item--active");
  await expectActiveWelcomeSlideToFit(carousel);
  await carousel.getByRole("button", { name: "Next" }).click();
  await expect(activeSlide).toContainText(isMobile ? /Tap for alert details/i : /Explore an impact/i);
  await expectActiveWelcomeSlideToFit(carousel);
  await carousel.getByRole("button", { name: "Next" }).click();
  await expect(activeSlide).toContainText(isMobile ? /Monitor Your Commutes/i : /Make it yours/i);
  await expectActiveWelcomeSlideToFit(carousel);
  await expect(carousel.getByAltText(/My Commutes route/)).toBeVisible();
  if (isMobile) {
    await carousel.getByRole("button", { name: "Next" }).click();
    await expect(activeSlide).toContainText(/Watch Your Stations/i);
    await expectActiveWelcomeSlideToFit(carousel);
  }
  await expect(carousel.getByAltText(/My Stations panel/)).toBeVisible();
  await carousel.getByRole("button", { name: "Explore Dashboard" }).click();
  await expect(welcome).toHaveCount(0);

  const notice = page.getByRole("region", { name: "Unofficial dashboard notice" });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("LineWatchTO is not affiliated with, endorsed by, or operated by the TTC or Metrolinx.");
  await page.getByRole("button", { name: "Got It" }).click();
  await expect(notice).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("dialog", { name: "Welcome to LineWatchTO" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Unofficial dashboard notice" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
});

test("keeps the overnight map available and opens subway closed details on demand", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  await freezeBrowserTime(page, "2026-06-04T03:20:00-04:00");
  await page.goto("/");

  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Subway Closed" })).toHaveCount(0);
  await expect(page.locator(".mobile-service-sheet-notice-row--closed")).toBeVisible();
  if (isMobile) {
    await page.locator(".mobile-service-sheet-notice-row--closed").click();
  } else {
    await page.getByRole("button", { name: /Subway Closed.*Resumes/ }).press("Enter");
  }
  await expect(page.getByRole("heading", { name: "Subway Closed" })).toBeVisible();
  await expect(page.getByText("Monday – Saturday")).toBeVisible();
  await expect(page.getByText("Sunday")).toBeVisible();
  await expect(page.getByText(/Service resumes/i)).toBeVisible();
  await expect(page.getByText(/Today at 6:00 AM/i)).toBeVisible();
  await expect(page.getByText(/Blue Night/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Toggle menu" })).toHaveCount(0);

  await page.getByRole("button", { name: "Peek at Map" }).click();

  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
  if (isMobile) {
    await expect(page.getByRole("button", { name: "Toggle menu" })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Primary mobile navigation" })).toBeVisible();
    await expect(page.locator(".mobile-service-sheet-notice-row--closed .mobile-service-sheet-notice-title")).toHaveText(/Subway Closed/i);
    await expect(page.locator(".mobile-service-sheet-notice-row--closed .mobile-service-sheet-notice-details")).toHaveText(/Resumes today at 6:00 AM/i);
  } else {
    await expect(page.getByRole("navigation", { name: "Desktop primary navigation" })).toBeVisible();
    await expect(page.locator(".mobile-service-sheet-notice-row--closed .mobile-service-sheet-notice-title")).toHaveText(/Subway Closed/i);
    await expect(page.locator(".mobile-service-sheet-notice-row--closed .mobile-service-sheet-notice-details")).toHaveText(/Resumes today at 6:00 am/i);

    const searchBox = await page.locator(".desktop-sidebar-search-field").boundingBox();
    const closedNoticeBox = await page.locator(".mobile-service-sheet-notice-row--closed").boundingBox();
    expect(searchBox).not.toBeNull();
    expect(closedNoticeBox).not.toBeNull();
    expect(closedNoticeBox!.y).toBeGreaterThanOrEqual(searchBox!.y + searchBox!.height);
    expect(await page.locator(".mobile-service-sheet-notice-row--closed").evaluate(
      (notice) => notice.scrollWidth <= notice.clientWidth,
    )).toBe(true);

    const networkSelector = page.locator("#desktop-sidebar-container")
      .getByRole("group", { name: "Select transit network" });
    await networkSelector.getByRole("button", { name: "GO/UP", exact: true }).click();
    await expect(page.getByText("Subway Closed")).toHaveCount(0);
    await networkSelector.getByRole("button", { name: "TTC", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Subway Closed" })).toHaveCount(0);
    await expect(page.locator(".mobile-service-sheet-notice-row--closed")).toBeVisible();
  }

  await page.getByRole("button", { name: "Stub Station station details" }).press("Enter");
  await expect(page.getByRole("complementary", { name: "Stub Station station details" })).toBeVisible();
  const closedArrivalsSection = page.locator('[data-arrivals-subway-closed="true"]');
  await expect(closedArrivalsSection).toBeVisible();
  await expect(closedArrivalsSection.getByRole("heading", { name: "Train Arrivals" })).toBeVisible();
  await expect(closedArrivalsSection.getByText(/TTC scheduled service/i)).toBeVisible();
  await expect(closedArrivalsSection.getByText("Arrivals Not Available")).toHaveCount(0);
  await expect(closedArrivalsSection.getByText("Schedule May Be Disrupted")).toHaveCount(0);

  const surfaceSection = page.locator('[data-station-section="surface-connections"]');
  await expect(surfaceSection).toBeVisible();
  await surfaceSection.getByText("Surface Connections").click();
  await expect(surfaceSection.getByText("Arrivals Not Available")).toHaveCount(0);

  await page.getByRole("button", { name: "Close station details" }).click();

  if (isMobile) {
    await page.locator(".mobile-service-sheet-notice-row--closed").click();
  } else {
    await page.getByRole("button", { name: /Subway Closed.*Resumes/ }).press("Enter");
  }
  await expect(page.getByRole("heading", { name: "Subway Closed" })).toBeVisible();
});

test("keeps the overnight GO/UP map available and opens rail closed details on demand", async ({ page, request, isMobile }) => {
  await setStubMode(request, "regional-live");
  await freezeBrowserTime(page, "2026-06-04T03:20:00-04:00");
  if (isMobile) await page.setViewportSize({ width: 360, height: 800 });
  await page.addInitScript(() => localStorage.setItem("linewatch-default-network-v1", "regional"));
  await page.goto("/?previewTime=2026-06-04T03:20:00-04:00");

  await expect(page.locator(".linewatch-shell")).toHaveAttribute("data-network", "regional");
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "GO & UP Rail Closed" })).toHaveCount(0);
  const notice = page.locator(".mobile-service-sheet-notice-row--closed");
  await expect(notice).toContainText("GO & UP Rail Closed");
  await notice.press("Enter");
  await expect(page.getByRole("heading", { name: "GO & UP Rail Closed" })).toBeVisible();
  await page.getByRole("button", { name: "Peek at Regional Map" }).click();
  await expect(page.getByRole("heading", { name: "GO & UP Rail Closed" })).toHaveCount(0);
  await expect(notice).toBeVisible();
  await page.reload();
  await expect(notice).toBeVisible();
  await expect(page.getByRole("heading", { name: "GO & UP Rail Closed" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("saved commutes and stations show a TTC station's page notices without counting them", async ({ page, request, isMobile }) => {
  await installDismissedTransientUi(page);
  await setStubMode(request, "seeded");
  if (isMobile) {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Demo Account" }).click();
    await expect(page.getByRole("heading", { name: "My Commutes" })).toBeVisible();
  } else {
    await openDashboardMenu(page, isMobile);
    await signInDesktopDemoAccount(page);
    await openDesktopDestination(page, "commutes");
  }

  // Stub Station has a notice and Union none; the tag follows Stub Station from end to end.
  const commuteCard = page.locator('[data-commute-card-id="commute_demo_finch_union"]');
  const endpointNotices = (end: "origin" | "destination") => commuteCard.locator(`.saved-commute-endpoint-row.is-${end} .saved-commute-endpoint-notices`);
  await commuteCard.getByRole("tab", { name: "To Union" }).click();
  await expect(endpointNotices("origin")).toHaveAccessibleName("1 Notice at Stub Station");
  await expect(endpointNotices("destination")).toHaveCount(0);
  await commuteCard.getByRole("tab", { name: "To Stub Station" }).click();
  await expect(endpointNotices("origin")).toHaveCount(0);
  await expect(endpointNotices("destination")).toHaveAccessibleName("1 Notice at Stub Station");
  // It never touches how the trip stands.
  await expect(commuteCard.getByRole("tab", { name: "To Stub Station: Clear" })).toBeVisible();

  await endpointNotices("destination").click();
  const stationPanel = page.getByRole("complementary", { name: "Stub Station station details" });
  const panelNotices = stationPanel.locator('[data-station-section="notices"]');
  await expect(panelNotices).toHaveAttribute("open", "");
  // The panel opens on the section; a phone's half-height sheet shows its heading.
  await expect(panelNotices.locator("summary")).toBeInViewport();
  await expect(panelNotices.getByText("Stub Station bus terminal construction")).toBeAttached();
  await expect(panelNotices.locator(".station-notice-card.station-impact-card-highlight-soft").first()).toBeAttached();

  await stationPanel.getByRole("button", { name: "Save Stub Station to My Stations" }).click();
  const saveNotice = page.getByRole("status").filter({ hasText: "Stub Station added to" });
  await saveNotice.getByRole("button", { name: "My Stations" }).click();
  const myStations = page.getByRole("region", { name: "My Stations" });
  const card = myStations.locator(".saved-station-board").filter({ hasText: "Stub Station" }).first();
  const fold = card.locator(".saved-station-page-notices");
  await expect(fold.locator("summary")).toHaveText("1 Notice");
  await fold.locator("summary").click();
  await expect(fold.getByText("Stub Station bus terminal construction")).toBeVisible();
  await expect(fold.getByText("Started:")).toBeVisible();
  await fold.getByRole("button", { name: "View Stub Station bus terminal construction" }).click();
  await expect(stationPanel.locator('[data-station-section="notices"]')).toHaveAttribute("open", "");
  await expect(panelNotices.locator(".station-notice-card.station-impact-card-highlight-soft").first()).toBeAttached();
});

test("opens the dedicated regional Trip Changes entry", async ({ page, request, isMobile }) => {
  await setStubMode(request, "regional-live");
  await page.goto("/");

  if (isMobile) {
    await page.locator(".mobile-network-selector-slot")
      .getByRole("group", { name: "Select transit network" })
      .getByRole("button", { name: "GO/UP", exact: true })
      .click();
    const tripChangesPeek = page.locator(".mobile-status-peek-count-badge.trip-changes");
    await expect(tripChangesPeek).toContainText("1Trip Change");
    await tripChangesPeek.click();
  } else {
    await page.getByRole("group", { name: "Select transit network" })
      .getByRole("button", { name: "GO/UP", exact: true })
      .click();
    await waitForNetworkTransition(page, "regional");
    await page.locator('[data-dest="trip-changes"]').click();
  }
  // Its own view: no slider to the notices.
  await expect(page.getByRole("heading", { name: "Trip Changes" })).toBeVisible();
  await expect(page.getByRole("group", { name: "GO / UP notice content" })).toHaveCount(0);
  await expect(page.getByText("Train 681", { exact: true })).toBeVisible();
  await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
  await expect(page.getByText("Union Station", { exact: true })).toBeVisible();
  await expect(page.getByText(/Schedule-matched changes include published stop times/)).toBeVisible();
  await expect(page.locator(
    '[data-map-impact-id="regional-trip-change-2026-06-04-BR681-cancellation"]',
  )).toHaveCount(0);
});

test.describe("regional planned station impacts", () => {
  test.use({ serviceWorkers: "block" });

  test("Pickering station impacts include corridor and station planned closures", async ({ page, request, isMobile }) => {
    test.skip(isMobile, "desktop regional station regression");
    await setStubMode(request, "regional-live");
    const duplicateKeys: string[] = [];
    page.on("console", (message) => {
      if (message.text().includes("same key")) duplicateKeys.push(message.text());
    });
    await page.context().route(url => url.pathname === "/api/dashboard" && url.searchParams.get("network") === "regional", async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      data.plannedClosures = [...data.plannedClosures.filter((closure: { id: string }) => closure.id !== "regional-station-only-planned"), {
        ...data.plannedClosures[0],
        id: "regional-station-only-planned",
        title: "Pickering station construction",
        previewSegmentIds: [],
        previewStationIds: ["pickering"],
        activeNow: false,
        timingStatus: "upcoming",
      }];
      await route.fulfill({ response, json: data });
    });
    await page.goto("/");
    await page.getByRole("group", { name: "Select transit network" })
      .getByRole("button", { name: "GO/UP", exact: true }).click();
    await waitForNetworkTransition(page, "regional");
    await page.locator('.station-hit-target[data-station-id="pickering"]').press("Enter");
    const panel = page.getByRole("complementary", { name: "Pickering regional station details" });
    const impacts = panel.locator('[data-station-section="station-impacts"]');
    await expect(impacts.getByText("Pickering station construction", { exact: true })).toBeVisible();
    await expect(impacts.getByText("Synthetic planned service change", { exact: true })).toBeVisible();
    expect(duplicateKeys).toEqual([]);
  });

});

test("focuses a station-only regional planned closure on the map", async ({ page, request, isMobile }) => {
  test.skip(isMobile, "network selection is desktop-only");
  await setStubMode(request, "regional-live");

  await page.goto("/");
  await page.getByRole("group", { name: "Select transit network" })
    .getByRole("button", { name: "GO/UP", exact: true })
    .click();
  await waitForNetworkTransition(page, "regional");
  await page.locator('[data-dest="closures"]').click();

  const card = page.locator('[data-impact-card-id="regional-station-only-planned"]');
  const mapStage = page.locator("[data-system-map=regional] .map-stage");
  const initialTransform = await mapStage.getAttribute("style");
  const mapButton = card.getByRole("button", { name: "View Pickering station construction on map" });
  await mapButton.click();

  // A station-only planned closure is a shared station alert (TTC's design).
  const marker = page.locator(
    '[data-system-map=regional] .map-station-alert[data-map-impact-kind="planned-closure"][data-map-impact-id="regional-station-only-planned"][data-map-station-id="pickering"] .station-impact-ring',
  );
  await expect(marker).toHaveClass(/\bselected\b/);
  await expect(marker).toBeVisible();
  await expect.poll(() => mapStage.getAttribute("style")).not.toBe(initialTransform);

  // The card's map button now reads "Back to Map"; the selection survives the sidebar returning.
  await expect(card.getByRole("button", { name: "Back to Map: Pickering station construction" })).toBeVisible();
  const expandSidebar = page.getByRole("button", { name: "Expand sidebar" });
  if (await expandSidebar.isVisible()) await expandSidebar.click();
  await expect(marker).toHaveClass(/\bselected\b/);

  const viewport = page.locator("[data-system-map=regional] .system-map-viewport");
  await viewport.dispatchEvent("pointerdown", { pointerId: 91, pointerType: "mouse", button: 0, clientX: 12, clientY: 12 });
  await viewport.dispatchEvent("pointerup", { pointerId: 91, pointerType: "mouse", button: 0, clientX: 12, clientY: 12 });
  await expect(marker).not.toHaveClass(/\bselected\b/);
});

test("a station opened from Accessibility Outages goes back to its row in the list", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  const outage = (id: string) => ({
    id, assetType: "elevator", title: `Elevator ${id} out of service`, description: "", cause: "Maintenance",
    updatedAt: "2026-06-04T15:00:00Z", source: "TTC Live Alerts",
  });
  const group = (lineId: string, lineNumber: string, lineName: string) => ({
    lineId, lineNumber, lineName, color: "#F8C300",
    stations: [{ stationId: "stub-station", stationName: "Stub Station", count: 1, outages: [outage(`E${lineNumber}`)] }],
  });
  await page.route((url) => url.pathname === "/api/accessibility-outages", (route) => route.fulfill({ json: {
    generatedAt: "2026-06-04T16:00:00Z", fresh: true, source: "TTC Live Alerts",
    assetTypes: [{ assetType: "elevator", label: "Elevator outages", count: 2, lines: [] }],
    groups: [group("line-1", "1", "Yonge-University"), group("line-2", "2", "Bloor-Danforth")],
  } }));
  await page.goto("/");
  if (isMobile) {
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await page.locator(".mobile-status-btn-accessibility").click();
  } else {
    await openDesktopDestination(page, "accessibility-outages");
  }

  // The station is listed under two lines; Back opens the row it was opened from.
  const list = page.locator(".accessibility-outages-scroll");
  const rows = list.getByRole("button", { name: /^Stub Station/ });
  const back = page.getByRole("button", { name: "Back to Accessibility Outages" });
  const openStation = async () => {
    if (await rows.nth(1).getAttribute("aria-expanded") !== "true") await rows.nth(1).click();
    await list.locator("#outages-list-line-2-stub-station").getByRole("button", { name: "View Station" }).click();
    await expect(back).toBeVisible();
  };
  const expectReturned = async () => {
    await expect(back).toHaveCount(0);
    await expect(rows.nth(1)).toHaveAttribute("aria-expanded", "true");
    await expect(rows.nth(0)).toHaveAttribute("aria-expanded", "false");
  };
  await openStation();
  await back.click();
  await expectReturned();

  await openStation();
  await page.goBack();
  await expectReturned();

  // Close leaves the list as well.
  await openStation();
  await page.getByRole("button", { name: "Close station details" }).click();
  await expect(back).toHaveCount(0);
  await expect(list).toHaveCount(0);
});

test("renders regional accessibility outages in the global and station views", async ({ page, request, isMobile }) => {
  test.skip(isMobile, "regional network selection is covered on desktop");
  await setStubMode(request, "regional-live");
  await page.goto("/");
  await page.getByRole("group", { name: "Select transit network" })
    .getByRole("button", { name: "GO/UP", exact: true })
    .click();
  await waitForNetworkTransition(page, "regional");
  await openDesktopDestination(page, "accessibility-outages");

  await expect(page.getByRole("heading", { name: "Accessibility Outages" })).toBeVisible();
  // Every station is listed at once: no elevator or escalator page to open first.
  await expect(page.locator(".accessibility-outages-scroll")).toContainText("Lakeshore East Line");
  const eglinton = page.getByRole("button", { name: /Eglinton.*1 Elevator Outage/ });
  if (await eglinton.getAttribute("aria-expanded") !== "true") await eglinton.click();
  await expect(page.getByText("The east tunnel elevator is out of service.", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "View Station" }).click();
  const stationPanel = page.getByRole("complementary", { name: "Eglinton regional station details" });
  const accessibilityOutages = stationPanel.locator('[data-station-section="accessibility"]');
  await expect(stationPanel).toBeVisible();
  await expect(accessibilityOutages.getByText("Metrolinx Open API", { exact: true })).toBeHidden();
  await expect(accessibilityOutages.getByText("Elevator out of service", { exact: true })).toBeHidden();
  await stationPanel.locator("summary.station-accessibility-summary").click();
  await expect(accessibilityOutages.getByText("Metrolinx Open API", { exact: true })).toBeVisible();
  await expect(accessibilityOutages.getByText("Elevator out of service", { exact: true })).toBeVisible();
});

test("a pressed estimated train opens its card, its next station, and Back to the card", async ({ page, request }) => {
  await setStubMode(request, "regional-live");
  await page.goto("/");
  const networkSelector = page.getByRole("group", { name: "Select transit network" });
  await networkSelector.getByRole("button", { name: "GO/UP", exact: true }).click();
  await expect(page.getByRole("region", { name: "Interactive GO and UP map" })).toBeVisible();
  await estimatedTrainToggle(page).click();
  const hit = page.locator('[data-marker-key="regional-ki:vehicle:cab-3775"] .estimated-train-marker-hit');
  await expect(hit).toBeAttached();
  const trainPoint = async () => {
    const box = await hit.boundingBox();
    expect(box).not.toBeNull();
    return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
  };
  // The map runs under the desktop sidebar, where this train starts: drag it into the open map.
  const open = await page.evaluate(() => {
    const map = document.querySelector("[data-system-map=regional] .system-map-viewport")!.getBoundingClientRect();
    const sidebar = document.querySelector(".desktop-sidebar-container")?.getBoundingClientRect();
    const left = sidebar && sidebar.width > 0 ? Math.max(map.left, sidebar.right) : map.left;
    return { left, right: map.right, top: map.top, bottom: map.bottom, x: (left + map.right) / 2, y: (map.top + map.bottom) / 2 };
  });
  const start = await trainPoint();
  if (start.x < open.left + 60 || start.x > open.right - 60 || start.y < open.top + 160 || start.y > open.bottom - 160) {
    const from = { x: open.x, y: open.y + 60 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + open.x - start.x, from.y + open.y - start.y, { steps: 12 });
    await page.waitForTimeout(150);
    await page.mouse.up();
    await expect.poll(async () => {
      const point = await trainPoint();
      return Math.hypot(point.x - open.x, point.y - open.y);
    }).toBeLessThan(80);
  }
  // The station and alert targets sit above the train plane: the shared tap path still gives the press to the train.
  const point = await trainPoint();
  await page.mouse.click(point.x, point.y);
  const card = page.locator("[data-train-card]");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Estimated Train");
  await expect(card).toContainText("Kitchener");
  await expect(card).toContainText("Next Station: Weston");
  await expect(card).toContainText("Not an exact location.");
  await expect(card.locator(".streetcar-vehicle-status")).toHaveAttribute("data-state", "estimated");
  await expect(page.locator('[data-marker-key="regional-ki:vehicle:cab-3775"]')).toHaveAttribute("data-train-selected", "");

  await card.locator("[data-train-card-station]").click();
  const back = page.locator("[data-card-back]").filter({ visible: true });
  await expect(back).toContainText("Back to Train cab-3775");
  await expect(card).toHaveCount(0);
  await back.click();
  await expect(card).toBeVisible();
  await expect(page.locator("[data-card-back]")).toHaveCount(0);
});

test("opens an impact notification deep link in the focused map view", async ({ page, request, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 });
  await setStubMode(request, "seeded");
  await page.goto("/?panel=delays&impactKind=delay&impactId=stub-delay-line-4");

  await expect(page.locator('[data-map-highlight-id="stub-delay-line-4"]')).toBeAttached();
  await expect(page.getByRole("heading", { name: "Delays" })).toHaveCount(0);

  if (isMobile) {
    const shell = page.locator(".linewatch-shell");
    const inspector = page.locator('[data-mobile-impact-inspector]');
    const mapViewport = shell.locator(":scope > main");

    await expect(shell).toHaveClass(/mobile-map-inspector-impact/);
    await expect(inspector).toBeVisible();
    await expect(inspector).toHaveCSS("background-color", "rgb(10, 12, 16)");
    await expect(page.locator(".mobile-train-toggle:not(.mobile-layers-toggle)")).toBeHidden();
    await expect(inspector).toContainText("Delay");
    await expect(inspector).toContainText("Sheppard-Yonge");
    await expect(mapViewport).toHaveCSS("bottom", "0px");
    await expect.poll(() => mapViewport.evaluate((element) => {
      const map = element.getBoundingClientRect();
      const sheet = document.querySelector(".mobile-impact-inspector")?.getBoundingClientRect();
      return Boolean(sheet && map.bottom >= sheet.bottom && map.top < sheet.top);
    })).toBe(true);
    await expect(page.locator(".network-map-transition-surface").getByLabel("Zoom level slider")).toHaveValue("3.8");
  }
});

test("opens the site guide and completes verified email signup", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();

  await page.getByRole("button", { name: "Open site guide" }).click();
  const guide = page.getByRole("dialog", { name: "LineWatchTO site guide" });
  await expect(guide).toBeVisible();
  await expect(guide).toContainText("What LineWatchTO Does");
  await expect(guide).toContainText("Both Ways");
  await expect(guide).toContainText("Reduced Speed Zone");
  await expect(guide).toContainText("Shuttle Badge");
  await guide.getByRole("button", { name: "Close site guide" }).click();
  await expect(guide).toHaveCount(0);

  if (isMobile) {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Create Account" }).click();
  } else {
    await openDesktopDestination(page, "more");
    await page.getByRole("button", { name: "Register", exact: true }).click();
  }
  const choiceDialog = page.getByRole("dialog", { name: "Choose how to create a LineWatchTO account" });
  await expect(choiceDialog).toBeVisible();
  await choiceDialog.getByRole("button", { name: "Continue With Email" }).click();

  const dialog = page.getByRole("dialog", { name: "Create LineWatchTO account" });
  await expect(dialog).toBeVisible();

  await dialog.getByLabel("Email").fill("rider@localhost");
  await dialog.getByRole("button", { name: "Create Account" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Enter a valid email address.");

  await dialog.getByLabel("Email").fill("rider@example.com");
  await dialog.getByRole("button", { name: "Create Account" }).click();

  const verificationDialog = page.getByRole("dialog", { name: "Verify your email for LineWatchTO" });
  await expect(verificationDialog).toContainText("Check your email to verify your LineWatchTO account");
  await verificationDialog.getByLabel("Password", { exact: true }).fill("aaaaaaaaaa");
  await verificationDialog.getByLabel("Confirm Password").fill("aaaaaaaaaa");
  await verificationDialog.getByRole("button", { name: "Verify Local Account" }).click();
  await expect(verificationDialog.getByRole("alert")).toContainText("Password must include a number, symbol, or space.");

  await verificationDialog.getByLabel("Password", { exact: true }).fill("correct horse battery staple");
  await verificationDialog.getByLabel("Confirm Password").fill("correct horse battery staple");
  await verificationDialog.getByRole("button", { name: "Verify Local Account" }).click();
  // Signing in closes the dialog and opens My Commutes.
  await expect(verificationDialog).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "My Commutes" })).toBeVisible();
});

test("accepts a one-time email verification link", async ({ page, request }) => {
  await setStubMode(request, "seeded");
  await page.goto("/verify-email#token=smoke-verification-token");

  const dialog = page.getByRole("dialog", { name: "Verify your email for LineWatchTO" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Verification links expire after 24 hours");
  await dialog.getByLabel("Password", { exact: true }).fill("correct horse battery staple");
  await dialog.getByLabel("Confirm Password").fill("correct horse battery staple");
  await dialog.getByRole("button", { name: "Verify Email" }).click();

  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL("/");
});

test("alert submenus persist one per-device card or list preference", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();

  await openServiceCategory(page, isMobile, /Reduced Speed Zone/);
  const cardEdgeWidth = await page.locator(".alert-card").first().evaluate(
    (element) => getComputedStyle(element).borderLeftWidth,
  );
  await page.getByRole("button", { name: "List view" }).click();
  await expect(page.locator(".alert-stack")).toHaveClass(/is-list-view/);
  // A row with Details wraps its button in an outer row, so count top-level rows.
  const compactRows = page.locator(".alert-stack > .compact-impact-list-item");
  await expect(compactRows).toHaveCount(2);
  await expect(page.locator(".alert-card")).toHaveCount(0);
  const firstCompactRow = compactRows.first();
  await expect(firstCompactRow).toContainText("Directions:");
  await expect(firstCompactRow).toContainText("Speed:");
  await expect(firstCompactRow).toContainText("Est. Resolution:");
  await expect(firstCompactRow).toContainText("Updated:");
  const secondCompactRow = compactRows.nth(1);
  await expect(secondCompactRow).toContainText("Directions:");
  await expectAlertEdge(firstCompactRow, "#f59e0b");
  await expect(firstCompactRow).toHaveCSS("border-left-width", cardEdgeWidth);
  await expect(firstCompactRow.locator(".compact-impact-list-item__facts")).toBeVisible();
  // Reduced speed zone rows align their Directions facts in column 2.
  const firstStartedBounds = await firstCompactRow.locator(".is-column-2").first().boundingBox();
  const secondStartedBounds = await secondCompactRow.locator(".is-column-2").first().boundingBox();
  expect(firstStartedBounds).not.toBeNull();
  expect(secondStartedBounds).not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.localStorage.getItem("linewatch-impact-list-view-v1"))).toBe("list");

  await openServiceCategory(page, isMobile, /Delay/);
  await expect(page.locator(".alert-stack")).toHaveClass(/is-list-view/);
  await expect(page.locator(".compact-impact-list-item").first()).toBeVisible();
  await expectAlertEdge(page.locator(".compact-impact-list-item").first(), "#feec41");

  await page.getByRole("button", { name: "Card view" }).click();
  await expect(page.locator(".alert-stack")).not.toHaveClass(/is-list-view/);
  await expect(page.locator(".alert-card").first()).toBeVisible();
});

test("station detail shows accessibility facilities and active outage warning", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();

  await page.getByRole("button", { name: "Stub Station station details" }).press("Enter");

  const stationPanel = page.getByRole("complementary", { name: "Stub Station station details" });
  await expect(stationPanel).toBeVisible();

  if (isMobile) {
    await expect(page.locator(".linewatch-shell.mobile-map-inspector-station")).toBeVisible();
    await expect(page.locator(".mobile-train-toggle:not(.mobile-layers-toggle)")).toBeHidden();
    await expect(page.getByRole("button", { name: "Map", exact: true })).toHaveCount(0);
  }
  const lineDetailCard = stationPanel.locator('[data-station-header-line-details] > div').first();
  await expect(lineDetailCard).toBeVisible();
  const lineDetailWidths = await lineDetailCard.evaluate((card) => {
    const panel = card.closest("aside");
    if (!panel) {
      return { cardWidth: 0, innerWidth: Number.POSITIVE_INFINITY };
    }

    const cardRect = card.getBoundingClientRect();
    const panelStyles = getComputedStyle(panel);
    const innerWidth = panel.clientWidth - parseFloat(panelStyles.paddingLeft) - parseFloat(panelStyles.paddingRight);
    return { cardWidth: cardRect.width, innerWidth };
  });
  expect(lineDetailWidths.cardWidth).toBeLessThanOrEqual(lineDetailWidths.innerWidth + 2);
  expect(lineDetailWidths.cardWidth).toBeGreaterThan(lineDetailWidths.innerWidth - 40);
  await expect(stationPanel.getByAltText("Wheelchair accessible", { exact: true })).toBeVisible();
  await expect(stationPanel.getByAltText("Elevator available, outage reported", { exact: true })).toBeVisible();
  await expect(page.locator('[data-facility-warning="elevator"]')).toBeVisible();
  await expect(page.getByRole("heading", { name: "Train Arrivals" })).toBeVisible();
  await expect(page.getByText("TTC scheduled service")).toBeVisible();
  await expect(page.getByText("Schedule May Be Disrupted")).toBeVisible();
  const arrivalsSection = page.locator('[data-arrivals-disrupted="true"]');
  await expect(arrivalsSection).toBeVisible();
  const jumpLink = stationPanel.getByRole("button", { name: /^Schedule may be disrupted:/ });
  await expect(jumpLink).toBeVisible();
  const impactsSection = stationPanel.locator('[data-station-section="station-impacts"]');
  await impactsSection.evaluate((element: HTMLDetailsElement) => { element.open = false; });
  await jumpLink.click();
  await expect(impactsSection).toHaveAttribute("open", "");
  await expect(impactsSection.locator(".station-impact-card-highlight-soft").first()).toBeAttached();
  await expect.poll(async () => impactsSection.evaluate((card) => {
    const scroller = card.closest<HTMLElement>(".station-detail-scroll")!;
    const offset = card.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    const atEnd = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 2;
    return offset >= 0 && (Math.abs(offset - 8) < 2 || atEnd);
  })).toBe(true);

  await expect(arrivalsSection.locator('[data-arrival-group="line-1:Northbound to Finch"]')).toBeVisible();
  await expect(arrivalsSection.locator('[data-arrival-group="line-1:Southbound to Union"]')).toBeVisible();
  await expect(arrivalsSection.locator('[data-arrival-due="true"]')).toBeVisible();
  await expect(arrivalsSection.getByText("Northbound", { exact: true })).toBeVisible();
  await expect(arrivalsSection.getByText("To Finch", { exact: true })).toBeVisible();
  await expect(arrivalsSection.getByText("Southbound", { exact: true })).toBeVisible();
  await expect(arrivalsSection.getByText("To Union", { exact: true })).toBeVisible();
  await expect(arrivalsSection.getByText("Due")).toBeVisible();
  await expect(arrivalsSection.getByText("3 min", { exact: true })).toBeVisible();
  await expect(arrivalsSection.getByText("Scheduled arrivals use TTC timetable data and are not live train predictions.")).toBeVisible();
  await expect(arrivalsSection.getByText(/demo placeholders/)).toHaveCount(0);
  const lineOnePinButtons = arrivalsSection.getByRole("button", { name: "Pin Line 1 arrivals at Stub Station" });
  await expect(lineOnePinButtons).toHaveCount(1);
  await lineOnePinButtons.first().click();
  const unpinButton = arrivalsSection.getByRole("button", { name: "Unpin Line 1 arrivals at Stub Station" });
  await expect(unpinButton).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.localStorage.getItem("linewatch-arrival-line-pins-v1")))
    .toContain('"lineId":"line-1"');
  await unpinButton.click();
  await expect(arrivalsSection.getByRole("button", { name: "Pin Line 1 arrivals at Stub Station" })).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.localStorage.getItem("linewatch-arrival-line-pins-v1")))
    .not.toContain('"lineId":"line-1"');

  const activeClosureImpact = stationPanel.locator("#station-impact-stub-closure-line-1");
  await expect(activeClosureImpact.getByText("Planned Closure · In Effect", { exact: true })).toBeVisible();
  await expect(activeClosureImpact.getByText("Planned Advisory", { exact: true })).toHaveCount(0);
  // A section the rider opened (Accessibility starts closed) stays open on Back.
  if (!isMobile) {
    await stationPanel.locator('details[data-station-section="accessibility"] > summary').click();
    await expect(stationPanel.locator('details[data-station-section="accessibility"]')).toHaveJSProperty("open", true);
    // The panel scrolls along while the section opens; the rider's place is where that ends.
    await expect(stationPanel.locator('details[data-station-section="accessibility"]')).not.toHaveClass(/expanding/);
    await activeClosureImpact.scrollIntoViewIfNeeded();
  }
  const stationScrollTop = await stationPanel.locator(".station-detail-scroll").evaluate((scroller) => scroller.scrollTop);
  await activeClosureImpact.getByRole("button", { name: "Open Planned Closure · In Effect details" }).click();
  if (isMobile) {
    const inspector = page.locator('[data-mobile-impact-inspector]');
    await expect(inspector.getByRole("heading", { name: "Suspension", exact: true })).toBeVisible();
    await inspector.getByRole("button", { name: "View in List" }).click();
  }
  await expect(page.getByRole("heading", { name: "Suspensions" })).toBeVisible();
  const openedCard = page.locator('[data-impact-card-id="stub-active-closure-child-line-1"]');
  await expect(openedCard).toBeVisible();
  if (isMobile) return;

  // Desktop: the card opened from the station is the active one, so its map
  // button reads Back, and Back returns to the station where the rider was
  // (scroll offset, the sections they opened) with the alert cleared.
  expect(stationScrollTop).toBeGreaterThan(100);
  const cardBack = openedCard.locator(".impact-card-map-btn");
  await expect(cardBack).toHaveText("Back");
  await expect(cardBack).toHaveAttribute("title", "Back to Station");
  // Back is a return, not a new selection: the station's ring breathes on
  // without its fast flash, and takes over from the alert's flash in one frame
  // as the camera lands (the two were drawn together through the flight, then
  // the alert's dropped out mid-pulse).
  await expect(page.locator(".asset-alert-path.map-selection-flash").first()).toBeAttached();
  const ringFrames = page.evaluate(() => new Promise<{ introFrames: number; overlapFrames: number; ringFrames: number }>((resolve) => {
    const counts = { introFrames: 0, overlapFrames: 0, ringFrames: 0 };
    const start = performance.now();
    const tick = () => {
      const ring = document.querySelector("[data-station-selection-foreground]");
      const band = document.querySelector(".asset-alert-path.map-selection-flash");
      if (ring) {
        counts.ringFrames += 1;
        if (band) counts.overlapFrames += 1;
        if (ring.getAnimations().some((animation) => (animation as CSSAnimation).animationName?.endsWith("-intro"))) counts.introFrames += 1;
      }
      if (performance.now() - start < 2500) requestAnimationFrame(tick);
      else resolve(counts);
    };
    requestAnimationFrame(tick);
  }));
  await cardBack.click();
  const backFrames = await ringFrames;
  expect(backFrames.ringFrames).toBeGreaterThan(0);
  expect(backFrames.introFrames).toBe(0);
  expect(backFrames.overlapFrames).toBe(0);
  await expect(page.getByRole("heading", { name: "Suspensions" })).toHaveCount(0);
  const returnedScroller = page.locator(".station-detail-scroll");
  await expect(returnedScroller.locator('details[data-station-section="accessibility"]')).toHaveJSProperty("open", true);
  await expect.poll(() => returnedScroller.evaluate((scroller) => scroller.scrollTop)).toBe(stationScrollTop);
  await expect(page.locator("[data-station-impact-selection-id]")).toHaveCount(0);
});

test("LineLegend clicks open a temporary line-focused view without highlighting a card", async ({ page, request, isMobile }) => {
  test.skip(isMobile, "desktop-only legend interaction");
  await setStubMode(request, "seeded");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
  await page.getByRole("button", { name: "View reduced speed zone for Line 1 Yonge-University" }).click();
  await expect(page.getByRole("heading", { name: "Reduced Speed Zones" })).toBeVisible();
  await expect(page.locator('select[aria-label="Filter Reduced Speed Zones by line"]')).toHaveValue("line-1");
  await expect(page.locator(".highlight-active-card")).toHaveCount(0);
  await expect(page.locator(".alert-card").first()).not.toHaveClass(/!bg-amber-950|highlight-active-card/);

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Reduced Speed Zones" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
  // The category itself opens unfiltered: the line filter belonged to the legend visit.
  await openDesktopDestination(page, "reduced-speed-zones");
  await expect(page.locator('select[aria-label="Filter Reduced Speed Zones by line"]')).toHaveValue("all");
});

test("desktop line names open the all-types submenu with keyboard and pointer", async ({ page, request, isMobile }) => {
  test.skip(isMobile, "desktop-only legend interaction");
  await setStubMode(request, "seeded");
  await page.goto("/");
  const legend = page.locator(".desktop-map-legend");
  const affectedLine = legend.getByRole("button", { name: /View all service impacts for Line 1 Yonge-University:/ });
  await expect(affectedLine).toHaveClass(/service-tone-affected/);
  await expect(affectedLine.locator(".desktop-legend-status-chip")).toBeVisible();
  await affectedLine.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: /Yonge-University/ })).toBeVisible();
  await expect(page.getByRole("group", { name: /Filter .*Yonge-University impacts by alert type/ })).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Yonge-University/ })).toHaveCount(0);
  const regularLine = legend.getByRole("button", { name: /View all service impacts for Line 6 Finch West:/ });
  await expect(regularLine).toHaveClass(/service-tone-good/);
  await regularLine.click();
  await expect(page.getByRole("heading", { name: /Finch West/ })).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("group", { name: "Select transit network" })
    .getByRole("button", { name: "GO/UP", exact: true }).click();
  await waitForNetworkTransition(page, "regional");
  await legend.getByRole("button", { name: /View all service impacts for Barrie Line:/ }).click();
  await expect(page.getByRole("heading", { name: /Barrie/ })).toBeVisible();
});

test("TTC notices filter exact routes and compose service and stop search", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  await page.context().route("**/api/surface-notices*", route => route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, json: {
    generatedAt: new Date().toISOString(), fresh: true, source: "TTC test notices",
    categories: [{ category: "notice", label: "Notice", count: 2 }],
    notices: ["9", "90"].map((id, index) => ({ id, category: "notice", routeType: index ? "Streetcar" : "Bus",
      routeIds: [id], title: `Route ${id} stop change`, description: "Use temporary stop", stopIds: ["123"],
      stops: [{ stopId: "123", stopName: "Union" }], updatedAt: new Date().toISOString(), source: "TTC test notices" })),
  } }));
  await page.goto("/");
  if (isMobile) {
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await page.getByRole("button", { name: /Streetcar & Bus Notices/ }).click();
  } else {
    await openDesktopDestination(page, "surface-notices");
  }
  await page.getByRole("button", { name: "Filter notices by route or line" }).click();
  await page.getByRole("menuitemradio", { name: /^Route 9 1$/ }).click();
  await expect(page.getByText("Route 9 stop change", { exact: true })).toBeVisible();
  await expect(page.getByText("Route 90 stop change", { exact: true })).toHaveCount(0);
  await page.getByPlaceholder("Search route, stop, or notice").fill("Union 123");
  await expect(page.getByText("Route 9 stop change", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Filter notices by service" }).click();
  await expect(page.getByRole("menuitemradio", { name: /^Streetcar/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Reset filters" }).click();
  await page.getByRole("button", { name: "Filter notices by service" }).click();
  await page.getByRole("menuitemradio", { name: /^Streetcar/ }).click();
  await page.getByRole("button", { name: "Filter notices by route or line" }).click();
  await expect(page.getByRole("menuitemradio", { name: /^Route 9 1$/ })).toHaveCount(0);
  await page.getByRole("menuitemradio", { name: /^Route 90 1$/ }).click();
  await expect(page.getByText("Route 90 stop change", { exact: true })).toBeVisible();
  await page.getByPlaceholder("Search route, stop, or notice").fill("missing stop");
  await expect(page.getByText(/No active .*notices found/)).toBeVisible();
  await page.getByRole("button", { name: "Filter notices by route or line" }).click();
  await expect(page.getByRole("menuitemradio", { name: /^Route 90 0$/ })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Reset filters" }).click();
  await expect(page.locator(".surface-notice-route-group")).toHaveCount(2);
  if (isMobile) {
    // The mobile sheet's Close stays on screen; desktop panels close from the rail.
    const closeBox = await page.getByRole("button", { name: "Close", exact: true }).boundingBox();
    expect(closeBox!.x + closeBox!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
});

test("Line Status opens an all-types line submenu on desktop and mobile", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  if (isMobile) {
    await page.setViewportSize({ width: 390, height: 600 });
  }
  await page.goto("/");
  // Mobile opens the line from the Status sheet and restores its scroll on Back;
  // desktop opens it from the map legend, which does not scroll.
  const originScroll = isMobile ? page.locator(".mobile-status-content-scroll") : null;
  const lineStatusButton = isMobile
    ? page.getByRole("button", { name: /View all service impacts for .*Yonge-University/ })
    : page.locator(".desktop-map-legend").getByRole("button", { name: /View all service impacts for Line 1 Yonge-University:/ });
  let enteredScrollTop = 0;
  if (originScroll) {
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await originScroll.evaluate((element) => {
      element.scrollTop = Math.min(40, element.scrollHeight - element.clientHeight);
    });
    enteredScrollTop = await originScroll.evaluate((element) => element.scrollTop);
    expect(enteredScrollTop).toBeGreaterThan(0);
    await lineStatusButton.evaluate((element: HTMLButtonElement) => element.click());
  } else {
    await lineStatusButton.click();
  }
  await expect(page.getByRole("heading", { name: /Yonge-University/ })).toBeVisible();
  const typeFilters = page.getByRole("group", { name: /Filter .*Yonge-University impacts by alert type/ });
  await expect(typeFilters).toBeVisible();
  await expect(page.locator('select[aria-label^="Sort "][aria-label$="Yonge-University impacts"]')).toHaveValue("updated");
  await expect(page.getByRole("searchbox", { name: /Search .*Yonge-University impacts/ })).toBeVisible();
  await expect(typeFilters.getByRole("button", { name: /Reduced Speed Zones/ })).toBeVisible();
  if (!isMobile) {
    // The sidebar may wrap the filter chips, but none may run past its edge.
    expect(await typeFilters.evaluate((group) => {
      const right = group.getBoundingClientRect().right;
      return [...group.querySelectorAll("button")].every((button) => button.getBoundingClientRect().right <= right + 1);
    })).toBe(true);
  }
  await expect(page.locator(".line-impact-total-badge")).toContainText(/\d+ Service Impacts/);
  const linePanel = page.locator(".line-impacts-panel");
  await linePanel.getByRole("button", { name: "List view", exact: true }).click();
  await expect(linePanel.getByRole("button", { name: "List view", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(linePanel.locator(".alert-stack.is-list-view").first()).toBeVisible();
  await linePanel.getByRole("button", { name: "Card view", exact: true }).click();
  await expect(linePanel.locator(".alert-stack.is-list-view")).toHaveCount(0);
  await typeFilters.getByRole("button", { name: /Reduced Speed Zones/ }).click();
  await expect(page.locator(".line-impact-panel-stack .rsz-card-border").first()).toBeVisible();
  await expect(page.locator(".line-impact-panel-stack .embedded-impact-panel > .panel-heading")).toBeHidden();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  if (originScroll) {
    await expect.poll(async () => originScroll.evaluate((element) => Math.round(element.scrollTop)))
      .toBe(Math.round(enteredScrollTop));
  }
});

test("alert history renders one stable card per incident occurrence with its full lifecycle", async ({ page, request, isMobile }) => {
  test.skip(isMobile, "desktop incident history behavior is sufficient here");
  await setStubMode(request, "seeded");
  await page.goto("/");
  await page.locator('[data-dest="alert-history"]').click();

  await expect(page.getByRole("heading", { name: "Alert History", exact: true })).toBeVisible();
  await expect(page.locator(".alert-history-item")).toHaveCount(2);

  await page.getByRole("button", { name: "Alert type", exact: true }).click();
  const allTypes = page.locator(".alert-history-line-filter-option").filter({ hasText: "All Types" });
  await expect(allTypes.locator(".filter-option-count")).toHaveText("2");
  await expect(allTypes).not.toContainText("(");
  const counts = page.locator(".alert-history-line-filter-options .filter-option-count");
  await expect(counts.first()).toBeVisible();
  const rightEdges = await counts.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().right));
  expect(Math.max(...rightEdges) - Math.min(...rightEdges)).toBeLessThan(2);
  await page.getByRole("button", { name: "Alert type", exact: true }).click();

  const clearedIncident = page.locator(".alert-history-item").filter({ hasText: "Track issue at Warden" });
  await expect(clearedIncident).toHaveCount(1);
  await expect(clearedIncident.locator(".alert-history-status-label")).toHaveText("Cleared");
  await expect(clearedIncident.locator(".alert-history-lifecycle-event")).toHaveCount(3);
  await expect(clearedIncident.getByText("Alert Opened", { exact: true })).toBeVisible();
  await expect(clearedIncident.getByText("Alert Updated", { exact: true })).toBeVisible();
  await expect(clearedIncident.getByText("Service Restored", { exact: true })).toBeVisible();

  const activeIncident = page.locator(".alert-history-item").filter({ hasText: "Reduced speed zone near Rosedale" });
  await expect(activeIncident.locator(".alert-history-status-label")).toHaveText("Updated");
  await page.getByRole("button", { name: /^Active/ }).click();
  await expect(page.locator(".alert-history-item")).toHaveCount(1);
  await expect(activeIncident).toBeVisible();
  await expect(page.getByRole("button", { name: "Alert type", exact: true }).locator(".filter-option-count")).toHaveText("1");
  await page.getByRole("button", { name: /^Cleared/ }).click();
  await expect(page.locator(".alert-history-item")).toHaveCount(1);
  await expect(clearedIncident).toBeVisible();
});

test("retains the last dashboard snapshot while browser requests reconnect", async ({ page, request }) => {
  await setStubMode(request, "seeded");
  await page.addInitScript(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register = async () => {
        throw new Error("Service worker disabled for dashboard request interception");
      };
    }
  });
  let dashboardUnavailable = false;
  await page.route("**/api/dashboard*", async (route) => {
    if (dashboardUnavailable) {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "temporary brownout" }) });
      return;
    }
    const response = await request.get(`${stubUrl}/api/dashboard?network=ttc`);
    await route.fulfill({ response });
  });
  await page.goto("/");

  const retainedOverlay = page.locator('.overlay-segment-group[data-map-impact-id="stub-alert-line-1"]');
  await expect(retainedOverlay).toBeAttached();

  dashboardUnavailable = true;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

  // Mobile shows the notice over the map; desktop shows it in the sidebar's status view.
  await expect(page.locator(".dashboard-availability-notice, .desktop-status-notice-wrapper").first())
    .toContainText(/Reconnecting.*Saved/);
  await expect(retainedOverlay).toBeAttached();

  dashboardUnavailable = false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText(/Reconnecting.*Saved/)).toHaveCount(0, { timeout: 8_000 });
  await expect(retainedOverlay).toBeAttached();
});

test("shows an active planned closure in both current and scheduled views", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  await page.goto("/");

  if (isMobile) {
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await page.locator(".mobile-status-actions").getByRole("button", { name: /Suspension/ }).click();
  } else {
    await page.locator('[data-dest="alerts"]').click();
  }
  await expect(page.getByRole("heading", { name: "Suspensions" })).toBeVisible();
  const activeClosureChildCard = page.locator('[data-impact-card-id="stub-active-closure-child-line-1"]');
  await expect(activeClosureChildCard).toBeVisible();
  await expect(activeClosureChildCard.locator(".impact-card-badges").getByRole("button", { name: "View related planned advisory details" })).toBeVisible();
  await expect(activeClosureChildCard.getByRole("button", { name: "View related planned advisory details" })).toBeVisible();

  await activeClosureChildCard.locator(".impact-card-map-btn").click();
  if (isMobile) {
    const inspector = page.locator('[data-mobile-impact-inspector]');
    await expect(inspector).toBeVisible();
    await inspector.getByRole("button", { name: "View in List" }).click();
  }
  await expect(page.locator('[data-impact-card-id="stub-active-closure-child-line-1"]')).toHaveClass(/highlight-active-card/);

  await activeClosureChildCard.getByRole("button", { name: "View related planned advisory details" }).click();
  await expect(page.getByRole("heading", { name: "Planned Advisories" })).toBeVisible();
  // An in-card badge swaps the card in place, so the target is selected without a glow.
  await expect(page.locator('[data-impact-card-id="stub-closure-line-1"]')).toHaveClass(/is-active/);

  if (isMobile) {
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await page.locator(".mobile-status-actions").getByRole("button", { name: /Planned Advisories/ }).click();
  } else {
    await page.locator('[data-dest="closures"]').click();
  }
  await expect(page.getByRole("heading", { name: "Planned Advisories" })).toBeVisible();
  const plannedClosuresPanel = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Planned Advisories" }),
  });
  const activeClosureCard = plannedClosuresPanel.locator('[data-impact-card-id="stub-closure-line-1"]');
  await expect(activeClosureCard).toBeVisible();
  await expect(activeClosureCard.getByText("Active Now", { exact: true })).toBeVisible();
  await expect(activeClosureCard.getByText("Advisory Hours", { exact: true })).toBeVisible();
  await expect(activeClosureCard.getByText("11:59 PM – 3:30 AM", { exact: true })).toBeVisible();
  await expect(activeClosureCard.getByText("Advisory Dates", { exact: true })).toBeVisible();
  await expect(activeClosureCard.getByText("Mon, Jul 20 – Wed, Jul 22", { exact: true })).toBeVisible();
  await expect(activeClosureCard.getByText("Current Window", { exact: true })).toBeVisible();
  const currentWindowValue = activeClosureCard.locator(".planned-closure-metadata dd").nth(2);
  await expect(currentWindowValue).toContainText("Wed, Jul 22");
  await expect(currentWindowValue).toContainText("11:59 PM");
  await expect(currentWindowValue).toContainText("Thu 3:30 AM");
  await expect.poll(async () => activeClosureCard.locator(".planned-closure-schedule dd").evaluateAll((values) =>
    values.every((value) => value.scrollWidth <= value.clientWidth),
  )).toBe(true);
  const upcomingClosureCard = plannedClosuresPanel.locator('[data-impact-card-id="stub-upcoming-closure-line-1"]');
  await expect(upcomingClosureCard).toBeVisible();
  await expect(upcomingClosureCard.getByText("Overlapping Impacts")).toBeVisible();
  await expect(upcomingClosureCard.getByText("Suspension", { exact: true })).toHaveCount(2);
  await expect(upcomingClosureCard.getByText("Planned Closure · In Effect", { exact: true })).toHaveCount(0);
});

for (const sameIdProjection of [false, true]) {
  test(`links active alerts back to planned closures with red card edges (${sameIdProjection ? "canonical" : "linked child"})`, async ({ page, request, isMobile }, testInfo) => {
    await setStubMode(request, "seeded");
    await page.setViewportSize({ width: isMobile ? 360 : 1440, height: isMobile ? 800 : 1000 });
    const activeAlertId = sameIdProjection ? "stub-closure-line-1" : "stub-active-closure-child-line-1";
    if (sameIdProjection) {
      await page.route("**/api/dashboard?network=ttc", async (route) => {
        const response = await route.fetch();
        const dashboard = await response.json();
        dashboard.activeAlerts = dashboard.activeAlerts.map((alert: { id: string; relatedPlannedClosureId?: string }) =>
          alert.id === "stub-active-closure-child-line-1"
            ? { ...alert, id: activeAlertId, relatedPlannedClosureId: undefined, shuttle: true }
            : alert,
        );
        await route.fulfill({ response, json: dashboard });
      });
    }
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Center map view" }).first()).toBeVisible();
    if (isMobile) {
      await page.getByRole("button", { name: "Status", exact: true }).click();
      await page.locator(".mobile-status-actions").getByRole("button", { name: /Planned Advisor/ }).click();
    } else {
      await page.getByRole("navigation", { name: "Desktop primary navigation" }).getByRole("button", { name: /^Planned Advisories/ }).click();
    }
    const closureCard = page.locator('[data-impact-card-id="stub-closure-line-1"]');
    await expect(closureCard).toBeVisible();
    // Active Now swaps the list in place on every device, like the planned-advisory badge.
    await closureCard.getByRole("button", { name: "View current impact", exact: true }).click();
    await expect(page.locator('[data-mobile-impact-inspector]')).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Suspensions" })).toBeVisible();
    const alertCard = page.locator(`[data-impact-card-id="${activeAlertId}"]`);
    for (const card of await page.locator(".alert-card").all()) {
      await expectAlertEdge(card, "#ef4444");
    }
    await expect(alertCard.locator(".impact-card-badges").getByRole("button", { name: "View related planned advisory details" })).toBeVisible();
    await alertCard.screenshot({ path: testInfo.outputPath("active-alert-card.png") });
    // The planned-advisory badge swaps the list in place on every device.
    await alertCard.getByRole("button", { name: "View related planned advisory details" }).click();
    await expect(page.getByRole("heading", { name: "Planned Advisories" })).toBeVisible();
    await expect(closureCard.getByText("Current Window", { exact: true })).toBeVisible();
    await closureCard.getByRole("button", { name: "View current impact", exact: true }).click();
    await page.getByRole("button", { name: "List view", exact: true }).click();
    await expectAlertEdge(alertCard, "#ef4444");
    await alertCard.getByText("Details", { exact: true }).click();
    await alertCard.getByRole("button", { name: "View related planned advisory details" }).click();
    await expect(page.getByRole("heading", { name: "Planned Advisories" })).toBeVisible();
  });
}

test("uses map overlap metadata for active-alert and sibling submenu overlap refs", async ({ page, request, isMobile }) => {
  await setStubMode(request, "map-authoritative-overlap");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();

  const overlapMarker = page.locator('[data-overlap-segment-id="stub-line-1-segment"]');
  await expect(overlapMarker).toBeVisible();
  await overlapMarker.dispatchEvent("click");
  const overlapChooser = page.locator("[data-overlap-chooser]");
  await expect(overlapChooser).toBeVisible();
  await overlapChooser.locator('[data-overlap-choice-id="stub-alert-line-1"]').click();

  if (isMobile) {
    const inspector = page.locator('[data-mobile-impact-inspector]');
    await expect(inspector).toBeVisible();
    await inspector.getByRole("button", { name: "View in List" }).click();
  }

  await expect(page.getByRole("heading", { name: "Suspensions" })).toBeVisible();
  const activeAlertCard = page.locator('[data-impact-card-id="stub-alert-line-1"]');
  await expect(activeAlertCard).toBeVisible();
  await expect(activeAlertCard.getByText("Overlapping Impacts", { exact: true })).toBeVisible();
  await expect(activeAlertCard.getByRole("button", { name: /^View Delay at / })).toBeVisible();
  await expect(activeAlertCard.getByRole("button", { name: /^View Reduced Speed Zone at / })).toBeVisible();

  await openServiceCategory(page, isMobile, /Delay/);
  const delaysPanel = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Delays" }),
  });
  const delayCard = delaysPanel.locator('[data-impact-card-id="stub-delay-line-1-overlap"]');
  await expect(delayCard).toBeVisible();
  await expect(delayCard.getByText("Overlapping Impacts", { exact: true })).toBeVisible();
  await expect(delayCard.getByRole("button", { name: /^View Suspension at / })).toHaveCount(2);

  await openServiceCategory(page, isMobile, /Suspension/);
  const boundaryActiveCard = page.locator('[data-impact-card-id="stub-alert-st-george-boundary"]');
  await expect(boundaryActiveCard).toBeVisible();
  await expect(boundaryActiveCard.getByText("Overlapping Impacts", { exact: true })).toBeVisible();
  await expect(boundaryActiveCard.getByRole("button", { name: /^View Planned Advisory at / })).toBeVisible();

  await openServiceCategory(page, isMobile, /Planned Advisor/);
  const closuresPanel = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Planned Advisories" }),
  });
  const boundaryClosureCard = closuresPanel.locator('[data-impact-card-id="stub-upcoming-closure-st-george-boundary"]');
  await expect(boundaryClosureCard).toBeVisible();
  await expect(boundaryClosureCard.getByText("Overlapping Impacts", { exact: true })).toBeVisible();
  await expect(boundaryClosureCard.getByRole("button", { name: /^View Suspension at / })).toBeVisible();
});

test("production capability keeps TTC source status sanitized", async ({ page, request, isMobile }) => {
  await setStubMode(request, "diagnostics-disabled");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" }).first()).toBeVisible();

  if (isMobile) {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Toggle Source Status" }).click();
  } else {
    await openDesktopDestination(page, "source-status");
  }
  await expect(page.getByText("TTC Source Status").last()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Dashboard Feed" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "30-day feed availability" })).toBeVisible();
  await expect(page.getByText("99.72%", { exact: true })).toBeVisible();
  await expect(page.getByText("alerts.ttc.ca", { exact: true })).toBeVisible();
  await expect(page.getByText("TTC Live Alerts", { exact: true })).toBeVisible();
  await expect(page.getByText("/api/alerts/live-alerts", { exact: true })).toBeVisible();
  await expect(page.locator('code[title="https://alerts.ttc.ca/api/alerts/live-alerts"]')).toBeVisible();
  await expect(page.getByText("LineWatchTO processing failures are excluded", { exact: false })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Processing Summary" })).toBeVisible();
  await expect(page.getByText("Rider Summaries")).toBeVisible();
  await expect(page.getByText("12", { exact: true })).toBeVisible();
  await expect(page.getByText("original source records are not publicly exposed", { exact: false })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Source records" })).toHaveCount(0);
  await expect(page.getByText("Raw JSON Payload")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Copy JSON" })).toHaveCount(0);
});

test("opens TTC retained records when non-production diagnostics are enabled", async ({ page, request, context, isMobile }) => {
  await setStubMode(request, "seeded");
  await context.grantPermissions(["clipboard-write"], { origin: appUrl });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();

  if (isMobile) {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Toggle Source Status" }).click();
  } else {
    await openDesktopDestination(page, "source-status");
  }
  await expect(page.getByRole("tab", { name: "Source records" })).toBeVisible();
  await page.getByRole("tab", { name: "Source records" }).click();
  await expect(page.getByText("Development / staging diagnostics")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Routes (1)" })).toBeVisible();
  await page.getByRole("button", { name: /Seeded raw alert title for testing/ }).click();
  await expect(page.getByText("Raw JSON payload")).toBeVisible();
  await expect(page.locator("pre").filter({ hasText: "stub-route-raw-id" })).toBeVisible();
  await page.getByRole("button", { name: "Copy JSON" }).click();
  await expect(page.getByText("Copied!")).toBeVisible();
});

test("opens regional source coverage and retained records in non-production", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" }).first()).toBeVisible();

  await page.getByRole("group", { name: "Select transit network" })
    .getByRole("button", { name: "GO/UP", exact: true })
    .click();
  await expect(page.getByRole("region", { name: "Interactive GO and UP map" })).toBeVisible();

  if (isMobile) {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await expect(page.getByText("GO / UP Source Status")).toBeVisible();
    await page.getByRole("button", { name: "Toggle Source Status" }).click();
  } else {
    await openDesktopDestination(page, "source-status");
  }
  await expect(page.getByText("GO / UP Source Status").last()).toBeVisible();
  await expect(page.getByRole("heading", { name: "30-day feed availability" })).toBeVisible();
  await expect(page.getByText("99.91%", { exact: true })).toBeVisible();
  await expect(page.getByText("api.openmetrolinx.com/OpenDataAPI/", { exact: true })).toBeVisible();
  await expect(page.getByText("GO Service Alerts", { exact: true })).toBeVisible();
  await expect(page.getByText("/api/V1/ServiceUpdate/ServiceAlert/All", { exact: true })).toBeVisible();
  await expect(page.getByText("UP Express Alerts", { exact: true })).toBeVisible();
  await expect(page.getByText("/api/V1/UP/Gtfs/Feed/Alerts", { exact: true })).toBeVisible();
  await expect(page.getByText("Supplemental collections and LineWatchTO processing failures are excluded", { exact: false })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Collection Coverage" })).toBeVisible();
  await expect(page.getByText("GO service alerts", { exact: true })).toBeVisible();
  await expect(page.getByText("UP rail service alerts", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Source records" }).click();
  await expect(page.getByRole("heading", { name: "GO Rail (1)" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "UP Express (1)" })).toBeVisible();
  await page.getByRole("button", { name: /Lakeshore East service adjustment/ }).click();
  await expect(page.getByText("Raw JSON payload")).toBeVisible();
  await expect(page.locator("pre").filter({ hasText: "Service Disruption" })).toBeVisible();
});

test("global search opens a condensed alert result in its detailed card and mobile map inspector", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  await page.goto("/");

  await page.getByRole("searchbox", { name: "Station Search" }).click();

  const searchbox = page.getByRole("searchbox", { name: "Station Search" });
  await expect(searchbox).toHaveAttribute("placeholder", /^Search stations, stops, (routes, and )?alerts\.\.\.$/);
  const searchPanel = page.locator("[data-station-search-panel]");
  await expect(searchPanel).toBeVisible();
  if (!isMobile) {
    const [activeAlertsBox, plannedClosuresBox, reducedSpeedZonesBox] = await Promise.all([
      page.getByRole("button", { name: "Suspensions", exact: true }).boundingBox(),
      page.getByRole("button", { name: "Planned Advisories", exact: true }).boundingBox(),
      page.getByRole("button", { name: "Reduced Speed Zones", exact: true }).boundingBox(),
    ]);
    expect(activeAlertsBox).not.toBeNull();
    expect(plannedClosuresBox).not.toBeNull();
    expect(reducedSpeedZonesBox).not.toBeNull();
    expect(Math.abs(plannedClosuresBox!.y - activeAlertsBox!.y)).toBeLessThanOrEqual(1);
    // Reduced Speed Zones follows in reading order: later on the row, or wrapped below.
    expect(reducedSpeedZonesBox!.y > activeAlertsBox!.y + 1
      || reducedSpeedZonesBox!.x >= plannedClosuresBox!.x + plannedClosuresBox!.width).toBe(true);

    const linesColumn = page.locator(".station-search-lines-column");
    await expect(linesColumn).toHaveAttribute("data-scroll-more-below", "");
    expect(await linesColumn.evaluate((element) => getComputedStyle(element).maskImage)).toContain("linear-gradient");
    await linesColumn.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect(linesColumn).not.toHaveAttribute("data-scroll-more-below", "");
  } else {
    const linesColumn = page.locator(".station-search-lines-column");
    await expect(linesColumn).toHaveAttribute("data-scroll-more-below", "");
    await linesColumn.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect(linesColumn).not.toHaveAttribute("data-scroll-more-below", "");
  }
  await expect(page.locator(".global-search-browse-alerts button").first()).toHaveCSS("font-size", "11px");
  await searchbox.fill("Don Mills");

  const result = page.getByRole("button", { name: /Delay: Line 4,.*Sheppard-Yonge to Don Mills/i });
  await expect(result).toBeVisible();
  await expectAlertEdge(result, "#feec41");
  await expect(result.locator(".global-search-impact-badges")).toHaveCount(0);
  await result.click();

  const delayCard = page.locator('[data-impact-card-id="stub-delay-line-4"]');
  await expect(delayCard).toBeVisible();
  await expect(delayCard).toHaveClass(/highlight-active-card/);
  await expect(page.locator('[data-map-highlight-id="stub-delay-line-4"]')).toBeAttached();

  if (isMobile) {
    // The search result already focuses this delay on the map (highlight checked
    // above); its card button steps back to the search results and says so.
    await expect(delayCard.getByRole("button", { name: /^Back to Map: / })).toHaveCount(0);
    await delayCard.getByRole("button", { name: /^Back to Search Results: / }).click();
    await expect(page.locator(".linewatch-shell")).toHaveAttribute("data-active-view", "search");
  }
});

test("alert category panels filter by line and sort without changing dashboard data", async ({ page, request }) => {
  await setStubMode(request, "seeded");
  await page.goto("/?panel=delays");

  const toolbar = page.locator(".impact-list-toolbar");
  await page.getByRole("button", { name: "Filter delays by line" }).click();
  await page.getByRole("listbox").getByRole("option", { name: "Line 4 Sheppard" }).click();
  const lineFilterTrigger = page.getByRole("button", { name: "Filter delays by line" });
  await expect(lineFilterTrigger).toContainText("Sheppard");
  await expect(lineFilterTrigger.locator("img")).toHaveAttribute("src", /line-4-legend\.svg/);
  await expect(page.locator('[data-impact-card-id="stub-delay-line-4"]')).toBeVisible();
  await expect(page.locator('[data-impact-card-id="stub-delay-st-george-curve"]')).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: /1 of 2/ })).toBeAttached();

  const sortTrigger = page.getByRole("button", { name: "Sort delays" });
  await sortTrigger.click();
  const sortOptions = page.getByRole("listbox");
  await expect(sortOptions).toBeVisible();
  const sortTriggerBox = await sortTrigger.boundingBox();
  const sortOptionsBox = await sortOptions.boundingBox();
  expect(sortTriggerBox).not.toBeNull();
  expect(sortOptionsBox).not.toBeNull();
  if (sortTriggerBox && sortOptionsBox) {
    expect(Math.abs(
      sortOptionsBox.x + sortOptionsBox.width - (sortTriggerBox.x + sortTriggerBox.width),
    )).toBeLessThanOrEqual(3);
  }
  await sortOptions.getByRole("option", { name: "Line", exact: true }).click();
  await expect(sortTrigger).toContainText("Line");
  await expect(page.locator('[data-impact-card-id="stub-delay-line-4"]')).toBeVisible();
  await page.getByRole("searchbox", { name: "Search delays" }).fill("Sheppard");
  await lineFilterTrigger.click();
  await expect(page.getByRole("listbox").getByRole("option", { name: "Line 1 Yonge-University" })).toHaveCount(0);
  await expect(page.getByRole("listbox").getByRole("option", { name: "Line 4 Sheppard" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("searchbox", { name: "Search delays" }).fill("no matching incident");
  await lineFilterTrigger.click();
  await expect(page.getByRole("listbox").getByRole("option", { name: "Line 4 Sheppard" })).toBeVisible();
  await page.keyboard.press("Escape");
  await toolbar.getByRole("button", { name: "Reset filters", exact: true }).click();
  await expect(page.locator('[data-impact-card-id="stub-delay-st-george-curve"]')).toBeVisible();
});

test("station search browses fallback station lists by line", async ({ page, request, isMobile }) => {
  await setStubMode(request, "unavailable");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();

  if (isMobile) {
    await page.getByRole("searchbox", { name: "Station Search" }).click();
  } else {
    await page.getByRole("searchbox", { name: "Station Search" }).click();
  }
  await page.getByRole("button", { name: /Line 5\s+Eglinton Crosstown/ }).click();
  await expect(page.getByRole("button", { name: "Mount Dennis TTC station search result" })).toBeVisible();

  await page.getByRole("button", { name: "Mount Dennis TTC station search result" }).click();
  await expect(page.getByRole("complementary", { name: "Mount Dennis station details" })).toBeVisible();
  await expect(page.getByText("Backend unavailable. Showing local fallback station data.")).toBeVisible();
});

test("keyboard searches and selects a station", async ({ page, request, isMobile }) => {
  test.skip(isMobile, "desktop-only search keyboard accessibility");
  await setStubMode(request, "seeded");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();

  await page.getByRole("searchbox", { name: "Station Search" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("searchbox", { name: "Station Search" })).toBeFocused();

  await page.keyboard.type("Stub");
  // Matching alerts are listed first; step down to the station result.
  const stationResult = page.getByRole("button", { name: /^Stub Station TTC station search result/ });
  for (let step = 0; step < 15 && !(await stationResult.evaluate((element) => element === document.activeElement)); step++) {
    await page.keyboard.press("ArrowDown");
  }
  await expect(stationResult).toBeFocused();
  await page.keyboard.press("Enter");

  // Focus moves to the details that replace the closed search panel.
  const details = page.getByRole("complementary", { name: "Stub Station station details" });
  await expect(details).toBeVisible();
  await expect(details).toBeFocused();
});

test("My Stations status chips open the disruption list in place", async ({ page, request, isMobile }) => {
  test.skip(isMobile, "desktop only");
  await installDismissedTransientUi(page);
  await setStubMode(request, "seeded");
  await page.goto("/");
  await page.locator('[data-dest="more"]').click();
  await page.getByRole("button", { name: "Demo Account" }).click();
  await expect(page.getByRole("heading", { name: "My Commutes" })).toBeVisible();
  await page.locator('[data-dest="status"]').click();
  await page.getByRole("button", { name: "Stub Station station details" }).dispatchEvent("click");
  await page.getByRole("button", { name: "Save Stub Station to My Stations" }).click();
  const saveNotice = page.getByRole("status").filter({ hasText: "Stub Station added to" });
  await saveNotice.getByRole("button", { name: "My Stations" }).click();
  const panel = page.getByRole("region", { name: "My Stations" });
  const chips = panel.locator(".saved-station-board-status").first();
  const disclosure = panel.locator(".saved-station-disruption-disclosure").first();
  const list = disclosure.locator(".saved-commute-impact-content-wrapper");
  await expect(chips).toHaveAttribute("aria-expanded", "false");
  // Closed, the list is inert: its View Alert buttons are out of reach.
  await expect(list).toHaveAttribute("inert", "");
  await chips.click();
  await expect(chips).toHaveAttribute("aria-expanded", "true");
  await expect(disclosure).toHaveClass(/is-open/);
  await expect(list).not.toHaveAttribute("inert");
  await expect(panel.getByRole("button", { name: "View Stub Station alert details" }).first()).toBeVisible();
  await chips.click();
  await expect(chips).toHaveAttribute("aria-expanded", "false");
});

test("an alert on a saved commute is hinted in Current Service and links to it in My Commutes", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  if (isMobile) {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Demo Account" }).click();
    await expect(page.getByRole("heading", { name: "My Commutes" })).toBeVisible();
    await page.goto("/");
    await page.locator(".mobile-service-sheet-handle").press("End");
  } else {
    await openDashboardMenu(page, isMobile);
    await signInDesktopDemoAccount(page);
    await page.goto("/");
  }
  const card = isMobile
    ? page.locator(".mobile-service-sheet .current-service-impact--compact:has(.commute-impact-hint)").first()
    : page.locator(".desktop-status-incident-row:has(.commute-impact-hint)").first();
  // The stub's demo commute (Morning commute) lies on its active closure.
  await expect(card.getByRole("img", { name: "Affects Morning commute" })).toBeVisible();
  await card.click();
  const link = page.getByRole("button", { name: "Affects Morning commute: open it in My Commutes" }).first();
  await expect(link).toBeVisible();
  await link.click();
  await expect(page.getByRole("heading", { name: "My Commutes" }).first()).toBeVisible();
  await expect(page.locator('[data-commute-card-id="commute_demo_finch_union"]')).toBeVisible();
});

test("demo account shows account-backed saved commutes", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  if (isMobile) {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Demo Account" }).click();
    await expect(page.getByRole("heading", { name: "My Commutes" })).toBeVisible();
  } else {
    await openDashboardMenu(page, isMobile);
    await signInDesktopDemoAccount(page);
    await openDesktopDestination(page, "commutes");
  }

  await expect(page.getByText("Demo account").filter({ visible: true })).toBeVisible();
  const commuteCard = page.locator('[data-commute-card-id="commute_demo_finch_union"]');
  await expect(commuteCard).toBeVisible();
  if (isMobile) {
    const originalViewport = page.viewportSize()!;
    for (const width of [320, 375, 390]) {
      await page.setViewportSize({ width, height: originalViewport.height });
      // However the actions lay out, every button stays inside the card.
      const actionsFit = await commuteCard.evaluate((card) => {
        const bounds = card.getBoundingClientRect();
        return [...card.querySelectorAll(".commute-route-actions button")].every((button) => {
          const action = button.getBoundingClientRect();
          return action.left >= bounds.left && action.right <= bounds.right;
        });
      });
      expect(actionsFit).toBe(true);
    }
    await page.setViewportSize(originalViewport);
  }

  // The direction tabs name both ends and say how each stands; the header names the
  // direction the suspension is on.
  await expect(commuteCard.getByRole("tab", { name: "To Union: Suspended, 2 alerts affecting trips" })).toBeVisible();
  await expect(commuteCard.getByRole("tab", { name: "To Stub Station: Clear" })).toBeVisible();
  // It opens on the direction for the time of day: at noon the next trip is today's 3 PM return.
  await expect(commuteCard.getByRole("tab", { name: "To Stub Station" })).toHaveAttribute("aria-selected", "true");
  await expect(commuteCard.locator(".commute-leg-toggle")).toHaveAttribute("data-selected-state", "clear");
  // Only the direction with something on it carries a badge.
  await expect(commuteCard.locator(".commute-leg-badge")).toHaveCount(1);
  await commuteCard.getByRole("tab", { name: "To Union" }).click();
  await expect(commuteCard.locator(".commute-leg-toggle")).toHaveAttribute("data-selected-state", "danger");
  // The direction it left has gone (CommuteLegSwitch), so each locator below has one match.
  await expect(commuteCard.locator(".commute-leg-panel[inert]")).toHaveCount(0);
  // The open card's status is its tabs; the Compact row names the direction instead (below).
  await expect(commuteCard.locator(".saved-commute-status-pill")).toHaveCount(0);
  // The next trip, and what reaches it.
  const nextTrip = commuteCard.locator(".saved-commute-next-trip");
  await expect(nextTrip).toContainText("Next Trip");
  await expect(nextTrip).toContainText(/Tomorrow\s6:30–\u20609:30\sAM/);
  await expect(nextTrip.locator(".saved-commute-next-trip-status")).toHaveText("Suspension");
  await expect(commuteCard.getByText("Default Scheduled Route", { exact: true })).toBeVisible();
  await expect(commuteCard.getByRole("button", { name: "View 5 stops for Morning commute" })).toBeVisible();
  // A travel time the backend won't estimate: the headline names what is
  // reported and what it means on that stretch, then the typical time.
  await expect(page.getByText("Suspension on Route", { exact: true })).toBeVisible();
  const stretch = commuteCard.locator(".saved-commute-trip-context");
  await expect(stretch).toHaveText("No Trains: Stub Station to Stub Terminal, both directions");
  await expect(stretch.locator("svg")).toBeVisible();
  await expect(page.getByText("Travel Time Unreliable", { exact: true })).toHaveCount(0);
  await expect(page.locator('[data-travel-time-severity="severe"]')).toBeVisible();
  await expect(commuteCard.locator(".saved-commute-trip-breakdown")).toHaveText(/^Typical\s*13 min$/);
  await expect(commuteCard.getByText(/Confidence/)).toHaveCount(0);
  // Alerts at a glance, for the direction shown: Edit Alerts has the rest.
  const alertsRow = commuteCard.locator(".saved-commute-rule-summary");
  await expect(alertsRow.getByText("Alerts On", { exact: true })).toBeVisible();
  await expect(alertsRow.getByText("Weekdays · 6:30–9:30 AM", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit commute Morning commute" }).click();
  await expect(page.getByRole("heading", { name: "Edit Route" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Commute label" })).toHaveValue("Morning commute");
  await expect(page.locator(".commute-station-picker").filter({ hasText: "Origin" })).toContainText("Stub Station");
  await expect(page.locator(".commute-station-picker").filter({ hasText: "Destination" })).toContainText("Union");
  await expect(page.getByRole("switch", { name: "Track return route" })).toBeChecked();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(commuteCard.getByRole("tab", { name: "To Stub Station" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit Alerts" })).toBeVisible();
  await page.getByRole("button", { name: "Edit Alerts" }).click();
  await expect(page.locator(".saved-commute-notification-checks > label")).toHaveCount(5);
  const eventTypeVisualOrder = await page.locator(".saved-commute-notification-checks > label")
    .evaluateAll((labels) => labels
      .sort((left, right) => Number.parseInt(getComputedStyle(left).order) - Number.parseInt(getComputedStyle(right).order))
      .map((label) => label.textContent?.trim().replace(/\s+/g, " ")));
  // A container query moves Reduced Speed Zones up once the list is at least 34rem wide.
  const eventTypesWide = await page.locator(".saved-commute-event-types").first()
    .evaluate((element) => element.getBoundingClientRect().width >= 34 * 16);
  expect(eventTypeVisualOrder).toEqual(eventTypesWide
    ? ["Suspensions", "Delays", "Reduced Speed Zones", "Planned Advisories", "Service Restored"]
    : ["Suspensions", "Delays", "Planned Advisories", "Service Restored", "Reduced Speed Zones"]);
  const outboundWindow = page.getByRole("group", { name: "Outbound Route notification window" });
  await expect(outboundWindow.getByRole("button", { name: "AM Rush" })).toHaveAttribute("aria-pressed", "true");
  await outboundWindow.getByRole("button", { name: "Custom" }).click();
  await expect(outboundWindow.getByRole("button", { name: "Custom" })).toHaveAttribute("aria-pressed", "true");
  await expect(outboundWindow.getByRole("button", { name: "AM Rush" })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("group", { name: "Outbound Route notification days" })).toBeVisible();
  await expect(page.getByLabel("Outbound Route start time")).toBeEnabled();
  await expect(page.getByLabel("Outbound Route end time")).toBeEnabled();
  await page.getByLabel("Outbound Route start time").fill("07:15");
  await expect(page.getByLabel("Outbound Route start time")).toHaveValue("07:15");
  await expect(page.getByRole("group", { name: "Return Route notification window" })
    .getByRole("button", { name: "PM Rush" })).toHaveAttribute("aria-pressed", "true");
  await page.getByText("How Scheduling Works", { exact: true }).click();
  await expect(page.getByText(/If a time window continues past midnight/)).toBeVisible();
  await page.locator(".saved-commute-rule-summary").getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("tab", { name: "To Union" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "To Stub Station" })).toBeVisible();
  await expect(commuteCard.getByText("Default Scheduled Route", { exact: true })).toBeVisible();
  await expect(commuteCard.getByText("No Disruptions to Union", { exact: true })).toHaveCount(0);
  // One box, headed by how its alerts meet the trips, with each alert's row in it.
  const affectingBox = commuteCard.locator(".commute-alert-group");
  await expect(affectingBox).toHaveCount(1);
  await expect(affectingBox).toHaveClass(/tone-danger/);
  await expect(affectingBox.getByRole("heading", { name: /^Affecting (This Trip|Your Next Trip|Your Trips)$/ })).toBeVisible();
  await expect(affectingBox.getByText("2 Alerts", { exact: true })).toBeVisible();
  await expect(affectingBox.getByText("Suspended", { exact: true })).toBeVisible();
  await expect(affectingBox.getByText("Planned Closure · In Effect", { exact: true })).toBeVisible();
  await expect(affectingBox.getByText(/Stub Station/).first()).toBeVisible();
  // The return trip has neither alert, so each row says it is on the trip to Union only.
  await expect(affectingBox.getByText("To Union Only", { exact: true })).toHaveCount(2);
  await expect(affectingBox.getByRole("button", { name: /^View Suspension on the map for Morning commute$/ })).toContainText("View Alert");

  // No status in the open card's header (the tabs carry it), and no separate impact badge.
  await expect(commuteCard.locator(".saved-commute-current-impact-badge")).toHaveCount(0);
  await expect(commuteCard.locator(".saved-commute-card-header .status-pill")).toHaveCount(0);

  await page.getByRole("button", { name: /View Suspension on the map for Morning commute/ }).click();
  await expect(page.locator("[data-commute-path-preview]")).toBeVisible();
  if (isMobile) {
    await expect(page.getByRole("complementary", { name: "Selected map impact details" })).toBeVisible();
    await expect(page.getByText("Seeded smoke alert for browser verification.", { exact: true })).toBeVisible();
  } else {
    await expect(page.getByRole("heading", { name: "Suspensions" })).toBeVisible();
    await expect(page.locator('[data-impact-card-id="stub-alert-line-1"]')).toBeVisible();
  }
  if (isMobile) {
    const mobileChip = page.getByRole("complementary", { name: "Selected map impact details" }).locator(".commute-path-preview-chip");
    await expect(mobileChip).toBeVisible();
    await expect(mobileChip.getByRole("button", { name: "Back to My Commutes" })).toBeVisible();
  } else {
    // Desktop: no preview banner on the card; its own View turns into Back, as
    // My Stations' View Alert does.
    const desktopCard = page.locator('[data-impact-card-id="stub-alert-line-1"]');
    await expect(desktopCard.locator(".commute-path-preview-chip")).toHaveCount(0);
    await expect(desktopCard.getByRole("button", { name: "Back to My Commutes" })).toContainText("Back");
  }
  const selectedImpactOverlay = page.locator('[data-selected-commute-impact-overlay="stub-alert-line-1"]');
  await expect(selectedImpactOverlay).toBeAttached();
  await expect(selectedImpactOverlay.locator(".suspension-candy")).toBeVisible();
  await expect(selectedImpactOverlay.locator(".suspension-no-entry-lane")).toBeVisible();
  const selectedImpactGlowStyle = await selectedImpactOverlay.locator(".interactive-glow.selected").evaluate((glow) => {
    const style = getComputedStyle(glow);
    return {
      display: style.display,
      opacity: Number.parseFloat(style.opacity),
      strokeWidth: Number.parseFloat(style.strokeWidth),
    };
  });
  expect(
    await selectedImpactOverlay.evaluate((overlay) => {
      const routePath = document.querySelector(".commute-path-preview-path");
      return Boolean(routePath && (routePath.compareDocumentPosition(overlay) & Node.DOCUMENT_POSITION_FOLLOWING));
    }),
  ).toBe(true);
  await expect(page.locator("[data-system-map=ttc]")).toHaveAttribute(
    "data-map-camera-moving",
    "false",
    { timeout: 2_000 },
  );
  const commutePathStyle = await page.locator(".commute-path-preview-path").evaluate((path) => {
    const style = getComputedStyle(path);
    return {
      animationName: style.animationName,
      strokeWidth: Number.parseFloat(style.strokeWidth),
    };
  });
  const commuteGlowStyle = await page.locator(".commute-path-preview-glow").evaluate((path) => {
    const style = getComputedStyle(path);
    return {
      animationName: style.animationName,
      filter: style.filter,
      strokeWidth: Number.parseFloat(style.strokeWidth),
    };
  });
  // The route and its ends are still on every device: a green blip marks each end.
  await expect(page.locator(".station-endpoint-blip[data-commute-path-endpoint]").first()).toBeVisible();
  const commuteBlipAnimation = await page.locator(".station-endpoint-blip[data-commute-path-endpoint]").first().evaluate((blip) => getComputedStyle(blip).animationName);
  expect(commuteBlipAnimation).toBe("none");
  expect(commutePathStyle).toEqual({ animationName: "none", strokeWidth: 102 });
  expect(commuteGlowStyle.animationName).toBe("none");
  if (isMobile) {
    expect(commuteGlowStyle.filter).toBe("none");
    expect(commuteGlowStyle.strokeWidth).toBe(132);
    expect(selectedImpactGlowStyle.display).toBe("none");
  } else {
    expect(commuteGlowStyle.strokeWidth).toBe(155);
  }
  await expect(page.getByRole("button", { name: "Back to My Commutes" })).toBeVisible();
  await page.getByRole("button", { name: "Back to My Commutes" }).click({ force: true });
  await expect(page.locator("[data-commute-path-preview]")).toHaveCount(0);

  await page.getByRole("tab", { name: "To Stub Station" }).click();
  await expect(commuteCard.locator(".commute-leg-panel[inert]")).toHaveCount(0);
  await expect(commuteCard.getByText("Default Scheduled Route", { exact: true })).toBeVisible();
  await expect(page.getByText("About 13 min", { exact: true })).toBeVisible();
  await expect(page.getByText("Typical Scheduled Time", { exact: true })).toBeVisible();
  await expect(page.getByText("No extra time", { exact: true })).not.toBeVisible();
  await expect(commuteCard.getByText("No Disruptions to Stub Station", { exact: true })).toBeVisible();
  await expect(commuteCard.locator(".commute-alert-group")).toHaveCount(0);
  await expect(commuteCard.locator(".commute-leg-toggle")).toHaveAttribute("data-selected-state", "clear");
  await expect(commuteCard.locator(".saved-commute-rule-summary").getByText("Weekdays · 3–7 PM", { exact: true })).toBeVisible();
  await expect(commuteCard.locator(".saved-commute-next-trip")).toContainText(/Today\s3–\u20607\sPM/);
  await expect(commuteCard.locator(".saved-commute-next-trip-status")).toHaveText("Clear");

  // Compact list: one row per commute that opens to the card and closes again.
  const compactToggle = page.getByRole("button", { name: "Compact" });
  await compactToggle.click();
  await expect(compactToggle).toHaveAttribute("aria-pressed", "true");
  const compactRow = commuteCard.getByRole("button", { name: /^Morning commute/ });
  await expect(compactRow).toHaveAttribute("aria-expanded", "false");
  // Without tabs, the row's pill names the direction the suspension is on, with its tone and icon.
  const compactPill = compactRow.locator(".saved-commute-status-pill");
  await expect(compactPill).toHaveText("Suspended to Union");
  const compactPillMetrics = await compactPill.evaluate((pill) => ({
    fontSize: Number.parseFloat(getComputedStyle(pill).fontSize),
    icon: Boolean(pill.querySelector("svg")),
  }));
  expect(compactPillMetrics.fontSize).toBeGreaterThanOrEqual(10.5);
  expect(compactPillMetrics.icon).toBe(true);
  await expect(compactRow).toContainText("To Stub Station:");
  await expect(compactRow).toContainText("About 13 min");
  await expect(commuteCard.locator(".commute-route-actions")).toHaveCount(0);
  await compactRow.click();
  await expect(commuteCard.locator(".commute-route-actions")).toBeVisible();
  await commuteCard.getByRole("button", { name: "Collapse Morning commute" }).click();
  await expect(commuteCard.getByRole("button", { name: /^Morning commute/ })).toHaveAttribute("aria-expanded", "false");
  await compactToggle.click();
  await expect(commuteCard.locator(".commute-route-actions")).toBeVisible();
  await expect(page.getByText("Suspension", { exact: true })).not.toBeVisible();

  if (isMobile) {
    await page.getByRole("button", { name: "+ Add Commute" }).first().click();
    const originPicker = page.locator(".commute-station-picker").filter({ hasText: "Origin" });
    const originTrigger = originPicker.getByRole("button").first();
    await originTrigger.click();
    const originPopover = page.getByRole("listbox", { name: "Origin station choices" });
    await expect(originPopover).toBeVisible();
    await expect
      .poll(async () => {
        const triggerBox = await originTrigger.boundingBox();
        const popoverBox = await originPopover.boundingBox();
        if (!triggerBox || !popoverBox) return false;
        return (
          Math.abs(popoverBox.y - (triggerBox.y + triggerBox.height + 6)) <= 4 &&
          Math.abs(popoverBox.x - triggerBox.x) <= 4 &&
          Math.abs(popoverBox.width - triggerBox.width) <= 8
        );
      })
      .toBe(true);
    const triggerBox = await originTrigger.boundingBox();
    const popoverBox = await originPopover.boundingBox();
    expect(triggerBox).not.toBeNull();
    expect(popoverBox).not.toBeNull();
    expect(Math.abs(popoverBox!.y - (triggerBox!.y + triggerBox!.height + 6))).toBeLessThanOrEqual(4);
    expect(Math.abs(popoverBox!.x - triggerBox!.x)).toBeLessThanOrEqual(4);
    expect(Math.abs(popoverBox!.width - triggerBox!.width)).toBeLessThanOrEqual(8);
    await originPopover.getByRole("button", { name: /Line 1 Yonge-University/ }).click();
    await expect(originPopover.getByRole("option", { name: /Stub Station/ })).toBeVisible();
    await originPopover.getByRole("button", { name: "Back to Lines" }).click();
    await expect(originPopover.getByRole("button", { name: /Line 1 Yonge-University/ })).toBeVisible();
    const originSearch = originPopover.getByRole("searchbox", { name: "Search origin stations" });
    await originSearch.fill("stub");
    await expect(originPopover).toHaveAttribute("data-placement", "below");
    await expect(page.getByRole("navigation", { name: "Primary mobile navigation" })).toBeHidden();
    await expect
      .poll(async () => {
        const liftedTriggerBox = await originTrigger.boundingBox();
        const viewportPopoverBox = await originPopover.boundingBox();
        const commuteContainerBox = await page.locator(".floating-panel-scroll").boundingBox();
        const pickerBox = await originPicker.boundingBox();
        const commuteScrollBox = await page.locator(".commute-grid").boundingBox();
        if (!liftedTriggerBox || !viewportPopoverBox || !commuteContainerBox || !pickerBox || !commuteScrollBox) return false;
        return (
          Math.abs(pickerBox.y - commuteScrollBox.y - 8) <= 4 &&
          Math.abs(viewportPopoverBox.y - (liftedTriggerBox.y + liftedTriggerBox.height + 6)) <= 4 &&
          viewportPopoverBox.height < 320 &&
          viewportPopoverBox.y + viewportPopoverBox.height <= commuteContainerBox.y + commuteContainerBox.height + 1
        );
      })
      .toBe(true);
    await originPopover.getByRole("option", { name: /Stub Station/ }).click();
    await expect(originPopover).toHaveCount(0);
    await page.getByRole("button", { name: "Cancel" }).first().click();
  }

  // Switch back to outbound for the rest of the test
  await page.getByRole("tab", { name: "To Union" }).click();
  await expect(page.locator(".commute-leg-panel[inert]")).toHaveCount(0);

  await page.getByRole("button", { name: /View 5 stops/i }).click();
  await expect(page.getByRole("list", { name: "Stops for Morning commute" })).toBeVisible();
  const stopsList = page.getByRole("list", { name: "Stops for Morning commute" });
  await expect(stopsList.getByText("Stub Station", { exact: true })).toBeVisible();
  await expect(stopsList.getByText("Union", { exact: true })).toBeVisible();
  await expect(stopsList.locator("li").first()).toHaveAttribute("data-outgoing-line", "line-1");
  await expect(stopsList.locator("li").first()).not.toHaveAttribute("data-incoming-line");
  const firstLink = await stopsList.locator("li").first().evaluate(element => getComputedStyle(element, "::after").backgroundColor);
  expect(firstLink).toBe("rgb(248, 195, 0)");
  await stopsList.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `/tmp/linewatch-commute-spine-${isMobile ? "mobile" : "desktop"}.png` });

  const viewPathButton = page.getByRole("button", { name: /^View on map for Morning commute$/ });
  await expect(viewPathButton).toBeVisible();
  const viewPathButtonStyle = await viewPathButton.evaluate((button) => {
    const style = getComputedStyle(button);
    return {
      backgroundColor: style.backgroundColor,
      borderColor: style.borderColor,
      borderRadius: style.borderRadius,
      borderStyle: style.borderStyle,
      borderWidth: style.borderWidth,
      color: style.color,
      fontSize: style.fontSize,
      minHeight: style.minHeight,
      padding: style.padding,
    };
  });
  expect(viewPathButtonStyle.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  expect(viewPathButtonStyle.borderStyle).toBe("solid");
  expect(Number.parseFloat(viewPathButtonStyle.borderWidth)).toBeGreaterThanOrEqual(1);
  await viewPathButton.click();
  await expect(page.locator("[data-commute-path-preview]")).toBeVisible();
  // The chip names the saved commute over its route.
  await expect(page.getByRole("status").filter({ hasText: "Viewing" }).first()).toContainText("Morning commute");
  if (!isMobile) {
    // The card's View on Map reads Back while its route is drawn, and takes it off.
    const cardBack = page.getByRole("button", { name: "Back: stop viewing Morning commute on the map" });
    await expect(cardBack).toContainText("Back");
    await cardBack.click();
    await expect(page.locator("[data-commute-path-preview]")).toHaveCount(0);
    await expect(viewPathButton).toContainText("View on Map");
    await viewPathButton.click();
    await expect(page.locator("[data-commute-path-preview]")).toBeVisible();
  }
  // Phones label the preview's back button with the commute list it returns to.
  await page.getByRole("button", { name: /^Back( to My Commutes)?$/ }).first().click({ force: true });
  await expect(page.locator("[data-commute-path-preview]")).toHaveCount(0);
});

test("saved commute active closure focuses its current active-alert overlay", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  if (isMobile) {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Demo Account" }).click();
  } else {
    await openDashboardMenu(page, isMobile);
    await signInDesktopDemoAccount(page);
    await openDesktopDestination(page, "commutes");
  }

  // The card opens on the next trip to start, which at this hour is the clear one home.
  await page.getByRole("tab", { name: "To Union" }).click();
  await page.getByRole("button", { name: /View Planned Closure · In Effect on the map for Morning commute/ }).click();

  const activeClosureOverlay = page.locator(
    '[data-selected-commute-impact-overlay="stub-active-closure-child-line-1"]',
  );
  await expect(activeClosureOverlay).toBeAttached();
  await expect(activeClosureOverlay.locator(".suspension-candy")).toBeVisible();
  await expect(page.locator('[data-selected-commute-impact-overlay] .planned-preview.selected')).toHaveCount(0);

  if (isMobile) {
    const inspector = page.getByRole("complementary", { name: "Selected map impact details" });
    await expect(inspector).toContainText("Suspension");
    await expect(inspector).toContainText("Seeded active planned closure for browser verification.");
  } else {
    await expect(page.getByRole("heading", { name: "Suspensions" })).toBeVisible();
    await expect(page.locator('[data-impact-card-id="stub-active-closure-child-line-1"]')).toBeVisible();
  }
});

test("custom commute notification schedules are non-blocking", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  if (isMobile) {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Demo Account" }).click();
  } else {
    await openDashboardMenu(page, isMobile);
    await signInDesktopDemoAccount(page);
    await openDesktopDestination(page, "commutes");
  }

  await page.getByRole("button", { name: "Edit Alerts" }).click();
  await expect(page.getByRole("button", { name: "Configure Outbound Route schedule" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "Configure Return Route schedule" })).toHaveAttribute("aria-expanded", "true");
  const outboundWindow = page.getByRole("group", { name: "Outbound Route notification window" });
  await outboundWindow.getByRole("button", { name: "Custom" }).click();
  await expect(outboundWindow.getByRole("button", { name: "Custom" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("group", { name: "Outbound Route notification days" })).toBeVisible();
  await page.getByRole("group", { name: "Outbound Route notification days" }).getByRole("button", { name: "Sat" }).click();
  await expect(page.getByRole("group", { name: "Outbound Route notification days" }).getByRole("button", { name: "Sat" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("group", { name: "Outbound Route notification days" }).getByRole("button", { name: "Sun" }).click();
  await page.getByLabel("Outbound Route start time").fill("07:15");
  await expect(page.getByLabel("Outbound Route start time")).toHaveValue("07:15");
  await expect(page.getByRole("button", { name: "Configure Outbound Route schedule" })).toContainText("Every Day · 7:15 AM-9:30 AM");
  await expect(outboundWindow).toBeVisible();
  const returnWindow = page.getByRole("group", { name: "Return Route notification window" });
  await expect(returnWindow).toBeVisible();
  await returnWindow.getByRole("button", { name: "Every Day" }).click();
  await expect(returnWindow.getByRole("button", { name: "Every Day" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Configure Return Route schedule" })).toContainText("Every Day · All Day");
  await expect(page.getByRole("button", { name: "Save Alerts" })).toBeEnabled();
});

test("regional commute notifications omit TTC-only event types", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  if (isMobile) {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Demo Account" }).click();
  } else {
    await openDashboardMenu(page, isMobile);
    await signInDesktopDemoAccount(page);
    await openDesktopDestination(page, "commutes");
  }

  const commutePanel = page.locator(".commute-panel");
  await commutePanel.getByRole("button", { name: "+ Add Commute" }).click();
  await commutePanel.getByRole("button", { name: "Configure Commute Notifications" }).click();
  await expect(commutePanel.getByText("Reduced Speed Zones", { exact: true })).toBeVisible();
  await expect(commutePanel.getByRole("group", { name: "Choose commute network" })).toHaveCount(0);
  // There is no network choice: every picker lists both networks, and two GO/UP stations make a GO/UP commute.
  for (const [picker, query, station] of [["Origin", "milton", "Milton"], ["Destination", "lisgar", "Lisgar"]]) {
    await commutePanel.locator(".commute-station-picker").filter({ hasText: picker }).locator(".commute-station-trigger").click();
    const choices = page.getByRole("listbox", { name: `${picker} station choices` });
    await expect(choices.getByRole("group", { name: "TTC Subway & LRT" })).toBeVisible();
    await expect(choices.getByRole("group", { name: "GO & UP Rail" })).toBeVisible();
    await choices.getByRole("searchbox", { name: `Search ${picker.toLowerCase()} stations` }).fill(query);
    await choices.getByRole("option", { name: station, exact: true }).click();
  }
  await expect(commutePanel.getByText("Reduced Speed Zones", { exact: true })).toHaveCount(0);
  await expect(commutePanel.getByText("Train Cancellations", { exact: true })).toBeVisible();
  await expect(commutePanel.getByText("Suspensions", { exact: true })).toBeVisible();
  await expect(commutePanel.getByText("Delays", { exact: true })).toBeVisible();
  await expect(commutePanel.getByText("Planned Advisories", { exact: true })).toBeVisible();
  await expect(commutePanel.getByText("Service Restored", { exact: true })).toBeVisible();
});

test("saved commute View on Map transitions cleanly across network modes and pans to overlay", async ({ page, request, isMobile }) => {
  // Start on GO/UP, which needs a live GO/UP source for commute impacts to load.
  await setStubMode(request, "regional-live");
  const networkSelector = page.getByRole("group", { name: "Select transit network" });
  if (isMobile) {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
    await networkSelector.getByRole("button", { name: "GO/UP", exact: true }).click();
    await expect(page.locator("[data-system-map=regional] .map-stage")).toBeVisible();
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Demo Account" }).click();
    await expect(page.getByRole("heading", { name: "My Commutes" })).toBeVisible();
  } else {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
    await networkSelector.getByRole("button", { name: "GO/UP", exact: true }).click();
    await expect(page.locator("[data-system-map=regional] .map-stage")).toBeVisible();
    await openDashboardMenu(page, isMobile);
    await signInDesktopDemoAccount(page);
    await openDesktopDestination(page, "commutes");
  }

  // The card opens on the next trip to start, which at this hour is the clear one home.
  await page.getByRole("tab", { name: "To Union" }).click();
  // Find TTC morning commute and click View on Map for the suspension impact
  const viewImpactBtn = page.getByRole("button", { name: /View Suspension on the map for Morning commute/ });
  await expect(viewImpactBtn).toBeVisible();
  await viewImpactBtn.click();

  // Verify transition to TTC network
  await expect(page.locator("[data-system-map=ttc] .map-stage")).toBeVisible();
  await expect(page.locator("[data-commute-path-preview]")).toBeVisible();
  const selectedImpactOverlay = page.locator('[data-selected-commute-impact-overlay="stub-alert-line-1"]');
  await expect(selectedImpactOverlay).toBeAttached();
  await expect(selectedImpactOverlay.locator(".suspension-candy")).toBeVisible();

  // Verify camera animated and zoomed in on the disruption
  await expect(page.locator("[data-system-map=ttc]")).toHaveAttribute(
    "data-map-camera-moving",
    "false",
    { timeout: 3_000 },
  );
  const mapTransform = await page.locator("[data-system-map=ttc] .map-stage").evaluate((el) => {
    return el.style.transform;
  });
  expect(mapTransform).toContain("scale(");
  expect(mapTransform).not.toBe("translate(0px, 0px) scale(1)");
});

test.describe("GO/UP commute preview", () => {
  // The service worker would answer the commutes request before the route.
  test.use({ serviceWorkers: "block" });

  test("draws a GO/UP commute with the shared route, endpoint dots and flashes", async ({ page, request, isMobile }) => {
    test.skip(isMobile, "desktop sign-in path");
    await setStubMode(request, "regional-live");
    // The demo account has only TTC commutes; add a Union to Long Branch one.
    const stationIds = ["union", "exhibition", "mimico", "long-branch"];
    const segmentIds = stationIds.slice(1).map((stationId, index) => `segment-lw-${stationIds[index]}-${stationId}`);
    await page.route(/\/api\/account\/commutes(?:\?|$)/, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      const body = await response.json();
      const [template] = body.commutes ?? [];
      if (template) {
        const path = {
          ...template.outboundLeg.path,
          stationIds,
          segmentIds,
          segmentHops: segmentIds.map((segmentId, index) => ({
            segmentId, lineId: "regional-lw", fromStationId: stationIds[index], toStationId: stationIds[index + 1],
          })),
          lineIds: ["regional-lw"],
          transferStationIds: [],
          weightSource: "regional-topology-estimate",
        };
        const impact = { ...template.outboundLeg.impact, status: "clear", severity: "none", matchedImpacts: [] };
        body.commutes.push({
          ...template,
          id: "commute_regional_union_long_branch",
          label: "Lakeshore commute",
          networkId: "regional",
          originStationId: "union",
          originStationName: "Union",
          destinationStationId: "long-branch",
          destinationStationName: "Long Branch",
          routeLabel: "Union -> Long Branch",
          watchReturnTrip: false,
          outboundLeg: {
            ...template.outboundLeg,
            routeLabel: "Union -> Long Branch",
            fromStationId: "union",
            fromStationName: "Union",
            toStationId: "long-branch",
            toStationName: "Long Branch",
            path,
            impact,
          },
          returnLeg: undefined,
          path,
          impact,
        });
      }
      await route.fulfill({ response, json: body });
    });

    await page.goto("/");
    await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
    await page.getByRole("group", { name: "Select transit network" })
      .getByRole("button", { name: "GO/UP", exact: true })
      .click();
    await waitForNetworkTransition(page, "regional");
    await openDashboardMenu(page, isMobile);
    await signInDesktopDemoAccount(page);
    await openDesktopDestination(page, "commutes");

    await page.getByRole("button", { name: "View on map for Lakeshore commute" }).click();
    const preview = page.locator('[data-system-map=regional] [data-commute-path-preview]');
    await expect(preview).toBeAttached();
    // One route path through the commute's segments in its order (the shared
    // builder, as on TTC), under station artwork.
    const routeD = await preview.locator(".commute-path-preview-path").getAttribute("d");
    expect(segmentIds.length).toBeGreaterThan(1);
    expect(routeD?.match(/M/g)?.length ?? 0).toBe(1);
    await expect(preview.locator(".commute-path-preview-endpoint")).toHaveCount(2);
    // Still green blips above the artwork; Union's takes its pill shape.
    await expect(page.locator('[data-system-map=regional] rect.station-endpoint-blip[data-commute-path-endpoint="origin"]')).toHaveCount(1);
    await expect(page.locator('[data-system-map=regional] circle.station-endpoint-blip[data-commute-path-endpoint="destination"]')).toHaveCount(1);
  });
});

test("signed-in riders save, browse, remove, undo, and reload My Stations", async ({ page, request, isMobile }) => {
  await installDismissedTransientUi(page);
  await setStubMode(request, "seeded");
  if (isMobile) {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Demo Account" }).click();
  } else {
    await page.goto("/");
    await page.locator('[data-dest="more"]').click();
    await page.getByRole("button", { name: "Demo Account" }).click();
  }

  await expect(page.getByRole("heading", { name: "My Commutes" })).toBeVisible();
  if (isMobile) {
    await page.getByRole("button", { name: "Close", exact: true }).first().click();
  } else {
    await page.locator('[data-dest="status"]').click();
  }
  await expect(page.getByRole("heading", { name: "My Commutes" })).toHaveCount(0);
  if (isMobile) {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "My Stations", exact: true }).click();
    await expect(page.getByRole("region", { name: "My Stations" })).toBeVisible();
    await page.getByRole("button", { name: "Close My Stations" }).click();
    await expect(page.getByRole("region", { name: "My Stations" })).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Stub Station station details" }).dispatchEvent("click");
  await expect(page.getByRole("button", { name: "Save Stub Station to My Stations" })).toBeVisible();
  await page.getByRole("button", { name: "Save Stub Station to My Stations" }).click();
  await expect(page.getByRole("button", { name: "Remove Stub Station from My Stations" })).toBeVisible();
  const saveNotice = page.getByRole("status").filter({ hasText: "Stub Station added to" });
  await expect(saveNotice).toBeVisible();
  await saveNotice.getByRole("button", { name: "My Stations" }).click();

  const panel = page.getByRole("region", { name: "My Stations" });
  await expect(panel).toBeVisible();
  const savedLineOptions = panel.getByLabel("Filter stations by line", { exact: true }).filter({ has: page.locator("option") });
  await expect(savedLineOptions.locator("option[value='regional-br']")).toHaveCount(0);
  await panel.getByRole("button", { name: "Add Station", exact: true }).click();
  const doneButton = panel.getByRole("button", { name: "Done adding stations" });
  await expect(doneButton).toBeVisible();
  await expect.poll(async () => (await doneButton.boundingBox())?.width ?? 0).toBeLessThanOrEqual(56);
  // Picker rows are 44px list rows; Save and Saved share one width.
  await expect.poll(async () => (await panel.locator(".my-stations-picker-heading").first().boundingBox())?.height ?? 0).toBe(36);
  const pickerRows = await panel.locator(".my-stations-picker-item").evaluateAll((rows) => rows.map((row) => {
    const action = row.querySelector(".my-stations-picker-action")!.getBoundingClientRect();
    return { height: row.getBoundingClientRect().height, actionWidth: action.width, saved: row.querySelector('[aria-pressed="true"]') !== null };
  }));
  expect(new Set(pickerRows.map((row) => row.height))).toEqual(new Set([44]));
  expect(pickerRows.some((row) => row.saved)).toBe(true);
  expect(new Set(pickerRows.map((row) => row.actionWidth)).size).toBe(1);
  await expect(savedLineOptions.locator("option[value='line-1']")).toHaveCount(1);
  await panel.getByRole("searchbox", { name: "Search all stations" }).fill("missing station");
  await expect(savedLineOptions.locator("option[value='line-1']")).toHaveCount(0);
  await panel.getByRole("button", { name: "Reset filters", exact: true }).click();
  await expect(savedLineOptions.locator("option[value='line-1']")).toHaveCount(1);
  await doneButton.click();
  await expect(panel.locator(".saved-station-board-name", { hasText: "Stub Station" })).toBeVisible();
  // The summary's chips name each kind; its accessible name and tooltip list them too.
  const statusChips = panel.locator(".saved-station-board-status");
  await expect(statusChips).toHaveAccessibleName(/^Stub Station alerts: .*1 Planned Closure · In Effect/);
  await expect(statusChips).toHaveAttribute("title", /1 Planned Closure · In Effect/);
  await expect(statusChips.locator('[data-disruption-kind="active-closure"]')).toHaveText("1 Planned Closure · In Effect");
  await expect(statusChips).toHaveAttribute("aria-expanded", "false");
  await statusChips.click();
  await expect(statusChips).toHaveAttribute("aria-expanded", "true");
  const viewAlertDetails = panel.getByRole("button", { name: "View Stub Station alert details" }).first();
  await expect(viewAlertDetails).toContainText("View Alert");
  await viewAlertDetails.click();
  if (isMobile) {
    await expect(page.getByRole("complementary", { name: "Selected map impact details" })).toBeVisible();
    await page.getByRole("button", { name: "Back to My Stations", exact: true }).click();
  } else {
    await expect(page.getByRole("heading", { name: "Suspensions" })).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
  }
  await expect(panel).toBeVisible();
  await expect(panel.locator(".saved-station-board-status")).toHaveAttribute("aria-expanded", "true");
  await panel.getByRole("button", { name: "Remove Stub Station from My Stations" }).click();
  await expect(panel.getByText("No Saved Stations", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(panel.locator(".saved-station-board-name", { hasText: "Stub Station" })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
  if (isMobile) {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "My Stations" }).click();
  } else {
    await page.locator('[data-dest="stations"]').click();
  }
  await expect(page.locator(".saved-station-board-name", { hasText: "Stub Station" })).toBeVisible();
});

test("My Stations shows regional disruptions, accessibility outages, and arrivals", async ({ page, request, isMobile }) => {
  test.skip(isMobile, "regional My Stations integration is covered on desktop");
  await setStubMode(request, "regional-live");
  await page.goto("/");

  await openDashboardMenu(page, isMobile);
  await signInDesktopDemoAccount(page);
  await openDesktopDestination(page, "status");
  await page.getByRole("group", { name: "Select transit network" })
    .getByRole("button", { name: "GO/UP", exact: true })
    .click();
  await waitForNetworkTransition(page, "regional");

  await page.locator('.station-hit-target[data-station-id="pickering"]').press("Enter");
  const stationPanel = page.getByRole("complementary", { name: "Pickering regional station details" });
  await expect(stationPanel.getByText("6 Min Late", { exact: true })).toBeVisible();
  await expect(stationPanel.getByText("Coaches: 12", { exact: true })).toBeVisible();
  await stationPanel.getByRole("button", { name: "Save Pickering to My Stations" }).click();
  const saveNotice = page.getByRole("status").filter({ hasText: "Pickering added to" });
  await saveNotice.getByRole("button", { name: "My Stations" }).click();

  const panel = page.getByRole("region", { name: "My Stations" });
  const pickeringRow = panel.locator(".saved-station-board", { hasText: "Pickering" });
  const pickeringStatus = pickeringRow.locator(".saved-station-board-status");
  await expect(pickeringStatus).toBeVisible();
  // A late train shows its expected time with the delay on the tile's corner; its
  // name carries the platform, the timetable time and the live source.
  const nextTrain = pickeringRow.locator(".saved-station-board-arrivals .saved-station-board-tile.is-first");
  await expect(nextTrain.locator(".saved-station-board-tile-label")).toHaveText("7min");
  await expect(nextTrain.locator(".saved-station-board-tile-delay")).toHaveText("+6");
  await expect(nextTrain).toHaveAttribute("data-arrival-tile-source", "live");
  await expect(nextTrain).toHaveAttribute("title", /Platform 11, 6 min late: scheduled 12:01 PM, expected 12:07 PM, Live/);
  await expect(pickeringRow.locator(".saved-station-board-platform").first()).toHaveText("P11");
  // Every time carries its own mark; the card has no source footer.
  await expect(pickeringRow.locator(".saved-station-board-footer")).toHaveCount(0);
  await pickeringStatus.click();
  await expect(pickeringRow.getByText(/Delay/).first()).toBeVisible();

  await panel.getByRole("button", { name: "Add Station", exact: true }).click();
  await panel.getByPlaceholder("Search all stations...").fill("Eglinton");
  await panel.getByRole("button", { name: "Save Eglinton to My Stations" }).click();
  await panel.getByRole("button", { name: "Done adding stations" }).click();
  const eglintonRow = panel.locator(".saved-station-board", { hasText: "Eglinton" });
  await expect(eglintonRow.locator(".saved-station-board-status")).toHaveAttribute("title", /1 Elevator Outage/);

  // View Outage opens the outage list with that station's details already showing.
  await eglintonRow.locator(".saved-station-board-status").click();
  await eglintonRow.getByRole("button", { name: "View Eglinton elevator outage details" }).click();
  await expect(page.getByRole("button", { name: "Eglinton 1 Elevator Outage" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("The east tunnel elevator is out of service.", { exact: true })).toBeInViewport();
});

test.describe("My Stations station boards", () => {
  // page.route cannot see API reads the service worker answers.
  test.use({ serviceWorkers: "block" });

  test("label networks, cap long boards, and keep three fixed tile slots", async ({ page, request, isMobile }) => {
    test.skip(isMobile, "board layout rules are shared; the desktop panel covers them");
    await setStubMode(request, "seeded");
    const ttcCatalog = await (await request.get(`${stubUrl}/api/stations`)).json();
    const stubStation = ttcCatalog.stations.find((station: { id: string }) => station.id === "stub-station");
    const regionalLineIds = ["regional-lw", "regional-mi", "regional-ki", "regional-br", "regional-rh", "regional-st", "regional-le", "regional-up"];
    const regionalUnion = {
      id: "union", name: "Union", mapX: 0, mapY: 0, interchange: true, lineIds: regionalLineIds,
      hasActiveImpact: false, accessStatus: "normal", accessOutageCounts: { elevator: 0, escalator: 0 },
    };
    await page.route(/\/api\/account\/stations(?:\?|$)/, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      await route.fulfill({ json: { stations: [
        { networkId: "ttc", station: stubStation, savedAt: "2026-06-01T12:00:00Z" },
        { networkId: "regional", station: regionalUnion, savedAt: "2026-06-01T12:00:00Z" },
      ] } });
    });
    // Browser time is frozen at 16:00Z: five GO/UP directions, some with fewer than three trains.
    const train = (lineId: string, lineNumber: string, lineName: string, direction: string, minutes: number, status = "live") => ({
      lineId, lineNumber, lineName, direction, minutes,
      predictedAt: new Date(Date.parse("2026-06-04T16:00:00Z") + minutes * 60_000 + 30_000).toISOString(),
      scheduledAt: new Date(Date.parse("2026-06-04T16:00:00Z") + minutes * 60_000 + 30_000).toISOString(),
      delayMinutes: 0, platform: "5", tripNumber: `${lineNumber}-${minutes}`, coachCount: 12, source: "Metrolinx", status,
    });
    await page.route("**/api/regional/stations/union/arrivals", (route) => route.fulfill({ json: {
      stationId: "union", stationName: "Union", availability: "available",
      generatedAt: "2026-06-04T16:00:00Z", sourceUpdatedAt: "2026-06-04T15:59:43Z",
      source: "Metrolinx GO Next Service / Metrolinx published schedule", message: "",
      arrivals: [
        train("regional-ki", "KI", "Kitchener", "Kitchener GO", 2),
        train("regional-ki", "KI", "Kitchener", "Kitchener GO", 14),
        train("regional-ki", "KI", "Kitchener", "Kitchener GO", 33),
        train("regional-le", "LE", "Lakeshore East", "Durham College Oshawa GO", 4),
        train("regional-lw", "LW", "Lakeshore West", "Aldershot GO", 6),
        train("regional-lw", "LW", "Lakeshore West", "Aldershot GO", 36, "scheduled"),
        train("regional-mi", "MI", "Milton", "Milton GO", 30, "scheduled"),
        train("regional-up", "UP", "UP Express", "Pearson Airport", 75, "scheduled"),
      ],
    } }));

    await openDashboardMenu(page, isMobile);
    await signInDesktopDemoAccount(page);
    await openDesktopDestination(page, "stations");
    const panel = page.getByRole("region", { name: "My Stations" });
    const union = panel.locator('.saved-station-board[data-network="regional"]');
    const stub = panel.locator('.saved-station-board[data-network="ttc"]');
    const unionTrains = union.locator(".saved-station-board-arrivals");
    await expect(unionTrains.locator(".saved-station-board-row")).toHaveCount(4);

    // The network label tells the networks apart only while both are listed.
    await expect(union.locator(".my-stations-network-label")).toHaveText("GO & UP");
    await expect(stub.locator(".my-stations-network-label")).toHaveText("TTC");
    // The TTC map is showing, so opening the GO/UP card says where it goes.
    await expect(union.locator(".saved-station-board-open")).toHaveAccessibleDescription("Opens the GO/UP map");
    await expect(stub.locator(".saved-station-board-open")).not.toHaveAttribute("aria-describedby");
    // Three badges, then a count.
    await expect(union.locator(".saved-station-board-more-lines").first()).toHaveText("+5");

    // Five directions: the four soonest stay, the farthest hides behind More Departures.
    await expect(union.getByRole("button", { name: "More Departures at Union" })).toBeVisible();
    await expect(union.getByRole("group", { name: /UP Express/ })).toHaveCount(0);
    // Every row keeps three slots; every time shown carries its own source mark.
    const slots = await unionTrains.locator(".saved-station-board-tiles").evaluateAll((rows) => rows.map((row) => row.children.length));
    expect(slots).toEqual([3, 3, 3, 3]);
    await expect(unionTrains.locator(".saved-station-board-tile.is-empty")).toHaveCount(5);
    const marks = await unionTrains.locator(".saved-station-board-tile:not(.is-empty)").evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute("data-arrival-tile-source")));
    expect(marks.toSorted()).toEqual(["live", "live", "live", "live", "live", "scheduled", "scheduled"]);
    const sizes = await panel.locator(".saved-station-board-tile").evaluateAll((tiles) => [...new Set(tiles.map((tile) => {
      const box = tile.getBoundingClientRect();
      // Whole pixels: the panel's entrance transform can leave sub-pixel scale.
      return `${Math.round(box.width)}x${Math.round(box.height)}`;
    }))]);
    expect(sizes).toEqual(["62x30"]);
    // Tiles end at the same edge on both networks' cards (the GO/UP platform sits left of them),
    // and the bookmark glyph stops about 2px inside it, centred in its hover and focus box.
    for (const card of [union, stub]) {
      const edges = await card.evaluate((element) => {
        const box = (selector: string) => element.querySelector(selector)!.getBoundingClientRect();
        const glyph = box(".my-stations-bookmark svg path");
        const button = box(".my-stations-bookmark");
        return {
          // The path's box leaves out its 0.83px stroke.
          inset: box(".saved-station-board-tiles").right - (glyph.right + 0.83),
          offCentre: Math.abs((glyph.left + glyph.right) / 2 - (button.left + button.right) / 2),
        };
      });
      expect(edges.inset).toBeGreaterThan(1.5);
      expect(edges.inset).toBeLessThan(2.5);
      expect(edges.offCentre).toBeLessThan(0.5);
    }
    // Every time carries its own mark; the card has no source footer, even with scheduled times shown.
    await expect(union.locator(".saved-station-board-footer")).toHaveCount(0);
    // More Departures shows every direction in place.
    const moreDepartures = union.getByRole("button", { name: "More Departures at Union" });
    await expect(moreDepartures).toHaveAttribute("aria-expanded", "false");
    await expect(moreDepartures.locator(".inline-count")).toHaveText("1");
    await moreDepartures.click();
    await expect(union.getByRole("button", { name: "Fewer Departures at Union" })).toHaveAttribute("aria-expanded", "true");
    await expect(unionTrains.locator(".saved-station-board-row")).toHaveCount(5);
    await expect(union.getByRole("group", { name: /UP Express/ })).toHaveCount(1);
    // A line's star (the station panel's pin) keeps it among the four shown, first.
    await union.getByRole("button", { name: "Pin UP arrivals at Union" }).click();
    await expect(union.getByRole("button", { name: "Unpin UP arrivals at Union" })).toHaveAttribute("aria-pressed", "true");
    await union.getByRole("button", { name: "Fewer Departures at Union" }).click();
    await expect(unionTrains.locator(".saved-station-board-row")).toHaveCount(4);
    await expect(unionTrains.locator(".saved-station-board-line").first()).toHaveAttribute("data-arrival-line-section", "regional-up");
    await union.getByRole("button", { name: "Unpin UP arrivals at Union" }).click();

    // Surface Connections: collapsed below the arrivals, opening to board rows with the same tiles.
    const surfaceToggle = stub.getByRole("button", { name: /Surface Connections/ });
    await expect(surfaceToggle).toHaveAttribute("aria-expanded", "false");
    await expect(stub.locator(".inline-count")).toHaveText("1");
    await expect(stub.locator(".saved-station-surface-list")).toHaveAttribute("inert", "");
    await surfaceToggle.click();
    await expect(surfaceToggle).toHaveAttribute("aria-expanded", "true");
    const king = stub.getByRole("group", { name: /Streetcar 504 King, To Dundas West Station, Bay 7/ });
    await expect(king).toBeVisible();
    await expect(stub.getByRole("region", { name: "Streetcars" }).getByRole("group", { name: /^Streetcar 504/ })).toBeVisible();
    await expect(king.locator(".saved-station-board-tile:not(.is-empty)")).toHaveAttribute("data-arrival-tile-source", "live");
    // Starring a route keeps it in view once the section is collapsed again.
    const star = king.getByRole("button", { name: "Pin Route 504 To Dundas West Station arrivals at Stub Station" });
    await star.click();
    await expect(king.getByRole("button", { name: "Unpin Route 504 To Dundas West Station arrivals at Stub Station" })).toHaveAttribute("aria-pressed", "true");
    await surfaceToggle.click();
    await expect(surfaceToggle).toHaveAttribute("aria-expanded", "false");
    const starredKing = stub.getByRole("region", { name: "Starred" }).locator('[data-surface-route="504"]');
    await expect(starredKing).toBeVisible();
    await expect(starredKing).toHaveAttribute("data-pinned-route", "true");

    // Within one network the label is redundant.
    const networkFilter = panel.getByRole("group", { name: "Filter My Stations by network" });
    await networkFilter.getByRole("button", { name: "GO & UP", exact: true }).click();
    await expect(panel.locator(".saved-station-board")).toHaveCount(1);
    await expect(panel.locator(".my-stations-network-label")).toHaveCount(0);

    // Clear Filters resets the network along with the search.
    await panel.getByRole("searchbox", { name: "Search saved stations" }).fill("no such station");
    await expect(panel.getByText("No Saved Stations Match", { exact: true })).toBeVisible();
    await panel.getByRole("button", { name: "Clear Filters", exact: true }).click();
    await expect(networkFilter.getByRole("button", { name: "All", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(panel.locator(".saved-station-board")).toHaveCount(2);
  });
});

test("requests and confirms a password reset from the sign-in dialog", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();

  if (isMobile) {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
  } else {
    await openDesktopDestination(page, "sign-in");
  }

  const choiceDialog = page.getByRole("dialog", { name: "Choose how to sign in to LineWatchTO" });
  await expect(choiceDialog).toBeVisible();
  await choiceDialog.getByRole("button", { name: "Continue With Email" }).click();

  const signInDialog = page.getByRole("dialog", { name: "Sign in to LineWatchTO" });
  await expect(signInDialog).toBeVisible();
  await signInDialog.getByRole("button", { name: "Forgot Password?" }).click();

  const resetDialog = page.getByRole("dialog", { name: "Reset LineWatchTO password" });
  await expect(resetDialog).toBeVisible();
  await resetDialog.getByLabel("Email").fill("rider@example.com");
  await resetDialog.getByRole("button", { name: "Send Reset Link" }).click();
  await expect(resetDialog.getByRole("status")).toContainText("If an account exists");
  await resetDialog.getByRole("button", { name: "Open Local Reset Form" }).click();

  const confirmDialog = page.getByRole("dialog", { name: "Choose a new LineWatchTO password" });
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByLabel("New Password").fill("new correct horse 2");
  await confirmDialog.getByLabel("Confirm Password").fill("new correct horse 2");
  await confirmDialog.getByRole("button", { name: "Reset Password" }).click();
  await expect(confirmDialog).toHaveCount(0);

  if (isMobile) {
    await page.getByRole("button", { name: "More", exact: true }).click();
  } else {
    await openDesktopDestination(page, "more");
  }
  await expect(page.getByText("Rider").filter({ visible: true }).first()).toBeVisible();
});

test("opens emailed password reset links directly", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  await page.goto("/reset-password?token=smoke-reset-token");

  const confirmDialog = page.getByRole("dialog", { name: "Choose a new LineWatchTO password" });
  await expect(confirmDialog).toBeVisible();
  await expect(confirmDialog.getByText("Enter a new password to finish recovery.")).toBeVisible();
  await expect(confirmDialog.getByLabel("Reset Token")).toHaveCount(0);
  await confirmDialog.getByLabel("New Password").fill("new correct horse 2");
  await confirmDialog.getByLabel("Confirm Password").fill("new correct horse 2");
  await confirmDialog.getByRole("button", { name: "Reset Password" }).click();
  await expect(confirmDialog).toHaveCount(0);
  await expect(page).toHaveURL("/");

  if (isMobile) {
    await page.getByRole("button", { name: "More", exact: true }).click();
  } else {
    await openDesktopDestination(page, "more");
  }
  await expect(page.getByText("Rider").filter({ visible: true }).first()).toBeVisible();
});

test("shows official TTC performance metrics from backend", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();

  if (isMobile) {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByLabel("More LineWatchTO options").getByRole("button", { name: "Reliability Analytics" }).click();
  } else {
    // Desktop Settings no longer repeats Reliability Analytics; the rail opens it.
    await openDesktopDestination(page, "analytics");
  }
  await expect(page.getByText("Official TTC Performance")).toBeVisible();
  await expect(page.getByText("Source: TTC.ca")).toBeVisible();

  const onTimePerformance = page.getByRole("heading", { name: "On-Time Performance" }).locator("..");
  const line1Row = onTimePerformance.locator(".reliability-official-row").filter({
    has: page.locator("strong", { hasText: /^Line 1 Yonge-University$/ }),
  });
  await expect(line1Row).toBeVisible();
  await expect(line1Row.getByText("94%")).toBeVisible();

  const availability = page.getByRole("heading", { name: "Availability" }).locator("..");
  const elevatorsRow = availability.locator(".reliability-official-row").filter({
    has: page.locator("strong", { hasText: /^Elevators$/ }),
  });
  await expect(elevatorsRow).toBeVisible();
  await expect(elevatorsRow.getByText("99%")).toBeVisible();
});

test("mobile browser Back restores the path that launched View on Map", async ({ page, request, isMobile }) => {
  test.skip(!isMobile, "mobile-only browser history behavior");
  await setStubMode(request, "seeded");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();

  await page.getByRole("button", { name: "Status", exact: true }).click();
  await expect(page.getByRole("heading", { name: "System Status" })).toBeVisible();
  await page.locator(".mobile-status-actions").getByRole("button", { name: /Delay/ }).click();
  await expect(page.getByRole("heading", { name: "Delays" })).toBeVisible();

  await page.getByRole("button", { name: /^View .* on map$/ }).first().click();
  await expect(page.locator("[data-mobile-impact-inspector]")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Delays" })).toHaveCount(0);

  await page.goBack();
  await expect(page.locator("[data-mobile-impact-inspector]")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Delays" })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole("heading", { name: "System Status" })).toBeVisible();

  // Bottom-navigation tabs are top-level and add no history entry.
  await page.getByRole("navigation", { name: "Primary mobile navigation" }).getByRole("button", { name: "Map" }).click();
  await expect(page.getByRole("heading", { name: "System Status" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
});

test("map impact shortcuts return directly to the map", async ({ page, request, isMobile }) => {
  // Desktop's map chips gave way to rail shortcuts, which are top-level
  // destinations (see desktop-profiles-and-collapse.spec.ts).
  test.skip(!isMobile, "mobile map shortcuts only");
  await setStubMode(request, "seeded");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();

  const openMapDelayShortcut = async () => {
    await page.locator(".mobile-status-peek-count-badge.delays").click();
    await expect(page.getByRole("heading", { name: "Delays" })).toBeVisible();
  };

  const expectMapOrigin = async () => {
    await expect(page.getByRole("heading", { name: "Delays" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
    await expect(page.locator(".mobile-status-peek")).toBeVisible();
    await expect(page.getByRole("heading", { name: "System Status" })).toHaveCount(0);
  };

  await openMapDelayShortcut();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expectMapOrigin();

  await openMapDelayShortcut();
  await page.goBack();
  await expectMapOrigin();

  {
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await expect(page.getByRole("heading", { name: "System Status" })).toBeVisible();
    const mobileSheet = page.locator('[data-floating-panel="mobile-panel"]');
    await mobileSheet.evaluate((element) => { element.setAttribute("data-smoke-stable-sheet", "true"); });
    await page.locator(".mobile-status-actions").getByRole("button", { name: /Delay/ }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByRole("heading", { name: "System Status" })).toBeVisible();
    await expect(page.locator('[data-floating-panel="mobile-panel"][data-smoke-stable-sheet="true"]')).toBeVisible();
  }
});

test("desktop browser Back unfocuses an impact before leaving its submenu", async ({ page, request, isMobile }) => {
  test.skip(isMobile, "desktop-only browser history behavior");
  await setStubMode(request, "seeded");
  await openDashboardMenu(page, isMobile);
  await openServiceCategory(page, isMobile, /Delay/);

  const showOnMap = page.getByRole("button", { name: /^View .* on map$/ }).first();
  await showOnMap.click();
  await expect(page.getByRole("heading", { name: "Delays" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Back to Map:/ }).first()).toBeVisible();

  // Rail destinations act like tabs and add no history entry; focusing an
  // impact does, so browser Back only unfocuses it.
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Delays" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^View .* on map$/ }).first()).toBeVisible();
});

test("submenu Back reverses the path used to open account features", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  await openDashboardMenu(page, isMobile);

  if (!isMobile) {
    // My Commutes and My Stations are rail destinations on desktop; only
    // features opened from More have a Back path to reverse.
    await openDesktopDestination(page, "more");
    await page.locator(".desktop-more-panel").getByRole("button", { name: "Notifications" }).click();
    await expect(page.getByRole("heading", { name: "Notifications", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.locator(".desktop-more-panel")).toBeVisible();
    return;
  }

  const openFeature = async (name: "My Commutes" | "My Stations" | "Notifications") => {
    const mobileName = name === "Notifications" ? /^Notifications/ : name;
    await page.getByRole("button", { name: mobileName, exact: name !== "Notifications" }).click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByRole("heading", { name: "More", exact: true })).toBeVisible();
  };

  await openFeature("My Commutes");
  await openFeature("My Stations");
  await openFeature("Notifications");
});

test("manages push notification preferences on mobile", async ({ page, request, isMobile }) => {
  test.skip(!isMobile, "mobile-only push notification preferences smoke");
  await setStubMode(request, "seeded");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();
  await page.locator(".mobile-network-selector-slot")
    .getByRole("group", { name: "Select transit network" })
    .getByRole("button", { name: "GO/UP", exact: true })
    .click();
  await expect(page.getByRole("region", { name: "Interactive GO and UP map" })).toBeVisible();

  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("heading", { name: "More" })).toBeVisible();

  await page.getByRole("button", { name: "Demo Account" }).click();

  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByLabel("More LineWatchTO options").getByText("Demo Rider")).toBeVisible();
  await page.getByRole("button", { name: "Notifications" }).click();

  await expect(page.getByRole("heading", { name: "Notifications", exact: true })).toBeVisible();
  await expect(page.getByText("Device Notifications")).toBeVisible();
  await expect(page.getByText(/Push for This Browser|This Device|Enable on This Device/)).toBeVisible();
  await expect(page.getByText(/Account notifications are on|This device is receiving notifications|Push not configured/).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Line & Corridor Subscriptions" })).toBeVisible();
  const subscriptionNetwork = page.getByRole("group", { name: "Notification subscription network" });
  await expect(subscriptionNetwork.getByRole("button", { name: "GO & UP", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/Corridor alerts use fresh, supported GO\/UP service disruptions/)).toBeVisible();
  await expect(page.getByLabel("Subscribe to LW Lakeshore West")).toBeAttached();
  await subscriptionNetwork.getByRole("button", { name: "TTC", exact: true }).click();
  await expect(subscriptionNetwork.getByRole("button", { name: "TTC", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "Planned Advisory Follow-ups" })).toBeVisible();
  const smartFollowUp = page.getByRole("radio", { name: /^Smart/ });
  await expect(smartFollowUp).toBeChecked();
  const announcementsOnly = page.getByRole("radio", { name: /^Announcements Only/ });
  await announcementsOnly.check();
  await expect(announcementsOnly).toBeChecked();
  await expect(page.getByText("Event Starts/Changes")).toHaveCount(0);

  const line1Switch = page.getByLabel("Subscribe to Line 1 Yonge-University");
  await expect(line1Switch).toBeAttached();
  await line1Switch.click();
  await expect(line1Switch).toBeChecked();

  await expect(page.getByLabel("Line subscription Suspensions")).toBeAttached();
  await expect(page.getByLabel("Line subscription Planned Advisories")).toBeAttached();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/linewatch-category-notification-settings-mobile.png" });

  const rszSwitch = page.getByLabel("Line subscription Reduced Speed Zones");
  await expect(rszSwitch).toBeAttached();
  await expect(rszSwitch).toBeChecked();
  await rszSwitch.click();
  await expect(rszSwitch).not.toBeChecked();

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("heading", { name: "More" })).toBeVisible();

  await expect(page.getByRole("navigation", { name: "Primary mobile navigation" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Primary mobile navigation" }).getByRole("button", { name: "Notifications" })).toHaveCount(0);
});

test("shows train-marker connection progress until markers return on desktop and mobile", async ({ page, request, isMobile }) => {
  await setStubMode(request, "seeded");
  const disconnectResponse = await request.post(`${stubUrl}/__test/train-marker-disconnect`);
  expect(disconnectResponse.ok()).toBeTruthy();
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Center map view" })).toBeVisible();

  const toggle = estimatedTrainToggle(page);
  await toggle.click();
  const pendingIndicator = page.locator(isMobile
    ? ".mobile-train-pending-spinner"
    : ".estimated-train-pending-indicator:visible");
  await expect(pendingIndicator).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-label", /Connecting|Reconnecting/);
  if (isMobile) await expect(toggle).toHaveAttribute("aria-busy", "true");
  await expect(page.locator(".estimated-train-marker")).toHaveCount(0);

  const nextTrainResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/trains"
      && response.request().method() === "GET"
      && response.status() === 200,
  );
  const reconnectResponse = await request.post(`${stubUrl}/__test/train-marker-reconnect`);
  expect(reconnectResponse.ok()).toBeTruthy();
  await nextTrainResponse;

  await expect(page.locator(".estimated-train-marker")).toHaveCount(1);
  await expect(pendingIndicator).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-label", /1 shown/);
});

test.describe("regional history source details", () => {
  // Keep the dedicated response fixture independent of service-worker fetches.
  test.use({ serviceWorkers: "block" });

  test("regional history exposes source narrative and changed snapshots on desktop and mobile", async ({ page, request, isMobile }, testInfo) => {
    await setStubMode(request, "seeded");
    const openedAt = new Date(Date.now() - 120000).toISOString();
    const updatedAt = new Date(Date.now() - 60000).toISOString();
    const event = { id: 1, state: "opened", label: "Alert opened", happenedAt: openedAt,
      title: "Barrie - Equipment Issue", description: "There is an equipment issue south of Rutherford GO. Repair personnel are working on the problem.",
      location: "Union to Allandale Waterfront", displayDirection: null, cause: "Unknown Cause", source: "Metrolinx Open API" };
    const updated = { ...event, id: 2, state: "updated", label: "Alert updated", happenedAt: updatedAt,
      description: "There is an equipment issue south of Rutherford GO. Modifications and cancellations are possible." };
    await page.route(url => url.pathname === "/api/alert-history", route => route.fulfill({ json: {
      generatedAt: new Date().toISOString(), period: "today", since: new Date(Date.now() - 86400000).toISOString(), until: new Date(Date.now() + 60000).toISOString(),
      incidents: [{ ...updated, incidentId: "regional-history-test", alertId: "regional-history-test", sourceId: "TEST-BARRIE",
        lineId: "regional-br", lineNumber: "BR", lineName: "Barrie", eventType: "delay", status: "active", latestState: "updated",
        latestEventAt: updatedAt, firstSeenAt: openedAt, lastUpdatedAt: updatedAt, clearedAt: null, durationMinutes: null, events: [updated, event] }],
    } }));
    await page.goto("/");
    const networkSelector = isMobile ? page.locator(".mobile-network-selector-slot") : page;
    await networkSelector.getByRole("group", { name: "Select transit network" })
      .getByRole("button", { name: "GO/UP", exact: true }).click();
    await waitForNetworkTransition(page, "regional");
    if (isMobile) {
      await page.getByRole("button", { name: "More", exact: true }).click();
      await page.getByLabel("More LineWatchTO options").getByRole("button", { name: "Alert History", exact: true }).click();
    } else {
      await openDesktopDestination(page, "alert-history");
    }
    const card = page.locator(".alert-history-item");
    await expect(card).toHaveCount(1);
    const historySearch = page.getByRole("searchbox", { name: "Search alert history" });
    await historySearch.fill("missing source narrative");
    await expect(card).toHaveCount(0);
    await page.getByRole("button", { name: "Transit line", exact: true }).click();
    await expect(page.locator(".alert-history-line-filter-options").getByRole("button", { name: /Barrie/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Reset filters", exact: true }).click();
    await expect(card).toHaveCount(1);
    await page.getByRole("button", { name: "Transit line", exact: true }).click();
    await expect(page.locator(".alert-history-line-filter-options").getByRole("button", { name: /Barrie/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(card.locator(".alert-history-content > .alert-history-description")).toHaveText(updated.description);
    await expect(card.getByText("Source Category", { exact: true })).toBeVisible();
    await expect(card.getByText("Unknown Cause", { exact: true })).toHaveCount(0);
    await expect(card.getByText("Affected Stations", { exact: true }).first()).toBeVisible();
    const snapshots = card.locator(".alert-history-snapshot");
    await snapshots.first().locator("summary").click();
    await expect(snapshots.first().locator("summary")).toHaveText("Source Details · Changed: Description");
    await snapshots.nth(1).locator("summary").click();
    await expect(snapshots.nth(1).getByText(event.description, { exact: true })).toBeVisible();
    expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await card.screenshot({ path: testInfo.outputPath("regional-history.png") });
  });
});
