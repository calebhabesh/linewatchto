import { expect, test } from "@playwright/test";
import { installDismissedTransientUi, setStubMode, waitForNetworkTransition } from "./test-support";

test.describe("Desktop Adaptive Profiles, Layout Budgets, and Transient Collapse", () => {
  test.beforeEach(async ({ page }) => {
    await installDismissedTransientUi(page);
  });

  test("applies destination-based width, docks at 1440px, overlays at 1024px, and transiently collapses on View on map", async ({ page, request, isMobile }) => {
    test.skip(isMobile, "Desktop sidebar layout tests apply only to desktop");
    await setStubMode(request, "seeded");

    // 1. Check docked mode at 1440x900
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.locator("[data-system-map=ttc] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");

    const sidebar = page.locator("#desktop-sidebar-container");
    // Initial status overview targets 420px
    await expect(sidebar).toHaveClass(/desktop-sidebar-container--docked/);
    const initialBox = await sidebar.boundingBox();
    expect(initialBox?.width).toBe(420);

    // Open Delays panel (still 560px detail width)
    await page.getByRole("button", { name: "delay: Sheppard-Yonge to Don Mills" }).click();
    await expect(page.getByRole("heading", { name: "Delays" })).toBeVisible();
    await expect(sidebar).toHaveClass(/desktop-sidebar-container--docked/);
    await expect(sidebar).toHaveCSS("width", "560px");
    const delaysBox1440 = await sidebar.boundingBox();
    expect(delaysBox1440?.width).toBe(560);

    // In docked mode, clicking "View on map" leaves detail open beside the map
    const viewOnMapBtn = page.getByRole("button", { name: /^View .* on map$/i }).first();
    await viewOnMapBtn.click();
    await expect(sidebar).not.toHaveClass(/desktop-sidebar-container--collapsed/);
    await expect(sidebar).toBeVisible();

    // 2. Switch to 1024x768 viewport (below dock threshold of 1120px -> overlay mode)
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.waitForTimeout(200);

    await expect(sidebar).toHaveClass(/desktop-sidebar-container--overlay/);
    const overlayBox1024 = await sidebar.boundingBox();
    expect(overlayBox1024?.width).toBe(560);

    // In overlay mode, clicking "View on map" transiently collapses the sidebar
    // to reveal the target on the map
    await viewOnMapBtn.click();

    // Sidebar is now collapsed
    await expect(sidebar).toHaveClass(/desktop-sidebar-container--collapsed/);

    // Automatic collapse is transient and does not replace the visitor's preference.
    const durablePreference = await page.evaluate(() => {
      return window.localStorage.getItem("linewatch-desktop-sidebar-collapsed");
    });
    expect(durablePreference).not.toBe("true");

    // Focus is resolved to the stable rail toggle button
    const toggleBtn = page.getByRole("button", { name: "Expand sidebar" });
    await expect(toggleBtn).toBeFocused();

    // Reopening the sidebar via rail restores the Delays panel with the active selection
    await toggleBtn.click();
    await expect(sidebar).not.toHaveClass(/desktop-sidebar-container--collapsed/);
    await expect(page.getByRole("heading", { name: "Delays" })).toBeVisible();
    await expect(page.locator(".alert-card.is-active")).toHaveCount(1);
    await expect(page.getByRole("button", { name: /^Back to Map:/i })).toBeVisible();
    expect(await page.evaluate(() => (
      window.localStorage.getItem("linewatch-desktop-sidebar-collapsed")
    ))).toBeNull();
  });

  test("preserves destination-based width for station detail and restores on close", async ({ page, request, isMobile }) => {
    test.skip(isMobile, "Desktop sidebar layout tests apply only to desktop");
    await setStubMode(request, "seeded");

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.locator("[data-system-map=ttc] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");

    const sidebar = page.locator("#desktop-sidebar-container");
    const initialBox = await sidebar.boundingBox();
    expect(initialBox?.width).toBe(420);

    // Open station details (Union)
    const search = page.getByRole("searchbox", { name: "Station Search" });
    await search.click();
    await search.fill("Union");
    await page.getByRole("button", { name: "Union TTC station search result" }).click();
    await expect(page.locator(".station-detail-panel")).toBeVisible();

    // Station detail remains 560px detail width
    const stationBox = await sidebar.boundingBox();
    expect(stationBox?.width).toBe(560);

    // Close station details -> restores compact Status width
    const closeBtn = page.getByRole("button", { name: "Close station details" });
    await closeBtn.click();
    await expect(page.locator(".station-detail-panel")).not.toBeVisible();
    await expect(page.locator(".desktop-view-content-wrapper")).toHaveAttribute("data-nav-direction", "back");
    await expect(sidebar).toHaveCSS("width", "420px");
    const restoredBox = await sidebar.boundingBox();
    expect(restoredBox?.width).toBe(420);
  });

  test("animates collapse, expansion, destination width, and directional page navigation", async ({ page, request, isMobile }) => {
    test.skip(isMobile, "Desktop sidebar motion applies only to desktop");
    await setStubMode(request, "seeded");

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.locator("[data-system-map=ttc] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");

    const sidebar = page.locator("#desktop-sidebar-container");
    // Record width transitions as they start: a 160ms CSS transition can finish
    // before Playwright's next evaluate IPC arrives on a loaded runner.
    await sidebar.evaluate((element) => {
      const target = element as HTMLElement & { __widthTransitions?: number };
      target.__widthTransitions = 0;
      element.addEventListener("transitionrun", (event) => {
        if (event.target === element && (event as TransitionEvent).propertyName === "width") {
          target.__widthTransitions = (target.__widthTransitions ?? 0) + 1;
        }
      });
    });
    const resetWidthTransitions = () => sidebar.evaluate((element) => {
      (element as HTMLElement & { __widthTransitions?: number }).__widthTransitions = 0;
    });
    const expectWidthTransitioned = async () => {
      await expect.poll(() => sidebar.evaluate((element) =>
        (element as HTMLElement & { __widthTransitions?: number }).__widthTransitions ?? 0
      )).toBeGreaterThan(0);
    };

    const toggle = page.getByRole("button", { name: "Collapse sidebar" });
    await toggle.click();
    await expectWidthTransitioned();
    await expect(sidebar).toHaveCSS("width", "0px");
    await expect(sidebar).toHaveAttribute("inert", "");

    await resetWidthTransitions();
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expectWidthTransitioned();
    await expect(sidebar).toHaveCSS("width", "420px");
    await expect(sidebar).not.toHaveAttribute("inert", "");

    await page.locator('[data-dest="more"]').click();
    await expect(page.locator(".desktop-view-content-wrapper")).toHaveAttribute("data-nav-direction", "root");
    await page.getByRole("button", { name: "Privacy & Acknowledgements" }).click();
    const forwardView = page.locator('.desktop-view-content-wrapper[data-nav-direction="forward"]');
    await expect(forwardView).toBeVisible();
    await expect(forwardView).toHaveCSS("animation-name", "panel-container-forward");

    await page.getByRole("button", { name: "Back to Menu" }).click();
    const backView = page.locator('.desktop-view-content-wrapper[data-nav-direction="back"]');
    await expect(backView).toBeVisible();
    await expect(backView).toHaveCSS("animation-name", "panel-container-back");

    await resetWidthTransitions();
    await page.locator('[data-dest="source-status"]').click();
    await expectWidthTransitioned();
    await expect(sidebar).toHaveCSS("width", "560px");
  });

  test("preserves destination-based width across TTC and GO/UP networks", async ({ page, request, isMobile }) => {
    test.skip(isMobile, "Desktop sidebar layout tests apply only to desktop");
    await setStubMode(request, "regional-live");

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.locator("[data-system-map=ttc] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");

    const sidebar = page.locator("#desktop-sidebar-container");
    const ttcBox = await sidebar.boundingBox();
    expect(ttcBox?.width).toBe(420);

    // Switch to GO/UP. The warmed GO/UP map can be ready before the switch applies;
    // searching mid-switch would have the switch land on Status over the search.
    await sidebar.getByRole("button", { name: "GO/UP", exact: true }).click();
    await expect(page.locator("[data-system-map=regional] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");
    await waitForNetworkTransition(page, "regional");
    const goUpBox = await sidebar.boundingBox();
    expect(goUpBox?.width).toBe(420);

    // Open regional station detail (Oakville)
    const search = page.getByRole("searchbox", { name: "Station Search" });
    await search.click();
    await search.fill("Oakville");
    await page.getByRole("button", { name: "Oakville GO and UP station search result" }).click();
    await expect(page.locator(".regional-station-detail")).toBeVisible();

    // Regional station detail remains 560px detail width
    await expect(sidebar).toHaveCSS("width", "560px");
    const regionalStationBox = await sidebar.boundingBox();
    expect(regionalStationBox?.width).toBe(560);

    // Switch back to TTC
    await page.locator('[data-dest="status"]').click();
    await sidebar.getByRole("button", { name: "TTC", exact: true }).click();
    await expect(page.locator("[data-system-map=ttc] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");
    const finalTtcBox = await sidebar.boundingBox();
    expect(finalTtcBox?.width).toBe(420);
  });

  test("keeps each desktop camera stable through sidebar changes and network switches", async ({ page, request, isMobile }) => {
    test.skip(isMobile, "Desktop camera persistence applies only to desktop");
    await setStubMode(request, "regional-live");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    const sidebar = page.locator("#desktop-sidebar-container");
    const workspace = page.locator(".desktop-map-workspace");
    const ttcMap = page.locator("[data-system-map=ttc]");
    const ttcStage = page.locator("[data-system-map=ttc] .map-stage");
    await expect(ttcStage).toHaveAttribute("data-raster-map-ready", "true");
    await expect(ttcMap).toHaveAttribute("data-map-camera-moving", "false");

    const workspaceBefore = await workspace.boundingBox();
    const ttcDefaultCamera = await ttcStage.evaluate((element) => (element as HTMLElement).style.transform);
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
    await expect.poll(() => ttcStage.evaluate((element) => (
      (element as HTMLElement).style.transform
    ))).not.toBe(ttcDefaultCamera);
    await expect(ttcMap).toHaveAttribute("data-map-camera-moving", "false");
    const ttcCamera = await ttcStage.evaluate((element) => (element as HTMLElement).style.transform);

    await page.locator('[data-dest="source-status"]').click();
    await expect(sidebar).toHaveCSS("width", "560px");
    expect(await workspace.boundingBox()).toEqual(workspaceBefore);
    expect(await ttcStage.evaluate((element) => (element as HTMLElement).style.transform)).toBe(ttcCamera);

    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(sidebar).toHaveClass(/desktop-sidebar-container--collapsed/);
    expect(await ttcStage.evaluate((element) => (element as HTMLElement).style.transform)).toBe(ttcCamera);
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(sidebar).not.toHaveClass(/desktop-sidebar-container--collapsed/);
    expect(await ttcStage.evaluate((element) => (element as HTMLElement).style.transform)).toBe(ttcCamera);

    await page.locator('[data-dest="status"]').click();
    await sidebar.getByRole("button", { name: "GO/UP", exact: true }).click();
    await waitForNetworkTransition(page, "regional");
    const regionalMap = page.locator("[data-system-map=regional]");
    const regionalStage = page.locator("[data-system-map=regional] .map-stage");
    await expect(regionalStage).toHaveAttribute("data-raster-map-ready", "true");
    await expect(regionalMap).toHaveAttribute("data-map-camera-moving", "false");
    const regionalDefaultCamera = await regionalStage.evaluate((element) => (element as HTMLElement).style.transform);
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
    await expect.poll(() => regionalStage.evaluate((element) => (
      (element as HTMLElement).style.transform
    ))).not.toBe(regionalDefaultCamera);
    await expect(regionalMap).toHaveAttribute("data-map-camera-moving", "false");
    const regionalCamera = await regionalStage.evaluate((element) => (element as HTMLElement).style.transform);

    // Each network keeps the camera the rider left it at across a round trip.
    await sidebar.getByRole("button", { name: "TTC", exact: true }).click();
    await waitForNetworkTransition(page, "ttc");
    await expect(ttcStage).toHaveAttribute("data-raster-map-ready", "true");
    await expect(ttcMap).toHaveAttribute("data-map-camera-moving", "false");
    expect(await ttcStage.evaluate((element) => (element as HTMLElement).style.transform)).toBe(ttcCamera);

    await sidebar.getByRole("button", { name: "GO/UP", exact: true }).click();
    await waitForNetworkTransition(page, "regional");
    await expect(regionalStage).toHaveAttribute("data-raster-map-ready", "true");
    await expect(regionalMap).toHaveAttribute("data-map-camera-moving", "false");
    expect(await regionalStage.evaluate((element) => (element as HTMLElement).style.transform)).toBe(regionalCamera);
  });

  test("starts expanded on every desktop visit and ignores retired saved collapse state", async ({ page, request, isMobile }) => {
    test.skip(isMobile, "Desktop sidebar startup applies only to desktop");
    await setStubMode(request, "seeded");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => {
      window.localStorage.setItem("linewatch-desktop-sidebar-collapsed", "true");
    });
    await page.goto("/");

    const sidebar = page.locator("#desktop-sidebar-container");
    await expect(sidebar).not.toHaveClass(/desktop-sidebar-container--collapsed/);
    await expect.poll(() => page.evaluate(() => (
      window.localStorage.getItem("linewatch-desktop-sidebar-collapsed")
    ))).toBeNull();
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(sidebar).toHaveClass(/desktop-sidebar-container--collapsed/);

    await page.reload();
    await expect(sidebar).not.toHaveClass(/desktop-sidebar-container--collapsed/);
  });
});


test("compact views fit docking boundaries and preserve mobile layout", async ({ page, request }) => {
  await installDismissedTransientUi(page);
  await setStubMode(request, "seeded");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const sidebar = page.locator("#desktop-sidebar-container");
  for (const dest of ["more", "status"]) {
    await page.locator(`[data-dest="${dest}"]`).click();
    await expect(sidebar).toHaveCSS("width", dest === "more" ? "380px" : "420px");
  }
  await page.locator('[data-dest="source-status"]').click();
  await expect(sidebar).toHaveCSS("width", "560px");
  await page.locator('[data-dest="status"]').click();
  await expect(sidebar).toHaveCSS("width", "420px");
  for (const width of [979, 980, 767, 768, 360]) {
    await page.setViewportSize({ width, height: 900 });
    if (width >= 768) {
      await expect(sidebar).toHaveCSS("width", "420px");
      await expect(sidebar).toHaveClass(width >= 980 ? /--docked/ : /--overlay/);
    } else {
      await expect(sidebar).not.toBeVisible();
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test("desktop rail exposes network-specific impact shortcuts above the data divider", async ({ page, request, isMobile }) => {
  test.skip(isMobile, "Desktop navigation rail applies only to desktop");
  await installDismissedTransientUi(page);
  await setStubMode(request, "regional-live");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const shortcuts = page.locator(".desktop-rail-alert-shortcuts .desktop-rail-alert-shortcut");
  await expect(shortcuts).toHaveCount(4);
  await expect.poll(() => shortcuts.evaluateAll((elements) => elements.map((element) => element.getAttribute("data-alert-kind")))).toEqual([
    "alerts",
    "delays",
    "reduced-speed-zones",
    "closures",
  ]);
  await expect(page.locator('[data-dest="alerts"]')).toContainText("Suspensions");
  await expect(page.locator('[data-dest="reduced-speed-zones"]')).toContainText("ReducedSpeedZones");

  const shortcutBottom = await page.locator(".desktop-rail-alert-shortcuts").evaluate((element) => element.getBoundingClientRect().bottom);
  const dividerTop = await page.locator(".desktop-rail-divider").last().evaluate((element) => element.getBoundingClientRect().top);
  expect(shortcutBottom).toBeLessThanOrEqual(dividerTop);

  await page.locator('[data-dest="delays"]').click();
  await expect(page.getByRole("heading", { name: "Delays" })).toBeVisible();
  await expect(page.locator('[data-dest="delays"]')).toHaveAttribute("data-active", "true");

  await page.locator('[data-dest="status"]').click();
  await page.locator("#desktop-sidebar-container").getByRole("button", { name: "GO/UP", exact: true }).click();
  await expect(page.locator("[data-system-map=regional] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");
  await expect.poll(() => shortcuts.evaluateAll((elements) => elements.map((element) => element.getAttribute("data-alert-kind")))).toEqual([
    "alerts",
    "delays",
    "trip-changes",
    "closures",
  ]);

  await page.setViewportSize({ width: 1024, height: 600 });
  const railItems = page.locator(".desktop-rail-items");
  await expect.poll(() => railItems.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  await page.locator('[data-dest="trip-changes"]').click();
  await expect(page.locator('[data-dest="trip-changes"]')).toHaveAttribute("data-active", "true");
  await expect(page.getByRole("heading", { name: "Trip Changes" })).toBeVisible();
});

test("keeps desktop map mounted and interactive beside open panels and renders station details in the sidebar", async ({ page, request, isMobile }) => {
  test.skip(isMobile, "Desktop shell behavior applies only to desktop");
  await installDismissedTransientUi(page);
  await setStubMode(request, "seeded");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  await expect(page.locator("[data-system-map=ttc] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");

  // Stamp the live map surface and TTC map node so any React remount clears the sentinel.
  await page.evaluate(() => {
    const surface = document.querySelector("main.network-map-transition-surface") as (HTMLElement & { __mapSentinel?: string }) | null;
    const ttcMap = document.querySelector("[data-system-map=ttc]") as (HTMLElement & { __mapSentinel?: string }) | null;
    if (surface) surface.__mapSentinel = "initial-surface";
    if (ttcMap) ttcMap.__mapSentinel = "initial-ttc-map";
  });

  const sidebar = page.locator("#desktop-sidebar-container");
  const search = page.getByRole("searchbox", { name: "Station Search" });
  await search.click();
  await expect(page.locator("#station-search-panel")).toBeVisible();
  await search.fill("Stub");
  await page.getByRole("button", { name: "Back to Status", exact: true }).click();
  await expect(page.locator("#station-search-panel")).not.toBeVisible();

  await page.locator('[data-dest="more"]').click();
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(sidebar).toHaveClass(/desktop-sidebar-container--collapsed/);
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(sidebar).not.toHaveClass(/desktop-sidebar-container--collapsed/);

  // Map stays interactive beside an open non-status panel and renders TTC station details inside the sidebar.
  await page.locator('[data-dest="delays"]').click();
  await expect(page.getByRole("heading", { name: "Delays" })).toBeVisible();
  await page.getByRole("button", { name: "Stub Station station details" }).dispatchEvent("click");
  await expect(sidebar.getByRole("complementary", { name: "Stub Station station details" })).toBeVisible();
  await sidebar.getByRole("button", { name: "Close station details" }).click();
  await expect(sidebar.getByRole("complementary", { name: "Stub Station station details" })).toHaveCount(0);

  const sentinelsAfterTtcFlow = await page.evaluate(() => ({
    surface: (document.querySelector("main.network-map-transition-surface") as (HTMLElement & { __mapSentinel?: string }) | null)?.__mapSentinel,
    ttcMap: (document.querySelector("[data-system-map=ttc]") as (HTMLElement & { __mapSentinel?: string }) | null)?.__mapSentinel,
  }));
  expect(sentinelsAfterTtcFlow).toEqual({
    surface: "initial-surface",
    ttcMap: "initial-ttc-map",
  });

  // Desktop NetworkMap exposes its own network switcher; switching to GO/UP renders regional station details inside the sidebar.
  const mapNetworkSwitcher = page.getByRole("group", { name: "Map network switcher" });
  await expect(mapNetworkSwitcher).toBeVisible();
  await mapNetworkSwitcher.getByRole("button", { name: "GO/UP", exact: true }).click();
  await waitForNetworkTransition(page, "regional");
  await expect(page.locator("[data-system-map=regional] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");

  await page.locator('.station-hit-target[data-station-id="weston"]').dispatchEvent("click");
  await expect(sidebar.getByRole("complementary", { name: "Weston regional station details" })).toBeVisible();

  const surfaceAfterRegional = await page.evaluate(() =>
    (document.querySelector("main.network-map-transition-surface") as (HTMLElement & { __mapSentinel?: string }) | null)?.__mapSentinel,
  );
  expect(surfaceAfterRegional).toBe("initial-surface");
});

test.describe("seamless network mode sidebar readiness", () => {
  test.use({ serviceWorkers: "block" });

  test("renders complete sidebar contents on the first frame across TTC and GO/UP switches without loading flashes or layout shifts", async ({ page, request, isMobile }) => {
    test.skip(isMobile, "Desktop sidebar readiness applies only to desktop");
    await installDismissedTransientUi(page);
    await setStubMode(request, "regional-live");
    await page.setViewportSize({ width: 1440, height: 900 });

    // Populate TTC surface notices and accessibility outages too (the default stub
    // leaves TTC notices empty), so both TTC and GO/UP have full preview cards and
    // non-zero badges to verify zero layout shift in both directions.
    await page.route((url) => url.pathname === "/api/surface-notices" && url.searchParams.get("network") !== "regional", async (route) => {
      await route.fulfill({
        json: {
          generatedAt: "2026-08-14T15:55:00Z",
          fresh: true,
          source: "TTC Live Alerts + GTFS-RT",
          categories: [{ category: "detour", label: "Detours", count: 4 }],
          notices: [
            {
              id: "ttc-notice-504",
              category: "detour",
              routeType: "Streetcar",
              routeIds: ["504"],
              title: "504 King detour via Queen St",
              description: "Detouring around track work.",
              location: "King St W at Spadina Ave",
              stopIds: [],
              stops: [],
              direction: "Both Ways",
              cause: "Construction",
              startAt: null,
              endAt: null,
              updatedAt: "2026-08-14T15:50:00Z",
              url: null,
              source: "TTC Live Alerts + GTFS-RT",
            },
            {
              id: "ttc-notice-29",
              category: "detour",
              routeType: "Bus",
              routeIds: ["29"],
              title: "29 Dufferin detour",
              description: "Use temporary stops.",
              location: "Dufferin St at Bloor St W",
              stopIds: [],
              stops: [],
              direction: "Both Ways",
              cause: "Construction",
              startAt: null,
              endAt: null,
              updatedAt: "2026-08-14T15:51:00Z",
              url: null,
              source: "TTC Live Alerts + GTFS-RT",
            },
          ],
        },
      });
    });

    await page.route((url) => url.pathname === "/api/accessibility-outages" && url.searchParams.get("network") !== "regional", async (route) => {
      await route.fulfill({
        json: {
          generatedAt: "2026-08-14T15:55:00Z",
          fresh: true,
          source: "TTC Live Alerts",
          assetTypes: [{ assetType: "elevator", label: "Elevator outages", count: 3, lines: [] }],
          groups: [],
        },
      });
    });

    // Simulate realistic prod API latency on GO/UP endpoints so any early switch
    // before sidebar feeds arrive would visibly flash "Loading notices..." or 0 counts.
    await page.route((url) => (
      (url.pathname === "/api/dashboard" && url.searchParams.get("network") === "regional")
      || (url.pathname === "/api/surface-notices" && url.searchParams.get("network") === "regional")
      || (url.pathname === "/api/accessibility-outages" && url.searchParams.get("network") === "regional")
      || url.pathname === "/api/regional/trip-changes"
    ), async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 120));
      await route.continue();
    });

    await page.goto("/");
    await expect(page.locator("[data-system-map=ttc] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");
    // Wait until initial TTC sidebar notices have rendered.
    const sidebar = page.locator("#desktop-sidebar-container");
    await expect(sidebar.locator(".desktop-status-surface-list .current-service-notice").first()).toBeVisible();

    const startSwitchProbe = (expectedNetwork: "ttc" | "regional") => page.evaluate((target) => {
      const shell = document.querySelector<HTMLElement>(".linewatch-shell")!;
      const sidebarEl = document.getElementById("desktop-sidebar-container")!;
      const capture = () => {
        const overview = sidebarEl.querySelector<HTMLElement>(".desktop-status-overview");
        if (!overview) return null;
        const categories = overview.querySelector<HTMLElement>(".desktop-status-categories-section");
        const badgeText = overview.querySelector<HTMLElement>(".desktop-status-header-row .mobile-service-sheet-recessed-badge")?.textContent?.trim() ?? "";
        const emptyText = overview.querySelector<HTMLElement>(".desktop-status-surface-list .current-service-empty")?.textContent?.trim() ?? "";
        const noticeCount = overview.querySelectorAll(".desktop-status-surface-list .current-service-notice").length;
        const accessBadge = overview.querySelector<HTMLElement>(".desktop-status-info-badge--accessibility")?.textContent?.trim() ?? "";
        const surfaceBadge = overview.querySelector<HTMLElement>(".desktop-status-info-badge--surface")?.textContent?.trim() ?? "";
        const tripCount = overview.querySelector<HTMLElement>(".trip-changes .mobile-status-peek-count-circle-value")?.textContent?.trim() ?? null;
        const emptySpines = Array.from(overview.querySelectorAll<SVGPathElement>('[data-has-spine="true"] > svg[data-advisory-spine] > path'))
          .filter((path) => !(path.getAttribute("d") ?? "").trim()).length;
        return {
          network: shell.dataset.network,
          badgeText,
          emptyText,
          noticeCount,
          accessBadge,
          surfaceBadge,
          tripCount,
          emptySpines,
          categoriesTop: categories ? Math.round(categories.getBoundingClientRect().top) : null,
        };
      };
      const samples: Array<NonNullable<ReturnType<typeof capture>>> = [];
      const record = () => {
        if (shell.dataset.network !== target) return;
        const snap = capture();
        if (snap) samples.push(snap);
      };
      const observer = new MutationObserver(record);
      observer.observe(shell, { attributes: true, attributeFilter: ["data-network"] });
      observer.observe(sidebarEl, { childList: true, subtree: true, characterData: true, attributes: true });
      const w = window as unknown as { __sidebarSwitchProbe?: { stop: () => typeof samples } };
      w.__sidebarSwitchProbe = {
        stop: () => {
          record();
          observer.disconnect();
          return samples;
        },
      };
    }, expectedNetwork);

    const stopSwitchProbe = () => page.evaluate(() => {
      const w = window as unknown as {
        __sidebarSwitchProbe?: {
          stop: () => Array<{
            network: string | undefined;
            badgeText: string;
            emptyText: string;
            noticeCount: number;
            accessBadge: string;
            surfaceBadge: string;
            tripCount: string | null;
            emptySpines: number;
            categoriesTop: number | null;
          }>;
        };
      };
      return w.__sidebarSwitchProbe?.stop() ?? [];
    });

    // 1. Switch TTC -> GO/UP from Status.
    await startSwitchProbe("regional");
    await sidebar.getByRole("button", { name: "GO/UP", exact: true }).click();
    await waitForNetworkTransition(page, "regional");
    await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 450)));
    const toRegional = await stopSwitchProbe();
    expect(toRegional.length).toBeGreaterThan(0);
    const regionalFinal = toRegional[toRegional.length - 1];
    expect(regionalFinal.noticeCount).toBeGreaterThan(0);
    expect(Number(regionalFinal.accessBadge)).toBeGreaterThan(0);
    expect(Number(regionalFinal.surfaceBadge)).toBeGreaterThan(0);
    expect(Number(regionalFinal.tripCount)).toBeGreaterThan(0);
    // Every single frame after data-network became "regional" must already match the settled state.
    for (const frame of toRegional) {
      expect(frame.badgeText).toBe("LIVE");
      expect(frame.emptyText).not.toContain("Loading notices");
      expect(frame.noticeCount).toBe(regionalFinal.noticeCount);
      expect(frame.accessBadge).toBe(regionalFinal.accessBadge);
      expect(frame.surfaceBadge).toBe(regionalFinal.surfaceBadge);
      expect(frame.tripCount).toBe(regionalFinal.tripCount);
      expect(frame.emptySpines).toBe(0);
      expect(frame.categoriesTop).toBe(regionalFinal.categoriesTop);
    }

    // 2. Return switch GO/UP -> TTC from Status (must reuse cached TTC feeds with zero shift).
    await startSwitchProbe("ttc");
    await sidebar.getByRole("button", { name: "TTC", exact: true }).click();
    await waitForNetworkTransition(page, "ttc");
    await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 450)));
    const toTtc = await stopSwitchProbe();
    expect(toTtc.length).toBeGreaterThan(0);
    const ttcFinal = toTtc[toTtc.length - 1];
    expect(ttcFinal.noticeCount).toBeGreaterThan(0);
    expect(Number(ttcFinal.accessBadge)).toBeGreaterThan(0);
    expect(Number(ttcFinal.surfaceBadge)).toBeGreaterThan(0);
    for (const frame of toTtc) {
      expect(frame.badgeText).toBe("LIVE");
      expect(frame.emptyText).not.toContain("Loading notices");
      expect(frame.noticeCount).toBe(ttcFinal.noticeCount);
      expect(frame.accessBadge).toBe(ttcFinal.accessBadge);
      expect(frame.surfaceBadge).toBe(ttcFinal.surfaceBadge);
      expect(frame.emptySpines).toBe(0);
      expect(frame.categoriesTop).toBe(ttcFinal.categoriesTop);
    }

    // 3. Switch from a non-Status panel (Delays -> GO/UP Status): DesktopStatusOverview mounts
    // fresh and must already have live clock + ready feeds on frame 1 (no "Loading notices...").
    await page.locator('[data-dest="delays"]').click();
    await expect(page.getByRole("heading", { name: "Delays", exact: true })).toBeVisible();
    await startSwitchProbe("regional");
    await page.getByRole("group", { name: "Map network switcher" }).getByRole("button", { name: "GO/UP", exact: true }).click();
    await waitForNetworkTransition(page, "regional");
    await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 450)));
    const fromDelaysToRegional = await stopSwitchProbe();
    expect(fromDelaysToRegional.length).toBeGreaterThan(0);
    const fromDelaysFinal = fromDelaysToRegional[fromDelaysToRegional.length - 1];
    expect(fromDelaysFinal.noticeCount).toBeGreaterThan(0);
    for (const frame of fromDelaysToRegional) {
      expect(frame.badgeText).toBe("LIVE");
      expect(frame.emptyText).not.toContain("Loading notices");
      expect(frame.noticeCount).toBe(fromDelaysFinal.noticeCount);
      expect(frame.accessBadge).toBe(fromDelaysFinal.accessBadge);
      expect(frame.surfaceBadge).toBe(fromDelaysFinal.surfaceBadge);
      expect(frame.tripCount).toBe(fromDelaysFinal.tripCount);
      expect(frame.emptySpines).toBe(0);
    }
  });

  const isRegionalFeed = (url: URL) => url.pathname === "/api/regional/trip-changes"
    || (["/api/surface-notices", "/api/accessibility-outages"].includes(url.pathname) && url.searchParams.get("network") === "regional");

  test("retries GO/UP feeds on the switch after their preload failed", async ({ page, request, isMobile }) => {
    test.skip(isMobile, "Desktop sidebar readiness applies only to desktop");
    await installDismissedTransientUi(page);
    await setStubMode(request, "regional-live");
    await page.setViewportSize({ width: 1440, height: 900 });
    let failing = true;
    let failures = 0;
    await page.route(isRegionalFeed, async (route) => {
      if (!failing) return route.continue();
      await route.fulfill({ status: 503, json: {} });
      failures++;
    });
    await page.goto("/");
    await expect.poll(() => failures).toBeGreaterThanOrEqual(3);
    failing = false;

    const sidebar = page.locator("#desktop-sidebar-container");
    await sidebar.getByRole("button", { name: "GO/UP", exact: true }).click();
    await waitForNetworkTransition(page, "regional");
    await expect(sidebar.locator(".desktop-status-surface-list .current-service-notice").first()).toBeVisible();
    await expect(sidebar.locator(".desktop-status-info-badge--accessibility")).not.toHaveText("0");
  });

  test("never shows expired GO/UP feeds while their replacement is slow", async ({ page, request, isMobile }) => {
    test.skip(isMobile, "Desktop sidebar readiness applies only to desktop");
    await installDismissedTransientUi(page);
    await setStubMode(request, "regional-live");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => {
      const realNow = Date.now.bind(Date);
      const w = window as unknown as { __clockSkew: number };
      w.__clockSkew = 0;
      Date.now = () => realNow() + w.__clockSkew;
    });
    let release = () => {};
    let held: Promise<void> | null = null;
    await page.route(isRegionalFeed, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto("/");
    const sidebar = page.locator("#desktop-sidebar-container");
    const notices = sidebar.locator(".desktop-status-surface-list .current-service-notice");
    const switchTo = async (name: "GO/UP" | "TTC") => {
      await sidebar.getByRole("button", { name, exact: true }).click();
      await waitForNetworkTransition(page, name === "TTC" ? "ttc" : "regional");
    };
    await switchTo("GO/UP");
    await expect(notices.first()).toBeVisible();
    await switchTo("TTC");

    held = new Promise((resolve) => { release = resolve; });
    await page.evaluate(() => { (window as unknown as { __clockSkew: number }).__clockSkew = 2 * 60 * 60 * 1000; });
    await switchTo("GO/UP");
    await expect(notices).toHaveCount(0);
    await expect(sidebar.locator(".desktop-status-surface-list")).toContainText("Loading notices");
    release();
    await expect(notices.first()).toBeVisible();
  });

  test("crossfades desktop sidebar body in lockstep with the system map while keeping the switcher opaque", async ({ page, request, isMobile }) => {
    test.skip(isMobile, "Desktop sidebar crossfade applies only to desktop");
    await installDismissedTransientUi(page);
    await setStubMode(request, "regional-live");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => {
      localStorage.setItem("linewatch-map-view-v1", "diagram");
      type FadeEvent = { target: string; duration: number; from: unknown; to: unknown; started: number };
      const w = window as unknown as {
        __sidebarCoherenceProbe?: FadeEvent[];
        __wrapperCssAnimations?: string[];
      };
      w.__sidebarCoherenceProbe = [];
      w.__wrapperCssAnimations = [];
      document.addEventListener("animationstart", (event) => {
        if (event.target instanceof HTMLElement && event.target.classList.contains("desktop-view-content-wrapper")) {
          w.__wrapperCssAnimations!.push(event.animationName);
        }
      }, true);
      const originalAnimate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        if (Array.isArray(keyframes) && keyframes.some((frame) => frame.opacity !== undefined)) {
          let target: string | null = null;
          if (this.classList.contains("map-stage")) target = "map";
          else if (this.classList.contains("desktop-status-body")) target = "sidebar-body";
          else if (this.classList.contains("desktop-status-network-switcher") || this.classList.contains("desktop-sidebar-header")) {
            target = "forbidden-chrome";
          }
          if (target) {
            w.__sidebarCoherenceProbe!.push({
              target,
              duration: typeof options === "number" ? options : Number(options?.duration),
              from: keyframes[0]?.opacity,
              to: keyframes[keyframes.length - 1]?.opacity,
              started: performance.now(),
            });
          }
        }
        return originalAnimate.call(this, keyframes, options);
      };
    });

    await page.goto("/");
    await expect(page.locator("[data-system-map=ttc] .map-stage")).toHaveAttribute("data-raster-map-ready", "true");
    const sidebar = page.locator("#desktop-sidebar-container");

    // Switch TTC -> GO/UP -> TTC and verify map and sidebar body fade in lockstep.
    for (const target of ["regional", "ttc"] as const) {
      await page.evaluate(() => {
        const w = window as unknown as { __sidebarCoherenceProbe?: unknown[]; __wrapperCssAnimations?: string[] };
        w.__sidebarCoherenceProbe = [];
        w.__wrapperCssAnimations = [];
      });
      await sidebar.getByRole("button", { name: target === "regional" ? "GO/UP" : "TTC", exact: true }).click();
      await waitForNetworkTransition(page, target);
      // Confirm no trailing panel-container-root plop animation starts after the fade finishes.
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

      const { events, wrapperCssAnimations } = await page.evaluate(() => {
        const w = window as unknown as {
          __sidebarCoherenceProbe?: Array<{ target: string; duration: number; from: number; to: number; started: number }>;
          __wrapperCssAnimations?: string[];
        };
        return {
          events: w.__sidebarCoherenceProbe ?? [],
          wrapperCssAnimations: w.__wrapperCssAnimations ?? [],
        };
      });
      expect(wrapperCssAnimations).toEqual([]);
      expect(events.filter((event) => event.target === "forbidden-chrome")).toEqual([]);
      const mapFades = events.filter((event) => event.target === "map");
      const sidebarFades = events.filter((event) => event.target === "sidebar-body");
      expect(mapFades.map((event) => [event.from, event.to, event.duration])).toEqual([
        [1, 0, 100],
        [0, 1, 150],
      ]);
      expect(sidebarFades.map((event) => [event.from, event.to, event.duration])).toEqual([
        [1, 0, 100],
        [0, 1, 150],
      ]);
      // Outgoing and incoming fades start together on the same tick.
      expect(Math.abs(sidebarFades[0].started - mapFades[0].started)).toBeLessThan(20);
      expect(Math.abs(sidebarFades[1].started - mapFades[1].started)).toBeLessThan(20);

      // Resting state: sidebar body and switcher are at opacity 1 with no running animations.
      const resting = await sidebar.evaluate((el) => {
        const body = el.querySelector<HTMLElement>(".desktop-status-body")!;
        const switcher = el.querySelector<HTMLElement>(".desktop-status-network-switcher")!;
        return {
          bodyOpacity: getComputedStyle(body).opacity,
          switcherOpacity: getComputedStyle(switcher).opacity,
          bodyAnimations: body.getAnimations().length,
        };
      });
      expect(resting).toEqual({ bodyOpacity: "1", switcherOpacity: "1", bodyAnimations: 0 });
    }

    // Switching from another panel (Delays -> GO/UP Status) mounts Status without
    // replaying panel-container-root or panel-container-forward.
    await page.locator('[data-dest="delays"]').click();
    await expect(page.getByRole("heading", { name: "Delays", exact: true })).toBeVisible();
    // Delays plays its own entrance; let it be recorded before clearing the log for the switch.
    await expect.poll(() => page.evaluate(() => (
      (window as unknown as { __wrapperCssAnimations?: string[] }).__wrapperCssAnimations ?? []
    ))).toContain("panel-container-root");
    await page.evaluate(() => {
      const w = window as unknown as { __sidebarCoherenceProbe?: unknown[]; __wrapperCssAnimations?: string[] };
      w.__sidebarCoherenceProbe = [];
      w.__wrapperCssAnimations = [];
    });
    await page.getByRole("group", { name: "Map network switcher" }).getByRole("button", { name: "GO/UP", exact: true }).click();
    await waitForNetworkTransition(page, "regional");
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const fromPanelAnimations = await page.evaluate(() => (
      (window as unknown as { __wrapperCssAnimations?: string[] }).__wrapperCssAnimations ?? []
    ));
    expect(fromPanelAnimations).toEqual([]);

    // Reduced motion swaps cleanly with zero sidebar fade animations.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate(() => {
      (window as unknown as { __sidebarCoherenceProbe?: unknown[] }).__sidebarCoherenceProbe = [];
    });
    await sidebar.getByRole("button", { name: "TTC", exact: true }).click();
    await waitForNetworkTransition(page, "ttc");
    const reducedEvents = await page.evaluate(() => (
      (window as unknown as { __sidebarCoherenceProbe?: unknown[] }).__sidebarCoherenceProbe ?? []
    ));
    expect(reducedEvents).toEqual([]);
  });
});
