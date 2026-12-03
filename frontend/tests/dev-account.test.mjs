import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createDevAccountSignIn } from "../src/app/dev-account.ts";

function signInWith(account) {
  let logins = 0;
  const signIn = createDevAccountSignIn(async () => account, async () => { logins += 1; });
  return { signIn, logins: () => logins };
}

describe("local dev account sign-in", () => {
  it("starts one session when React runs the effect twice", async () => {
    const { signIn, logins } = signInWith({ source: "backend", authenticated: false });
    await Promise.all([signIn(), signIn()]);
    assert.equal(logins(), 1);
  });

  it("keeps an existing session", async () => {
    const { signIn, logins } = signInWith({ source: "backend", authenticated: true });
    await signIn();
    assert.equal(logins(), 0);
  });

  it("does not replace the session while the backend is restarting", async () => {
    const { signIn, logins } = signInWith({ source: "unavailable", authenticated: false });
    await signIn();
    assert.equal(logins(), 0);
  });

  it("can try again after a failed sign-in", async () => {
    let attempts = 0;
    const signIn = createDevAccountSignIn(
      async () => ({ source: "backend", authenticated: false }),
      async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("rate limited");
      },
    );
    await assert.rejects(signIn(), /rate limited/);
    await signIn();
    assert.equal(attempts, 2);
  });
});
