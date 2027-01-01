import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { otherRevisionRewrites, pngReleaseRewrites, readAssetRevisions } from "../scripts/asset-revisions.mjs";

const source = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
const ORIGIN = "https://linewatch.test";
const DAY = 24 * 60 * 60 * 1000;
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const PAGE = "/_next/static/chunks/0chh_t9e6oj_q.js";
const LAZY = "/_next/static/chunks/1dab34qy2i9s1.js";
const STYLE = "/_next/static/chunks/0-ijw8x0hixmd.css";
const FONT = "/_next/static/media/0cf59eab48edcde1-s.1477xht2ue467.woff2";
const MANIFEST = "/_next/static/build-TfctsWXpff2fKS/_buildManifest.js";
const MAP = "/assets/linewatch/raster-maps/ttc-labels-dark-mobile.webp";
const REVISION = "a".repeat(16);

/** Cache Storage kept across workers, as a browser keeps it across releases. */
function cacheStorage() {
  const stores = new Map();
  const href = (key) => new URL(typeof key === "string" ? key : key.url, ORIGIN).href;
  const same = (stored, wanted, ignoreSearch) => ignoreSearch
    ? stored.split("?")[0] === wanted.split("?")[0] : stored === wanted;
  const storage = { stores, full: false, fetcher: null, writes: 0 };
  const open = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const entries = stores.get(name);
    const cache = {
      match: async (key, { ignoreSearch } = {}) => [...entries].find(([stored]) => same(stored, href(key), ignoreSearch))?.[1].clone(),
      matchAll: async (key, { ignoreSearch } = {}) => [...entries].filter(([stored]) => same(stored, href(key), ignoreSearch)).map(([, response]) => response.clone()),
      put: async (key, response) => {
        const body = await response.arrayBuffer();
        if (storage.full) throw new DOMException("full", "QuotaExceededError");
        storage.writes += 1;
        entries.set(href(key), new Response(body, { headers: response.headers }));
      },
      add: async (url) => cache.addAll([url]),
      addAll: async (urls) => {
        const responses = await Promise.all(urls.map((url) => storage.fetcher(url)));
        if (responses.some((response) => !response.ok)) throw new TypeError("addAll failed");
        await Promise.all(urls.map((url, index) => cache.put(url, responses[index])));
      },
      keys: async () => [...entries.keys()].map((url) => new Request(url)),
      delete: async (key) => entries.delete(href(key)),
    };
    return cache;
  };
  storage.api = {
    open: async (name) => open(name),
    has: async (name) => stores.has(name),
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
    match: async (key, options = {}) => {
      for (const name of options.cacheName ? [options.cacheName] : stores.keys()) {
        const found = stores.has(name) && await open(name).match(key, options);
        if (found) return found;
      }
    },
  };
  storage.seed = (name, files) => Promise.all(Object.entries(files).map(([url, body]) => open(name).put(url, file(url, body))));
  storage.paths = (name) => [...(stores.get(name)?.keys() ?? [])].map((url) => url.slice(ORIGIN.length)).sort();
  return storage;
}

function file(url, body, { status = 200, type, age = 0 } = {}) {
  const types = { js: "application/javascript", css: "text/css", png: "image/png", webp: "image/webp", svg: "image/svg+xml", woff2: "font/woff2" };
  return new Response(body, { status, headers: {
    "content-type": type ?? types[url.split("?")[0].split(".").at(-1)] ?? "text/html; charset=utf-8",
    date: new Date(Date.now() - age).toUTCString(),
  } });
}

