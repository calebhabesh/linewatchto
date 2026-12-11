import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  distinctStationImpacts,
  plannedClosuresForStation,
  savedStationImpactIds,
  stationImpactKindsByStation,
  stationImpactSelection,
  stationImpactSelectionsByStation,
} from "../src/app/station-impact-types.ts";
import { readAppStylesheet } from "./helpers/stylesheet-graph.mjs";

const stationSearch = readFileSync(new URL("../src/components/StationSearchPanel.tsx", import.meta.url), "utf8");
const myStations = readFileSync(new URL("../src/components/MyStationsPanel.tsx", import.meta.url), "utf8");
const badges = readFileSync(new URL("../src/components/StationImpactTypeBadges.tsx", import.meta.url), "utf8");
const outageBadge = readFileSync(new URL("../src/components/StationOutageBadge.tsx", import.meta.url), "utf8");
const styles = readAppStylesheet();

describe("station impact type badges", () => {
  it("matches planned closures to a station through preview stations or adjacent segments", () => {
    const closures = plannedClosuresForStation(
      "sheppard-yonge",
      [
        { id: "station-closure", previewStationIds: ["sheppard-yonge"], previewSegmentIds: [] },
        { id: "segment-closure", previewStationIds: [], previewSegmentIds: ["line-4-sheppard-yonge-bayview"] },
        { id: "other-closure", previewStationIds: ["bayview"], previewSegmentIds: [] },
      ],
      [{ id: "line-4-sheppard-yonge-bayview", stationAId: "sheppard-yonge", stationBId: "bayview" }],
    );

    assert.deepEqual(closures.map((closure) => closure.id), ["station-closure", "segment-closure"]);
  });

  it("resolves Reduced Speed Zone source alerts before their broad delay severity", () => {
    const selection = stationImpactSelection("rsz-source-1", {
      activeAlerts: [{
        id: "rsz-source-1",
        severity: "delay",
      }],
      delays: [],
      plannedClosures: [],
      reducedSpeedZones: [{
        id: "rsz-group-1",
        sourceAlertIds: ["rsz-source-1"],
      }],
    });

    assert.deepEqual(selection, { kind: "reduced-speed-zone", id: "rsz-group-1" });
  });

  it("resolves a canonical station closure to its linked active child alert", () => {
    const selection = stationImpactSelection("closure-parent", {
      activeAlerts: [{
        id: "closure-active-child",
        severity: "planned",
        relatedPlannedClosureId: "closure-parent",
      }],
      delays: [],
      plannedClosures: [{ id: "closure-parent" }],
      reducedSpeedZones: [],
    });

    assert.deepEqual(selection, { kind: "planned-closure", id: "closure-active-child" });
  });

  it("deduplicates station rows that resolve to one canonical impact", () => {
    const impacts = [
      { id: "rsz-source-south", title: "Southbound reduced speed" },
      { id: "rsz-source-north", title: "Northbound reduced speed" },
      { id: "delay-east", title: "Separate delay" },
      { id: "delay-west", title: "Separate delay" },
    ];
    const distinct = distinctStationImpacts(impacts, {
      activeAlerts: [],
      delays: [{ id: "delay-east" }, { id: "delay-west" }],
      plannedClosures: [],
      reducedSpeedZones: [{
        id: "rsz-group",
        sourceAlertIds: ["rsz-source-south", "rsz-source-north"],
      }],
    });

    assert.deepEqual(distinct.map((impact) => impact.id), [
      "rsz-source-south",
      "delay-east",
      "delay-west",
    ]);
  });

  it("derives ordered, deduplicated impact kinds from station nodes and adjacent segments", () => {
    const kinds = stationImpactKindsByStation({
      stationNodeImpacts: [
        { stationId: "bloor-yonge", kind: "delay", cardId: "delay-1", title: "Delay" },
        { stationId: "bloor-yonge", kind: "suspension", cardId: "alert-1", title: "Suspension" },
      ],
      networkSegments: [{
        id: "segment-1",
        stationAId: "bloor-yonge",
        stationBId: "sherbourne",
        impacts: [
          { kind: "reduced-speed-zone", cardId: "rsz-1", travelDirection: "bidirectional", sourceAlertIds: [] },
          { kind: "delay", cardId: "delay-1", travelDirection: "bidirectional", sourceAlertIds: [] },
          { kind: "planned-closure", cardId: "closure-1", travelDirection: "bidirectional", sourceAlertIds: [] },
        ],
      }],
    });

    // List order: a planned advisory comes before a Reduced Speed Zone.
    assert.deepEqual(kinds.get("bloor-yonge"), ["suspension", "delay", "planned-closure", "reduced-speed-zone"]);
    assert.deepEqual(kinds.get("sherbourne"), ["delay", "planned-closure", "reduced-speed-zone"]);
  });

  it("matches planned closures to every station on their map-preview segments", () => {
    const base = {
      stationNodeImpacts: [],
      networkSegments: [{
        id: "line-4-sheppard-yonge-bayview",
        stationAId: "sheppard-yonge",
        stationBId: "bayview",
        impacts: [],
      }],
      activeAlerts: [],
      delays: [],
      plannedClosures: [{
        id: "closure-parent",
        previewSegmentIds: ["line-4-sheppard-yonge-bayview"],
      }],
      reducedSpeedZones: [],
    };

    const planned = stationImpactSelectionsByStation(base);
    assert.deepEqual(planned.get("sheppard-yonge"), [{ kind: "planned-closure", id: "closure-parent" }]);
    assert.deepEqual(planned.get("bayview"), [{ kind: "planned-closure", id: "closure-parent" }]);

    const active = stationImpactSelectionsByStation({
      ...base,
      activeAlerts: [{
        id: "closure-active-child",
        severity: "planned",
        relatedPlannedClosureId: "closure-parent",
      }],
      networkSegments: [{
        ...base.networkSegments[0],
        impacts: [{
          kind: "suspension",
          cardId: "closure-active-child",
          travelDirection: "bidirectional",
          sourceAlertIds: ["closure-active-child"],
        }],
      }],
    });
    assert.deepEqual(active.get("sheppard-yonge"), [{ kind: "planned-closure", id: "closure-active-child" }]);
    assert.deepEqual(active.get("bayview"), [{ kind: "planned-closure", id: "closure-active-child" }]);
  });

  it("collects canonical impact IDs touching saved stations across segments, nodes, previews, and RSZs", () => {
    const matched = savedStationImpactIds(
      {
        networkSegments: [
          {
            id: "seg-saved",
            stationAId: "bloor-yonge",
            stationBId: "wellesley",
            impacts: [
              { kind: "delay", cardId: "delay-seg", travelDirection: "bidirectional", sourceAlertIds: [] },
              { kind: "reduced-speed-zone", cardId: "rsz-source-1", travelDirection: "bidirectional", sourceAlertIds: [] },
            ],
          },
          {
            id: "seg-other",
            stationAId: "finch",
            stationBId: "north-york-centre",
            impacts: [
              { kind: "suspension", cardId: "alert-other", travelDirection: "bidirectional", sourceAlertIds: [] },
            ],
          },
        ],
        stationNodeImpacts: [
          { stationId: "union", kind: "suspension", cardId: "bypass-union" },
          { stationId: "finch", kind: "delay", cardId: "delay-other" },
        ],
        activeAlerts: [
          { id: "alert-child", severity: "planned", affectedSegmentIds: [], relatedPlannedClosureId: "closure-active" },
          { id: "alert-other", severity: "suspension", affectedSegmentIds: ["seg-other"] },
        ],
        delays: [
          { id: "delay-seg", affectedSegmentIds: ["seg-saved"] },
          { id: "delay-other", affectedSegmentIds: ["seg-other"] },
        ],
        plannedClosures: [
          { id: "closure-active", previewSegmentIds: ["seg-saved"], previewStationIds: [] },
          { id: "closure-station-only", previewSegmentIds: [], previewStationIds: ["union"] },
          { id: "closure-other", previewSegmentIds: ["seg-other"], previewStationIds: ["finch"] },
        ],
        reducedSpeedZones: [
          { id: "rsz-group", affectedSegmentIds: ["seg-saved"], sourceAlertIds: ["rsz-source-1"] },
        ],
      },
      new Set(["bloor-yonge", "union"]),
    );

    assert.equal(matched.has("delay-seg"), true);
    assert.equal(matched.has("bypass-union"), true);
    assert.equal(matched.has("closure-active"), true);
    assert.equal(matched.has("alert-child"), true);
    assert.equal(matched.has("closure-station-only"), true);
    assert.equal(matched.has("rsz-group"), true);
    assert.equal(matched.has("alert-other"), false);
    assert.equal(matched.has("delay-other"), false);
    assert.equal(matched.has("closure-other"), false);
    assert.equal(savedStationImpactIds({}, new Set()).size, 0);
  });

  it("uses the shared unframed badges in main search and Add Station", () => {
    assert.match(stationSearch, /<StationImpactTypeBadges kinds=\{impactKinds\}/);
    assert.doesNotMatch(stationSearch, />\s*Impact\s*</);
    assert.match(myStations, /<PickerStationConditions station=\{station\} impactKinds=/);
    assert.match(myStations, /<StationImpactTypeBadges kinds=\{impactKinds\}/);
    assert.match(myStations, /<StationOutageBadge assetType="elevator" count=\{outageCounts\.elevator\}/);
    assert.match(myStations, /<ImpactTypeIcon kind=\{kind\} size=\{size\}/);
    assert.match(myStations, /classifiedActiveImpacts/);
    assert.match(myStations, /impact\.type === "active-alert" \|\| impact\.type === "planned-closure"/);
    assert.match(myStations, /stationImpactSelectionsByStation/);
    assert.match(myStations, /case "active-closure": return PLANNED_CLOSURE_IN_EFFECT/);
    assert.match(myStations, /Reduced Speed Zone/);
    assert.match(outageBadge, /\/assets\/linewatch\/outages\/elevator\.svg/);
    assert.match(outageBadge, /\/assets\/linewatch\/outages\/escalator\.svg/);
    assert.doesNotMatch(myStations, /stationState\(station\)\.label/);
    assert.match(badges, /Current service impacts:/);
    assert.match(badges, /<ImpactTypeIcon kind=\{kind\} size=\{18\}/);
    assert.match(styles, /\.station-impact-type-badges\s*\{[^}]*gap:\s*14px;/s);
    assert.match(styles, /\.station-impact-type-badge\s*\{[^}]*height:\s*20px;[^}]*width:\s*20px;/s);
    assert.doesNotMatch(styles, /\.station-impact-type-badge\s*\{[^}]*(?:border|background|border-radius):/s);
    assert.match(myStations, /if \(!hasConditions\) \{\s*return null;/);
  });
});
