"use client";

import {
  Bell,
  BookOpen,
  Info,
  ChevronRight,
  Contrast,
  FileText,
  HeartHandshake,
  LogIn,
  LogOut,
  MapPinCheck,
  Moon,
  Pause,
  Share2,
  ShieldCheck,
  Sparkles,
  UserPlus,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import type { AccountState } from "../app/auth-data";
import { lineWatchAppVersionLabel } from "../app/app-build";
import type { NetworkId } from "../app/regional-data";
import SquishSwitch from "./SquishSwitch";

type Props = {
  accountState: AccountState;
  accountBusy: boolean;
  /** A failed sign-out or demo sign-in, shown under the account actions. */
  accountActionError?: string | null;
  highContrast: boolean;
  reducedMotion: boolean;
  dotBackgroundEnabled: boolean;
  isDark: boolean;
  defaultNetwork: NetworkId;
  shareStatusLabel: string | null;
  onToggleTheme: () => void;
  onRequestSignIn: () => void;
  onRequestCreateAccount: () => void;
  onDemoAccount: () => void;
  onSignOut: () => void;
  onToggleHighContrast: () => void;
  onToggleReducedMotion: () => void;
  onToggleDotBackground: () => void;
  onDefaultNetworkChange: (network: NetworkId) => void;
  onOpenNotifications: () => void;
  onOpenPrivacyAcknowledgements: () => void;
  onOpenReleaseNotes: () => void;
  onOpenGuide: () => void;
  onShareApp: () => void;
  supportUrl: string;
};

export function DesktopMorePanel({
  accountState,
  accountBusy,
  accountActionError = null,
  highContrast,
  reducedMotion,
  dotBackgroundEnabled,
  isDark,
  defaultNetwork,
  shareStatusLabel,
  onToggleTheme,
  onRequestSignIn,
  onRequestCreateAccount,
  onDemoAccount,
  onSignOut,
  onToggleHighContrast,
  onToggleReducedMotion,
  onToggleDotBackground,
  onDefaultNetworkChange,
  onOpenNotifications,
  onOpenPrivacyAcknowledgements,
  onOpenReleaseNotes,
  onOpenGuide,
  onShareApp,
  supportUrl,
}: Props) {
  return (
    <div className="desktop-more-panel" aria-label="Settings">
      {/* Account Section */}
      <section className="desktop-more-section" aria-label="Account">
        <div className="desktop-more-section-header">
          <span className="desktop-status-section-bar bg-logo-blue" aria-hidden="true" />
          <h3 className="desktop-more-section-title">Account</h3>
        </div>
        <div className="desktop-more-account-info">
          <div className="desktop-more-account-avatar">
            <UserRound size={20} className="text-slate-500 dark:text-slate-400" aria-hidden="true" />
          </div>
          <div className="desktop-more-account-details">
            {accountState.authenticated && accountState.user ? (
              <>
                <strong className="desktop-more-account-name">
                  {accountState.user.displayName || accountState.user.email}
                </strong>
                <span className="desktop-more-account-sub">
                  {accountState.user.displayName ? accountState.user.email : "Signed In"}
                </span>
              </>
            ) : (
              <>
                <strong className="desktop-more-account-name">Guest Rider</strong>
                <span className="desktop-more-account-sub">Sign in to sync saved stations & commutes</span>
              </>
            )}
          </div>
        </div>

        <div className="desktop-more-card">
          {accountState.authenticated ? (
            <MoreLinkRow Icon={LogOut} onClick={onSignOut} disabled={accountBusy}>Sign Out</MoreLinkRow>
          ) : (
            <>
              <MoreLinkRow Icon={LogIn} onClick={onRequestSignIn} disabled={accountBusy}>Sign In</MoreLinkRow>
              <MoreLinkRow Icon={UserPlus} onClick={onRequestCreateAccount} disabled={accountBusy}>Register</MoreLinkRow>
              <MoreLinkRow Icon={UserRound} onClick={onDemoAccount} disabled={accountBusy}>Demo Account</MoreLinkRow>
            </>
          )}
        </div>
        {accountActionError ? <p role="alert" className="desktop-more-account-error px-1 text-xs font-semibold text-red-600 dark:text-red-300">{accountActionError}</p> : null}
      </section>

      {/* Preferences & Appearance */}
      <section className="desktop-more-section" aria-label="Appearance & Preferences">
        <div className="desktop-more-section-header">
          <span className="desktop-status-section-bar bg-logo-blue" aria-hidden="true" />
          <h3 className="desktop-more-section-title">Appearance</h3>
        </div>
        <div className="desktop-more-card">
          <MoreSettingRow Icon={Moon} label="Dark Mode">
            <SquishSwitch
              checked={isDark}
              ariaLabel="Toggle dark mode"
              trackOnColor="#9333ea"
              onChange={onToggleTheme}
            />
          </MoreSettingRow>

          <MoreSettingRow Icon={Contrast} label="High Contrast">
            <SquishSwitch
              checked={highContrast}
              ariaLabel="Toggle high contrast mode"
              onChange={onToggleHighContrast}
            />
          </MoreSettingRow>

          <MoreSettingRow Icon={Pause} label="Reduced Motion">
            <SquishSwitch
              checked={reducedMotion}
              ariaLabel="Toggle reduced motion"
              onChange={onToggleReducedMotion}
            />
          </MoreSettingRow>

          <MoreSettingRow Icon={Sparkles} label="Dot Background">
            <SquishSwitch
              checked={dotBackgroundEnabled}
              ariaLabel="Toggle dot background"
              onChange={onToggleDotBackground}
            />
          </MoreSettingRow>
        </div>
      </section>

      {/* Default Network */}
      <section className="desktop-more-section desktop-more-section--default-map" aria-label="Default Network">
        <div className="desktop-more-section-header">
          <span className="desktop-status-section-bar bg-logo-blue" aria-hidden="true" />
          <h3 className="desktop-more-section-title">Default Map</h3>
        </div>
        <p className="desktop-more-section-caption">
          <MapPinCheck size={13} className="text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
          <span>Loaded on Launch</span>
        </p>
        <div
          className="default-map-mode-options desktop-more-default-map-options"
          role="radiogroup"
          aria-label="Default map network"
          data-network={defaultNetwork}
        >
          <span className="default-map-mode-glider" aria-hidden="true" />
          <button
            type="button"
            className={`default-map-mode-btn default-map-mode-btn-ttc ${defaultNetwork === "ttc" ? "is-selected" : ""}`}
            aria-pressed={defaultNetwork === "ttc"}
            onClick={() => onDefaultNetworkChange("ttc")}
          >
            TTC
          </button>
          <button
            type="button"
            className={`default-map-mode-btn default-map-mode-btn-regional ${defaultNetwork === "regional" ? "is-selected" : ""}`}
            aria-pressed={defaultNetwork === "regional"}
            onClick={() => onDefaultNetworkChange("regional")}
          >
            GO &amp; UP
          </button>
        </div>
      </section>

      {/* Notifications */}
      <section className="desktop-more-section" aria-label="Notifications">
        <div className="desktop-more-section-header">
          <span className="desktop-status-section-bar bg-logo-blue" aria-hidden="true" />
          <h3 className="desktop-more-section-title">Notifications</h3>
        </div>
        <div className="desktop-more-card">
          <MoreLinkRow Icon={Bell} onClick={onOpenNotifications}>Notifications</MoreLinkRow>
        </div>
      </section>

      {/* Info & Legal */}
      <section className="desktop-more-section" aria-label="Information and Feedback">
        <div className="desktop-more-section-header">
          <span className="desktop-status-section-bar bg-logo-blue" aria-hidden="true" />
          <h3 className="desktop-more-section-title">About</h3>
        </div>
        <div className="desktop-more-card">
          {supportUrl ? (
            <MoreLinkRow Icon={HeartHandshake} href={supportUrl} external>Support</MoreLinkRow>
          ) : null}
          <MoreLinkRow Icon={ShieldCheck} onClick={onOpenPrivacyAcknowledgements}>Privacy & Acknowledgements</MoreLinkRow>
          <MoreLinkRow Icon={FileText} onClick={onOpenReleaseNotes}>Release Notes</MoreLinkRow>
          <MoreLinkRow Icon={Share2} onClick={onShareApp}>{shareStatusLabel ?? "Share LineWatchTO"}</MoreLinkRow>
          <MoreLinkRow Icon={Info} onClick={onOpenGuide}>Site Guide</MoreLinkRow>
          <MoreLinkRow Icon={BookOpen} href="/explore">Transit Guides</MoreLinkRow>
        </div>
      </section>

      <div className="desktop-more-footer">
        <span className="desktop-more-version" aria-label={`App version ${lineWatchAppVersionLabel}`}>
          LineWatchTO {lineWatchAppVersionLabel}
        </span>
      </div>
    </div>
  );
}

/** A row that opens something: a button, or an anchor when it has an href. */
function MoreLinkRow({ Icon, children, href, external = false, onClick, disabled }: {
  Icon: LucideIcon;
  children: ReactNode;
  href?: string;
  external?: boolean;
  onClick?: () => void;
  disabled?: boolean;
}) {
  const content = (
    <>
      <MoreRowLabel Icon={Icon}>{children}</MoreRowLabel>
      <ChevronRight size={16} className="desktop-more-row-chevron" aria-hidden="true" />
    </>
  );
  return href ? (
    <a href={href} className="desktop-more-row is-link" {...(external ? { target: "_blank", rel: "noreferrer" } : {})}>{content}</a>
  ) : (
    <button type="button" className="desktop-more-row is-link" onClick={onClick} disabled={disabled}>{content}</button>
  );
}

/** A row that holds its own control. */
function MoreSettingRow({ Icon, label, children }: { Icon: LucideIcon; label: string; children: ReactNode }) {
  return (
    <div className="desktop-more-row">
      <MoreRowLabel Icon={Icon}>{label}</MoreRowLabel>
      {children}
    </div>
  );
}

function MoreRowLabel({ Icon, children }: { Icon: LucideIcon; children: ReactNode }) {
  return (
    <div className="desktop-more-row-label">
      <Icon size={18} className="text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}
