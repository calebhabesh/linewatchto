import { getCurrentAccount, loginDevAccount } from "./auth-data.ts";

/**
 * Signs in the local dev account when the backend says nobody is signed in. Calls made while one is
 * under way share it: React runs effects twice in development, which started two sessions per load.
 * A backend that does not answer (restarting) is not signed out, so the current session is kept.
 */
export function createDevAccountSignIn(
  readAccount: () => Promise<{ source: string; authenticated: boolean }> = () => getCurrentAccount(),
  login: () => Promise<unknown> = () => loginDevAccount(),
) {
  let pending: Promise<void> | null = null;

  return () => {
    pending ??= (async () => {
      const current = await readAccount();
      if (current.source === "backend" && !current.authenticated) await login();
    })().finally(() => {
      pending = null;
    });
    return pending;
  };
}

export const ensureDevAccountSignedIn = createDevAccountSignIn();
