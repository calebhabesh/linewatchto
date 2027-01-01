import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  commuteLegEndNetworks,
  commuteTtcEndStationIds,
  stationNoticesLabel,
  stationNoticeTitle,
  stationNoticeWhen,
} from "../src/app/station-page-notices.ts";

const leg = (id, from, to, parts) => ({ id, fromStationId: from, toStationId: to, parts });

describe("TTC station-page notices on saved cards", () => {
  it("names the count as the station panel's Notices section does", () => {
    assert.equal(stationNoticesLabel(1), "1 Notice");
    assert.equal(stationNoticesLabel(3), "3 Notices");
  });

  it("titles a notice with the TTC's heading, else its kind", () => {
    assert.equal(stationNoticeTitle({ title: "Bus boarding information", category: "other" }), "Bus boarding information");
    assert.equal(stationNoticeTitle({ title: null, category: "facility" }), "Facility Notice");
    assert.equal(stationNoticeTitle({ title: null, category: "service-change" }), "Service Change Notice");
    assert.equal(stationNoticeTitle({ title: null, category: "other" }), "Notice");
  });

  it("gives only the dates the TTC states", () => {
    const now = new Date("2026-12-19T17:00:00Z");
    assert.deepEqual(stationNoticeWhen({ effectiveEnd: "2026-12-31" }, now), { label: "Until", text: "Dec 31, 2026" });
    assert.deepEqual(stationNoticeWhen({ effectiveStart: "2027-01-12" }, now), { label: "Starts", text: "Jan 12, 2027" });
    assert.deepEqual(stationNoticeWhen({ effectiveStart: "2026-09-06" }, now), { label: "Started", text: "Sep 6, 2026" });
    assert.equal(stationNoticeWhen({ effectiveStart: null, effectiveEnd: null }, now), null);
  });

  it("finds each commute end's network, a cross-network leg's from its parts", () => {
    assert.deepEqual(commuteLegEndNetworks({ networkId: "ttc" }, leg("outbound", "a", "b")), { from: "ttc", to: "ttc" });
    assert.deepEqual(
      commuteLegEndNetworks({ networkId: "cross" }, leg("return", "union", "finch", [{ networkId: "regional" }, { networkId: "ttc" }])),
      { from: "regional", to: "ttc" },
    );
    assert.deepEqual(
      commuteLegEndNetworks({ networkId: "cross", originNetworkId: "regional", destinationNetworkId: "ttc" }, leg("return", "x", "y")),
      { from: "ttc", to: "regional" },
    );
  });

  it("reads notices only where a commute starts or ends on the TTC", () => {
    const commute = {
      networkId: "cross",
      originNetworkId: "regional",
      destinationNetworkId: "ttc",
      watchReturnTrip: true,
      outboundLeg: leg("outbound", "oakville", "yorkdale"),
      returnLeg: leg("return", "yorkdale", "oakville"),
    };
    assert.deepEqual(commuteTtcEndStationIds(commute), ["yorkdale"]);
    assert.deepEqual(
      commuteTtcEndStationIds({ networkId: "ttc", watchReturnTrip: false, outboundLeg: leg("outbound", "finch", "union"), returnLeg: null }),
      ["finch", "union"],
    );
  });
});
