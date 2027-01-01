import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  PWA_INSTALL_DISMISS_COOLDOWN_MS,
  canOfferPwaInstall,
  canShowPwaInstallHelp,
  detectPwaInstallPlatform,
  getPwaInstallHeading,
  getPwaInstallInstructionText,
  hasInstalledRelatedPwa,
  isStandalonePwaDisplay,
  shouldShowPwaInstallNudge,
} from "../src/app/pwa-install-state.ts";

describe("PWA install prompt state", () => {
  it("detects the mobile install platforms that LineWatchTO supports", () => {
    const androidChromeUa =
      "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36";
    const androidFirefoxUa =
      "Mozilla/5.0 (Android 15; Mobile; rv:143.0) Gecko/143.0 Firefox/143.0";
    const iphoneUa =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1";
    const iphoneChromeUa =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/142.0.0.0 Mobile/15E148 Safari/604.1";

    assert.equal(detectPwaInstallPlatform(androidChromeUa, "Linux armv8l", 5), "android-chrome");
    assert.equal(detectPwaInstallPlatform(androidFirefoxUa, "Linux armv8l", 5), "android-firefox");
    assert.equal(detectPwaInstallPlatform(iphoneUa, "iPhone", 5), "ios-safari");
    assert.equal(detectPwaInstallPlatform(iphoneChromeUa, "iPhone", 5), "ios-other");
    assert.equal(detectPwaInstallPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6)", "MacIntel", 5), "ios-safari");
    assert.equal(detectPwaInstallPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6)", "MacIntel", 0), "unsupported");
  });

  it("detects standalone PWA display mode without relying on one browser only", () => {
    assert.equal(
      isStandalonePwaDisplay({
        matchMedia: (query) => ({ matches: query === "(display-mode: standalone)" }),
        navigator: {},
      }),
      true,
    );
    assert.equal(
      isStandalonePwaDisplay({
        matchMedia: () => ({ matches: false }),
        navigator: { standalone: true },
      }),
      true,
    );
    assert.equal(
      isStandalonePwaDisplay({
        matchMedia: () => ({ matches: false }),
        navigator: { standalone: false },
      }),
      false,
    );
  });

  it("only offers install when the current platform has a real install path", () => {
    assert.equal(canOfferPwaInstall({ platform: "ios-safari", nativePromptAvailable: false }), true);
    assert.equal(canOfferPwaInstall({ platform: "ios-other", nativePromptAvailable: false }), false);
    assert.equal(canOfferPwaInstall({ platform: "android-chrome", nativePromptAvailable: true }), true);
    assert.equal(canOfferPwaInstall({ platform: "android-chrome", nativePromptAvailable: false }), false);
    assert.equal(canOfferPwaInstall({ platform: "android-chromium", nativePromptAvailable: true }), true);
    assert.equal(canOfferPwaInstall({ platform: "android-chromium", nativePromptAvailable: false }), false);
    assert.equal(canOfferPwaInstall({ platform: "android-firefox", nativePromptAvailable: true }), false);
    assert.equal(canOfferPwaInstall({ platform: "unsupported", nativePromptAvailable: true }), false);
  });

  it("shows install help only in supported mobile browser contexts", () => {
    assert.equal(canShowPwaInstallHelp({ platform: "ios-safari", isMobile: true, isStandalone: false, hasInstalledRelatedPwa: false }), true);
    assert.equal(canShowPwaInstallHelp({ platform: "ios-other", isMobile: true, isStandalone: false, hasInstalledRelatedPwa: false }), true);
    assert.equal(canShowPwaInstallHelp({ platform: "android-chrome", isMobile: true, isStandalone: false, hasInstalledRelatedPwa: false }), true);
    assert.equal(canShowPwaInstallHelp({ platform: "android-firefox", isMobile: true, isStandalone: false, hasInstalledRelatedPwa: false }), true);
    assert.equal(canShowPwaInstallHelp({ platform: "android-other", isMobile: true, isStandalone: false, hasInstalledRelatedPwa: false }), true);
    assert.equal(canShowPwaInstallHelp({ platform: "android-chromium", isMobile: true, isStandalone: false }), true);
    assert.equal(canShowPwaInstallHelp({ platform: "ios-safari", isMobile: true, isStandalone: true, hasInstalledRelatedPwa: false }), false);
    assert.equal(canShowPwaInstallHelp({ platform: "android-chrome", isMobile: true, isStandalone: true, hasInstalledRelatedPwa: false }), false);
    assert.equal(canShowPwaInstallHelp({ platform: "android-chrome", isMobile: true, isStandalone: false, hasInstalledRelatedPwa: true }), false);
    assert.equal(canShowPwaInstallHelp({ platform: "ios-safari", isMobile: false, isStandalone: false, hasInstalledRelatedPwa: false }), false);
    assert.equal(canShowPwaInstallHelp({ platform: "unsupported", isMobile: true, isStandalone: false, hasInstalledRelatedPwa: false }), false);
  });

  it("recognizes an installed related web app returned by Chromium", () => {
    assert.equal(hasInstalledRelatedPwa([]), false);
    assert.equal(hasInstalledRelatedPwa([{ platform: "play", id: "com.example.linewatch" }]), false);
    assert.equal(hasInstalledRelatedPwa([{ platform: "webapp", id: "/", url: "/manifest.webmanifest" }]), true);
  });

  it("describes install steps for each supported mobile browser family", () => {
    assert.equal(getPwaInstallHeading("android-chrome"), "Install App for Android on Chrome");
    assert.equal(getPwaInstallHeading("ios-safari"), "Install App for iOS on Safari");
    assert.equal(getPwaInstallHeading("android-firefox"), "Install App for Android on Firefox");
    assert.equal(getPwaInstallHeading("android-other"), "Install App for Android on Other Browser");
    assert.equal(getPwaInstallInstructionText({ platform: "android-chrome", nativePromptAvailable: true }), "Tap Install, then confirm in Chrome.");
    assert.equal(getPwaInstallInstructionText({ platform: "android-chrome", nativePromptAvailable: false }), "Open the three-dot menu, tap Add to Home screen, then confirm.");
    assert.equal(getPwaInstallInstructionText({ platform: "ios-safari", nativePromptAvailable: false }), "Tap Share, choose Add to Home Screen, then tap Add.");
    assert.equal(getPwaInstallInstructionText({ platform: "ios-other", nativePromptAvailable: false }), "For the most reliable alerts, open this page in Safari, tap Share, then Add to Home Screen.");
    // Browsers that cannot install a full Android app are pointed to Chrome.
    for (const platform of ["android-firefox", "android-other"]) {
      assert.equal(getPwaInstallInstructionText({ platform, nativePromptAvailable: false }), "For the most reliable alerts, open this page in Chrome, then tap Add to Home screen.");
    }
  });

  it("requires mobile browser mode, engagement, no overlay conflict, and no fresh dismissal", () => {
    const base = {
      activeView: "map",
      blockedByOverlay: false,
      dismissedAt: null,
      engagementSignal: 1,
      isMobile: true,
      isStandalone: false,
      hasInstalledRelatedPwa: false,
      nativePromptAvailable: false,
      now: 1_800_000,
      platform: "ios-safari",
      timedEngagement: false,
    };

    assert.equal(shouldShowPwaInstallNudge(base), true);
    assert.equal(shouldShowPwaInstallNudge({ ...base, isMobile: false }), false);
    assert.equal(shouldShowPwaInstallNudge({ ...base, isStandalone: true }), false);
    assert.equal(shouldShowPwaInstallNudge({ ...base, activeView: "status" }), false);
    assert.equal(shouldShowPwaInstallNudge({ ...base, blockedByOverlay: true }), false);
    assert.equal(shouldShowPwaInstallNudge({ ...base, engagementSignal: 0, timedEngagement: false }), false);
    assert.equal(shouldShowPwaInstallNudge({ ...base, engagementSignal: 0, timedEngagement: true }), true);
    assert.equal(
      shouldShowPwaInstallNudge({
        ...base,
        dismissedAt: base.now - PWA_INSTALL_DISMISS_COOLDOWN_MS + 1_000,
      }),
      false,
    );
    assert.equal(
      shouldShowPwaInstallNudge({
        ...base,
        dismissedAt: base.now - PWA_INSTALL_DISMISS_COOLDOWN_MS - 1_000,
      }),
      true,
    );
    assert.equal(
      shouldShowPwaInstallNudge({
        ...base,
        nativePromptAvailable: true,
        platform: "android-chrome",
      }),
      true,
    );
    assert.equal(
      shouldShowPwaInstallNudge({
        ...base,
        nativePromptAvailable: false,
        platform: "android-chrome",
      }),
      true,
    );
    assert.equal(
      shouldShowPwaInstallNudge({
        ...base,
        nativePromptAvailable: false,
        platform: "android-firefox",
      }),
      true,
    );
    assert.equal(shouldShowPwaInstallNudge({ ...base, hasInstalledRelatedPwa: true }), false);
  });
});