/** A server for one release: its files by path, and what was asked of it. */
function server({ build, files, art = { [`${MAP}?v=${REVISION}`]: "map" }, scripts = [PAGE, STYLE] }) {
  const requests = [];
  const offline = scripts.map((script) => `<script src="${script}?dpl=${build}"></script>`).join("")
    + `<script id="linewatch-offline-map-art" type="application/json">${JSON.stringify(Object.fromEntries(Object.entries(art).map(([url, body]) => [url, sha256(body)])))}</script>`;
  const fetcher = async (request) => {
    const url = new URL(typeof request === "string" ? request : request.url, ORIGIN);
    const address = url.pathname + url.search;
    requests.push(address);
    if (url.pathname === "/offline") return file(address, offline);
    if (url.pathname === "/") return file(address, `${build}${scripts.map((script) => `<script src="${script}?dpl=${build}"></script>`).join("")}<link rel="preload" href="${Object.keys(art)[0]}"/>`);
    const body = art[address] ?? files[url.pathname];
    if (body !== undefined) return file(address, body);
    return url.pathname.startsWith("/_next/") || url.pathname.includes("raster-maps") ? file(address, "gone", { status: 404, type: "text/html" }) : file(address, "icon");
  };
  return { build, fetcher, requests, downloads: () => requests.filter((url) => /_next|raster-maps/.test(url)) };
}

function worker(storage, release, registration = {}) {
  const listeners = new Map();
  storage.fetcher = release.fetcher;
  runInNewContext(source, {
    URL, Response, Request, AbortSignal, Promise, Date, crypto, Uint8Array, fetch: release.fetcher, caches: storage.api,
    self: {
      location: new URL(`${ORIGIN}/sw.js?build=${release.build}`),
      addEventListener: (name, listener) => listeners.set(name, listener),
      clients: { claim: async () => undefined, matchAll: async () => [] },
      registration: { pushManager: { getSubscription: async () => null }, ...registration },
    },
  });
  const dispatch = async (type, extra = {}, early = false) => {
    const waits = [];
    let answer;
    listeners.get(type)({ ...extra, waitUntil: (promise) => waits.push(promise), respondWith: (promise) => { answer = promise; } });
    const response = await answer;
    if (early) return response;
    // Work may be added while the answer is prepared.
    for (let index = 0; index < waits.length; index += 1) await waits[index];
    return response;
  };
  return {
    install: () => dispatch("install"),
    activate: () => dispatch("activate"),
    send: (data) => dispatch("message", { data }),
    open: ({ early = false } = {}) => dispatch("fetch", { request: { url: `${ORIGIN}/`, method: "GET", mode: "navigate" } }, early),
    get: (url) => dispatch("fetch", { request: new Request(ORIGIN + url) }),
  };
}
const script = (build) => ({ scriptURL: `${ORIGIN}/sw.js?build=${build}` });
const FILES = { [PAGE]: "page", [LAZY]: "lazy", [STYLE]: `@font-face{src:url(..${FONT.slice("/_next/static".length)}?dpl=x)}`, [FONT]: "font" };
const release = (build, files = FILES, art) => server({ build, files, ...(art ? { art } : {}) });
const cacheOf = (build) => `linewatch-pwa-v4-release-${build}`;
const STATIC = "linewatch-pwa-v4-static";

async function run(storage, server, registration) {
  const instance = worker(storage, server, registration);
  await instance.install();
  await instance.activate();
  return instance;
}

test("a release with the same files downloads none of them again", async () => {
  const storage = cacheStorage();
  await (await run(storage, release("one"))).get(`${LAZY}?dpl=one`);
  const two = release("two");
  const next = await run(storage, two, { active: script("one") });
  assert.equal(await (await next.get(`${LAZY}?dpl=two`)).text(), "lazy");
  await next.get(`${MAP}?v=${REVISION}`);
  assert.deepEqual(two.downloads(), []);
  assert.deepEqual(storage.paths(cacheOf("two")), ["/__linewatch/release", STYLE, PAGE, LAZY, FONT].sort());
});

test("only files whose name or drawing changed are downloaded", async () => {
  const storage = cacheStorage();
  await run(storage, release("one"));
  const changed = "/_next/static/chunks/3-13fhozj3zgd.js";
  const map = `${MAP}?v=${"b".repeat(16)}`;
  const two = server({ build: "two", files: { ...FILES, [changed]: "new" }, art: { [map]: "new map" }, scripts: [PAGE, STYLE, changed] });
  await run(storage, two);
  assert.deepEqual(two.downloads().sort(), [`${changed}?dpl=two`, map].sort());
});

