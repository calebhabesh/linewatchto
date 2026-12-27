import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readAppStylesheet } from "./helpers/stylesheet-graph.mjs";
import { toTitleCase } from "../src/app/text-format.ts";
import { readShellSource } from "./helpers/shell-source.mjs";
import { readGeographicMapSource } from "./helpers/map-source.mjs";

const devBootstrapUrl = new URL("../src/components/LineWatchDevBootstrap.tsx", import.meta.url);
const devBootstrapSource = existsSync(devBootstrapUrl) ? readFileSync(devBootstrapUrl, "utf8") : "";
const shellSource = readShellSource();
const deepLinkSource = readFileSync(new URL("../src/app/navigation-transitions.ts", import.meta.url), "utf8");
const homePageSource = readFileSync(new URL("../src/app/page.tsx", import.meta.url), "utf8");
const resetPasswordPageSource = readFileSync(new URL("../src/app/reset-password/page.tsx", import.meta.url), "utf8");
const verifyEmailPageSource = readFileSync(new URL("../src/app/verify-email/page.tsx", import.meta.url), "utf8");
const dashboardDataSource = readFileSync(new URL("../src/app/dashboard-data.ts", import.meta.url), "utf8");
const savedCommutesSource = readFileSync(new URL("../src/components/SavedCommutesPanel.tsx", import.meta.url), "utf8");
const savedCommuteCardSource = readFileSync(new URL("../src/components/SavedCommuteCard.tsx", import.meta.url), "utf8");
const commuteEndpointsSource = readFileSync(new URL("../src/components/CommuteEndpoints.tsx", import.meta.url), "utf8");
const commuteAlertsSource = readFileSync(new URL("../src/components/CommuteAlerts.tsx", import.meta.url), "utf8");
const noticeFoldSource = readFileSync(new URL("../src/components/NoticeFold.tsx", import.meta.url), "utf8");
const savedCommuteEditorSource = readFileSync(new URL("../src/components/SavedCommuteNotificationRuleEditor.tsx", import.meta.url), "utf8");
const savedCommuteDraftSource = readFileSync(new URL("../src/components/SavedCommuteRouteDraftEditor.tsx", import.meta.url), "utf8");
const editModelSource = readFileSync(new URL("../src/app/commute-notification-edit-model.ts", import.meta.url), "utf8");
const globalCss = readAppStylesheet();
const savedCommutePickerSource = readFileSync(new URL("../src/components/SavedCommuteStationPicker.tsx", import.meta.url), "utf8");
const googleSignInSource = readFileSync(new URL("../src/components/GoogleSignInButton.tsx", import.meta.url), "utf8");
const accountAvailabilitySource = readFileSync(new URL("../src/components/AccountAvailabilityNotice.tsx", import.meta.url), "utf8");
const mobileMoreSource = readFileSync(new URL("../src/components/MobileMoreSheet.tsx", import.meta.url), "utf8");
const notificationSettingsSource = readFileSync(new URL("../src/components/NotificationSettingsPanel.tsx", import.meta.url), "utf8");
const myStationsSource = readFileSync(new URL("../src/components/MyStationsPanel.tsx", import.meta.url), "utf8");
const accountDialogSource = readFileSync(new URL("../src/components/AccountDialog.tsx", import.meta.url), "utf8");
const accountDialogStateSource = readFileSync(new URL("../src/components/account-dialog-state.ts", import.meta.url), "utf8");
const accountSessionSource = readFileSync(new URL("../src/hooks/useAccountSession.ts", import.meta.url), "utf8");
const systemMapSource = readFileSync(new URL("../src/components/system-map/SystemMap.tsx", import.meta.url), "utf8");
const geographicMapSource = readGeographicMapSource();
const networkMapSource = readFileSync(new URL("../src/components/NetworkMap.tsx", import.meta.url), "utf8");

