import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";

import manifest from "../src/app/manifest.ts";
import { readShellSource } from "./helpers/shell-source.mjs";

const layoutSource = readFileSync(new URL("../src/app/layout.tsx", import.meta.url), "utf8");
const nextConfigSource = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");
const registrationSource = readFileSync(
  new URL("../src/components/PwaServiceWorkerRegistration.tsx", import.meta.url),
  "utf8",
);
const serviceWorkerSource = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
const subscriptionCheckSource = readFileSync(new URL("../public/push-subscription-check.js", import.meta.url), "utf8");
const offlinePageSource = readFileSync(new URL("../public/offline.html", import.meta.url), "utf8");
const appUpdateBannerUrl = new URL("../src/components/AppUpdateBanner.tsx", import.meta.url);
const appUpdatePageUrl = new URL("../public/app-update.html", import.meta.url);
const localAppResetUrl = new URL("../src/app/local-app-reset.ts", import.meta.url);
const versionRouteUrl = new URL("../src/app/version.json/route.ts", import.meta.url);
const devResetPageUrl = new URL("../public/dev-reset.html", import.meta.url);
const prodBuildPushSource = readFileSync(new URL("../../scripts/prod-build-push.sh", import.meta.url), "utf8");

const iconSpecs = [
  {
    path: "../public/assets/linewatch/pwa/app-icon-192.png",
    expectedWidth: 192,
    expectedHeight: 192,
  },
  {
    path: "../public/assets/linewatch/pwa/app-icon-512.png",
    expectedWidth: 512,
    expectedHeight: 512,
  },
  {
    path: "../public/assets/linewatch/pwa/apple-touch-icon.png",
    expectedWidth: 180,
    expectedHeight: 180,
  },
  {
    path: "../public/assets/linewatch/pwa/maskable-app-icon-512.png",
    expectedWidth: 512,
    expectedHeight: 512,
  },
  {
    path: "../public/assets/linewatch/pwa/offline-icon-512.png",
    expectedWidth: 512,
    expectedHeight: 512,
  },
  {
    path: "../public/assets/linewatch/pwa/notification-badge-96.png",
    expectedWidth: 96,
    expectedHeight: 96,
  },
];

function withEnvValue(key, value, callback) {
  const previous = process.env[key];

  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }

  try {
    return callback();
  } finally {
    if (previous === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = previous;
    }
  }
}

function readPngDimensions(url) {
  const buffer = readFileSync(url);
  const pngSignature = "89504e470d0a1a0a";

  assert.equal(buffer.subarray(0, 8).toString("hex"), pngSignature);

  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

async function serviceWorkerInstall(locationUrl = "https://linewatch.test/sw.js") {
  const listeners = new Map();
  const waitUntilPromises = [];
  const cachedUrls = [];
  let skipWaitingCalls = 0;
  const context = {
    URL,
    Promise,
    Response: {
      error: () => ({ source: "response-error" }),
    },
    caches: {
      keys: async () => [],
      delete: async () => true,
      match: async () => undefined,
      open: async () => ({
        addAll: async (urls) => {
          cachedUrls.push(...urls);
        },
        put: async () => undefined,
      }),
    },
    fetch: async () => new Response("<html></html>", { headers: { "content-type": "text/html" } }),
    self: {
      location: new URL(locationUrl),
      addEventListener: (type, listener) => {
        listeners.set(type, listener);
      },
      skipWaiting: async () => {
        skipWaitingCalls += 1;
      },
      clients: {
        claim: async () => undefined,
        matchAll: async () => [],
        openWindow: async () => undefined,
      },
      registration: {
        pushManager: {
          getSubscription: async () => null,
        },
        showNotification: async () => undefined,
      },
    },
  };

  runInNewContext(serviceWorkerSource, context, { filename: "sw.js" });

  const installListener = listeners.get("install");
  assert.equal(typeof installListener, "function");

  installListener({
    waitUntil: (promise) => {
      waitUntilPromises.push(Promise.resolve(promise));
    },
  });
  await Promise.all(waitUntilPromises);

  return { cachedUrls, skipWaitingCalls };
}

async function serviceWorkerSkipWaitingMessage() {
  const listeners = new Map();
  const waitUntilPromises = [];
  let skipWaitingCalls = 0;
  const context = {
    URL,
    Promise,
    Response: {
      error: () => ({ source: "response-error" }),
    },
    caches: {
      keys: async () => [],
      delete: async () => true,
      match: async () => undefined,
      open: async () => ({
        addAll: async () => undefined,
        put: async () => undefined,
      }),
    },
    fetch: async () => undefined,
    self: {
      location: new URL("https://linewatch.test/sw.js"),
      addEventListener: (type, listener) => {
        listeners.set(type, listener);
      },
      skipWaiting: async () => {
        skipWaitingCalls += 1;
      },
      clients: {
        claim: async () => undefined,
        matchAll: async () => [],
        openWindow: async () => undefined,
      },
      registration: {
        pushManager: {
          getSubscription: async () => null,
        },
        showNotification: async () => undefined,
      },
    },
  };

  runInNewContext(serviceWorkerSource, context, { filename: "sw.js" });

  const messageListener = listeners.get("message");
  assert.equal(typeof messageListener, "function");

  messageListener({
    data: {
      type: "linewatch-skip-waiting",
    },
    waitUntil: (promise) => {
      waitUntilPromises.push(Promise.resolve(promise));
    },
  });
  await Promise.all(waitUntilPromises);

  return { skipWaitingCalls };
}

async function serviceWorkerFetch(requestUrl, { cachedResponse, networkResponse }, locationUrl = "https://linewatch.test/sw.js") {
  const listeners = new Map();
  const waitUntilPromises = [];
  const cacheWrites = [];
  let networkRequests = 0;
  const context = {
    URL,
    Promise,
    Response: {
      error: () => ({ source: "response-error" }),
    },
    caches: {
      keys: async () => [],
      delete: async () => true,
      match: async () => cachedResponse,
      open: async () => ({
        addAll: async () => undefined,
        put: async (_request, response) => {
          cacheWrites.push(response);
        },
      }),
    },
    fetch: async () => { networkRequests += 1; return networkResponse; },
    self: {
      location: new URL(locationUrl),
      addEventListener: (type, listener) => {
        listeners.set(type, listener);
      },
      skipWaiting: async () => undefined,
      clients: {
        claim: async () => undefined,
        matchAll: async () => [],
        openWindow: async () => undefined,
      },
      registration: {
        pushManager: {
          getSubscription: async () => null,
        },
        showNotification: async () => undefined,
      },
    },
  };

  runInNewContext(serviceWorkerSource, context, { filename: "sw.js" });

  const fetchListener = listeners.get("fetch");
  assert.equal(typeof fetchListener, "function");

  const event = {
    request: {
      method: "GET",
      mode: "no-cors",
      url: requestUrl,
    },
    respondWith: (responsePromise) => {
      event.responsePromise = Promise.resolve(responsePromise);
    },
    waitUntil: (promise) => {
      waitUntilPromises.push(Promise.resolve(promise));
    },
  };

  fetchListener(event);

  const response = await event.responsePromise;
  await Promise.all(waitUntilPromises);

  return { response, cacheWrites, networkRequests };
}

async function serviceWorkerPush({
  fetchOk = true,
  fetchStatus = fetchOk ? 200 : 503,
  fetchBody = {
    notification: {
      title: "⚠️ Line 1 Yonge-University Reduced Speed Zone",
      body: "Glencairn to Lawrence West.\nAffects Work (Outbound).\n🕗 Jun 5, 10:20 AM",
      url: "/?panel=commutes&commute=commute_1",
      tag: "saved-commute-impact|commute_1|dedupe-1|active",
      state: "ACTIVE",
      timestamp: "2026-06-05T15:00:00Z",
    },
    activeTags: ["saved-commute-impact|commute_1|dedupe-1|active"],
    retainedTags: ["saved-commute-impact|commute_1|dedupe-1|active"],
  },
  existingNotifications = [],
  pushData = null,
  showNotificationError = null,
  savedSubscriptionState,
} = {}) {
  const listeners = new Map();
  const waitUntilPromises = [];
  const fetchRequests = [];
  const shownNotifications = [];
  const operationLog = [];
  let showNotificationCalls = 0;
  const clients = {
    claim: async () => undefined,
    matchAll: async () => [],
    openWindow: async () => undefined,
  };
  const context = {
    URL,
    Promise,
    Response: {
      error: () => ({ source: "response-error" }),
    },
    caches: {
      keys: async () => [],
      delete: async () => true,
      match: async () => undefined,
      open: async () => ({
        addAll: async () => undefined,
        put: async () => undefined,
      }),
    },
    fetch: async (url, options) => {
      operationLog.push(`fetch:${url}`);
      fetchRequests.push({ url, options });
      return {
        ok: fetchOk,
        status: fetchStatus,
        json: async () => fetchBody,
      };
    },
    self: {
      location: new URL("https://linewatch.test/sw.js"),
      addEventListener: (type, listener) => {
        listeners.set(type, listener);
      },
      skipWaiting: async () => undefined,
      clients,
      registration: {
        getNotifications: async () => existingNotifications,
        pushManager: {
          getSubscription: async () => ({
            endpoint: "https://fcm.googleapis.com/fcm/send/subscription",
          }),
        },
        showNotification: async (title, options) => {
          operationLog.push("show-notification");
          showNotificationCalls += 1;
          if (showNotificationError && showNotificationCalls === 1) {
            throw showNotificationError;
          }
          shownNotifications.push({ title, options });
        },
      },
    },
    clients,
  };

  const storage = savedSubscriptionState === undefined
    ? null
    : installSharedSubscriptionCheck(context, savedSubscriptionState);
  runInNewContext(serviceWorkerSource, context, { filename: "sw.js" });

  const pushListener = listeners.get("push");
  assert.equal(typeof pushListener, "function");

  const event = {
    waitUntil: (promise) => {
      waitUntilPromises.push(Promise.resolve(promise));
    },
  };
  if (pushData !== null) {
    event.data = {
      json: () => pushData,
      text: () => JSON.stringify(pushData),
    };
  }

  pushListener(event);
  await Promise.all(waitUntilPromises);

  return { fetchRequests, shownNotifications, listeners, operationLog, storage };
}

// Loads the shared subscription check into a worker context with in-memory
// storage in place of IndexedDB. Returns the storage so tests can inspect writes.
function installSharedSubscriptionCheck(context, savedState) {
  context.TextEncoder = TextEncoder;
  context.Response = globalThis.Response;
  context.self.crypto = { ...(context.self.crypto || {}), subtle: globalThis.crypto.subtle };
  runInNewContext(subscriptionCheckSource, context, { filename: "push-subscription-check.js" });
  const storage = { state: savedState };
  const check = context.self.LineWatchPushSubscriptionCheck;
  check.readSavedSubscriptionState = async () => storage.state ?? null;
  check.writeSavedSubscriptionState = async (state) => {
    storage.state = { ...(storage.state || {}), ...state };
  };
  return storage;
}

async function sha256Hex(value) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Buffer.from(digest).toString("hex");
}