test("a build file named the same in every release keeps its complete address", async () => {
  const storage = cacheStorage();
  const first = await run(storage, release("one", { ...FILES, [MANIFEST]: "manifest one" }));
  assert.equal(await (await first.get(`${MANIFEST}?dpl=one`)).text(), "manifest one");
  const second = await run(storage, release("two", { ...FILES, [MANIFEST]: "manifest two" }));
  assert.equal(await (await second.get(`${MANIFEST}?dpl=two`)).text(), "manifest two");
  assert.equal(await (await second.get(`${MANIFEST}?dpl=one`)).text(), "manifest one");
});

test("this release and the one that ran before it stay; older ones go with everything only they used", async () => {
  const storage = cacheStorage();
  const label = `/assets/linewatch/logo.svg?dpl=`;
  for (const [index, build] of ["one", "two", "three"].entries()) {
    const revision = String(index).repeat(16);
    const instance = await run(storage, release(build, FILES, { [`${MAP}?v=${revision}`]: `map ${build}` }));
    await instance.get(label + build);
  }
  assert.deepEqual([...storage.stores.keys()].filter((name) => name.includes("-release-")), [cacheOf("two"), cacheOf("three")]);
  assert.deepEqual([...storage.stores.keys()].filter((name) => name.endsWith("-shell")), ["linewatch-pwa-v4-three-shell"]);
  assert.deepEqual(storage.paths(STATIC), [`${label}three`, `${label}two`, `${MAP}?v=${"1".repeat(16)}`, `${MAP}?v=${"2".repeat(16)}`].sort());
});

test("a release that was installed but never ran is not mistaken for the previous one", async () => {
  const storage = cacheStorage();
  await run(storage, release("one"));
  await worker(storage, release("skipped"), { active: script("one") }).install();
  await run(storage, release("three"), { active: script("one") });
  assert.deepEqual([...storage.stores.keys()].filter((name) => name.includes("-release-")), [cacheOf("one"), cacheOf("three")]);
});

test("activation leaves a newer release that is still installing alone", async () => {
  const storage = cacheStorage();
  await run(storage, release("one"));
  const two = worker(storage, release("two"));
  await two.install();
  await worker(storage, release("three")).install();
  storage.fetcher = null;
  await worker(storage, release("two"), { installing: script("three") }).activate();
  assert.ok(storage.stores.has(cacheOf("three")) && storage.stores.has("linewatch-pwa-v4-three-shell"));
  assert.ok(storage.stores.has(cacheOf("one")));
});

test("a tab still on the old release gets its own files from the new worker, offline too", async () => {
  const storage = cacheStorage();
  const old = "/_next/static/chunks/2n9440-ph3xg2.js";
  await (await run(storage, release("one", { ...FILES, [old]: "only in one" }))).get(`${old}?dpl=one`);
  const two = release("two");
  const next = await run(storage, two);
  assert.equal(await (await next.get(`${old}?dpl=one`)).text(), "only in one");
  assert.deepEqual(two.downloads(), []);
  assert.ok(!storage.paths(cacheOf("two")).includes(old));
  // A file the new server no longer has fails, so the page's own recovery can reload it.
  assert.equal((await next.get(`${LAZY}?dpl=one`)).ok, true);
  assert.equal((await next.get("/_next/static/chunks/2r6esao6brvmj.js?dpl=one")).type, "error");
});

test("a worker that outlives several deploys keeps only its own, the previous and the newest release", async () => {
  const storage = cacheStorage();
  await run(storage, release("one"));
  const instance = await run(storage, release("two"));
  for (const build of ["three", "four", "five"]) await instance.get(`${PAGE}?dpl=${build}`);
  assert.deepEqual([...storage.stores.keys()].filter((name) => name.includes("-release-")), ["one", "two", "five"].map(cacheOf));
});

