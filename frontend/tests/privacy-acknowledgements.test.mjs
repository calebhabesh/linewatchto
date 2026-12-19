import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  acknowledgementSections,
  dataPracticeSections,
  privacyAcknowledgementLinks,
  termsSections,
} from "../src/app/privacy-acknowledgements-data.ts";
import { readAppStylesheet } from "./helpers/stylesheet-graph.mjs";
import { readShellSource } from "./helpers/shell-source.mjs";

const panelUrl = new URL("../src/components/PrivacyAcknowledgementsPanel.tsx", import.meta.url);

describe("privacy and acknowledgement content", () => {
  it("credits the TTC for station floor plans without implying elevators work (plan 13, S7)", () => {
    const section = acknowledgementSections.find((entry) => entry.title === "TTC Station Plans");
    assert.ok(section, "station plans have their own acknowledgement");
    const copy = JSON.stringify(section);
    assert.match(copy, /credited to the TTC/);
    assert.match(copy, /not an Open Data Toronto dataset/);
    assert.match(copy, /does not mean it is working/);
  });

  it("discloses the public MIT-licensed source without extending it to third-party terms", () => {
    const section = acknowledgementSections.find((entry) => entry.title === "Open Source Code");
    assert.ok(section, "open source has its own acknowledgement");
    const copy = JSON.stringify(section);
    assert.match(copy, /open source/);
    assert.match(copy, /MIT license/);
    assert.match(copy, /keep their own terms/);
    const link = privacyAcknowledgementLinks.find((entry) => entry.label === "LineWatchTO on GitHub");
    assert.equal(link?.href, "https://github.com/calebhabesh/linewatchto");
  });

  it("credits the TTC and Metrolinx map references while keeping LineWatchTO clearly unofficial", () => {
    const combinedCopy = JSON.stringify(acknowledgementSections);

    assert.match(combinedCopy, /LineWatchTO is unofficial/i);
    assert.doesNotMatch(combinedCopy, /LineWatch TO/i);
    assert.match(combinedCopy, /not affiliated with, endorsed by, or operated by the TTC/i);
    assert.match(combinedCopy, /Contains information licensed under the Open Government Licence – Toronto\./);
    assert.match(combinedCopy, /does not apply to TTC Live Alerts or Metrolinx source records/i);
    assert.match(combinedCopy, /TTC and Metrolinx map references credited/i);
    assert.match(combinedCopy, /does not grant rights to third-party names, marks, or referenced designs/i);
    assert.match(combinedCopy, /independently re-created the rapid-transit map in Inkscape/i);
    assert.match(combinedCopy, /independently re-created the GO\/UP regional map in Inkscape/i);
    assert.match(combinedCopy, /optimized app rendering and data referencing\/formatting/i);
    assert.match(combinedCopy, /not a downloaded TTC map file/i);
    assert.match(combinedCopy, /not a downloaded Metrolinx map image/i);
    assert.match(combinedCopy, /Toronto Transit Commission/i);
    assert.match(combinedCopy, /Metrolinx/i);
  });

  it("says location for Stops Near Me stays on the device (plan 14, U0)", () => {
    const section = dataPracticeSections.find((entry) => entry.title === "Location for Stops Near Me");
    assert.ok(section, "location has its own data-practice section");
    assert.match(section.body, /only when you tap it, never when the page loads/);
    assert.match(section.body, /never sent to LineWatchTO or anyone else, stored, or logged/);
    // The nearest stops' departures are requested on tap, so the copy cannot say only chosen stops are.
    assert.match(section.body, /up to three of the nearest stops/);
    assert.doesNotMatch(section.body, /stops you choose/);
    assert.match(JSON.stringify(dataPracticeSections), /Recent Stops/);
  });

  it("summarizes privacy-sensitive app behavior", () => {
    const combinedCopy = JSON.stringify(dataPracticeSections);

    assert.match(combinedCopy, /Account/i);
    assert.match(combinedCopy, /My Commutes/);
    assert.match(combinedCopy, /push notification/i);
    assert.match(combinedCopy, /random browser-installation identifier/i);
    assert.match(combinedCopy, /feedback/i);
    assert.match(combinedCopy, /Cloudflare Web Analytics/i);
    assert.match(combinedCopy, /local storage/i);
  });

  it("keeps source and contact links centralized", () => {
    const urls = privacyAcknowledgementLinks.map((link) => link.href);

    assert.ok(urls.includes("https://www.ttc.ca/routes-and-schedules/1/0"));
    assert.ok(urls.includes("https://assets.metrolinx.com/image/upload/v1695737837/Images/GO/system-map.png"));
    assert.ok(urls.includes("https://open.toronto.ca/dataset/ttc-gtfs-realtime-gtfs-rt/"));
    assert.ok(urls.includes("https://open.toronto.ca/open-data-licence/"));
    assert.ok(urls.includes("https://www.ttc.ca/transparency-and-accountability/policies/web-site-terms-and-conditions-of-use"));
    assert.ok(urls.includes("https://www.ttc.ca/customer-service/contact-us"));
    assert.ok(urls.includes("https://www.priv.gc.ca/en/privacy-topics/privacy-laws-in-canada/the-personal-information-protection-and-electronic-documents-act-pipeda/p_principle/"));
    assert.ok(urls.includes("https://developers.cloudflare.com/web-analytics/data-metrics/data-origin-and-collection/"));
  });
});

