import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readAppStylesheet } from "./helpers/stylesheet-graph.mjs";

const panel = readFileSync(new URL("../src/components/SavedCommutesPanel.tsx", import.meta.url), "utf8");
const draft = readFileSync(new URL("../src/components/SavedCommuteRouteDraftEditor.tsx", import.meta.url), "utf8");
const summary = readFileSync(new URL("../src/components/SavedCommuteNotificationSummary.tsx", import.meta.url), "utf8");
const styles = readAppStylesheet();
const guide = readFileSync(new URL("../src/components/SiteGuideDropdown.tsx", import.meta.url), "utf8");
const onboarding = readFileSync(new URL("../src/components/OpeningDisclaimer.tsx", import.meta.url), "utf8");
const privacy = readFileSync(new URL("../src/app/privacy-acknowledgements-data.ts", import.meta.url), "utf8");

describe("My Commutes launch product boundary", () => {
  it("describes routes as rider-selected disruption monitors rather than journey recommendations", () => {
    assert.match(draft, /My Commutes monitors the TTC and GO\/UP rail routes you select/);
    assert.match(draft, /the monitored routes may not be the[\s\S]*fastest or most optimal choices across every travel scenario/);
    assert.doesNotMatch(panel, /saved-commute-route-purpose/);
    assert.match(summary, /className="saved-commute-routing-boundary-trigger"[\s\S]*gridTemplateColumns: "minmax\(0, 1fr\) auto"[\s\S]*saved-commute-routing-boundary-label[\s\S]*<Info size=\{11\}[\s\S]*Monitored Routes Disclaimer/);
    assert.doesNotMatch(panel, /contentId="saved-commutes-routing-disclaimer"/);
    assert.match(panel, /className="saved-commute-routing-boundary-static"[\s\S]*Monitoring the rail routes you selected\. They may not be the fastest or most optimal routes in every scenario\./);
    assert.match(styles, /\.saved-commute-routing-boundary-disclosure\s*\{[^}]*margin:\s*-0\.125rem 0 -0\.25rem;/s);
    assert.match(styles, /@media \(max-width:\s*767px\)[\s\S]*?\.saved-commute-routing-boundary-disclosure\s*\{[^}]*margin-bottom:\s*-0\.375rem;/s);
    assert.match(styles, /@media \(max-width:\s*767px\)[\s\S]*?\.saved-commute-routing-boundary-static\s*\{[^}]*margin-bottom:\s*-0\.1875rem;/s);
    assert.match(styles, /\.saved-commute-routing-boundary-trigger\s*\{[^}]*min-height:\s*18px;/s);
    assert.match(onboarding, /My Commutes is designed to monitor routes[\s\S]*It is not a[\s\S]*journey planner or wayfinder such as Google Maps/);
    assert.match(onboarding, /Monitor disruptions on routes within the transit systems LineWatchTO covers[\s\S]*My Commutes is not a journey[\s\S]*planner or wayfinder such as Google Maps/);
    assert.match(guide, /LineWatchTO checks that route for disruptions/);
  });

  it("lets mixed-network riders save one route across both networks without claiming journey planning", () => {
    assert.match(draft, /Each station list includes both networks: choose a GO or UP station at one end and a TTC station at the other to save one route that changes networks at a reviewed transfer point/);
    assert.match(draft, /estimated walks between GO\/UP and TTC stations/);
    assert.match(guide, /Each station list includes the TTC and GO\/UP, so a route can stay on one network or change between GO\/UP and the TTC at a transfer station/);
    assert.match(guide, /it does not plan journeys/);
    assert.match(privacy, /transfer point between the TTC and GO\/UP/);
    assert.match(privacy, /My Commutes does not plan journeys or include buses or alternate routes/);
    assert.doesNotMatch(draft, /save one route for[\s\S]*each/);
  });
});