test("a failed install leaves the running release complete, and the next try downloads only the rest", async () => {
  const storage = cacheStorage();
  const running = await run(storage, release("one"));
  const before = storage.paths(cacheOf("one"));
  const added = "/_next/static/chunks/3-13fhozj3zgd.js";
  const extra = "/_next/static/chunks/3lgla3_vjf_4l.js";
  const make = (files) => server({ build: "two", files, scripts: [PAGE, STYLE, added, extra] });
  await assert.rejects(worker(storage, make({ ...FILES, [added]: "added" })).install(), /unavailable/);
  assert.deepEqual(storage.paths(cacheOf("one")), before);
  assert.equal(await (await running.get(`${PAGE}?dpl=one`)).text(), "page");
  assert.equal(storage.paths("linewatch-pwa-v4-two-shell").includes("/offline"), false);
  const retry = make({ ...FILES, [added]: "added", [extra]: "extra" });
  await worker(storage, retry).install();
  assert.deepEqual(retry.downloads(), [`${extra}?dpl=two`]);
});

test("full storage fails the install but never a page's own file", async () => {
  const storage = cacheStorage();
  const instance = await run(storage, release("one"));
  storage.full = true;
  assert.equal(await (await instance.get(`${LAZY}?dpl=one`)).text(), "lazy");
  assert.equal(await (await instance.get(`${LAZY}?dpl=two`)).text(), "lazy");
  await assert.rejects(worker(storage, release("two")).install(), /full/);
  assert.equal(await (await instance.get(`${PAGE}?dpl=one`)).text(), "page");
});

test("a page answered for a script or map is never stored", async () => {
  const storage = cacheStorage();
  const portal = { build: "one", fetcher: async (request) => file(typeof request === "string" ? request : request.url, "<html>sign in", { type: "text/html" }) };
  const instance = worker(storage, portal);
  await instance.get(`${LAZY}?dpl=one`);
  await instance.get(`${MAP}?v=${REVISION}`);
  assert.deepEqual([...storage.stores.values()].flatMap((entries) => [...entries.keys()]), []);
});

test("a stored file is read again after a month, without making the page wait", async () => {
  const storage = cacheStorage();
  const instance = await run(storage, release("one"));
  for (const [cache, url] of [[cacheOf("one"), PAGE], [STATIC, `${MAP}?v=${REVISION}`]]) {
    storage.stores.get(cache).set(ORIGIN + url, file(url, "damaged", { age: 31 * DAY }));
    const address = cache === STATIC ? url : `${url}?dpl=one`;
    assert.equal(await (await instance.get(address)).text(), "damaged");
    assert.notEqual(await (await instance.get(address)).text(), "damaged");
  }
});

test("the first upgrade from the shared cache moves the running release and checks old map copies", async () => {
  const storage = cacheStorage();
  await storage.seed("linewatch-pwa-v4-old-shell", { "/offline": "old shell", [MAP]: "map", [`${PAGE}?dpl=old`]: "page" });
  await storage.seed(STATIC, {
    [`${LAZY}?dpl=ancient`]: "lazy", [`${LAZY}?dpl=old`]: "lazy", [`${STYLE}?dpl=new`]: FILES[STYLE], [`${FONT}?dpl=old`]: "font",
    [`${MAP}?v=ancient`]: "map", [`${MAP}?v=old`]: "map", "/data/schedule/manifest.json": "{}",
  });
  const update = release("new");
  const next = await run(storage, update, { active: script("old") });
  assert.deepEqual(update.downloads(), []);
  assert.deepEqual([...storage.stores.keys()].sort(), ["linewatch-pwa-v4-new-shell", cacheOf("new"), cacheOf("old"), STATIC].sort());
  assert.deepEqual(storage.paths(STATIC), [`${MAP}?v=${REVISION}`, `${MAP}?v=old`, "/data/schedule/manifest.json"].sort());
  assert.equal(await (await next.get(`${LAZY}?dpl=old`)).text(), "lazy");
});