describe("public privacy policy and terms", () => {
  it("discloses Google sign-in data use as Google's consent screen requires", () => {
    const section = dataPracticeSections.find((entry) => entry.title === "Sign in with Google");
    assert.ok(section, "Google sign-in has its own privacy section");
    const copy = JSON.stringify(section);
    // Must match the scopes GoogleOAuthService requests.
    assert.match(copy, /openid, email, and profile/);
    assert.match(copy, /Limited Use/);
    assert.match(copy, /does not keep Google access or refresh tokens/);
  });

  it("names OpenFreeMap among the service providers, since the Map View is built ahead on returning desktops", () => {
    const section = dataPracticeSections.find((entry) => entry.title === "Service Providers");
    assert.ok(section, "service providers have their own privacy section");
    const bullet = section.bullets?.find((entry) => entry.startsWith("OpenFreeMap"));
    assert.ok(bullet, "OpenFreeMap is listed");
    assert.match(bullet, /IP address/);
    assert.match(bullet, /in the background after the page loads on a desktop that has opened the Map View before/);
  });

  it("tells riders how to delete their account and whom to contact", () => {
    const copy = JSON.stringify(dataPracticeSections);
    assert.match(copy, /delete your account/);
    assert.match(copy, /feedback@linewatchto\.ca/);
    assert.ok(termsSections.some((entry) => entry.title === "No Warranty"));
  });

  it("serves both notices as public pages linked from the guide footer", () => {
    for (const route of ["privacy", "terms"]) {
      const source = readFileSync(new URL(`../src/app/(transit-guides)/${route}/page.tsx`, import.meta.url), "utf8");
      assert.match(source, new RegExp(`path: "/${route}"`));
    }
    const layout = readFileSync(new URL("../src/app/(transit-guides)/layout.tsx", import.meta.url), "utf8");
    assert.match(layout, /href="\/privacy"/);
    assert.match(layout, /href="\/terms"/);
  });
});

describe("privacy and acknowledgement navigation", () => {
  const shellSource = readShellSource();
  const moreSheetSource = readFileSync(new URL("../src/components/MobileMoreSheet.tsx", import.meta.url), "utf8");
  const globalCss = readAppStylesheet();

  it("adds a desktop menu item and a mobile More entry", () => {
    assert.equal(existsSync(panelUrl), true);
    assert.match(shellSource, /"privacy-acknowledgements"/);
    assert.match(shellSource, /PrivacyAcknowledgementsPanel/);
    assert.match(shellSource, /navigateForward\("privacy-acknowledgements"\)/);
    assert.match(shellSource, /Privacy & Acknowledgements/);
    assert.match(moreSheetSource, /onOpenPrivacyAcknowledgements/);
    assert.match(moreSheetSource, /Privacy &amp; Acknowledgements/);
  });

  it("shows both derivative-map attributions directly in mobile More", () => {
    assert.match(moreSheetSource, /Map Attribution/);
    assert.match(moreSheetSource, /Diagrams independently re-created in Inkscape/);
    assert.match(moreSheetSource, /Diagram based on the TTC route map/);
    assert.match(moreSheetSource, /Diagram based on the Metrolinx system map/);
    assert.match(moreSheetSource, /Derivative replicas · Not downloaded originals · Not to scale/);
    assert.match(moreSheetSource, /aria-label="Map Attribution"/);
    assert.match(globalCss, /\.mobile-more-map-attribution-sources\s*\{[^}]*display:\s*grid;/s);
    assert.match(globalCss, /\.mobile-more-map-attribution-summary\s*\{[^}]*color:\s*#475569;/s);
    assert.match(globalCss, /\.dark \.mobile-more-map-attribution-summary\s*\{[^}]*color:\s*#cbd5e1;/s);
    assert.match(globalCss, /\.mobile-more-map-attribution-note\s*\{[^}]*color:\s*#475569;/s);
    assert.match(globalCss, /\.dark \.mobile-more-map-attribution-note\s*\{[^}]*color:\s*#cbd5e1;/s);
  });
});