function clientEventRequests(fetchRequests) {
  return fetchRequests
    .filter((request) => request.url === "/api/account/push/client-event")
    .map((request) => JSON.parse(request.options.body));
}

function fakePushSubscription(endpoint) {
  return {
    endpoint,
    toJSON: () => ({
      keys: {
        p256dh: `${endpoint}-p256dh`,
        auth: `${endpoint}-auth`,
      },
    }),
  };
}

async function serviceWorkerPushSubscriptionChange({
  oldSubscription = fakePushSubscription("https://fcm.googleapis.com/fcm/send/old-subscription"),
  newSubscription = null,
  subscribeResult = fakePushSubscription("https://fcm.googleapis.com/fcm/send/new-subscription"),
  configBody = {
    webPushAvailable: true,
    vapidPublicKey: "AQIDBA",
  },
  savedSubscriptionState = null,
} = {}) {
  const listeners = new Map();
  const fetchRequests = [];
  const subscribeCalls = [];
  let identityResponse = null;
  const context = {
    URL,
    Promise,
    Response: globalThis.Response,
    Uint8Array,
    atob: (value) => Buffer.from(value, "base64").toString("binary"),
    caches: {
      keys: async () => [],
      delete: async () => true,
      match: async () => undefined,
      open: async () => ({
        addAll: async () => undefined,
        match: async () => identityResponse,
        put: async (_key, response) => {
          identityResponse = response;
        },
      }),
    },
    fetch: async (url, options = {}) => {
      fetchRequests.push({ url, options });
      return {
        ok: true,
        status: 200,
        json: async () => configBody,
      };
    },
    self: {
      location: new URL("https://linewatch.test/sw.js"),
      crypto: {
        randomUUID: () => "6d0e67af-4971-4e9c-98a2-c0b3dc6cf324",
      },
      addEventListener: (type, listener) => {
        listeners.set(type, listener);
      },
      skipWaiting: async () => undefined,
      clients: {
        claim: async () => undefined,
        matchAll: async () => [],
        openWindow: async () => undefined,
      },
      registration: {
        pushManager: {
          getSubscription: async () => null,
          subscribe: async (options) => {
            subscribeCalls.push(options);
            return subscribeResult;
          },
        },
        showNotification: async () => undefined,
      },
    },
  };

  const storage = installSharedSubscriptionCheck(context, savedSubscriptionState);
  runInNewContext(serviceWorkerSource, context, { filename: "sw.js" });

  const subscriptionChangeListener = listeners.get("pushsubscriptionchange");
  assert.equal(typeof subscriptionChangeListener, "function");

  const waitUntilPromises = [];
  subscriptionChangeListener({
    oldSubscription,
    newSubscription,
    waitUntil: (promise) => {
      waitUntilPromises.push(Promise.resolve(promise));
    },
  });
  await Promise.all(waitUntilPromises);

  return { fetchRequests, subscribeCalls, storage };
}

// Fires the periodic background sync with the browser still holding
// `currentEndpoint`; `statusState` is what the server reports for it.
async function serviceWorkerPeriodicSync({
  currentEndpoint = "https://fcm.googleapis.com/fcm/send/saved-subscription",
  savedSubscriptionState,
  statusState = "enabled",
  statusOk = true,
  saveBody = { enabled: true },
  subscribeResult = fakePushSubscription("https://fcm.googleapis.com/fcm/send/replacement"),
  permission = "granted",
  tag = "linewatch-subscription-check",
} = {}) {
  const listeners = new Map();
  const fetchRequests = [];
  const subscribeCalls = [];
  const operations = [];
  let identityResponse = null;
  let current = currentEndpoint ? fakePushSubscription(currentEndpoint) : null;
  if (current) {
    current.unsubscribe = async () => {
      operations.push("unsubscribe");
      current = null;
      return true;
    };
  }
  const bodies = {
    "/api/account/push/subscription/status": { state: statusState },
    "/api/account/push/config": { webPushAvailable: true, vapidPublicKey: "AQIDBA" },
    "/api/account/push/subscription": saveBody,
  };
  const context = {
    URL,
    Promise,
    Response: globalThis.Response,
    Uint8Array,
    atob: (value) => Buffer.from(value, "base64").toString("binary"),
    caches: {
      keys: async () => [],
      delete: async () => true,
      match: async () => undefined,
      open: async () => ({
        addAll: async () => undefined,
        match: async () => identityResponse,
        put: async (_key, response) => {
          identityResponse = response;
        },
      }),
    },
    fetch: async (url, options = {}) => {
      fetchRequests.push({ url, options });
      operations.push(`fetch:${url}`);
      const ok = url === "/api/account/push/subscription/status" ? statusOk : true;
      return { ok, status: ok ? 200 : 401, json: async () => bodies[url] ?? {} };
    },
    self: {
      location: new URL("https://linewatch.test/sw.js"),
      Notification: { permission },
      crypto: {
        randomUUID: () => "6d0e67af-4971-4e9c-98a2-c0b3dc6cf324",
      },
      addEventListener: (type, listener) => {
        listeners.set(type, listener);
      },
      skipWaiting: async () => undefined,
      clients: {
        claim: async () => undefined,
        matchAll: async () => [],
        openWindow: async () => undefined,
      },
      registration: {
        pushManager: {
          getSubscription: async () => current,
          subscribe: async (options) => {
            subscribeCalls.push(options);
            operations.push("subscribe");
            current = subscribeResult;
            return subscribeResult;
          },
        },
        showNotification: async () => undefined,
      },
    },
  };

  const storage = installSharedSubscriptionCheck(context, savedSubscriptionState);
  runInNewContext(serviceWorkerSource, context, { filename: "sw.js" });

  const periodicSyncListener = listeners.get("periodicsync");
  assert.equal(typeof periodicSyncListener, "function");
  const waitUntilPromises = [];
  periodicSyncListener({
    tag,
    waitUntil: (promise) => {
      waitUntilPromises.push(Promise.resolve(promise));
    },
  });
  await Promise.all(waitUntilPromises);

  const stages = fetchRequests
    .filter((request) => request.url === "/api/account/push/subscription/worker-stage")
    .map((request) => JSON.parse(request.options.body));
  return { fetchRequests, subscribeCalls, operations, storage, stages };
}

