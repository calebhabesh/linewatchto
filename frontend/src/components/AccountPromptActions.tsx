"use client";

import { useId } from "react";
import { Mail } from "lucide-react";
import { GoogleLogo } from "./GoogleSignInButton";

type AccountPromptActionsProps = {
  googleSignInAvailable: boolean;
  onRequestSignIn?: () => void;
  onRequestCreateAccount?: () => void;
};

/**
 * Sign In / Create Account for the signed-out feature cards (My Commutes,
 * My Stations, Notifications). Each button names the ways in beside its label,
 * so nobody has to open the dialog to find out: a one-colour Google G (only
 * when this environment offers Google), a divider, and a mail icon, all in the
 * label's colour. The full-colour G would lose its green on Create Account.
 * These cards speak mostly to new riders, so Create Account leads (green, first)
 * and Sign In follows as an outlined secondary button.
 */
export function AccountPromptActions({
  googleSignInAvailable,
  onRequestSignIn,
  onRequestCreateAccount,
}: AccountPromptActionsProps) {
  const methodsId = useId();
  const methods = (
    <span className="account-method-icons" aria-hidden="true">
      {googleSignInAvailable ? (
        <>
          <GoogleLogo className="account-method-icon account-method-icon--google" monochrome />
          <span className="account-method-divider" />
        </>
      ) : null}
      <Mail className="account-method-icon account-method-icon--mail" aria-hidden="true" />
    </span>
  );

  return (
    <div className="account-action-row mt-1">
      <button type="button" onClick={onRequestCreateAccount} className="saved-commute-signup-btn" aria-describedby={methodsId}>
        Create Account
        {methods}
      </button>
      <button type="button" onClick={onRequestSignIn} className="account-prompt-signin" aria-describedby={methodsId}>
        Sign In
        {methods}
      </button>
      <span id={methodsId} className="sr-only">
        {googleSignInAvailable ? "Google or email" : "Email"}
      </span>
    </div>
  );
}
