#!/usr/bin/env node
// Look at the running app in a headless browser: screenshots, sizes and one-off checks.
// Use this instead of writing a new Playwright launcher; it waits for the map rather than sleeping.
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const HELP = `Look at the running app (npm --prefix frontend run dev) in a headless browser.

node frontend/scripts/probe.mjs --out DIR [options]

  --out DIR          Where screenshots go. Required.
  --network LIST     ttc, regional (default ttc)
  --view LIST        diagram, geographic (default diagram)
  --theme LIST       light, dark (default dark)
  --size LIST        WIDTHxHEIGHT; under 768 wide is a touch phone (default 1440x900)
  --click SELECTOR   Click this before the screenshot. Repeat for several, in order.
  --wait SELECTOR    Then wait until this is visible.
  --shot SELECTOR    Capture this element instead of the page.
  --measure SELECTOR Print the box of every match. Repeatable.
  --path PATH        Page to open (default /).
  --origin URL       Default http://localhost:3000. Not 127.0.0.1: next dev never hydrates there.
  --timeout MS       For each wait (default 8000). The first page load gets 30000, for a cold compile.

Every combination of the lists is one view; up to four run at once.

For anything more, import it from a script kept outside the repository:

  import { probe } from "${pathToFileURL(import.meta.filename).href}";
  await probe({ views: [{ network: "ttc", width: 360, height: 780 }], out: "/some/dir" },
    async ({ page, view, settle, shoot }) => {
      await page.getByRole("button", { name: "Status" }).click();
      await settle();
      await shoot("status");
      return page.locator(".mobile-service-sheet").boundingBox();
    });

Requests that would change data are refused and the account is signed out, so the local dev account
stays as its owner left it. Pass account: { user, commutes, stations } for a stubbed sign-in.`;

/** Set by the app once a map's drawing and its data are in place. */
export function readySelector({ network, view }) {
  return view === "geographic"
    ? '.geographic-network-map[data-status="ready"]'
    : `.network-diagram-layer[data-network-map-layer="${network}"][data-map-ready="true"] .map-stage[data-raster-map-ready="true"]`;
}

/** The stubbed answer for an API request, "refuse" for one that must not reach the backend, or null to let it through. */
export function apiAnswer(method, pathname, account) {
  if (method === "GET") {
    if (pathname === "/api/auth/me") return { authenticated: Boolean(account), user: account?.user ?? null };
    if (pathname === "/api/account/commutes") return { commutes: account?.commutes ?? [] };
    if (pathname === "/api/account/stations") return { stations: account?.stations ?? [] };
    if (!pathname.startsWith("/api/account")) return null;
  }
  return "refuse";
}

export function viewName({ network, view, theme, width, height }) {
  return [network, view, theme, `${width}x${height}`].join("-");
}

const list = (value) => value.split(",").map((part) => part.trim()).filter(Boolean);

export function viewsFrom({ network = "ttc", view = "diagram", theme = "dark", size = "1440x900" }) {
  const allowed = (name, values, options) => {
    for (const value of values) if (!options.includes(value)) throw new Error(`--${name} must be ${options.join(" or ")}, not "${value}"`);
    return values;
  };
  const sizes = list(size).map((spec) => {
    const match = /^(\d+)x(\d+)$/.exec(spec);
    if (!match) throw new Error(`--size must look like 1440x900, not "${spec}"`);
    return { width: Number(match[1]), height: Number(match[2]) };
  });
  return allowed("network", list(network), ["ttc", "regional"]).flatMap((n) =>
    allowed("view", list(view), ["diagram", "geographic"]).flatMap((v) =>
      allowed("theme", list(theme), ["light", "dark"]).flatMap((t) =>
        sizes.map((s) => ({ network: n, view: v, theme: t, ...s })))));
}

/** Resolves once no transition or finite animation is running. Endless ones (the selection's breathe) are ignored. */
function settlePage(page, timeout) {
  return page.waitForFunction(() => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      resolve(document.getAnimations().every((animation) =>
        animation.playState !== "running" || animation.effect?.getComputedTiming().endTime === Infinity));
    }));
  }), undefined, { timeout });
}

