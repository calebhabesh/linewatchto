import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  getSurfaceNotices,
  fallbackSurfaceNotices,
  isGoBusNotice,
  readServiceNoticesList,
  regionalNoticeContent,
  saveServiceNoticesList,
  scheduleAnnouncementRoutes,
  SERVICE_NOTICES_LIST_STORAGE_KEY,
  surfaceNoticeServiceLabel,
} from "../src/app/surface-notice-data.ts";

it("keeps a line's timetable about the line when Metrolinx also posted it for corridor buses", () => {
  // Dec. 2026: 534406 (LE) folded with its copy for routes 88-96; 534408 (ST) with 70 and 71.
  assert.deepEqual(scheduleAnnouncementRoutes(["LE", "88", "90", "92", "94", "96"]), {
    published: ["LE"],
    alsoForGoBus: ["88", "90", "92", "94", "96"],
  });
  assert.deepEqual(scheduleAnnouncementRoutes(["ST", "70", "71"]), { published: ["ST"], alsoForGoBus: ["70", "71"] });
  assert.deepEqual(scheduleAnnouncementRoutes(["LW", "KI"]), { published: ["LW", "KI"], alsoForGoBus: [] });
  // A timetable posted only for buses was published for them.
  assert.deepEqual(scheduleAnnouncementRoutes(["30", "31"]), { published: ["30", "31"], alsoForGoBus: [] });
  assert.deepEqual(scheduleAnnouncementRoutes([]), { published: [], alsoForGoBus: [] });
});

it("labels regional schedule notices without claiming they are bus-only", () => {
  assert.equal(surfaceNoticeServiceLabel({ routeType: "GO Bus", routeIds: ["30"] }), "Bus");
  assert.equal(surfaceNoticeServiceLabel({ routeType: "GO / UP", routeIds: ["30", "31"], scheduleAnnouncement: true }), "GO / UP");
});

it("puts a notice about numbered GO routes only under GO Bus, as Alert History's mode does", () => {
  const go = (routeIds, routeType = "GO / UP") => ({ routeType, routeIds });
  for (const notice of [go(["31"], "GO Bus"), go([], "GO Bus"), go(["56"]), go(["27", "25C"])]) {
    assert.equal(isGoBusNotice(notice), true);
    assert.equal(regionalNoticeContent(notice), "bus");
  }
  // A train notice that also names buses stays with the trains; so does one that names nothing.
  for (const notice of [go(["LW", "18"]), go(["UP"]), go([])]) {
    assert.equal(isGoBusNotice(notice), false);
    assert.equal(regionalNoticeContent(notice), "notices");
  }
  assert.equal(isGoBusNotice(go(["29"], "Bus")), false, "TTC route 29 is not a GO bus");
});