test("an old copy of another drawing is not adopted, and a wrong download fails the install", async () => {
  const storage = cacheStorage();
  await storage.seed("linewatch-pwa-v4-old-shell", { [MAP]: "last year's map" });
  const good = release("new");
  await run(storage, good, { active: script("old") });
  assert.deepEqual(good.requests.filter((url) => url.startsWith(MAP)), [`${MAP}?v=${REVISION}`]);
  assert.equal(await (await storage.api.match(`${MAP}?v=${REVISION}`)).text(), "map");
  const wrong = release("newer", FILES, { [`${MAP}?v=${"c".repeat(16)}`]: "expected" });
  const fetcher = wrong.fetcher;
  wrong.fetcher = (request) => String(request.url ?? request).includes("raster-maps") ? Promise.resolve(file(MAP, "other")) : fetcher(request);
  await assert.rejects(worker(storage, wrong).install(), /Map art unavailable/);
});

test("offline, an uncached resolution uses the compact map of the same drawing only", async () => {
  const storage = cacheStorage();
  await run(storage, release("one"));
  const instance = worker(storage, { build: "one", fetcher: async () => { throw new TypeError("offline"); } });
  const balanced = MAP.replace("-mobile", "-balanced");
  assert.equal(await (await instance.get(`${balanced}?v=${REVISION}`)).text(), "map");
  assert.equal((await instance.get(`${balanced}?v=${"b".repeat(16)}`)).type, "error");
});

test("a tab from the PNG releases keeps its maps offline once the WebP worker takes over", async () => {
  const PNG = MAP.replace(".webp", ".png"), OLD = "c".repeat(16);
  const storage = cacheStorage();
  await run(storage, release("one", FILES, { [`${PNG}?v=${OLD}`]: "png" }));
  await run(storage, release("two", FILES, { [`${MAP}?v=${REVISION}`]: "webp" }));
  const instance = worker(storage, { build: "two", fetcher: async () => { throw new TypeError("offline"); } });
  assert.equal(await (await instance.get(`${PNG.replace("-mobile", "-balanced")}?v=${OLD}`)).text(), "png");
  assert.equal(await (await instance.get(`${MAP.replace("-mobile", "-balanced")}?v=${REVISION}`)).text(), "webp");
});

test("returning to the app writes nothing it already holds", async () => {
  const storage = cacheStorage();
  const instance = await run(storage, release("one"));
  const loaded = [`${PAGE}?dpl=one`, `${LAZY}?dpl=one`, `${MAP}?v=${REVISION}`, "/assets/linewatch/logo.svg?dpl=one", "/assets/linewatch/parking.svg"];
  const message = { type: "linewatch-cache-loaded-assets", urls: loaded.map((url) => ORIGIN + url) };
  storage.writes = 0;
  await instance.send(message);
  assert.equal(storage.writes, 2, "the lazy file and the labelled logo were not held yet");
  await instance.send(message);
  assert.equal(storage.writes, 2);
});

test("an update stores its own start page before it takes over; a first visit does not ask for it", async () => {
  const storage = cacheStorage();
  const first = release("one");
  await worker(storage, first).install();
  assert.equal(first.requests.includes("/"), false);
  const two = release("two");
  const updated = worker(storage, two, { active: script("one") });
  await updated.install();
  await updated.activate();
  const offline = worker(storage, { build: "two", fetcher: async () => { throw new TypeError("offline"); } });
  assert.match(await (await offline.open()).text(), /^two/);
});

test("an update whose start page cannot be read still installs", async () => {
  const storage = cacheStorage();
  await run(storage, release("one"));
  const two = release("two");
  const fetcher = (request) => request === "/" ? Promise.reject(new TypeError("dropped")) : two.fetcher(request);
  await worker(storage, { ...two, fetcher }, { active: script("one") }).install();
  assert.ok(storage.paths("linewatch-pwa-v4-two-shell").includes("/offline"));
});

test("a changed preference also reaches the release waiting to take over", async () => {
  const messages = [];
  const waiting = { ...script("two"), postMessage: (message) => messages.push(message.type) };
  await worker(cacheStorage(), release("one"), { waiting }).send({ type: "linewatch-refresh-launch-shell" });
  assert.deepEqual(messages, ["linewatch-refresh-launch-shell"]);
});