async function openView(browser, view, { origin, urlPath, timeout, account, releaseVersion }) {
  const phone = view.width < 768;
  const context = await browser.newContext({
    viewport: { width: view.width, height: view.height },
    isMobile: phone,
    hasTouch: phone,
    colorScheme: view.theme,
    // A service worker answers some API reads itself, past the routes below.
    serviceWorkers: "block",
  });
  await context.addCookies([{
    name: "linewatch-visual-preferences-v1",
    value: encodeURIComponent(JSON.stringify({ theme: view.theme, defaultNetwork: view.network })),
    url: origin,
  }]);
  await context.addInitScript((entries) => {
    for (const [key, value] of entries) localStorage.setItem(key, value);
  }, [
    ["linewatch-welcome-seen-v1", "true"],
    ["linewatch-unofficial-notice-ack-v1", "true"],
    ["linewatch-pwa-install-dismissed-at-v1", String(Date.now())],
    ["linewatch-seen-release-notes-version", releaseVersion],
    ["linewatch-default-network-v1", view.network],
    ["linewatch-map-view-v1", view.view],
    ["linewatch-theme-v1", view.theme],
  ]);
  await context.route((url) => url.pathname.startsWith("/api/"), (route) => {
    const request = route.request();
    const answer = apiAnswer(request.method(), new URL(request.url()).pathname, account);
    if (answer === null) return route.continue();
    return answer === "refuse" ? route.abort() : route.fulfill({ json: answer });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);
  // Not "networkidle": the app keeps polling, so that waits seconds longer than the map takes.
  await page.goto(new URL(urlPath, origin).href, { waitUntil: "domcontentloaded", timeout: 30_000 });
  return { context, page };
}

/**
 * Opens each view, waits for its map, and runs `visit`. Returns one { view, value | error, ms } per view.
 * Set `ready` to a selector for a page without a map, or false to skip the wait.
 */
export async function probe({
  views, out, origin = "http://localhost:3000", path: urlPath = "/", timeout = 8000, ready, account, parallel = 4,
}, visit) {
  const { chromium } = await import("@playwright/test");
  const release = await fetch(new URL("/version.json", origin)).catch((error) => {
    throw new Error(`Nothing answers at ${origin} (${error.cause?.code ?? error.message}). Is the dev server running?`);
  });
  const releaseVersion = (await release.json().catch(() => null))?.releaseNote?.version ?? "";
  if (out) await mkdir(out, { recursive: true });
  const browser = await chromium.launch();
  const results = [];
  const queue = views.entries();
  const work = async () => {
    for (const [index, view] of queue) {
      const started = performance.now();
      const result = results[index] = { view: viewName(view) };
      let opened;
      const shoot = async (name = "", target = opened.page) => {
        if (!out) throw new Error("Pass out: DIR to take screenshots");
        const file = path.join(out, `${[viewName(view), name].filter(Boolean).join("-")}.png`);
        await target.screenshot({ path: file });
        return file;
      };
      try {
        opened = await openView(browser, view, { origin, urlPath, timeout, account, releaseVersion });
        const { page } = opened;
        const settle = () => settlePage(page, timeout);
        if (ready !== false) {
          await page.locator(ready ?? readySelector(view)).first().waitFor({ state: "attached" });
          await settle();
        }
        result.value = await visit({ page, view, settle, shoot });
      } catch (error) {
        result.error = error.message;
        if (opened && out) result.failureShot = await shoot("FAILED").catch(() => undefined);
      } finally {
        await opened?.context.close();
        result.ms = Math.round(performance.now() - started);
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(parallel, views.length) }, work));
  } finally {
    await browser.close();
  }
  return results;
}

async function main() {
  const text = { type: "string" };
  const { values } = parseArgs({
    options: {
      help: { type: "boolean" }, out: text, network: text, view: text, theme: text, size: text, wait: text, shot: text,
      path: text, origin: text, timeout: text,
      click: { ...text, multiple: true, default: [] }, measure: { ...text, multiple: true, default: [] },
    },
  });
  if (values.help || !values.out) {
    console.log(HELP);
    process.exitCode = values.help ? 0 : 2;
    return;
  }
  const results = await probe({
    views: viewsFrom(values), out: path.resolve(values.out), origin: values.origin, path: values.path,
    timeout: values.timeout ? Number(values.timeout) : undefined,
  }, async ({ page, settle, shoot }) => {
    for (const selector of values.click) await page.locator(selector).first().click();
    if (values.wait) await page.locator(values.wait).first().waitFor();
    await settle();
    const boxes = {};
    for (const selector of values.measure) {
      boxes[selector] = await page.locator(selector).evaluateAll((elements) => elements.map((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
      }));
    }
    const file = await shoot("", values.shot ? page.locator(values.shot).first() : page);
    return values.measure.length ? { file, boxes } : { file };
  });
  for (const result of results) console.log(JSON.stringify(result));
  if (results.some((result) => result.error)) process.exitCode = 1;
}

if (import.meta.main) await main();
