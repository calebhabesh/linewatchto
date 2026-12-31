import assert from "node:assert/strict";
import { it } from "node:test";

import { incidentAgeTone, unplannedIncidentAge } from "../src/app/incident-age.ts";

const now = Date.parse("2026-12-30T20:31:00Z");
const HOUR = 3_600_000;
const tone = (scale, hours) => incidentAgeTone({ scale, since: new Date(now - hours * HOUR).toISOString() }, now);

it("colours incident ages from one hour, and again from three", () => {
  assert.equal(tone("incident", 0.99), undefined);
  assert.equal(tone("incident", 1), "long");
  assert.equal(tone("incident", 2.99), "long");
  assert.equal(tone("incident", 3), "extended");
  assert.equal(tone("incident", -5), undefined);
  assert.equal(incidentAgeTone({ scale: "incident", since: "not a date" }, now), undefined);
});

it("judges reduced speed zones in days, not hours", () => {
  assert.equal(tone("speed-zone", 24 * 12), undefined);
  assert.equal(tone("speed-zone", 24 * 30), "long");
  assert.equal(tone("speed-zone", 24 * 90), "extended");
});

it("gives no age to planned work, scheduled windows, or saved reports", () => {
  const incident = { startedAt: "2026-12-30T10:00:00Z" };
  const ttc = { networkId: "ttc" };
  assert.deepEqual(unplannedIncidentAge(incident, ttc), { scale: "incident", since: incident.startedAt });
  assert.equal(unplannedIncidentAge(incident, { ...ttc, snapshot: { savedAt: now } }), undefined);
  assert.equal(unplannedIncidentAge({ ...incident, severity: "planned" }, ttc), undefined);
  assert.equal(unplannedIncidentAge({ ...incident, activeWindowEnd: "2026-12-31T08:00:00Z" }, ttc), undefined);
  assert.equal(unplannedIncidentAge({ ...incident, relatedPlannedClosureId: "c" }, ttc), undefined);
  assert.equal(unplannedIncidentAge(incident, ttc, "c"), undefined);
});

it("judges GO/UP by publication time, never its service-day start", () => {
  const regional = { networkId: "regional" };
  assert.equal(unplannedIncidentAge({ startedAt: "2026-12-30T05:00:00Z" }, regional), undefined);
  assert.equal(unplannedIncidentAge({ startedAt: "2026-12-30T05:00:00Z", publishedAt: "2026-12-30T20:00:00Z" }, regional).since, "2026-12-30T20:00:00Z");
});