test("a newer start page replaces the stored one only once its files are held", async () => {
  const storage = cacheStorage();
  const one = release("one");
  const instance = await run(storage, one);
  assert.match(await (await instance.open()).text(), /^one/);
  const added = "/_next/static/chunks/3-13fhozj3zgd.js";
  const map = `${MAP}?v=${"b".repeat(16)}`;
  const deploy = (files) => server({ build: "two", files, art: { [map]: "new map" }, scripts: [PAGE, added] });
  // The connection drops after the page and before its code; this worker's fetch is the browser's.
  const broken = worker(storage, { ...deploy(FILES), build: "one" });
  await broken.open();
  assert.match(await (await broken.open()).text(), /^one/);
  const complete = deploy({ ...FILES, [added]: "added" });
  const online = worker(storage, { ...complete, build: "one" });
  await online.open();
  assert.match(await (await online.open()).text(), /^two/);
  // The first try already stored the map, and the release before held the rest.
  assert.deepEqual(complete.downloads(), [`${added}?dpl=two`]);
  const offline = worker(storage, { build: "one", fetcher: async () => { throw new TypeError("offline"); } });
  assert.match(await (await offline.open()).text(), /^two/);
  assert.equal(await (await offline.get(`${added}?dpl=two`)).text(), "added");
  // Loading a third release's files must not remove those of the start page still in use.
  await worker(storage, { ...release("three"), build: "one" }).get(`${LAZY}?dpl=three`);
  assert.ok(storage.stores.has(cacheOf("two")));
});

// The release after this one may ship its planes as WebP, and this worker is still in charge when it arrives.
test("a start page whose maps are WebP is stored only once they are held, and they work offline", async () => {
  const storage = cacheStorage();
  const webp = `${MAP.replace(".png", ".webp")}?v=${"b".repeat(16)}`;
  const two = release("two", FILES, { [webp]: "webp" });
  await run(storage, release("one"));
  const cut = async (request) => {
    if (String(request.url ?? request).includes("raster-maps")) throw new TypeError("connection lost");
    return two.fetcher(request);
  };
  const offline = { build: "one", fetcher: async () => { throw new TypeError("offline"); } };
  await worker(storage, { build: "one", fetcher: cut }).open();
  assert.doesNotMatch(await (await worker(storage, offline).open()).text(), /^two/);
  await worker(storage, { build: "one", fetcher: two.fetcher }).open();
  assert.match(await (await worker(storage, offline).open()).text(), /^two/);
  assert.equal(await (await worker(storage, offline).get(webp)).text(), "webp");
  assert.equal(await (await worker(storage, offline).get(webp.replace("-mobile", "-desktop"))).text(), "webp");
});

test("an offline page from a deploy made during the install keeps its files", async () => {
  const storage = cacheStorage();
  await run(storage, { ...release("two"), build: "one" });
  const offline = worker(storage, { build: "one", fetcher: async () => { throw new TypeError("offline"); } });
  assert.match(await (await offline.open()).text(), /dpl=two/);
  assert.equal(await (await offline.get(`${PAGE}?dpl=two`)).text(), "page");
});

test("the first visit does not wait for its files to be stored", async () => {
  const storage = cacheStorage();
  const one = release("one");
  let arrive;
  const held = new Promise((resolve) => { arrive = resolve; });
  const instance = worker(storage, { build: "one", fetcher: async (request) => {
    if (String(request.url ?? request).includes("/_next/")) await held;
    return one.fetcher(request);
  } });
  const answer = instance.open({ early: true });
  assert.match(await (await answer).text(), /^one/);
  arrive();
});

const publicDirectory = fileURLToPath(new URL("../public", import.meta.url));