describe("account UI source", () => {
  it("loads account state and exposes sign-in, create-account, demo, and sign-out actions", () => {
    assert.match(accountSessionSource, /getCurrentAccount/);
    assert.match(accountDialogSource, /loginAccount/);
    assert.match(accountDialogSource, /registerAccount/);
    assert.match(accountSessionSource, /loginDemoAccount/);
    assert.match(accountSessionSource, /logoutAccount/);
    const mobileMoreSheetSource = readFileSync(new URL("../src/components/MobileMoreSheet.tsx", import.meta.url), "utf8");
    assert.match(mobileMoreSheetSource, /Sign In/);
    assert.match(mobileMoreSheetSource, /Create Account/);
    assert.match(mobileMoreSheetSource, /Demo Account/);
    assert.match(mobileMoreSheetSource, /Sign Out/);
    assert.match(shellSource, /AccountDialog/);
    assert.match(accountDialogSource, /account-dialog/);
    assert.match(accountSessionSource, /getAuthConfig/);
    assert.match(accountDialogSource, /GoogleSignInButton/);
    assert.match(accountDialogSource, /Continue With Google/);
    assert.match(accountDialogSource, /account-auth-divider/);
    assert.match(accountDialogSource, /"link-google"/);
    assert.match(accountDialogSource, /Link Google/);
    assert.match(mobileMoreSheetSource, /Google Linked/);
    assert.match(accountDialogSource, /"auth-choice"/);
    assert.match(accountDialogStateSource, /type AccountEntryIntent = "login" \| "register"/);
    assert.match(accountDialogSource, /AccountEntryIntent/);
    assert.match(shellSource, /openAuthChoice/);
    assert.match(accountDialogSource, /Continue With Email/);
    assert.match(accountDialogSource, /Back To Options/);
    assert.match(accountDialogSource, /account-provider-stack/);
    assert.match(accountDialogSource, /account-choice-primary/);
    assert.ok(
      accountDialogSource.indexOf('aria-label="Continue With Google"')
        < accountDialogSource.indexOf("Continue With Email"),
      "Google should be presented before email in the authentication choice dialog",
    );
    assert.match(accountDialogStateSource, /Create a free account[^<]*All features are free\./);
    assert.match(accountDialogStateSource, /Sign in to access your saved stations and commutes/);
    assert.doesNotMatch(accountDialogStateSource, /Welcome back/);
    assert.doesNotMatch(accountDialogStateSource, /Your account and all features are free\./);
    assert.match(accountDialogSource, /account-dialog-header/);
    assert.match(accountDialogSource, /account-dialog-description/);
  });

  it("keeps account outages distinct from signed-out state and retries automatically", () => {
    assert.match(accountSessionSource, /getCurrentAccountWithRetry/);
    assert.match(accountSessionSource, /preserveAccountStateDuringOutage/);
    assert.match(accountSessionSource, /addEventListener\("online"/);
    assert.match(accountSessionSource, /addEventListener\("visibilitychange"/);
    assert.match(shellSource, /accountState\.source === "unavailable"/);
    assert.match(accountAvailabilitySource, /Your sign-in has not been cleared/);
    assert.match(accountAvailabilitySource, /retrying automatically/);
    assert.match(savedCommutesSource, /AccountAvailabilityNotice/);
    assert.match(myStationsSource, /AccountAvailabilityNotice/);
    assert.match(notificationSettingsSource, /AccountAvailabilityNotice/);
    assert.match(mobileMoreSource, /AccountAvailabilityNotice/);
  });

  it("routes signed-out station saves to account creation without a redundant error", () => {
    assert.doesNotMatch(shellSource, /Sign in to save stations\./);
    assert.match(
      shellSource,
      /if \(!accountState\.authenticated\) \{\s*openAuthChoice\("register"\);\s*return false;\s*\}/,
    );
    assert.match(accountDialogSource, /className="account-dialog-close"/);
    assert.match(globalCss, /\.account-dialog-close\s*\{[^}]*flex:\s*0 0 36px;[^}]*-webkit-tap-highlight-color:\s*transparent;/s);
  });

  it("supports optional local dev account bootstrap without bypassing backend auth", () => {
    assert.equal(existsSync(devBootstrapUrl), true);
    assert.match(homePageSource, /LineWatchDevBootstrap/);
    assert.match(devBootstrapSource, /NEXT_PUBLIC_LINEWATCH_DEV_ACCOUNT_AUTO_LOGIN/);
    assert.match(devBootstrapSource, /process\.env\.NODE_ENV === "development"/);
    assert.match(devBootstrapSource, /localhost/);
    assert.match(devBootstrapSource, /ensureDevAccountSignedIn/);
    assert.match(devBootstrapSource, /<LineWatchShell initialData=\{initialData\} initialVisualPreferences=\{initialVisualPreferences\} \/>/);
  });

  it("surfaces Google OAuth callback errors through the account dialog", () => {
    assert.match(deepLinkSource, /accountOAuthErrorState/);
    assert.match(deepLinkSource, /params\.get\("account_error"\)/);
    assert.match(deepLinkSource, /nextParams\.delete\("account_error"\)/);
    assert.match(shellSource, /openAccountDialog\(\{[\s\S]*mode:\s*deepLink\.accountError\.dialogMode[\s\S]*entryIntent:\s*deepLink\.accountError\.entryIntent[\s\S]*error:\s*deepLink\.accountError\.message/);
  });

  it("uses a clean success return path for Google account linking", () => {
    assert.match(deepLinkSource, /GOOGLE_LINK_SUCCESS_VALUE/);
    assert.match(deepLinkSource, /params\.get\(GOOGLE_LINK_SUCCESS_PARAM\)/);
    assert.match(deepLinkSource, /nextParams\.delete\(GOOGLE_LINK_SUCCESS_PARAM\)/);
    assert.match(shellSource, /openAccountDialog\(\{[\s\S]*mode:\s*"link-google"[\s\S]*successMessage:\s*GOOGLE_LINK_SUCCESS_MESSAGE/);
    assert.match(accountDialogSource, /returnTo=\{googleLinkSuccessReturnTo\(\)\}/);
  });

  it("renders signed-out, demo, and account-backed saved commute states", () => {
    assert.match(savedCommutesSource, /accountState/);
    assert.match(savedCommutesSource, /accountCommutes/);
    assert.match(savedCommuteCardSource, /status-pill/);
    assert.match(savedCommuteCardSource, /matchedImpacts/);
    assert.doesNotMatch(savedCommuteCardSource, /matchedImpacts\.slice\(0,\s*3\)/);
    assert.match(savedCommuteCardSource, /formatTravelTimeHeadline/);
    assert.doesNotMatch(savedCommuteCardSource, /Impact matching pending/);
    assert.match(savedCommutesSource, /createSavedCommute/);
    assert.match(savedCommutesSource, /deleteSavedCommute/);
    assert.match(savedCommuteDraftSource, /SavedCommuteStationPicker/);
    assert.match(savedCommutesSource, /<ToolbarSelectMenu/);
    assert.match(savedCommutesSource, /ariaLabel="Sort My Commutes"/);
    assert.match(savedCommutesSource, /COMMUTE_SORT_OPTIONS/);
    assert.match(savedCommutesSource, /sortSavedCommutes/);
    assert.match(savedCommuteDraftSource, /Track Return Route/);
    assert.match(savedCommuteDraftSource, /watchReturnTrip/);
    assert.match(savedCommuteCardSource, /commute-leg-toggle/);
    assert.match(savedCommuteCardSource, /saved-commute-card-header/);
    assert.match(savedCommuteCardSource, /saved-commute-card-identity/);
    // Origin (ring) and Destination (red pin) rows name the shown direction's ends above the
    // direction tabs, or a one-way commute's banner, which carry the status.
    assert.match(savedCommuteCardSource, /<CommuteEndpoints\s+leg=\{selectedLeg\}[\s\S]*?\/>\s*\{legs\.length > 1 \? \(\s*<div\s+className="commute-leg-toggle"/);
    assert.match(commuteEndpointsSource, /Origin:[\s\S]*?\{leg\.fromStationName\}[\s\S]*?Destination:[\s\S]*?\{leg\.toStationName\}/);
    assert.match(globalCss, /\.saved-commute-endpoint-row\.is-destination \.saved-commute-endpoint-icon \{[^}]*color: var\(--danger\);/);
    assert.match(globalCss, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.saved-commute-origin-swap,\s*\.saved-commute-dest-swap \{[^}]*animation: none;/);
    assert.match(savedCommuteCardSource, /function CommuteStatusPills/);
    // Only the Compact row shows the pills; the open card's status is its direction tabs.
    assert.equal(savedCommuteCardSource.match(/<CommuteStatusPills commute=\{commute\} \/>/g)?.length, 1);
    assert.match(savedCommuteCardSource, /saved-commute-compact-meta[\s\S]*?<CommuteStatusPills commute=\{commute\} \/>/);
    assert.match(savedCommuteCardSource, /commuteStatusPills\(commuteLegs\(commute\)\.map\(commuteLegStatus\)\)/);
    assert.match(savedCommuteCardSource, /status-pill saved-commute-status-pill/);
    assert.doesNotMatch(savedCommuteCardSource, /saved-commute-current-impact-badge/);
    assert.doesNotMatch(globalCss, /\.saved-commute-current-impact-badge/);
    assert.match(savedCommuteCardSource, /<span className="commute-leg-label">To \{selectedLeg\.toStationName\}<\/span>/);
    assert.match(
      globalCss,
      /\.saved-commute-card-header\s*\{(?=[^}]*align-items:\s*flex-start;)(?=[^}]*display:\s*flex;)(?=[^}]*flex-wrap:\s*nowrap;)(?=[^}]*justify-content:\s*space-between;)[^}]*\}/s,
    );
    assert.match(savedCommuteCardSource, /onToggleLeg\([\s\S]*?commute\.id,\s*leg\.id,\s*selectedLeg\.id\)/);
    assert.match(savedCommutesSource, /handleToggleLeg/);
    // Compact list: a remembered per-browser preference; each row opens its card, and a commute
    // opened from elsewhere (an alert's commute link) shows as a card.
    assert.match(savedCommutesSource, /COMMUTE_LIST_DENSITY_STORAGE_KEY = "linewatch-commute-list-density-v1"/);
    assert.match(savedCommutesSource, /collapsed=\{compactList && !openCompactCommuteIds\.has\(commute\.id\)\}/);
    assert.match(savedCommutesSource, /if \(focusedCompactCommuteId && compactList\) \{\s*setOpenCompactCommuteIds/);
    assert.match(savedCommutesSource, /aria-pressed=\{compactList\}/);
    assert.match(savedCommuteCardSource, /className="saved-commute-compact-toggle"[\s\S]*?aria-expanded="false"/);
    assert.match(savedCommuteCardSource, /aria-label=\{`Collapse \$\{commute\.label\}`\}/);
    assert.match(savedCommuteCardSource, /To \{leg\.toStationName\}/);
    // Each direction tab carries its own state (icon, tone, count), so a one-way problem shows
    // on the direction it is on; the disruptions heading names the direction it covers.
    assert.match(savedCommuteCardSource, /className=\{`leg-btn-\$\{legTabLook\(status\)\}`\}/);
    // A soft count after the name (no icon), only when alerts reach that direction's trips, and a
    // dot for what is on right now but not known to reach them (amber only when it may).
    assert.match(savedCommuteCardSource, /<span className="commute-leg-label">To \{leg\.toStationName\}<\/span>\s*<LegStatusBadge status=\{status\} \/>/);
    assert.match(savedCommuteCardSource, /function LegStatusBadge[\s\S]*?: count > 0 \? <span className="commute-leg-badge"[\s\S]*?\{live > 0 \? <span className=\{`commute-leg-live-dot\$\{mayAffect \? " is-maybe" : ""\}`\}/);
    // Planned work alone is coming, not on now: the tab looks as the next trip stands (clear unless the
    // work reaches it), and a red calendar chip with the day stands in for the count.
    assert.match(savedCommuteCardSource, /tone === "planned" && count > 0 \? \([\s\S]*?className="commute-leg-badge is-planned"[\s\S]*?<CalendarDays[\s\S]*?\{plannedDay \?\? count\}/);
    // More planned work than the first trip's: "+2" after a rule, never another chip.
    assert.match(savedCommuteCardSource, /\{plannedDay && count > 1 \? <span className="commute-leg-badge-more">\{`\+\$\{count - 1\}`\}<\/span> : null\}/);
    assert.match(globalCss, /\.commute-leg-badge-more::before \{[^}]*width: 1px;/);
    assert.match(savedCommuteCardSource, /function legTabLook[\s\S]*?if \(status\.plannedNext\) return "danger";\s*return status\.noTrains \? "live" : "clear"/);
    assert.match(savedCommuteCardSource, /data-selected-state=\{legTabLook\(selectedLegStatus\)\}/);
    assert.match(globalCss, /\.commute-leg-toggle\[data-selected-state="clear"\] button\[aria-selected="true"\] \.commute-leg-badge\.is-planned,[^{]*\{[^}]*background: #dc2626;/);
    assert.match(globalCss, /\.commute-leg-badge\s*\{(?=[^}]*background:\s*color-mix\(in srgb, var\(--leg-tone\) 20%, transparent\);)[^}]*\}/s);
    assert.match(globalCss, /\.commute-leg-toggle button\[aria-selected="true"\] \.commute-leg-badge/);
    // Planned work draws its tab as clear or danger (legTabLook), so it has no tab colours of its own.
    for (const tone of ["danger", "warning", "maybe", "filtered", "unavailable"]) {
      assert.match(globalCss, new RegExp(`\\.commute-leg-toggle\\[data-selected-state="${tone}"\\] \\.commute-leg-glider`));
      assert.match(globalCss, new RegExp(`\\.commute-leg-toggle button\\.leg-btn-${tone}\\[aria-selected="false"\\]`));
    }
    assert.match(savedCommuteDraftSource, /Plotting Route/);
    assert.match(savedCommuteDraftSource, /Loader2/);
    assert.match(savedCommuteCardSource, /commute-route-stop-list/);
    assert.match(
      globalCss,
      /\.commute-route-actions \.commute-route-stop-toggle\s*\{(?=[^}]*gap:\s*7px;)(?=[^}]*justify-content:\s*center;)(?=[^}]*letter-spacing:\s*0\.015em;)[^}]*\}/s,
    );
    assert.match(savedCommuteCardSource, /<SquarePen size=\{16\}[^>]*\/>[\s\S]*?Edit Route/);
    assert.match(savedCommuteCardSource, /View \$\{routeStops\.length\} Stops`\}[\s\S]*?<ChevronDown size=\{16\}/);
    assert.match(savedCommuteCardSource, /selectedLeg\.path\.stationIds/);
    assert.match(savedCommutesSource, /onViewPath/);
    assert.match(savedCommuteCardSource, /commute-route-map-button[\s\S]*?View on Map/);
    assert.match(savedCommuteDraftSource, /saved-commute-edit-delete-button/);
    assert.match(savedCommuteDraftSource, /Delete This Commute/);
    assert.match(savedCommuteDraftSource, /saved-commute-delete-confirm-box/);
    assert.match(globalCss, /\.saved-commute-edit-delete-button\s*\{(?=[^}]*font-weight:\s*700;)(?=[^}]*text-transform:\s*uppercase;)(?=[^}]*letter-spacing:\s*0\.025em;)[^}]*\}/s);
    assert.match(globalCss, /\.saved-commute-delete-confirm-prompt\s*\{(?=[^}]*font-weight:\s*700;)(?=[^}]*text-transform:\s*uppercase;)[^}]*\}/s);
    assert.match(globalCss, /@media \(max-width:\s*30rem\)\s*\{[\s\S]*?\.commute-card\s*\{(?=[^}]*max-width:\s*100%;)(?=[^}]*overflow-x:\s*hidden;)(?=[^}]*width:\s*100%;)[^}]*\}/s);
    assert.match(
      globalCss,
      /@media \(max-width:\s*30rem\)\s*\{(?=[\s\S]*?\.commute-route-actions\s*\{[^}]*gap:\s*4px;)(?=[\s\S]*?\.commute-route-actions \.commute-route-stop-toggle\s*\{[^}]*font-size:\s*12px;)(?=[\s\S]*?\.saved-commute-map-action,\s*\.commute-route-actions \.commute-route-map-button\s*\{[^}]*font-size:\s*11px;)/s,
    );
    assert.match(
      globalCss,
      /\.saved-commute-map-action\s*\{[^}]*background:[^;]+;[^}]*border-color:[^;]+;[^}]*box-shadow:[^;]+;[^}]*color:[^;]+;[^}]*\}/s,
    );
    assert.match(globalCss, /\.saved-commute-map-action:hover:not\(:disabled\)/);
    assert.match(globalCss, /\.saved-commute-map-action:focus-visible/);
    assert.match(savedCommutesSource, /onViewImpactOnPath/);
    assert.match(commuteAlertsSource, /saved-commute-map-action commute-alert-view/);
    assert.match(savedCommuteCardSource, /saved-commute-map-action commute-route-map-button/);
    assert.match(savedCommuteCardSource, /View on Map/);
    assert.match(shellSource, /handleViewCommuteImpactOnPath/);
    assert.match(shellSource, /viewForSavedCommuteImpact/);
    assert.match(shellSource, /resolveCommuteImpactMapSelection\([\s\S]*?impact,[\s\S]*?commuteDashboard\.activeAlerts,[\s\S]*?commuteNetwork,/);
    assert.match(globalCss, /\.saved-commute-map-action/);
  });

  it("keeps ignored route impacts visible without treating filters as physical conditions", () => {
    assert.match(commuteAlertsSource, /Clear by Filters/);
    assert.match(savedCommuteCardSource, /leg-btn-\$\{legTabLook\(status\)\}/);
    assert.doesNotMatch(commuteAlertsSource, /Ignored By Route Alert Filters/);
    assert.match(globalCss, /\.commute-leg-toggle button\.leg-btn-filtered/);
  });

  it("heads each of a commute's alerts with how it meets the trips, and folds the rest", () => {
    // The card shows commuteAlertGroups; its rules have their own tests (commute-alert-groups).
    assert.match(savedCommuteCardSource, /<CommuteAlerts/);
    assert.match(commuteAlertsSource, /commuteAlertGroups\(leg\)/);
    assert.match(commuteAlertsSource, /className=\{`commute-alert-group tone-\$\{group\.tone\}`\}/);
    for (const tone of ["danger", "warning", "maybe", "quiet"]) {
      assert.match(globalCss, new RegExp(`\\.commute-alert-group\\.tone-${tone}\\s*\\{`));
      assert.match(globalCss, new RegExp(`\\.dark \\.commute-alert-group\\.tone-${tone}\\s*\\{`));
    }
    // Each alert says whether it is on one trip (named by where it goes) or both.
    assert.match(commuteAlertsSource, /const scope = impactDirectionScope\(impact, leg\.id, legs\)/);
    assert.match(commuteAlertsSource, /To \{leg\.toStationName\}<\/span>\{" "\}\s*<span>Only<\/span>/);
    assert.match(commuteAlertsSource, /Both Directions/);
    assert.doesNotMatch(commuteAlertsSource, /This Trip Only/);
    // Unknown impacts are never called clear.
    assert.match(commuteAlertsSource, /const heading = unknown \? status\.label/);
    // What a line opens eases open and shut, and its room is inside the height that eases.
    assert.match(commuteAlertsSource, /<AlertFold/);
    assert.match(noticeFoldSource, /<details[\s\S]*?onClick=\{handleAnimatedDisclosureClick\}/);
    assert.match(globalCss, /\.commute-alert-fold\[open\]:not\(\.collapsing, \.opening\) > \.saved-commute-impact-content-wrapper\s*\{[^}]*grid-template-rows:\s*1fr;/s);
  });

  it("keeps the alert summary My Stations shows", () => {
    // Their row folds on the list's curve (and takes the gap above it), so the board never jumps.
    assert.match(globalCss, /\.saved-commute-impact-summary-chips-row\s*\{(?=[^}]*margin-top:\s*var\(--impact-summary-row-gap)(?=[^}]*transition:[^}]*grid-template-rows var\(--disclosure-motion\))[^}]*\}/s);
    assert.match(globalCss, /\.saved-commute-impact-summary\s*\{[^}]*gap:\s*0 12px;/s);
    assert.match(globalCss, /\.saved-commute-impact-disclosure\s*\{(?=[^}]*border-bottom:)(?=[^}]*border-top:)[^}]*\}/s);
    assert.match(globalCss, /\.saved-commute-impact-summary-action\s*\{(?=[^}]*align-self:\s*flex-start;)(?=[^}]*justify-self:\s*end;)[^}]*\}/s);
    assert.match(globalCss, /\.saved-commute-impact-summary-heading strong\s*\{(?=[^}]*-webkit-line-clamp:\s*2;)(?=[^}]*display:\s*-webkit-box;)[^}]*\}/s);
    assert.match(globalCss, /\.dark \.saved-commute-impact-summary-chip\.kind-delay\s*\{(?=[^}]*#FEEC41)(?=[^}]*rgba\(254, 236, 65, 0\.14\))[^}]*\}/s);
    assert.match(globalCss, /\.saved-commute-impact-content-wrapper\s*\{(?=[^}]*display:\s*grid;)(?=[^}]*grid-template-rows:\s*0fr;)(?=[^}]*transition:\s*grid-template-rows)[^}]*\}/s);
    assert.match(globalCss, /\.saved-commute-impact-content\s*\{(?=[^}]*opacity:\s*0;)(?=[^}]*transform:\s*translateY\(-6px\);)(?=[^}]*transition:)[^}]*\}/s);
    assert.match(globalCss, /\.saved-commute-impact-icon\s*\{[^}]*align-items:\s*center;[^}]*height:\s*0\.875rem;/s);
    assert.match(globalCss, /\.saved-commute-impact-list\s*\{[^}]*gap:\s*12px;/s);
  });

  it("renders a prominent saved-commute map preview banner shared by both map modes", () => {
    assert.match(globalCss, /\.commute-path-preview-chip\s*\{[^}]*min-width:\s*min\(560px, calc\(100vw - 2rem\)\);/s);
    assert.match(globalCss, /\.commute-path-preview-chip\s*\{[^}]*bottom:\s*20px;/s);
    assert.match(globalCss, /\.commute-path-preview-chip > span\s*\{[^}]*font-size:\s*0\.9rem;/s);
    assert.match(globalCss, /@media \(max-width: 767px\)[\s\S]*?\.commute-path-preview-chip\s*\{[^}]*left:\s*0\.75rem;[^}]*right:\s*0\.75rem;/s);
    assert.match(
      globalCss,
      /\.linewatch-shell\.mobile-map-inspector-impact \.commute-path-preview-chip\s*\{[^}]*bottom:\s*calc\(var\(--mobile-inspector-total-height\) \+ 10px\);[^}]*top:\s*auto;/s,
    );
    // One banner over both views (NetworkMap), so a view or network switch never remounts it:
    // a second copy replayed its entrance and crossfaded with the first.
    assert.equal(networkMapSource.match(/<CommutePathPreviewChip\b/g)?.length, 1);
    assert.match(networkMapSource, /<CommutePathPreviewChip[\s\S]*?wholeRoute=\{view === "geographic"\}/);
    assert.doesNotMatch(systemMapSource, /<CommutePathPreviewChip\b/);
    assert.doesNotMatch(geographicMapSource, /<CommutePathPreviewChip\b/);
    assert.doesNotMatch(geographicMapSource, /geographic-commute-preview-banner/);
  });

  it("leads each leg with one trip time and keeps how it was worked out behind an info button", () => {
    assert.match(savedCommuteCardSource, /function CommuteTripSummary/);
    assert.match(savedCommuteCardSource, /travelTimeEstimate/);
    assert.match(savedCommuteCardSource, /formatTravelTimeHeadline\(estimate, condition\)/);
    // The trip time, its typical time and parts, and the route: no second Travel Time box.
    assert.doesNotMatch(savedCommuteCardSource, /saved-commute-time-estimate/);
    assert.doesNotMatch(globalCss, /\.saved-commute-time-estimate/);
    assert.doesNotMatch(savedCommuteCardSource, /Not Reliable/);
    assert.match(savedCommuteCardSource, /function travelTimeSeverity/);
    assert.match(savedCommuteCardSource, /data-travel-time-severity/);
    assert.match(savedCommuteCardSource, /saved-commute-time-headline-clock severity-\$\{clockTone\}/);
    // Typical = Ride + Wait + Walk, written out, without repeating a headline that is the typical time.
    assert.match(savedCommuteCardSource, /const typical = headline\.typical;/);
    assert.match(savedCommuteCardSource, /saved-commute-trip-operator">\{index === 0 \? "=" : "\+"\}/);
    // The next trip, and the backend's verdict on what reaches it (never Clear while impacts are unknown).
    assert.match(savedCommuteCardSource, /formatNextTrip\(leg\.nextTrip\)/);
    assert.match(savedCommuteCardSource, /nextTrip && leg\.nextTrip && !impactsUnknown \? nextTripVerdict/);
    // The walk between networks stays labelled as an estimate with the timing note closed.
    assert.match(savedCommuteCardSource, /part\.label === "Walk" && isCrossNetworkCommute\(commute\) \? "Est\. Walk"/);
    // Unknown impacts are never called on schedule.
    assert.match(savedCommuteCardSource, /impactsUnknown\s*\? toTitleCase\(leg\.impact\.statusLabel\)\s*: stretch\s*\? <>\{stretch\.effect\}: <IncidentStationSpan [^>]*\/><\/>\s*: noTrains\?\.next \?\? headline\.context/);
    assert.match(savedCommuteCardSource, /className="saved-commute-timing-info-toggle"[\s\S]*?aria-expanded=\{basisOpen\}/);
    assert.match(savedCommuteCardSource, /className="saved-commute-timing-note" hidden=\{!basisOpen\}/);
    assert.match(globalCss, /\.commute-card \.saved-commute-timing-note\[hidden\]\s*\{[^}]*display:\s*none;/s);
    assert.match(savedCommuteCardSource, /function LegStatusIcon[\s\S]*?case "danger":[\s\S]*?<AlertTriangle[\s\S]*?case "warning":[\s\S]*?<ExclaimAlertIcon[\s\S]*?<Check/);
    assert.match(savedCommuteCardSource, /<LegStatusIcon tone=\{pill\.tone\} \/>/);
    assert.match(globalCss, /\.saved-commute-time-headline-clock\.severity-good/);
    assert.match(globalCss, /\.saved-commute-time-headline-clock\.severity-severe/);
  });

  it("shows a commute's alerts row for the selected direction: on or off, and its trip times", () => {
    assert.match(savedCommuteCardSource, /formatCompactTripTimes\(scheduleFor\(leg\.id\)\)/);
    assert.match(savedCommuteCardSource, /Edit Alerts/);
  });

  it("renders saved-commute granular notification controls inside the commute feature", () => {
    const eventTypesIndex = savedCommuteEditorSource.indexOf('className="saved-commute-notification-block saved-commute-event-types"');
    const masterToggleIndex = savedCommuteEditorSource.indexOf('className="saved-commute-notification-master-row"');
    const schedulingHelpIndex = savedCommuteEditorSource.indexOf('className="saved-commute-notification-help"');

    assert.match(savedCommutesSource, /updateSavedCommuteNotificationRule/);
    assert.match(savedCommuteEditorSource, /Route Notifications/);
    assert.match(savedCommuteEditorSource, /How Scheduling Works/);
    assert.match(savedCommuteEditorSource, /outboundSchedule/);
    assert.match(savedCommuteEditorSource, /returnSchedule/);
    assert.match(savedCommuteEditorSource, /AM Rush/);
    assert.match(savedCommuteEditorSource, /PM Rush/);
    assert.match(savedCommuteEditorSource, /Every Day/);
    assert.match(savedCommuteEditorSource, /ArrowUpRight/);
    assert.match(savedCommuteEditorSource, /ArrowDownLeft/);
    assert.match(savedCommuteEditorSource, /Sunrise/);
    assert.match(savedCommuteEditorSource, /Sunset/);
    assert.match(savedCommuteEditorSource, /SlidersHorizontal/);
    assert.match(savedCommuteEditorSource, /NotificationEventIcon/);
    assert.match(savedCommuteEditorSource, /notificationEventOptionsForNetwork/);
    assert.match(savedCommuteEditorSource, /scopeNotificationRuleToNetwork/);
    assert.match(savedCommuteEditorSource, /expandedSchedules/);
    assert.match(savedCommuteEditorSource, /Toronto time/);
    assert.doesNotMatch(savedCommuteEditorSource, /Route Section|Whole Route|Selected Section/);
    assert.match(editModelSource, /Mon/);
    assert.match(editModelSource, /Tue/);
    assert.match(editModelSource, /Reduced Speed Zones/);
    assert.match(savedCommuteEditorSource, /saved-commute-notification-rule/);
    assert.match(savedCommuteEditorSource, /rule/);
    assert.match(globalCss, /\.saved-commute-notification-rule/);
    assert.match(globalCss, /\.saved-commute-day-button/);
    assert.match(globalCss, /\.saved-commute-notification-help-chevron/);
    assert.match(savedCommuteEditorSource, /className="saved-commute-notification-divider"/);
    assert.match(globalCss, /\.saved-commute-event-types\s*\{[^}]*border:\s*0;/s);
    assert.ok(eventTypesIndex < masterToggleIndex);
    assert.ok(masterToggleIndex < schedulingHelpIndex);
    assert.match(globalCss, /\.saved-commute-notification-master-row\s*\{[^}]*padding:\s*4px 0;/s);
    assert.match(globalCss, /@container \(min-width:\s*34rem\)[\s\S]*label\[data-event-type="reducedSpeedZones"\]\s*\{[^}]*order:\s*3;[\s\S]*label\[data-event-type="plannedClosures"\]\s*\{[^}]*order:\s*4;[\s\S]*label\[data-event-type="serviceRestored"\]\s*\{[^}]*order:\s*5;/s);
    assert.doesNotMatch(globalCss, /\.saved-commute-section-(grid|select)/);
  });

  it("marks the feature cards' Sign In and Create Account with their methods, Google only when offered", () => {
    const promptActionsSource = readFileSync(new URL("../src/components/AccountPromptActions.tsx", import.meta.url), "utf8");
    // The G (one-colour, in the label's colour) and its divider only where Google sign-in works.
    assert.match(promptActionsSource, /\{googleSignInAvailable \? \(\s*<>\s*<GoogleLogo [^>]*monochrome \/>\s*<span className="account-method-divider" \/>/);
    assert.match(promptActionsSource, /<Mail className="account-method-icon/);
    // Icons are decoration; the names stay "Sign In" / "Create Account" and the methods are a description.
    assert.match(promptActionsSource, /className="account-method-icons" aria-hidden="true"/);
    assert.equal(promptActionsSource.match(/aria-describedby=\{methodsId\}/g)?.length, 2);
    assert.match(promptActionsSource, /googleSignInAvailable \? "Google or email" : "Email"/);
    assert.match(googleSignInSource, /monochrome \?[\s\S]*?fill="currentColor"/);
    // Create Account leads; Sign In follows as the outlined secondary, tinted on hover only where hover exists.
    assert.match(promptActionsSource, /className="saved-commute-signup-btn"[\s\S]*?Create Account[\s\S]*?className="account-prompt-signin"[\s\S]*?Sign In/);
    assert.match(globalCss, /@media \(hover: hover\)\s*\{[^}]*button\.account-prompt-signin:hover/);
    // Create Account's darker green is hover-only too, so a tap doesn't leave a phone's button tinted.
    assert.match(globalCss, /@media \(hover: hover\)\s*\{[^}]*button\.saved-commute-signup-btn:hover:not\(:disabled\)\s*\{\s*background: rgb\(5, 150, 105\)/);
    for (const source of [savedCommutesSource, myStationsSource, notificationSettingsSource]) {
      assert.match(source, /<AccountPromptActions\s+googleSignInAvailable=\{googleSignInAvailable\}/);
    }
    assert.equal(shellSource.match(/googleSignInAvailable=\{authConfig\.googleSignInAvailable\}/g)?.length, 4);
    assert.match(globalCss, /\.account-method-icons/);
  });

  it("does not show fixture demo commute cards for signed-out or empty account states", () => {
    assert.doesNotMatch(savedCommutesSource, /!\s*accountState\.authenticated\s*\|\|\s*accountCommutes\.length\s*===\s*0/);
    assert.doesNotMatch(savedCommutesSource, /commuteImpacts\.map/);
  });

  it("adds compact account styling without creating a landing page", () => {
    assert.match(globalCss, /\.account-dialog/);
    assert.match(globalCss, /\.account-action-row/);
    assert.match(globalCss, /\.saved-commute-form/);
    assert.match(globalCss, /\.account-linked-status/);
    assert.match(globalCss, /\.account-provider-stack/);
    assert.match(globalCss, /\.account-choice-primary/);
    assert.doesNotMatch(shellSource, /hero|landing/i);
  });

  it("defines a compact saved-commute station picker using station search helpers", () => {
    assert.match(savedCommutePickerSource, /searchCrossNetworkStations/);
    // One picker lists both networks and says so.
    assert.match(savedCommutePickerSource, /"Search TTC and GO\/UP stations\.\.\."/);
    assert.match(savedCommutePickerSource, /commute-station-line-tile/);
    assert.match(savedCommutePickerSource, /buildStationLineGroups/);
    assert.match(savedCommutePickerSource, /commute-station-picker/);
    assert.match(savedCommutePickerSource, /role="searchbox"/);
    assert.match(savedCommutePickerSource, /aria-haspopup="listbox"/);
    assert.match(globalCss, /\.commute-station-picker/);
    assert.match(globalCss, /\.commute-station-popover/);
    assert.match(savedCommutePickerSource, /site-dropdown-trigger commute-station-trigger/);
    assert.match(savedCommutePickerSource, /site-dropdown-menu commute-station-popover/);
    assert.match(savedCommutesSource, /<ToolbarSelectMenu/);
    assert.match(globalCss, /\.site-dropdown-option\.selected/);
    assert.match(globalCss, /\.commute-station-popover \.commute-station-search-row\s*\{[^}]*border:\s*1px solid[^}]*border-radius:\s*8px;[^}]*margin:\s*4px 8px 0;/s);
    assert.match(globalCss, /\.commute-station-popover \.commute-station-search-row input\[type="search"\]\s*\{[^}]*appearance:\s*none;[^}]*background:\s*transparent !important;[^}]*box-shadow:\s*none;/s);
    assert.match(globalCss, /\.commute-station-popover \.commute-station-option\s*\{[^}]*margin-inline:\s*8px;[^}]*width:\s*calc\(100% - 16px\);/s);
    assert.match(globalCss, /\.commute-station-stations-scroll-content \.commute-station-option\s*\{[^}]*margin-left:\s*2px;[^}]*margin-right:\s*0;[^}]*width:\s*calc\(100% - 2px\);/s);
    assert.match(globalCss, /\.dark \.site-dropdown-option\s*\{[\s\S]*background:\s*transparent/);
    assert.match(globalCss, /\.commute-station-popover \.commute-station-lines-list\s*\{[\s\S]*gap:\s*0/);
    assert.match(globalCss, /\.commute-station-popover \.commute-station-options\s*\{[\s\S]*gap:\s*6px/);
    assert.match(globalCss, /\.commute-station-popover \.commute-station-option\s*\{[\s\S]*border-radius:\s*8px/);
    assert.doesNotMatch(globalCss, /\.commute-station-popover\s*\{[^}]*background:\s*var\(--panel\)\s*!important/s);
    assert.match(globalCss, /\.commute-station-search-row input\[type="search"\]::\-webkit-search-cancel-button\s*\{[\s\S]*display:\s*none/);
    assert.match(globalCss, /\.commute-station-stations-column > \.commute-station-mobile-back\s*\{[\s\S]*margin-left:\s*8px;[\s\S]*width:\s*calc\(100% - 16px\)/);
    assert.match(globalCss, /\.commute-station-stations-scroll-content\s*\{[\s\S]*padding-left:\s*8px;[\s\S]*padding-right:\s*8px/);
  });

  it("validates create-account input before sending registration requests", () => {
    assert.match(accountDialogSource, /validateAccountCredentials/);
    assert.match(accountDialogSource, /validateAccountEmail/);
    assert.match(accountDialogSource, /normalizeAccountEmail/);
    assert.match(accountDialogSource, /account-error-live/);
    assert.match(accountDialogSource, /autoComplete="current-password"/);
    assert.match(accountDialogSource, /It was intentionally not accepted before mailbox ownership was proven/);
    assert.match(accountDialogSource, /registerAccount\(\{\s*email:\s*normalizedEmail,\s*displayName:/s);
    assert.match(accountDialogSource, /aria-invalid=\{Boolean\(error && mode === "register"\)\}/);
    assert.match(accountDialogSource, /Use at least 8 characters with a letter and a number, symbol, or space\./);
    assert.match(accountDialogSource, /(?:error|err) instanceof AccountRequestError/);
  });

  it("uses standard HTML form element with submit button for enter-key submission support", () => {
    assert.match(accountDialogSource, /<form/);
    assert.match(accountDialogSource, /onSubmit=\{/);
    assert.match(accountDialogSource, /event\.preventDefault\(\)/);
    assert.match(accountDialogSource, /handleSubmitAccount\(\)/);
    assert.match(accountDialogSource, /<button type="submit" className="account-primary-button"/);
  });

  it("renders forgot-password and reset-password states inside the sign-in dialog", () => {
    assert.match(accountDialogSource, /"forgot-password"/);
    assert.match(accountDialogSource, /"reset-password"/);
    assert.match(accountDialogSource, /Forgot Password\?/);
    assert.match(accountDialogSource, /Send Reset Link/);
    assert.match(accountDialogSource, /Open Local Reset Form/);
    assert.match(accountDialogSource, /Local dev mode: no email was sent/);
    assert.match(accountDialogSource, /Reset Password/);
    assert.match(accountDialogSource, /Back To Sign In/);
    assert.match(accountDialogSource, /requestPasswordReset/);
    assert.match(accountDialogSource, /confirmPasswordReset/);
    assert.match(accountDialogSource, /resetToken/);
    assert.match(accountDialogSource, /passwordConfirmation/);
    assert.match(globalCss, /\.account-link-button/);
    assert.match(globalCss, /\.account-reset-status/);
    assert.match(globalCss, /\.account-reset-dev-note/);
    assert.match(globalCss, /\.account-reset-hint/);
  });

  it("supports emailed reset links through a reset-password route", () => {
    assert.match(dashboardDataSource, /loadDashboardInitialData/);
    assert.match(homePageSource, /fallbackDashboardData/);
    assert.match(resetPasswordPageSource, /searchParams/);
    assert.match(resetPasswordPageSource, /initialPasswordResetToken/);
    assert.match(resetPasswordPageSource, /decodeResetTokenParam/);
    assert.match(shellSource, /initialPasswordResetToken/);
    assert.match(shellSource, /initialPasswordResetToken[\s\S]*"reset-password"/s);
    assert.match(accountDialogSource, /request\?\.mode === "reset-password" \? request\?\.initialToken/);
  });

  it("requires email verification after password registration and supports one-time emailed links", () => {
    assert.match(accountDialogSource, /"verify-email"/);
    assert.match(accountDialogSource, /requestEmailVerification/);
    assert.match(accountDialogSource, /confirmEmailVerification/);
    assert.match(accountDialogSource, /Send New Verification Link/);
    assert.match(accountDialogSource, /Verify Local Account/);
    assert.match(shellSource, /initialEmailVerificationToken/);
    assert.match(verifyEmailPageSource, /initialEmailVerificationToken/);
    assert.match(verifyEmailPageSource, /decodeEmailVerificationTokenParam/);
    assert.match(verifyEmailPageSource, /robots:\s*{\s*index:\s*false,\s*follow:\s*false/s);
  });

  it("formats Sheppard-Yonge and Bloor-Yonge correctly with hyphen awareness", () => {
    assert.match(savedCommutesSource, /toTitleCase/);
    assert.equal(toTitleCase("sheppard-yonge"), "Sheppard-Yonge");
    assert.equal(toTitleCase("bloor-yonge"), "Bloor-Yonge");
    assert.equal(toTitleCase("Sheppard-Yonge to Finch"), "Sheppard-Yonge To Finch");
    assert.equal(toTitleCase("sheppard-yonge -> finch"), "Sheppard-Yonge -> Finch");
    assert.equal(toTitleCase("linewatch-lrt-ttc"), "LineWatch-LRT-TTC");
    assert.equal(toTitleCase("tmu"), "TMU");
  });

  it("uses a custom navigational Google provider button instead of the GIS iframe renderer", () => {
    assert.doesNotMatch(googleSignInSource, /accounts\.google\.com\/gsi\/client/);
    assert.doesNotMatch(googleSignInSource, /\.initialize\(/);
    assert.doesNotMatch(googleSignInSource, /\.renderButton\(/);
    assert.doesNotMatch(googleSignInSource, /onCredential/);
    assert.doesNotMatch(googleSignInSource, /clientId/);
    assert.doesNotMatch(googleSignInSource, /iframe/);
    assert.match(googleSignInSource, /googleAuthStartUrl/);
    assert.match(googleSignInSource, /window\.location\.assign/);
    assert.match(googleSignInSource, /account-choice-google-custom/);
    assert.match(globalCss, /\.account-auth-divider/);
  });

  it("keeps the custom Google button as the clickable surface", () => {
    assert.match(googleSignInSource, /account-choice-google-custom/);
    assert.doesNotMatch(googleSignInSource, /google-iframe-overlay-wrapper/);
    assert.match(globalCss, /\.account-choice-google-custom/);
    assert.doesNotMatch(globalCss, /\.google-iframe-overlay-wrapper/);
    assert.doesNotMatch(globalCss, /opacity:\s*0\.001/);
  });

  it("sizes the custom Google button to align with the email provider choice", () => {
    assert.match(globalCss, /\.account-choice-google-custom\s*\{[\s\S]*border-radius:\s*8px/);
    assert.match(globalCss, /\.account-choice-google-custom\s*\{[\s\S]*min-height:\s*44px/);
    assert.match(globalCss, /\.account-choice-google-custom\s*\{[\s\S]*width:\s*100%/);
  });

  it("uses a neutral shared provider-button surface for email and Google choices", () => {
    assert.match(globalCss, /\.account-choice-primary\s*\{[\s\S]*background:\s*rgb\(255,\s*255,\s*255\)/);
    assert.match(globalCss, /\.account-choice-primary\s*\{[\s\S]*border-radius:\s*8px/);
    assert.match(globalCss, /\.account-choice-primary\s*\{[\s\S]*color:\s*rgb\(31,\s*31,\s*31\)/);
    assert.match(globalCss, /\.account-choice-primary\s*\{[\s\S]*font-weight:\s*700/);
    assert.match(globalCss, /\.account-choice-google-custom\s*\{[\s\S]*background:\s*rgb\(255,\s*255,\s*255\)/);
  });

  it("styles account dialog with opaque slate background, no border, and strong backdrop blur", () => {
    const dialogDarkBlock = globalCss.match(/\.dark \.account-dialog[^{]*\{([^}]+)\}/)?.[1] ?? "";
    assert.match(dialogDarkBlock, /background-color:\s*#0e1016;/);
    assert.match(dialogDarkBlock, /border:\s*none;/);
    assert.doesNotMatch(dialogDarkBlock, /backdrop-filter/);
    assert.match(dialogDarkBlock, /inset/);
    assert.match(dialogDarkBlock, /linear-gradient/);
    assert.match(globalCss, /\.account-dialog-backdrop\s*\{[^}]*backdrop-filter:\s*blur\(50px\)/);
    assert.match(globalCss, /\.account-dialog-header\s*\{[^}]*border-bottom:\s*none;/);
    assert.match(globalCss, /\.account-dialog-close\s*\{[\s\S]*?border:\s*none;/);
    assert.match(globalCss, /\.dark \.account-dialog-close[\s\S]*?border:\s*none;/);
  });

  it("shades dialog footer with noticeable contrast and renders customized switch prompts", () => {
    assert.match(accountDialogSource, /Don&apos;t have an account\?/);
    assert.match(accountDialogSource, /Sign Up/);
    assert.match(accountDialogSource, /Already Have an Account\?/);
    assert.match(accountDialogSource, /account-dialog-footer/);
    assert.match(accountDialogSource, /account-switch-button/);
    assert.match(accountDialogSource, /account-switch-text/);
    assert.match(accountDialogSource, /account-switch-link/);
    assert.match(globalCss, /\.account-dialog-footer\s*\{[\s\S]*border-top:\s*none;/);
    assert.match(globalCss, /\.dark \.account-dialog-footer\s*\{[\s\S]*background-color:\s*rgba\(255,\s*255,\s*255,\s*0\.08\);/);
    assert.match(globalCss, /\.dark \.account-switch-text[\s\S]*color:\s*#ffffff;/);
    assert.match(globalCss, /\.dark \.account-switch-link[\s\S]*color:\s*rgb\(96,\s*165,\s*250\);/);
  });

  it("keeps mobile nav bar and status peek intact and illuminates search account icon directly", () => {
    assert.doesNotMatch(shellSource, /showMobileStatusPeek = [^;]*!accountDialogMode/);
    assert.doesNotMatch(shellSource, /<MobileBottomNav[\s\S]*!accountDialogMode/);
    assert.match(globalCss, /\.dark \.mobile-app-search > \.mobile-app-account[\s\S]*background:\s*transparent;/);
    assert.match(globalCss, /\.dark \.mobile-app-search > \.mobile-app-account svg[\s\S]*filter:\s*drop-shadow\(0 0 3px rgba\(255,\s*255,\s*255,\s*0\.4\)\);/);
    assert.match(globalCss, /\.linewatch-shell:has\(\.account-dialog-backdrop\)[\s\S]*?\.mobile-app-info[\s\S]*?\.mobile-map-network-switch[\s\S]*?filter:\s*blur\(8px\);/);
  });
});