describe("surface notice data adapter", () => {
  it("uses same-origin API by default", async () => {
    const requests = [];
    const response = await getSurfaceNotices({
      fetcher: async (input) => {
        requests.push(input);
        return new Response(
          JSON.stringify({
            generatedAt: "2026-06-14T15:40:00Z",
            fresh: true,
            source: "TTC Live Alerts",
            categories: [],
            notices: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
    });

    assert.equal(response.source, "backend");
    assert.equal(response.data.fresh, true);
    assert.equal(requests[0], "/api/surface-notices");
  });

  it("appends category and query when requested", async () => {
    const requests = [];
    const response = await getSurfaceNotices({
      category: "bypass",
      query: "509",
      fetcher: async (input) => {
        requests.push(input);
        return new Response(
          JSON.stringify({
            generatedAt: "2026-06-14T15:40:00Z",
            fresh: true,
            source: "TTC Live Alerts",
            categories: [],
            notices: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
    });

    assert.equal(response.source, "backend");
    assert.equal(requests[0], "/api/surface-notices?category=bypass&query=509");
  });

  it("requests the regional notice collection when GO/UP mode is active", async () => {
    const requests = [];
    await getSurfaceNotices({
      networkId: "regional",
      fetcher: async (input) => {
        requests.push(input);
        return new Response(JSON.stringify({
          generatedAt: "2026-07-30T14:00:00Z",
          fresh: true,
          source: "Metrolinx GO information + marketing alerts",
          categories: [],
          notices: [],
        }), { status: 200, headers: { "content-type": "application/json" } });
      },
    });

    assert.equal(requests[0], "/api/surface-notices?network=regional");
  });

  it("falls back empty when fetch throws", async () => {
    const response = await getSurfaceNotices({
      fetcher: async () => {
        throw new Error("Network error");
      },
    });

    assert.equal(response.source, "fallback");
    assert.equal(response.data.fresh, false);
    assert.equal(response.data.categories.length, 0);
    assert.equal(response.data.notices.length, 0);
  });

  it("does not invent notice counts in fallback mode", () => {
    assert.equal(fallbackSurfaceNotices.fresh, false);
    assert.equal(fallbackSurfaceNotices.categories.length, 0);
    assert.equal(fallbackSurfaceNotices.notices.length, 0);
  });
});

it("keeps complete public notices searchable offline without persisting queries", async () => {
  const previousWindow = globalThis.window;
  const rows = new Map();
  globalThis.window = { localStorage: { getItem: key => rows.get(key) ?? null, setItem: (key, value) => rows.set(key, value) } };
  try {
    const data = { generatedAt: '2026-09-11T12:00:00Z', fresh: true, source: 'TTC', categories: [], notices: [{ id: '1', title: '501 detour', description: 'Queen Street', category: 'detour', routeType: 'streetcar', routeIds: ['501'], stopIds: [], updatedAt: '2026-09-11T12:00:00Z', source: 'TTC' }] };
    await getSurfaceNotices({ fetcher: async () => new Response(JSON.stringify(data)) });
    const offline = async () => { throw new Error('offline'); };
    const saved = await getSurfaceNotices({ query: 'Queen', fetcher: offline });
    assert.equal(saved.data.fresh, false);
    assert.ok(saved.data.savedAt);
    assert.equal(saved.data.notices.length, 1);
    assert.equal((await getSurfaceNotices({ query: 'missing', fetcher: offline })).data.notices.length, 0);
    assert.equal((await getSurfaceNotices({ networkId: 'regional', fetcher: offline })).data.notices.length, 0);
    assert.equal(rows.size, 1);
    await getSurfaceNotices({ query: 'private query', fetcher: async () => new Response(JSON.stringify({ ...data, notices: [] })) });
    assert.equal((await getSurfaceNotices({ fetcher: offline })).data.notices.length, 1);
  } finally { if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow; }
});

describe("the Service Notices side a plain entry opens", () => {
  const memoryStorage = () => {
    const values = new Map();
    return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
  };

  it("is Train & Station until a side is picked, then the side last picked", () => {
    const storage = memoryStorage();
    assert.equal(readServiceNoticesList(() => storage), "notices");
    saveServiceNoticesList("bus", () => storage);
    assert.equal(storage.getItem(SERVICE_NOTICES_LIST_STORAGE_KEY), "bus");
    assert.equal(readServiceNoticesList(() => storage), "bus");
    saveServiceNoticesList("notices", () => storage);
    assert.equal(readServiceNoticesList(() => storage), "notices");
  });

  it("falls back to Train & Station for an unknown value or unavailable storage", () => {
    const storage = memoryStorage();
    storage.setItem(SERVICE_NOTICES_LIST_STORAGE_KEY, "trip-changes");
    assert.equal(readServiceNoticesList(() => storage), "notices");
    const unavailable = () => { throw new Error("SecurityError"); };
    assert.equal(readServiceNoticesList(unavailable), "notices");
    assert.doesNotThrow(() => saveServiceNoticesList("bus", unavailable));
  });
});