async function serviceWorkerMessage({
  fetchBody = {
    activeTags: ["saved-commute-impact|commute_1|dedupe-1|active"],
    retainedTags: ["saved-commute-impact|commute_1|dedupe-1|active"],
  },
  existingNotifications = [],
} = {}) {
  const listeners = new Map();
  const fetchRequests = [];
  const shownNotifications = [];
  const context = {
    URL,
    Promise,
    Response: {
      error: () => ({ source: "response-error" }),
    },
    caches: {
      keys: async () => [],
      delete: async () => true,
      match: async () => undefined,
      open: async () => ({
        addAll: async () => undefined,
        put: async () => undefined,
      }),
    },
    fetch: async (url, options) => {
      fetchRequests.push({ url, options });
      return {
        ok: true,
        json: async () => fetchBody,
      };
    },
    self: {
      location: new URL("https://linewatch.test/sw.js"),
      addEventListener: (type, listener) => {
        listeners.set(type, listener);
      },
      skipWaiting: async () => undefined,
      clients: {
        claim: async () => undefined,
        matchAll: async () => [],
        openWindow: async () => undefined,
      },
      registration: {
        getNotifications: async () => existingNotifications,
        pushManager: {
          getSubscription: async () => ({
            endpoint: "https://fcm.googleapis.com/fcm/send/subscription",
          }),
        },
        showNotification: async (title, options) => {
          shownNotifications.push({ title, options });
        },
      },
    },
  };

  runInNewContext(serviceWorkerSource, context, { filename: "sw.js" });

  const messageListener = listeners.get("message");
  assert.equal(typeof messageListener, "function");

  const waitUntilPromises = [];
  messageListener({
    data: {
      type: "linewatch-cleanup-notifications",
    },
    waitUntil: (promise) => {
      waitUntilPromises.push(Promise.resolve(promise));
    },
  });
  await Promise.all(waitUntilPromises);

  return { fetchRequests, shownNotifications };
}

