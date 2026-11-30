import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  emptyAlertHistory,
  getAlertHistory,
} from "../src/app/alert-history-data.ts";

describe("alert history data adapter", () => {
  it("uses same-origin API by default and includes the requested period", async () => {
    const calls = [];
    global.fetch = async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        json: async () => ({
          generatedAt: "2026-06-23T12:30:00-04:00",
          period: "today",
          since: "2026-06-23T00:00:00-04:00",
          until: "2026-06-23T12:30:00-04:00",
          incidents: [
            {
              incidentId: "ttc-route-1:occurrence:1",
              alertId: "ttc-route-1",
              sourceId: "source-1",
              lineId: "line-2",
              lineNumber: "2",
              lineName: "Bloor-Danforth",
              eventType: "suspension",
              title: "Line 2 Suspension",
              location: "Warden",
              displayDirection: "Westbound",
              source: "TTC Live Alerts",
              cause: "Mechanical Problem",
              status: "cleared",
              latestState: "cleared",
              latestEventAt: "2026-06-23T12:20:00-04:00",
              firstSeenAt: "2026-06-23T12:05:00-04:00",
              lastUpdatedAt: null,
              clearedAt: "2026-06-23T12:20:00-04:00",
              durationMinutes: 15,
              events: [
                {
                  id: 2,
                  state: "cleared",
                  label: "Service restored",
                  happenedAt: "2026-06-23T12:20:00-04:00",
                  title: "Line 2 Suspension",
                  description: "Service restored.",
                  location: "Warden",
                  displayDirection: "Westbound",
                  cause: "Mechanical Problem",
                  source: "TTC Live Alerts",
                },
              ],
            },
          ],
        }),
      };
    };

    const result = await getAlertHistory("today", "ttc");

    assert.equal(calls[0].url, "/api/alert-history?period=today&network=ttc&mode=rail&limit=5000");
    assert.equal(calls[0].options.credentials, "include");
    assert.equal(result.source, "backend");
    assert.equal(result.data.incidents[0].incidentId, "ttc-route-1:occurrence:1");
    assert.equal(result.data.incidents[0].latestState, "cleared");
    assert.equal(result.data.incidents[0].durationMinutes, 15);
  });

  it("requests regional lifecycle history for GO/UP map mode", async () => {
    const calls = [];
    global.fetch = async (url) => {
      calls.push(url);
      return {
        ok: true,
        json: async () => ({
          generatedAt: "2026-07-30T12:30:00-04:00",
          period: "7d",
          since: "2026-07-23T12:30:00-04:00",
          until: "2026-07-30T12:30:00-04:00",
          incidents: [],
        }),
      };
    };

    await getAlertHistory("7d", "regional");

    assert.equal(calls[0], "/api/alert-history?period=7d&network=regional&mode=rail&limit=5000");
  });

  it("always sends the mode, since a request without one gets rail alerts only", async () => {
    const calls = [];
    global.fetch = async (url) => {
      calls.push(url);
      return { ok: true, json: async () => ({ ...emptyAlertHistory, mode: "surface", noticeHistoryStartedAt: "2026-11-30T21:04:59Z" }) };
    };

    const surface = await getAlertHistory("30d", "ttc", "surface");
    await getAlertHistory("today", "regional", "all");

    assert.equal(calls[0], "/api/alert-history?period=30d&network=ttc&mode=surface&limit=5000");
    assert.equal(calls[1], "/api/alert-history?period=today&network=regional&mode=all&limit=5000");
    assert.equal(surface.data.noticeHistoryStartedAt, "2026-11-30T21:04:59Z");
  });

  it("keeps the requested mode on an empty fallback", async () => {
    global.fetch = async () => {
      throw new Error("offline");
    };

    const result = await getAlertHistory("today", "ttc", "surface");

    assert.equal(result.source, "fallback");
    assert.equal(result.data.mode, "surface");
    assert.deepEqual(result.data.incidents, []);
  });

  it("falls back to an empty history when the backend is unavailable", async () => {
    global.fetch = async () => {
      throw new Error("offline");
    };

    const result = await getAlertHistory("7d");

    assert.equal(result.source, "fallback");
    assert.equal(result.data.period, "7d");
    assert.deepEqual(result.data.incidents, []);
  });

  it("exports an empty default history shape", () => {
    assert.equal(emptyAlertHistory.period, "today");
    assert.deepEqual(emptyAlertHistory.incidents, []);
  });
});