test("each address follows its own content, and the offline list matches the files", () => {
  const root = mkdtempSync(path.join(tmpdir(), "linewatch-asset-revisions-"));
  try {
    const assets = path.join(root, "assets/linewatch");
    for (const folder of ["raster-maps", "geographic"]) mkdirSync(path.join(assets, folder), { recursive: true });
    const write = (name, body) => writeFileSync(path.join(assets, name), body);
    write("ttc-subway-map-custom.svg", "ttc"); write("regional-rail-map.svg", "regional");
    write("raster-maps/ttc-labels-dark-mobile.webp", "1"); write("raster-maps/regional-labels-dark-mobile.webp", "2");
    write("raster-maps/ttc-labels-dark-desktop.webp", "3");
    write("geographic/ttc-catalog.json", "{}"); write("geographic/regional-catalog.json", "{}");
    const before = readAssetRevisions(root).revisions;
    assert.deepEqual(readAssetRevisions(root).revisions, before);
    write("raster-maps/ttc-labels-dark-desktop.webp", "4"); write("geographic/ttc-catalog.json", "[]");
    const after = readAssetRevisions(root).revisions;
    const changed = Object.keys(before).filter((prefix) => before[prefix] !== after[prefix]).map((prefix) => prefix.slice("/assets/linewatch/".length));
    assert.deepEqual(changed, ["ttc-subway-map-custom.svg", "raster-maps/ttc-", "geographic/ttc-catalog.json"]);
    assert.equal(after["/assets/linewatch/ttc-subway-map-custom.svg"], after["/assets/linewatch/raster-maps/ttc-"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  const { offlineMapArt } = readAssetRevisions(publicDirectory);
  // Two SVGs, and four TTC and three GO/UP planes in three themes.
  assert.equal(Object.keys(offlineMapArt).length, 2 + (4 + 3) * 3);
  for (const [url, digest] of Object.entries(offlineMapArt)) {
    assert.equal(sha256(readFileSync(path.join(publicDirectory, url.split("?")[0]))), digest);
  }
});

test("the server refuses another revision but still answers release labels", () => {
  const { revisions } = readAssetRevisions(publicDirectory);
  for (const { has, missing } of otherRevisionRewrites(revisions)) {
    const refused = (value) => new RegExp(`^${has[0].value}$`).test(value) && !new RegExp(`^${missing[0].value}$`).test(value);
    assert.equal(refused(missing[0].value), false);
    assert.equal(refused("0123456789abcdef"), true);
    assert.equal(refused("prod-3346ff22f02f"), false);
  }
});

test("earlier releases' PNG addresses answer with the same drawing as WebP, and only with it", () => {
  const { revisions } = readAssetRevisions(publicDirectory);
  const pngs = pngReleaseRewrites(revisions);
  assert.equal(pngs.length, 2, "a changed drawing ends this: delete PNG_RELEASES and this test");
  for (const [prefix, png] of [["ttc-", "92220e02593aa730"], ["regional-", "febc32cf15c2f99e"]]) {
    const raster = `/assets/linewatch/raster-maps/${prefix}`;
    const accepted = otherRevisionRewrites(revisions).filter(({ missing }) => new RegExp(`^${missing[0].value}$`).test(png));
    // The set's SVG as well: the same bytes, which an old tab asks for with its images.
    assert.equal(accepted.length, 2);
    assert.ok(accepted.some(({ source }) => source === `${raster}:file`));
    assert.deepEqual(pngReleaseRewrites({ ...revisions, [raster]: "0".repeat(16) }).filter(({ source }) => source.startsWith(raster)), []);
  }
});

test("pages address maps and geographic files by revision, and anything else by release", async () => {
  process.env.NEXT_PUBLIC_LINEWATCH_ASSET_REVISIONS = JSON.stringify({ "/assets/linewatch/raster-maps/ttc-": REVISION });
  try {
    const { lineWatchBuildLabel, releaseAssetUrl } = await import("../src/app/app-build.ts?revisions");
    assert.equal(releaseAssetUrl(MAP), `${MAP}?v=${REVISION}`);
    assert.equal(releaseAssetUrl("/assets/linewatch/other.json"), `/assets/linewatch/other.json?v=${lineWatchBuildLabel}`);
  } finally {
    delete process.env.NEXT_PUBLIC_LINEWATCH_ASSET_REVISIONS;
  }
});