describe("LineWatch PWA configuration", () => {
  it("defines an installable standalone web app manifest", () => {
    const webManifest = manifest();

    assert.equal(webManifest.id, "/");
    assert.equal(webManifest.name, "LineWatchTO");
    assert.equal(webManifest.short_name, "LineWatch");
    assert.equal(
      webManifest.description,
      "Unofficial TTC reliability dashboard for Toronto subway and LRT riders.",
    );
    assert.equal(webManifest.start_url, "/");
    assert.equal(webManifest.scope, "/");
    assert.equal(webManifest.display, "standalone");
    assert.equal(webManifest.orientation, "portrait");
    assert.equal(webManifest.background_color, "#0d0808");
    assert.equal(webManifest.theme_color, "#0d0808");
    assert.equal(webManifest.lang, "en-CA");
    assert.deepEqual(webManifest.categories, ["navigation", "travel", "utilities"]);
    assert.equal(webManifest.prefer_related_applications, false);
    assert.deepEqual(webManifest.related_applications, [
      {
        platform: "webapp",
        url: "/manifest.webmanifest",
        id: "/",
      },
    ]);
    assert.deepEqual(webManifest.icons, [
      {
        src: "/assets/linewatch/pwa/app-icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/assets/linewatch/pwa/app-icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/assets/linewatch/pwa/maskable-app-icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ]);
  });

  it("labels non-production browser metadata from the configured instance label", () => {
    withEnvValue("NEXT_PUBLIC_LINEWATCH_ENVIRONMENT_LABEL", "Staging", () => {
      const webManifest = manifest();

      assert.equal(webManifest.name, "LineWatchTO Staging");
    });

    assert.match(layoutSource, /lineWatchAppTitle/);
    assert.match(layoutSource, /applicationName:\s*lineWatchAppTitle/);
    assert.match(layoutSource, /default:\s*lineWatchAppTitle/);
    assert.match(layoutSource, /template:\s*`%s \| \$\{lineWatchAppTitle\}`/);
    assert.match(layoutSource, /title:\s*lineWatchAppTitle/);
  });

  it("ships PWA icons with the expected PNG dimensions", () => {
    for (const icon of iconSpecs) {
      const iconUrl = new URL(icon.path, import.meta.url);

      assert.equal(existsSync(iconUrl), true, `${icon.path} should exist`);
      assert.deepEqual(readPngDimensions(iconUrl), {
        width: icon.expectedWidth,
        height: icon.expectedHeight,
      });
    }
  });

  it("adds mobile install metadata and safe viewport settings", () => {
    assert.match(layoutSource, /applicationName:\s*lineWatchAppTitle/);
    assert.match(layoutSource, /appleWebApp:\s*\{/);
    assert.match(layoutSource, /capable:\s*true/);
    assert.match(layoutSource, /title:\s*lineWatchAppTitle/);
    // Opaque status bar: iOS 27 blurs the top edge of black-translucent installs.
    assert.match(layoutSource, /statusBarStyle:\s*"default"/);
    assert.match(layoutSource, /<div className="ios-status-bar-plate" aria-hidden="true" \/>/);
    assert.match(layoutSource, /formatDetection:\s*\{[\s\S]*telephone:\s*false/);
    assert.match(layoutSource, /export const viewport/);
    assert.match(layoutSource, /viewportFit:\s*"cover"/);
    assert.match(layoutSource, /themeColor:\s*\[/);
    assert.match(layoutSource, /colorScheme:\s*"dark light"/);
    assert.match(layoutSource, /<PwaServiceWorkerRegistration \/>/);
  });

  it("keeps the iOS status-bar plate a top-edge element WebKit can use to hide the fade", () => {
    // WebKit hides iOS 27's top fade only for a fixed, full-width element over
    // 10px tall; a 1px plate left the fade on an iPhone SE. It paints nothing.
    const mobileChromeSource = readFileSync(new URL("../src/styles/shell/mobile-chrome.css", import.meta.url), "utf8");
    const plate = mobileChromeSource.match(/\.ios-status-bar-plate \{([^}]*display: block;[^}]*)\}/)?.[1];
    assert.ok(plate, "standalone .ios-status-bar-plate rule");
    assert.match(plate, /position:\s*fixed;/);
    assert.match(plate, /width:\s*100%;/);
    const height = Number(plate.match(/\n\s*height:\s*(\d+)px;/)?.[1]);
    assert.ok(height > 10, `plate height ${height}px must exceed 10px`);
    assert.match(plate, /\n\s*background-clip:\s*text;/);
    assert.match(plate, /-webkit-background-clip:\s*text;/);
  });

  it("registers the service worker with root scope and fresh update checks", () => {
    assert.match(registrationSource, /"use client"/);
    assert.match(registrationSource, /navigator\.serviceWorker\.register\(`\/sw\.js\$\{devFlag\}`/);
    assert.match(registrationSource, /scope:\s*"\/"/);
    assert.match(registrationSource, /updateViaCache:\s*"none"/);
    assert.match(registrationSource, /process\.env\.NODE_ENV !== "production"/);
    assert.match(registrationSource, /NEXT_PUBLIC_LINEWATCH_ENABLE_SW/);
    assert.match(registrationSource, /unregisterServiceWorkersWithoutPushSubscriptions/);
    assert.match(registrationSource, /linewatch-cleanup-notifications/);
  });

  it("uses a conservative service worker cache policy", () => {
    assert.match(serviceWorkerSource, /const CACHE_VERSION = "v4"/);
    assert.match(serviceWorkerSource, /const OFFLINE_URL = "\/offline\.html"/);
    assert.match(serviceWorkerSource, /APP_SHELL_URLS/);
    assert.match(serviceWorkerSource, /\/assets\/linewatch\/pwa\/offline-icon-512\.png/);
    assert.match(serviceWorkerSource, /event\.request\.mode === "navigate"/);
    assert.match(serviceWorkerSource, /caches\.match\(OFFLINE_URL\)/);
    assert.match(serviceWorkerSource, /url\.pathname\.startsWith\("\/api\/"\)/);
    assert.match(serviceWorkerSource, /event\.respondWith\(fetch\(request\)\)/);
    assert.match(serviceWorkerSource, /url\.pathname\.startsWith\("\/_next\/static\/"\)/);
    assert.match(serviceWorkerSource, /url\.pathname\.startsWith\("\/assets\/"\)/);
  });

  it("keeps production service worker activation user-controlled", async () => {
    const productionInstall = await serviceWorkerInstall();
    assert.equal(productionInstall.skipWaitingCalls, 0);
    assert.ok(productionInstall.cachedUrls.includes("/offline.html"));

    const devInstall = await serviceWorkerInstall("https://linewatch.test/sw.js?env=dev");
    assert.equal(devInstall.skipWaitingCalls, 1);
    assert.equal(devInstall.cachedUrls.length, 0);

    const explicitUpdate = await serviceWorkerSkipWaitingMessage();
    assert.equal(explicitUpdate.skipWaitingCalls, 1);
  });

  it("uses cached Next static chunks before fetching from the network", async () => {
    const cachedResponse = {
      ok: true,
      source: "cache",
      clone: () => cachedResponse,
    };
    const networkResponse = {
      ok: true,
      source: "network",
      clone: () => networkResponse,
    };

    const { response } = await serviceWorkerFetch(
      "https://linewatch.test/_next/static/chunks/app/page.js",
      { cachedResponse, networkResponse },
    );

    assert.equal(response.source, "cache");
  });

  it("fetches stable public assets from the network before cached copies", async () => {
    const cachedResponse = {
      ok: true,
      source: "cache",
      clone: () => cachedResponse,
    };
    const networkResponse = {
      ok: true,
      source: "network",
      clone: () => networkResponse,
    };

    const { response } = await serviceWorkerFetch(
      "https://linewatch.test/assets/linewatch/logo.svg",
      { cachedResponse, networkResponse },
    );

    assert.equal(response.source, "network");
  });

  it("bypasses caching entirely in development mode", async () => {
    const cachedResponse = {
      ok: true,
      source: "cache",
      clone: () => cachedResponse,
    };
    const networkResponse = {
      ok: true,
      source: "network",
      clone: () => networkResponse,
    };

    const { response } = await serviceWorkerFetch(
      "https://linewatch.test/_next/static/chunks/app/page.js",
      { cachedResponse, networkResponse },
      "https://linewatch.test/sw.js?env=dev"
    );

    assert.equal(response, undefined);
  });

  it("handles Web Push notifications without caching service data", () => {
    assert.match(serviceWorkerSource, /self\.addEventListener\("push"/);
    assert.match(serviceWorkerSource, /registration\.pushManager\.getSubscription\(\)/);
    assert.match(serviceWorkerSource, /\/api\/account\/push\/latest/);
    assert.match(serviceWorkerSource, /credentials:\s*"include"/);
    assert.match(serviceWorkerSource, /self\.registration\.showNotification/);
    assert.match(serviceWorkerSource, /self\.addEventListener\("notificationclick"/);
    assert.match(serviceWorkerSource, /self\.addEventListener\("pushsubscriptionchange"/);
    assert.match(serviceWorkerSource, /clients\.openWindow/);
    assert.match(serviceWorkerSource, /line-current/);
    assert.match(serviceWorkerSource, /line-planned/);
    assert.match(serviceWorkerSource, /saved-commute-current/);
    assert.match(serviceWorkerSource, /\/api\/account\/push\/active/);
  });

  it("shows commute push notifications with the Android badge and the app icon", async () => {
    const { fetchRequests, shownNotifications } = await serviceWorkerPush();

    assert.equal(fetchRequests[0].url, "/api/account/push/latest");
    assert.equal(fetchRequests[1].url, "/api/account/push/active");
    const displayedRequest = fetchRequests.find((request) => request.url === "/api/account/push/displayed");
    assert.ok(displayedRequest);
    assert.equal(JSON.parse(displayedRequest.options.body).endpoint, "https://fcm.googleapis.com/fcm/send/subscription");
    assert.equal(JSON.parse(displayedRequest.options.body).tag, "saved-commute-impact|commute_1|dedupe-1|active");
    assert.equal(shownNotifications.length, 1);
    assert.equal(
      shownNotifications[0].title,
      "⚠️ Line 1 Yonge-University Reduced Speed Zone",
    );
    assert.equal(
      shownNotifications[0].options.body,
      "Glencairn to Lawrence West.\nAffects Work (Outbound).\n🕗 Jun 5, 10:20 AM",
    );
    assert.equal(shownNotifications[0].options.tag, "saved-commute-impact|commute_1|dedupe-1|active");
    assert.equal(shownNotifications[0].options.requireInteraction, true);
    assert.equal(
      shownNotifications[0].options.icon,
      "/assets/linewatch/pwa/app-icon-192.png",
    );
    assert.equal(shownNotifications[0].options.badge, "/assets/linewatch/pwa/notification-badge-96.png");
  });

  it("shows encrypted payload push notifications before fetching pending notifications", async () => {
    const { fetchRequests, shownNotifications, operationLog } = await serviceWorkerPush({
      pushData: {
        title: "⚠️ Line 1 Yonge-University Delay",
        body: "Finch to Union.\nAffects Morning commute (Outbound).\n🕗 Jun 5, 10:20 AM",
        url: "/?panel=commutes&commute=commute_1",
        tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active",
        state: "ACTIVE",
        timestamp: "2026-06-05T15:00:00Z",
      },
    });

    assert.equal(shownNotifications.length, 1);
    assert.equal(shownNotifications[0].title, "⚠️ Line 1 Yonge-University Delay");
    assert.equal(
      shownNotifications[0].options.body,
      "Finch to Union.\nAffects Morning commute (Outbound).\n🕗 Jun 5, 10:20 AM",
    );
    assert.equal(shownNotifications[0].options.tag, "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active");
    assert.equal(shownNotifications[0].options.data.url, "/?panel=commutes&commute=commute_1");
    assert.deepEqual(clientEventRequests(fetchRequests)[0], {
      endpoint: "https://fcm.googleapis.com/fcm/send/subscription",
      tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active",
      stage: "push_received",
    });
    assert.notEqual(fetchRequests[0]?.url, "/api/account/push/latest");
    assert.ok(
      operationLog.indexOf("show-notification") < operationLog.indexOf("fetch:/api/account/push/client-event"),
      "the notification display call should happen before receipt telemetry",
    );
  });

  it("shows a generic fallback for expired active payload push notifications", async () => {
    const { fetchRequests, shownNotifications } = await serviceWorkerPush({
      pushData: {
        title: "⚠️ Line 1 Yonge-University Delay",
        body: "Finch to Union.\nAffects Morning commute (Outbound).\n🕗 Jun 5, 10:20 AM",
        url: "/?panel=commutes&commute=commute_1",
        tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active",
        state: "ACTIVE",
        timestamp: "2026-06-05T14:20:00Z",
        sentAt: "2026-06-05T15:00:00Z",
        expiresAt: "2020-01-01T00:00:00Z",
      },
    });

    assert.equal(shownNotifications.length, 1);
    assert.equal(shownNotifications[0].title, "⚠️ LineWatchTO Service Alert");
    assert.equal(
      shownNotifications[0].options.body,
      "Open LineWatchTO to view the latest service update.",
    );
    assert.equal(
      clientEventRequests(fetchRequests).some((request) => (
        request.tag === "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active"
        && request.stage === "pending_skipped"
        && request.message === "expired active payload"
      )),
      true,
    );
    assert.equal(
      clientEventRequests(fetchRequests).some((request) => (
        request.tag === "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active"
        && request.stage === "fallback_shown"
        && request.message === "expired active payload"
      )),
      true,
    );
    const displayedRequest = fetchRequests.find((request) => request.url === "/api/account/push/displayed");
    assert.ok(displayedRequest);
    assert.equal(JSON.parse(displayedRequest.options.body).tag, "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active");
    assert.notEqual(fetchRequests[0]?.url, "/api/account/push/latest");
  });

  it("restores a dropped subscription in pushsubscriptionchange and reports each stage", async () => {
    const savedHash = await sha256Hex("https://fcm.googleapis.com/fcm/send/saved-subscription");
    const { fetchRequests, subscribeCalls, storage } = await serviceWorkerPushSubscriptionChange({
      savedSubscriptionState: { endpointHash: savedHash, displayMode: "standalone" },
    });

    assert.deepEqual(fetchRequests.map((request) => request.url), [
      "/api/account/push/subscription/worker-stage",
      "/api/account/push/config",
      "/api/account/push/subscription",
      "/api/account/push/subscription/worker-stage",
    ]);
    assert.equal(JSON.parse(fetchRequests[0].options.body).stage, "subscription-change-fired");
    const saved = JSON.parse(fetchRequests[2].options.body);
    assert.equal(saved.endpoint, "https://fcm.googleapis.com/fcm/send/new-subscription");
    assert.equal(saved.keys.p256dh, "https://fcm.googleapis.com/fcm/send/new-subscription-p256dh");
    assert.equal(saved.installationId, "6d0e67af-4971-4e9c-98a2-c0b3dc6cf324");
    assert.equal(saved.reason, "restored-missing");
    assert.equal(saved.previousEndpointHash, savedHash);
    assert.equal(saved.displayMode, "standalone");
    assert.equal(JSON.parse(fetchRequests[3].options.body).stage, "subscription-change-saved");
    assert.equal(storage.state.endpointHash, await sha256Hex("https://fcm.googleapis.com/fcm/send/new-subscription"));
    assert.equal(subscribeCalls.length, 1);
    assert.equal(subscribeCalls[0].userVisibleOnly, true);
    assert.equal(subscribeCalls[0].applicationServerKey instanceof Uint8Array, true);
    // Hashes only: no raw endpoint reaches storage or the previous-endpoint field.
    assert.doesNotMatch(JSON.stringify(storage.state), /fcm\.googleapis/);
  });

  it("saves the browser's new subscription as endpoint-replaced with the old hash", async () => {
    const savedHash = await sha256Hex("https://fcm.googleapis.com/fcm/send/old-subscription");
    const { fetchRequests, subscribeCalls } = await serviceWorkerPushSubscriptionChange({
      newSubscription: fakePushSubscription("https://fcm.googleapis.com/fcm/send/new-subscription"),
      savedSubscriptionState: { endpointHash: savedHash },
    });

    const saved = JSON.parse(fetchRequests.find((request) => request.url === "/api/account/push/subscription").options.body);
    assert.equal(saved.reason, "endpoint-replaced");
    assert.equal(saved.previousEndpointHash, savedHash);
    assert.equal(subscribeCalls.length, 0);
  });

  it("does not subscribe a device that never saved a subscription, and reports why", async () => {
    const { fetchRequests, subscribeCalls } = await serviceWorkerPushSubscriptionChange({ oldSubscription: null });

    assert.equal(subscribeCalls.length, 0);
    const stages = fetchRequests.map((request) => JSON.parse(request.options.body || "{}"));
    assert.deepEqual(stages.map((stage) => stage.stage), ["subscription-change-fired", "subscription-change-failed"]);
    assert.equal(stages[1].message, "not-restorable");
  });

  it("saves a replaced endpoint noticed when a push arrives", async () => {
    const savedHash = await sha256Hex("https://fcm.googleapis.com/fcm/send/earlier");
    const { fetchRequests, storage } = await serviceWorkerPush({
      pushData: {
        title: "⚠️ Line 1 Yonge-University Delay",
        body: "Finch to Union.",
        url: "/",
        tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active",
        state: "ACTIVE",
        timestamp: "2026-06-05T15:00:00Z",
      },
      fetchBody: { enabled: true },
      savedSubscriptionState: { endpointHash: savedHash },
    });

    const save = fetchRequests.find((request) => request.url === "/api/account/push/subscription");
    assert.ok(save, "a different endpoint is saved");
    assert.equal(JSON.parse(save.options.body).reason, "endpoint-replaced");
    assert.equal(JSON.parse(save.options.body).previousEndpointHash, savedHash);
    assert.equal(storage.state.endpointHash, await sha256Hex("https://fcm.googleapis.com/fcm/send/subscription"));
    const stage = fetchRequests.find((request) => request.url === "/api/account/push/subscription/worker-stage");
    assert.equal(JSON.parse(stage.options.body).stage, "check-replaced");
  });

  it("does not save when the push arrives on the endpoint the device saved", async () => {
    const { fetchRequests } = await serviceWorkerPush({
      pushData: {
        title: "⚠️ Line 1 Yonge-University Delay",
        body: "Finch to Union.",
        url: "/",
        tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active",
        state: "ACTIVE",
        timestamp: "2026-06-05T15:00:00Z",
      },
      savedSubscriptionState: { endpointHash: await sha256Hex("https://fcm.googleapis.com/fcm/send/subscription") },
    });

    assert.equal(fetchRequests.some((request) => request.url === "/api/account/push/subscription"), false);
  });

  // Production, 2026-11-09 to 11-12: the push service answered 410, the server
  // disabled the endpoint, and Chrome kept handing the worker that same
  // endpoint, so daily checks did nothing for three days.
  it("replaces an unchanged endpoint the server reports gone during the periodic sync", async () => {
    const goneEndpoint = "https://fcm.googleapis.com/fcm/send/saved-subscription";
    const goneHash = await sha256Hex(goneEndpoint);
    const { fetchRequests, operations, subscribeCalls, storage, stages } = await serviceWorkerPeriodicSync({
      savedSubscriptionState: { endpointHash: goneHash, displayMode: "standalone" },
      statusState: "gone",
    });

    const status = fetchRequests.find((request) => request.url === "/api/account/push/subscription/status");
    assert.equal(JSON.parse(status.options.body).endpoint, goneEndpoint);
    // Asks before acting, and never re-saves the gone endpoint itself.
    const saves = fetchRequests.filter((request) => request.url === "/api/account/push/subscription");
    assert.equal(saves.length, 1);
    const saved = JSON.parse(saves[0].options.body);
    assert.equal(saved.endpoint, "https://fcm.googleapis.com/fcm/send/replacement");
    assert.equal(saved.reason, "invalid-endpoint-replacement");
    assert.equal(saved.previousEndpointHash, goneHash);
    assert.equal(saved.displayMode, "standalone");
    // Still subscribed, the browser would hand back the dead endpoint: unsubscribe first.
    assert.ok(operations.indexOf("unsubscribe") < operations.indexOf("subscribe"));
    assert.equal(subscribeCalls.length, 1);
    assert.equal(subscribeCalls[0].userVisibleOnly, true);
    assert.equal(storage.state.endpointHash, await sha256Hex("https://fcm.googleapis.com/fcm/send/replacement"));
    assert.deepEqual(stages.map((stage) => stage.stage), ["periodic-sync-fired", "check-replaced"]);
    assert.equal(stages[1].message, "periodic-sync: invalid-endpoint-replacement");
  });

  for (const statusState of ["enabled", "disabled", "unknown"]) {
    it(`leaves an unchanged endpoint the server reports ${statusState} alone`, async () => {
      // "disabled" covers a rider who turned the device off on the dashboard:
      // re-saving would switch it back on.
      const { fetchRequests, operations, stages } = await serviceWorkerPeriodicSync({
        savedSubscriptionState: { endpointHash: await sha256Hex("https://fcm.googleapis.com/fcm/send/saved-subscription") },
        statusState,
      });

      assert.equal(fetchRequests.some((request) => request.url === "/api/account/push/subscription"), false);
      assert.equal(operations.includes("unsubscribe"), false);
      assert.equal(operations.includes("subscribe"), false);
      assert.deepEqual(stages.map((stage) => stage.stage), ["periodic-sync-fired"]);
    });
  }

  it("reports a status check the server could not answer and keeps the endpoint", async () => {
    const { operations, stages } = await serviceWorkerPeriodicSync({
      savedSubscriptionState: { endpointHash: await sha256Hex("https://fcm.googleapis.com/fcm/send/saved-subscription") },
      statusOk: false,
    });

    assert.equal(operations.includes("unsubscribe"), false);
    assert.deepEqual(stages.map((stage) => stage.stage), ["periodic-sync-fired", "check-failed"]);
    assert.equal(stages[1].message, "periodic-sync: status unavailable");
  });

  it("keeps a gone endpoint without notification permission", async () => {
    const { operations, stages } = await serviceWorkerPeriodicSync({
      savedSubscriptionState: { endpointHash: await sha256Hex("https://fcm.googleapis.com/fcm/send/saved-subscription") },
      statusState: "gone",
      permission: "denied",
    });

    assert.equal(operations.includes("unsubscribe"), false);
    assert.equal(operations.includes("subscribe"), false);
    assert.deepEqual(stages.map((stage) => stage.stage), ["periodic-sync-fired"]);
  });

  it("does not ask the server about a device that never saved a subscription", async () => {
    const { fetchRequests } = await serviceWorkerPeriodicSync({ savedSubscriptionState: null, statusState: "gone" });

    assert.deepEqual(fetchRequests.map((request) => request.url), ["/api/account/push/subscription/worker-stage"]);
  });

  it("asks the server only during the periodic sync, not when a push arrives", async () => {
    const { fetchRequests } = await serviceWorkerPush({
      pushData: {
        title: "⚠️ Line 1 Yonge-University Delay",
        body: "Finch to Union.",
        url: "/",
        tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active",
        state: "ACTIVE",
        timestamp: "2026-06-05T15:00:00Z",
      },
      savedSubscriptionState: { endpointHash: await sha256Hex("https://fcm.googleapis.com/fcm/send/subscription") },
    });

    assert.equal(fetchRequests.some((request) => request.url === "/api/account/push/subscription/status"), false);
  });

  it("refreshes a catch-up alert already in the tray without alerting again", async () => {
    const tag = "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active";
    const catchUp = {
      title: "⚠️ Line 1 Yonge-University Delay",
      body: "Finch to Union.",
      url: "/",
      tag,
      state: "ACTIVE",
      timestamp: "2026-06-05T15:00:00Z",
      catchUp: true,
    };
    const inTray = await serviceWorkerPush({ pushData: catchUp, existingNotifications: [{ tag, close: () => undefined }] });
    assert.equal(inTray.shownNotifications[0].options.renotify, false);
    assert.equal(inTray.shownNotifications[0].options.silent, false);

    const missed = await serviceWorkerPush({ pushData: catchUp, existingNotifications: [] });
    assert.equal(missed.shownNotifications[0].options.renotify, true);
  });

  it("shows a catch-up batch quietly under one summary that alerts once", async () => {
    // Production 2026-11-02: a reconnected Android phone alerted seven times in one second.
    const tag = "line-current|regional-lw|delay|regional-go-531826-lw|active";
    const closed = [];
    const trayEntry = (entryTag) => ({ tag: entryTag, close: () => closed.push(entryTag) });
    const pushData = {
      title: "⚠️ GO LW Lakeshore West Delay",
      body: "Update - Train delay.",
      url: "/",
      tag,
      state: "ACTIVE",
      timestamp: "2026-11-02T05:01:00Z",
      catchUp: true,
      catchUpSummary: {
        count: 6,
        batch: "mh0abc",
        title: "Reconnected · 6 Alerts in Effect",
        body: "Alerts could not reach this device from Nov 1, 9:51 PM to 1:18 AM. These 6 are still in effect."
          + " 1 more started and cleared meanwhile. Tap for Alert History.",
        url: "/?panel=alert-history",
      },
    };
    const { shownNotifications } = await serviceWorkerPush({
      pushData,
      fetchBody: { activeTags: [tag], retainedTags: [tag] },
      existingNotifications: [trayEntry("linewatch-catch-up|older"), trayEntry(tag)],
    });

    assert.equal(shownNotifications.length, 2);
    assert.equal(shownNotifications[0].title, pushData.title);
    assert.equal(shownNotifications[0].options.silent, true);
    assert.equal(shownNotifications[0].options.renotify, false);
    assert.equal(shownNotifications[1].title, "Reconnected · 6 Alerts in Effect");
    assert.equal(shownNotifications[1].options.tag, "linewatch-catch-up|mh0abc");
    // A new tag alerts; later alerts of the batch replace it, which alerts only with renotify.
    assert.equal(shownNotifications[1].options.silent, false);
    assert.equal(shownNotifications[1].options.renotify, false);
    assert.equal(shownNotifications[1].options.data.url, "/?panel=alert-history");
    // An earlier batch's summary is closed; the alert it rides on is kept.
    assert.deepEqual(closed, ["linewatch-catch-up|older"]);
  });

  it("closes a catch-up summary once none of the alerts remain", async () => {
    const closed = [];
    const trayEntry = (entryTag) => ({ tag: entryTag, close: () => closed.push(entryTag) });
    const cleared = "line-current|line-2|delay|ttc-route-1|active";
    await serviceWorkerPush({
      pushData: {
        title: "✅ Line 1 Yonge-University Delay Cleared",
        body: "Regular service has resumed.",
        url: "/",
        tag: "line-current|line-1|delay|ttc-route-2|cleared",
        state: "CLEARED",
        timestamp: "2026-11-02T05:01:00Z",
      },
      fetchBody: { activeTags: [], retainedTags: [] },
      existingNotifications: [trayEntry("linewatch-catch-up|mh0abc"), trayEntry(cleared)],
    });
    assert.deepEqual(closed.sort(), ["line-current|line-2|delay|ttc-route-1|active", "linewatch-catch-up|mh0abc"]);
  });

  it("keeps payload push notifications visible when display acknowledgement fails", async () => {
    const { fetchRequests, shownNotifications } = await serviceWorkerPush({
      fetchOk: false,
      fetchStatus: 401,
      pushData: {
        title: "⚠️ Line 1 Yonge-University Delay",
        body: "Finch to Union.\nAffects Morning commute (Outbound).\n🕗 Jun 5, 10:20 AM",
        url: "/?panel=commutes&commute=commute_1",
        tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active",
        state: "ACTIVE",
        timestamp: "2026-06-05T15:00:00Z",
      },
    });

    assert.equal(shownNotifications.length, 1);
    assert.equal(shownNotifications[0].title, "⚠️ Line 1 Yonge-University Delay");
    assert.equal(
      clientEventRequests(fetchRequests).some((request) => (
        request.tag === "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active"
        && request.stage === "ack_failed"
      )),
      true,
    );
  });

  it("records display API failures before showing the controlled fallback", async () => {
    const { fetchRequests, shownNotifications } = await serviceWorkerPush({
      showNotificationError: new Error("display failed"),
      pushData: {
        title: "⚠️ Line 1 Yonge-University Delay",
        body: "Finch to Union.\nAffects Morning commute (Outbound).\n🕗 Jun 5, 10:20 AM",
        url: "/?panel=commutes&commute=commute_1",
        tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active",
        state: "ACTIVE",
        timestamp: "2026-06-05T15:00:00Z",
      },
    });

    assert.equal(shownNotifications.length, 1);
    assert.equal(shownNotifications[0].title, "⚠️ LineWatchTO Service Alert");
    assert.equal(
      clientEventRequests(fetchRequests).some((request) => (
        request.tag === "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active"
        && request.stage === "show_failed"
        && request.message === "display failed"
      )),
      true,
    );
  });

  it("shows active and cleared lifecycle notifications as separate browser notifications", async () => {
    const { shownNotifications } = await serviceWorkerPush({
      fetchBody: {
        notification: {
          title: "✅ Line 1 Yonge-University Delay Cleared",
          body: "Service between Finch and Union stations has resumed.\n🕗 Jun 5, 11:00 AM",
          url: "/",
          tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|cleared",
          state: "CLEARED",
          timestamp: "2026-06-05T15:20:00Z",
        },
        notifications: [
          {
            title: "⚠️ Line 1 Yonge-University Delay",
            body: "Finch to Union.\n🕗 Jun 5, 10:20 AM",
            url: "/?panel=commutes&commute=commute_1",
            tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active",
            state: "ACTIVE",
            timestamp: "2026-06-05T15:00:00Z",
          },
          {
            title: "✅ Line 1 Yonge-University Delay Cleared",
            body: "Service between Finch and Union stations has resumed.\n🕗 Jun 5, 11:00 AM",
            url: "/",
            tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|cleared",
            state: "CLEARED",
            timestamp: "2026-06-05T15:20:00Z",
          },
        ],
        activeTags: [],
        retainedTags: [
          "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active",
          "saved-commute-impact|commute_1|outbound|delay|delay-line-1|cleared",
        ],
      },
    });

    assert.equal(shownNotifications.length, 2);
    assert.equal(shownNotifications[0].options.tag, "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active");
    assert.equal(shownNotifications[1].options.tag, "saved-commute-impact|commute_1|outbound|delay|delay-line-1|cleared");
    assert.equal(shownNotifications[0].options.renotify, true);
    assert.equal(shownNotifications[0].options.silent, false);
    assert.equal(shownNotifications[1].options.renotify, true);
    assert.equal(shownNotifications[1].options.silent, false);
  });

  it("closes stale saved-commute notifications when the backend has no active matching tag", async () => {
    const staleNotification = {
      tag: "saved-commute-impact|commute_1|old-dedupe",
      closed: false,
      close() {
        this.closed = true;
      },
    };
    const activeNotification = {
      tag: "saved-commute-impact|commute_1|dedupe-1|active",
      closed: false,
      close() {
        this.closed = true;
      },
    };

    const { fetchRequests } = await serviceWorkerPush({
      existingNotifications: [staleNotification, activeNotification],
    });

    assert.equal(fetchRequests[1].url, "/api/account/push/active");
    assert.equal(staleNotification.closed, true);
    assert.equal(activeNotification.closed, false);
  });

  it("does not close notifications when backend cleanup is not allowed", async () => {
    const staleNotification = {
      tag: "saved-commute-impact|commute_1|old-dedupe",
      closed: false,
      close() {
        this.closed = true;
      },
    };

    const { fetchRequests } = await serviceWorkerPush({
      fetchBody: {
        notification: null,
        activeTags: [],
        retainedTags: [],
        cleanupAllowed: false,
      },
      existingNotifications: [staleNotification],
    });

    assert.equal(fetchRequests[1].url, "/api/account/push/active");
    assert.equal(staleNotification.closed, false);
  });

  it("keeps displayed cleared notifications while the backend retains the tag", async () => {
    const clearedNotification = {
      tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|cleared",
      closed: false,
      close() {
        this.closed = true;
      },
    };

    const { fetchRequests } = await serviceWorkerMessage({
      fetchBody: {
        activeTags: [],
        retainedTags: ["saved-commute-impact|commute_1|outbound|delay|delay-line-1|cleared"],
      },
      existingNotifications: [clearedNotification],
    });

    assert.equal(fetchRequests.at(-1).url, "/api/account/push/active");
    assert.equal(clearedNotification.closed, false);
  });

  it("closes cleared notifications after the backend retention window expires", async () => {
    const expiredClearedNotification = {
      tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|cleared",
      closed: false,
      close() {
        this.closed = true;
      },
    };

    const { fetchRequests } = await serviceWorkerMessage({
      fetchBody: {
        activeTags: [],
        retainedTags: [],
      },
      existingNotifications: [expiredClearedNotification],
    });

    assert.equal(fetchRequests.at(-1).url, "/api/account/push/active");
    assert.equal(expiredClearedNotification.closed, true);
  });

  it("does not show a stale active notification just because a cleared tag is retained", async () => {
    const { fetchRequests, shownNotifications } = await serviceWorkerPush({
      fetchBody: {
        notification: {
          title: "⚠️ Line 1 Yonge-University Delay",
          body: "Finch to Union.\n🕗 Jun 5, 10:20 AM",
          url: "/?panel=commutes&commute=commute_1",
          tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active",
          state: "ACTIVE",
          timestamp: "2026-06-05T15:00:00Z",
        },
        activeTags: [],
        retainedTags: ["saved-commute-impact|commute_1|outbound|delay|delay-line-1|cleared"],
      },
    });

    assert.equal(shownNotifications.length, 0);
    assert.equal(
      clientEventRequests(fetchRequests).some((request) => (
        request.tag === "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active"
        && request.stage === "pending_skipped"
      )),
      true,
    );
  });

  it("allows a pending active notification when the same batch also contains its clearance", async () => {
    const { shownNotifications } = await serviceWorkerPush({
      fetchBody: {
        notification: null,
        notifications: [
          {
            title: "⚠️ Line 1 Yonge-University Delay",
            body: "Finch to Union.\n🕗 Jun 5, 10:20 AM",
            url: "/?panel=commutes&commute=commute_1",
            tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active",
            state: "ACTIVE",
            timestamp: "2026-06-05T15:00:00Z",
          },
          {
            title: "✅ Line 1 Yonge-University Delay Cleared",
            body: "Service between Finch and Union stations has resumed.\n🕗 Jun 5, 11:00 AM",
            url: "/",
            tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|cleared",
            state: "CLEARED",
            timestamp: "2026-06-05T15:20:00Z",
          },
        ],
        activeTags: [],
        retainedTags: [
          "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active",
          "saved-commute-impact|commute_1|outbound|delay|delay-line-1|cleared",
        ],
      },
    });

    assert.equal(shownNotifications.length, 2);
  });

  it("does not show a stale active notification or generic fallback", async () => {
    const { shownNotifications } = await serviceWorkerPush({
      fetchBody: {
        notification: {
          title: "⚠️ Line 1 Yonge-University Reduced Speed Zone",
          body: "Glencairn to Lawrence West.\nAffects Work (Outbound).\n🕗 Jun 5, 10:20 AM",
          url: "/?panel=commutes&commute=commute_1",
          tag: "saved-commute-impact|commute_1|resolved-dedupe",
        },
        activeTags: [],
      },
    });

    assert.equal(shownNotifications.length, 0);
  });

  it("does not show a generic fallback when there is no pending notification", async () => {
    const { shownNotifications } = await serviceWorkerPush({
      fetchBody: {
        notification: null,
        activeTags: [],
      },
    });

    assert.equal(shownNotifications.length, 0);
  });

  it("shows the controlled fallback only when the pending API request fails", async () => {
    const { shownNotifications } = await serviceWorkerPush({ fetchOk: false, fetchStatus: 503 });

    assert.equal(shownNotifications.length, 1);
    assert.equal(shownNotifications[0].title, "⚠️ LineWatchTO Service Alert");
    assert.equal(
      shownNotifications[0].options.body,
      "Open LineWatchTO to view the latest service update.",
    );
    assert.equal(shownNotifications[0].options.renotify, true);
    assert.equal(shownNotifications[0].options.requireInteraction, true);
    assert.equal(shownNotifications[0].options.silent, false);
  });

  it("shows a fallback for unauthenticated or unknown push subscriptions to prevent Android Chrome revocation", async () => {
    const { shownNotifications } = await serviceWorkerPush({ fetchOk: false, fetchStatus: 401 });

    assert.equal(shownNotifications.length, 1);
    assert.equal(shownNotifications[0].title, "⚠️ LineWatchTO Service Alert");
  });

  it("shows a cleared saved-commute push with full attention even when the tag is no longer active", async () => {
    const { shownNotifications } = await serviceWorkerPush({
      fetchBody: {
        notification: {
          title: "✅ Line 1 Yonge-University Delay Cleared",
          body: "Service between Finch and Union stations has resumed.\nNo longer affects Work (Outbound).\n🕗 Jun 5, 11:00 AM",
          url: "/?panel=commutes&commute=commute_1",
          tag: "saved-commute-impact|commute_1|outbound|delay-line-1|cleared",
          state: "CLEARED",
          timestamp: "2026-06-05T15:00:00Z",
        },
        activeTags: [],
        retainedTags: ["saved-commute-impact|commute_1|outbound|delay-line-1|cleared"],
      },
    });

    assert.equal(shownNotifications.length, 1);
    assert.equal(shownNotifications[0].title, "✅ Line 1 Yonge-University Delay Cleared");
    assert.equal(
      shownNotifications[0].options.body,
      "Service between Finch and Union stations has resumed.\nNo longer affects Work (Outbound).\n🕗 Jun 5, 11:00 AM",
    );
    assert.equal(shownNotifications[0].options.tag, "saved-commute-impact|commute_1|outbound|delay-line-1|cleared");
    assert.equal(shownNotifications[0].options.renotify, true);
    assert.equal(shownNotifications[0].options.requireInteraction, true);
    assert.equal(shownNotifications[0].options.silent, false);
    assert.equal(shownNotifications[0].options.timestamp, Date.parse("2026-06-05T15:00:00Z"));
    assert.equal(shownNotifications[0].options.data.state, "CLEARED");
  });

  it("cleans stale saved-commute notifications when the app asks the service worker to reconcile", async () => {
    const staleNotification = {
      tag: "saved-commute-planned|commute_1|resolved-dedupe",
      closed: false,
      close() {
        this.closed = true;
      },
    };

    const { fetchRequests, shownNotifications } = await serviceWorkerMessage({
      existingNotifications: [staleNotification],
    });

    assert.equal(fetchRequests.at(-1).url, "/api/account/push/active");
    assert.equal(shownNotifications.length, 0);
    assert.equal(staleNotification.closed, true);
  });

  it("records notification click and close client events", async () => {
    const { fetchRequests, listeners } = await serviceWorkerPush({
      pushData: {
        title: "⚠️ Line 1 Yonge-University Delay",
        body: "Finch to Union.\nAffects Morning commute (Outbound).\n🕗 Jun 5, 10:20 AM",
        url: "/?panel=commutes&commute=commute_1",
        tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active",
        state: "ACTIVE",
        timestamp: "2026-06-05T15:00:00Z",
      },
    });

    const notification = {
      tag: "saved-commute-impact|commute_1|outbound|delay|delay-line-1|active",
      data: {
        state: "ACTIVE",
        url: "/?panel=commutes&commute=commute_1",
      },
      close() {},
    };

    const clickWaits = [];
    listeners.get("notificationclick")({
      notification,
      waitUntil: (promise) => {
        clickWaits.push(Promise.resolve(promise));
      },
    });
    await Promise.all(clickWaits);

    const closeWaits = [];
    listeners.get("notificationclose")({
      notification,
      waitUntil: (promise) => {
        closeWaits.push(Promise.resolve(promise));
      },
    });
    await Promise.all(closeWaits);

    const stages = clientEventRequests(fetchRequests).map((request) => request.stage);
    assert.equal(stages.includes("notification_click"), true);
    assert.equal(stages.includes("notification_close"), true);
  });

  it("serves an offline page that does not claim stale TTC service data is current", () => {
    assert.match(offlinePageSource, /LineWatchTO is offline/);
    assert.match(offlinePageSource, /<img src="\/assets\/linewatch\/pwa\/offline-icon-512\.png"/);
    assert.match(offlinePageSource, /Current TTC service cannot be verified while your device is offline\./);
    assert.match(offlinePageSource, /Reconnect and reopen the dashboard for fresh alerts, station details, and commute impact checks\./);
    assert.doesNotMatch(offlinePageSource, /last loaded service status/i);
    assert.doesNotMatch(offlinePageSource, /cached alerts/i);
  });

  it("prevents browser and CDN caching of the service worker script", () => {
    assert.match(nextConfigSource, /source:\s*['"]\/sw\.js['"]/);
    assert.match(nextConfigSource, /Content-Type/);
    assert.match(nextConfigSource, /application\/javascript; charset=utf-8/);
    assert.match(nextConfigSource, /Cache-Control/);
    assert.match(nextConfigSource, /no-cache, no-store, must-revalidate/);
    assert.match(nextConfigSource, /Service-Worker-Allowed/);
    assert.match(nextConfigSource, /X-Content-Type-Options/);
  });

  it("exposes a no-cache frontend version endpoint for app update checks", () => {
    assert.equal(existsSync(versionRouteUrl), true, "version.json route should exist");
    const versionRouteSource = readFileSync(versionRouteUrl, "utf8");

    assert.match(versionRouteSource, /lineWatchAppVersion/);
    assert.match(versionRouteSource, /lineWatchBuildLabel/);
    assert.match(versionRouteSource, /releaseNotePreviewForVersion/);
    assert.match(versionRouteSource, /releaseNote:/);
    assert.match(versionRouteSource, /NextResponse\.json/);
    assert.match(versionRouteSource, /Cache-Control/);
    assert.match(versionRouteSource, /no-store, no-cache, must-revalidate/);
    assert.match(versionRouteSource, /dynamic\s*=\s*"force-dynamic"/);
  });

  it("mounts an app update banner that compares the baked release identity to the version endpoint", () => {
    assert.equal(existsSync(appUpdateBannerUrl), true, "AppUpdateBanner should exist");
    const appUpdateBannerSource = readFileSync(appUpdateBannerUrl, "utf8");

    assert.match(layoutSource, /<AppUpdateBanner \/>/);
    assert.match(appUpdateBannerSource, /lineWatchAppVersion/);
    assert.match(appUpdateBannerSource, /lineWatchBuildLabel/);
    assert.match(appUpdateBannerSource, /shouldShowAppUpdate/);
    assert.match(appUpdateBannerSource, /appUpdateReleaseKey/);
    assert.match(appUpdateBannerSource, /\/version\.json/);
    assert.match(appUpdateBannerSource, /cache:\s*"no-store"/);
    assert.match(appUpdateBannerSource, /New Version Available/);
    assert.match(appUpdateBannerSource, /Update LineWatchTO to get the latest fixes and improvements\./);
    assert.match(appUpdateBannerSource, /releaseNote/);
    assert.match(appUpdateBannerSource, /View Changes/);
    assert.match(appUpdateBannerSource, /\/app-update\.html/);
    assert.match(appUpdateBannerSource, /panel=release-notes/);
    assert.match(appUpdateBannerSource, /Update Now/);
    assert.match(appUpdateBannerSource, /Later/);
    assert.match(appUpdateBannerSource, /sessionStorage/);
    assert.match(appUpdateBannerSource, /linewatch-dismissed-update-release/);
    assert.doesNotMatch(appUpdateBannerSource, /linewatch-dismissed-update-build/);
    assert.doesNotMatch(appUpdateBannerSource, /Installed:/);
    assert.doesNotMatch(appUpdateBannerSource, /Latest:/);
    assert.match(appUpdateBannerSource, /reloadLineWatchAppForUpdate/);
    assert.match(appUpdateBannerSource, /isUpdating/);
    assert.match(appUpdateBannerSource, /disabled=\{isUpdating\}/);
    assert.match(appUpdateBannerSource, /visibilitychange/);
    assert.match(appUpdateBannerSource, /setInterval/);
  });

  it("builds production frontend images from the package app version", () => {
    assert.match(prodBuildPushSource, /FRONTEND_APP_VERSION/);
    assert.match(prodBuildPushSource, /frontend\/package\.json/);
    assert.match(prodBuildPushSource, /NEXT_PUBLIC_LINEWATCH_APP_VERSION=\$FRONTEND_APP_VERSION/);
    assert.doesNotMatch(prodBuildPushSource, /NEXT_PUBLIC_LINEWATCH_APP_VERSION=0\.1\.0/);
  });

  it("routes app updates through a dedicated no-cache refresh page", async () => {
    assert.equal(existsSync(appUpdatePageUrl), true, "app update refresh page should exist");

    const { reloadLineWatchAppForUpdate } = await import("../src/app/local-app-reset.ts");
    const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
    const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const navigations = [];

    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: {
          href: "https://linewatch.test/?panel=more#tools",
          origin: "https://linewatch.test",
          replace: (url) => {
            navigations.push(url);
          },
          assign: (url) => {
            navigations.push(`assign:${url}`);
          },
        },
      },
    });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {},
    });

    try {
      await reloadLineWatchAppForUpdate();
    } finally {
      if (originalWindowDescriptor) {
        Object.defineProperty(globalThis, "window", originalWindowDescriptor);
      } else {
        delete globalThis.window;
      }

      if (originalNavigatorDescriptor) {
        Object.defineProperty(globalThis, "navigator", originalNavigatorDescriptor);
      } else {
        delete globalThis.navigator;
      }
    }

    assert.equal(navigations.length, 1);
    assert.doesNotMatch(navigations[0], /^assign:/);

    const navigationUrl = new URL(navigations[0]);
    assert.equal(navigationUrl.origin, "https://linewatch.test");
    assert.equal(navigationUrl.pathname, "/app-update.html");
    assert.equal(navigationUrl.searchParams.get("auto"), "1");
    assert.equal(navigationUrl.searchParams.get("source"), "update");
    assert.equal(navigationUrl.searchParams.get("return"), "/?panel=more#tools");
  });

  it("provides update and reset escape hatches without clearing auth cookies", () => {
    assert.equal(existsSync(localAppResetUrl), true, "local app reset helper should exist");
    assert.equal(existsSync(appUpdatePageUrl), true, "app update refresh page should exist");
    assert.equal(existsSync(devResetPageUrl), true, "dev reset page should exist");

    const localAppResetSource = readFileSync(localAppResetUrl, "utf8");
    const appUpdatePageSource = readFileSync(appUpdatePageUrl, "utf8");
    const devResetPageSource = readFileSync(devResetPageUrl, "utf8");

    assert.match(localAppResetSource, /reloadLineWatchAppForUpdate/);
    assert.match(localAppResetSource, /\/app-update\.html/);
    assert.match(localAppResetSource, /window\.location\.replace/);
    assert.match(localAppResetSource, /\/dev-reset\.html/);
    assert.match(localAppResetSource, /auto/);
    assert.match(localAppResetSource, /source/);
    assert.doesNotMatch(localAppResetSource, /document\.cookie/);

    assert.match(nextConfigSource, /source:\s*['"]\/app-update\.html['"]/);
    assert.match(nextConfigSource, /Clear-Site-Data/);
    assert.match(nextConfigSource, /"cache"/);
    assert.match(appUpdatePageSource, /LineWatchTO App Update/);
    assert.match(appUpdatePageSource, /Preparing update/);
    assert.match(appUpdatePageSource, /Refreshing app shell/);
    assert.match(appUpdatePageSource, /Reloading dashboard/);
    assert.match(appUpdatePageSource, /navigator\.serviceWorker\.getRegistrations/);
    assert.match(appUpdatePageSource, /registration\.update/);
    assert.match(appUpdatePageSource, /registration\.unregister/);
    assert.match(appUpdatePageSource, /window\.caches\.keys/);
    assert.match(appUpdatePageSource, /linewatch-update/);
    assert.match(appUpdatePageSource, /URLSearchParams/);
    assert.match(appUpdatePageSource, /autoRunUpdate/);
    assert.match(appUpdatePageSource, /window\.location\.replace\(returnUrl\.href\)/);
    assert.doesNotMatch(appUpdatePageSource, /Consolidated Recovery Log/);
    assert.doesNotMatch(appUpdatePageSource, /Finalizing Control Dashboard/);
    assert.doesNotMatch(appUpdatePageSource, /localStorage\.clear/);
    assert.doesNotMatch(appUpdatePageSource, /sessionStorage\.clear/);
    assert.doesNotMatch(appUpdatePageSource, /document\.cookie/);

    assert.match(nextConfigSource, /source:\s*['"]\/dev-reset\.html['"]/);
    assert.match(nextConfigSource, /Clear-Site-Data/);
    assert.match(nextConfigSource, /"cache", "storage"/);

    assert.match(devResetPageSource, /LineWatchTO Cache Reset/);
    assert.match(devResetPageSource, /navigator\.serviceWorker\.getRegistrations/);
    assert.match(devResetPageSource, /window\.caches\.keys/);
    assert.match(devResetPageSource, /indexedDB\.deleteDatabase/);
    assert.match(devResetPageSource, /localStorage\.clear/);
    assert.match(devResetPageSource, /sessionStorage\.clear/);
    assert.match(devResetPageSource, /linewatch-reset/);
    assert.match(devResetPageSource, /URLSearchParams/);
    assert.match(devResetPageSource, /autoRunReset/);
    assert.match(devResetPageSource, /window\.location\.replace\(resetUrl\.href\)/);
    assert.doesNotMatch(devResetPageSource, /document\.cookie/);
    assert.doesNotMatch(nextConfigSource, /Clear-Site-Data[\s\S]*"cookies"/);
  });

  it("LineWatchShell reads URLSearchParams, opens panels, and focuses concrete impacts on the map", () => {
    const shellSource = readShellSource();
    assert.match(shellSource, /URLSearchParams/);
    assert.match(shellSource, /window\.location\.search/);
    assert.match(shellSource, /panel=notifications/);
    assert.match(shellSource, /panel=commutes/);
    assert.match(shellSource, /panel=alerts/);
    assert.match(shellSource, /panel=delays/);
    assert.match(shellSource, /panel=reduced-speed-zones/);
    assert.match(shellSource, /panel=closures/);
    // Concrete impact targets resolve in notification-target.ts (tested there) before focusing the map.
    assert.match(shellSource, /parseNavigationDeepLinks\(params/);
    assert.match(shellSource, /parseNotificationTarget\(params\)/);
    assert.match(shellSource, /resolveNotificationTarget\(target/);
    assert.match(shellSource, /setSelection\(destination\.selection\)/);
    assert.match(shellSource, /setMobileInspectorDetent\("details-focus"\)/);
    assert.match(shellSource, /setActiveView\("map"\)/);
  });
});


describe("versioned map caching", () => {
  const cachedResponse = { source: "cached-map" };
  const networkResponse = { ok: true, source: "new-map", clone() { return this; } };

  it("opens cached release map assets without a network round trip", async () => {
    for (const path of ["ttc-subway-map-custom.svg", "regional-rail-map.svg", "raster-maps/regional-labels-dark-mobile.png"]) {
      const result = await serviceWorkerFetch(`https://linewatch.test/assets/linewatch/${path}?v=release-a`, { cachedResponse, networkResponse });
      assert.equal(result.response, cachedResponse);
      assert.equal(result.networkRequests, 0);
    }
  });

  it("fetches and caches a release map missing from the cache", async () => {
    const result = await serviceWorkerFetch("https://linewatch.test/assets/linewatch/regional-rail-map.svg?v=release-b", { networkResponse });
    assert.equal(result.response, networkResponse);
    assert.equal(result.networkRequests, 1);
    assert.deepEqual(result.cacheWrites, [networkResponse]);
  });

  it("keeps unversioned and local development maps network-first", async () => {
    for (const suffix of ["", "?v=local", "?v=dev"]) {
      const result = await serviceWorkerFetch(`https://linewatch.test/assets/linewatch/regional-rail-map.svg${suffix}`, { cachedResponse, networkResponse });
      assert.equal(result.response, networkResponse);
      assert.equal(result.networkRequests, 1);
    }
  });
});
