import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readAppStylesheet } from "./helpers/stylesheet-graph.mjs";
import { readShellSource } from "./helpers/shell-source.mjs";

const shellSource = readShellSource();
const moreSheetSource = readFileSync(new URL("../src/components/MobileMoreSheet.tsx", import.meta.url), "utf8");
const desktopMoreSource = readFileSync(new URL("../src/components/DesktopMorePanel.tsx", import.meta.url), "utf8");
const savedCommutesSource = readFileSync(new URL("../src/components/SavedCommutesPanel.tsx", import.meta.url), "utf8");
const notificationSummarySource = readFileSync(new URL("../src/components/SavedCommuteNotificationSummary.tsx", import.meta.url), "utf8");
const notificationPanelSource = readFileSync(new URL("../src/components/NotificationSettingsPanel.tsx", import.meta.url), "utf8");
const diagnosticsPanelSource = readFileSync(new URL("../src/components/PushDeliveryDiagnosticsPanel.tsx", import.meta.url), "utf8");
const diagnosticsStateSource = readFileSync(new URL("../src/app/push-diagnostics-state.ts", import.meta.url), "utf8");
const globalCss = readAppStylesheet();

describe("notification settings navigation", () => {
  it("centralizes notification settings behind More without adding a mobile nav item", () => {
    assert.match(shellSource, /type ActiveView = .*"notifications".*"more"/s);
    assert.match(shellSource, /<NotificationSettingsPanel/);
    assert.match(shellSource, /case "notifications": return "Notifications"/);
    assert.match(shellSource, /activeView === "notifications"/);
    assert.match(shellSource, /mobileNavKey.*activeView === "notifications".*"more"/s);

    assert.match(moreSheetSource, /onOpenNotifications/);
    assert.match(moreSheetSource, /<Bell/);
    assert.match(moreSheetSource, />\s*Notifications\s*</);
    assert.match(moreSheetSource, /!accountState\.authenticated/);
    assert.match(moreSheetSource, />\s*Sign In\s*</);
    assert.doesNotMatch(moreSheetSource, /currentNetwork === "ttc" \? <button[^>]*onClick=\{onOpenNotifications\}/);
    assert.match(desktopMoreSource, /onClick=\{onOpenNotifications\}/);
    assert.match(desktopMoreSource, /<MoreLinkRow Icon=\{Bell\} onClick=\{onOpenNotifications\}>Notifications<\/MoreLinkRow>/);
    assert.match(shellSource, /<DesktopMorePanel[\s\S]*?onOpenNotifications=\{\(\) => navigateForward\("notifications"\)\}/);

    assert.match(savedCommutesSource, /onOpenNotificationSettings/);
    assert.match(notificationSummarySource, /Notifications:/);
    assert.match(notificationSummarySource, /\bManage\b/);
    assert.doesNotMatch(savedCommutesSource, /function PushNotificationSettings/);
  });

  it("shows real saved-commute push controls plus conservative future notification sections", () => {
    assert.match(notificationPanelSource, /Device Notifications/);
    assert.match(notificationPanelSource, /Push for This Browser/);
    assert.match(notificationPanelSource, /Account notifications are on/);
    assert.match(notificationPanelSource, /This device is receiving notifications/);
    assert.match(notificationPanelSource, /Enable on This Device/);
    assert.match(shellSource, /Device Setup Needed/);
    assert.match(notificationPanelSource, /My Commute Alerts/);
    assert.match(notificationPanelSource, /Current Disruptions Affecting My Commutes/);
    assert.match(notificationPanelSource, /Planned Advisory Reminders/);
    assert.match(notificationPanelSource, /Line &amp; Corridor Subscriptions/);
    assert.match(notificationPanelSource, /TransitLineBadge/);
    assert.match(notificationPanelSource, /lineId=\{line\.lineId\}/);
    assert.match(notificationPanelSource, /lineNumber=\{line\.lineNumber\}/);
    assert.match(notificationPanelSource, /Event Types/);
    assert.match(notificationPanelSource, /Suspensions \/ Closures/);
    assert.match(notificationPanelSource, /Delays/);
    assert.match(notificationPanelSource, /Reduced Speed Zones/);
    assert.match(notificationPanelSource, /Planned Advisories/);
    assert.match(notificationPanelSource, /Service Restored Updates/);
    assert.match(shellSource, /networkId=\{selectedNetwork\}/);
    assert.match(notificationPanelSource, /Notification subscription network/);
    assert.match(notificationPanelSource, /useState<NetworkId>\(networkId\)/);
    assert.match(notificationPanelSource, /GO &amp; UP/);
    assert.match(notificationPanelSource, /fresh, supported GO\/UP service disruptions/);
    assert.match(notificationPanelSource, /Trip changes, arrivals, accessibility outages, and service notices do not send corridor pushes/);
    assert.match(notificationPanelSource, /Reduced Speed Zones are TTC-only/);
    assert.match(notificationPanelSource, /Corridor Subs/);
    assert.match(notificationPanelSource, /Planned Advisory Follow-ups/);
    assert.match(notificationPanelSource, /Smart/);
    assert.match(notificationPanelSource, /Within 24 Hours/);
    assert.match(notificationPanelSource, /Day Of/);
    assert.match(notificationPanelSource, /Announcements Only/);
    assert.doesNotMatch(notificationPanelSource, /Event Starts\/Changes/);
    assert.doesNotMatch(notificationPanelSource, /Coming later/);
    assert.doesNotMatch(notificationPanelSource, /Line-wide alerts are planned/);
    assert.match(globalCss, /\.notification-settings-panel/);
    assert.match(globalCss, /\.saved-commute-notification-summary/);
  });

  it("surfaces recent push delivery diagnostics from More instead of notification settings", () => {
    assert.match(moreSheetSource, /PushDeliveryDiagnosticsPanel/);
    assert.doesNotMatch(moreSheetSource, /currentNetwork === "ttc" \? <div className="mobile-more-section">[\s\S]*?<PushDeliveryDiagnosticsPanel/);
    assert.match(diagnosticsPanelSource, /Notification Diagnostics/);
    // Plan 12: one installation-centred response; endpoint hashes and the VAPID
    // fingerprint live behind Technical Details, with no endpoint filter state.
    assert.match(diagnosticsPanelSource, /getPushDiagnostics/);
    assert.match(diagnosticsPanelSource, /disablePushDevice/);
    assert.match(diagnosticsPanelSource, /sendPushDeviceTestNotification/);
    assert.match(diagnosticsPanelSource, /Technical Details/);
    assert.match(diagnosticsPanelSource, /<details className="push-diagnostics-technical">[\s\S]*VAPID key/);
    assert.doesNotMatch(diagnosticsPanelSource, /selectedDeviceKey|showArchivedDevices|getPushDevices/);
    assert.doesNotMatch(diagnosticsStateSource, /diagnosticDeviceOptions|Current and Delivered Endpoints/);
    assert.doesNotMatch(notificationPanelSource, /getPushDeliveryDiagnostics/);
    assert.doesNotMatch(notificationPanelSource, /Delivery Diagnostics/);
    assert.match(globalCss, /\.push-diagnostics-scroll/);
    assert.match(globalCss, /\.push-diagnostics-details/);
    assert.match(globalCss, /\.push-diagnostics-summary-copy span:first-child\s*\{[^}]*font-weight:\s*500;/s);
    assert.match(globalCss, /\.push-diagnostics-summary-copy span:last-child\s*\{[^}]*font-weight:\s*400;/s);
    assert.match(globalCss, /\.push-devices-section/);
    assert.match(globalCss, /\.push-device-row/);
    assert.match(globalCss, /\.push-device-main/);
    assert.match(globalCss, /\.push-device-meta/);
    assert.match(globalCss, /\.push-device-disable/);
    assert.match(globalCss, /\.push-device-test/);
    assert.match(globalCss, /\.push-diagnostics-outcomes/);
    assert.match(globalCss, /\.push-diagnostics-technical/);
  });

  it("offers Android battery guidance without promising reliable delivery", () => {
    assert.match(moreSheetSource, /Android Notification Reliability/);
    assert.match(moreSheetSource, /Unrestricted/);
    assert.match(moreSheetSource, /Chrome/);
    assert.match(moreSheetSource, /more battery/);
    assert.match(moreSheetSource, /can still delay or drop alerts/);
    // One line of battery steps (plan 12: subscription loss, not battery, is the main cause).
    assert.match(moreSheetSource, /android-notification-path/);
    assert.match(moreSheetSource, /App battery usage/);
    assert.match(globalCss, /\.android-notification-caution/);
  });
});
