const SLOTS = ["1", "2", "3"];

/**
 * The private ports and folders of a Playwright test slot, or null without LINEWATCH_TEST_SLOT.
 * The build folders are listed in tsconfig.json and .gitignore: Next.js edits tsconfig.json for a
 * folder it does not list.
 */
export function testSlot(env = process.env) {
  const slot = env.LINEWATCH_TEST_SLOT;
  if (!slot) return null;
  if (!SLOTS.includes(slot)) throw new Error(`LINEWATCH_TEST_SLOT must be ${SLOTS.join(", ")}, not "${slot}"`);
  const stubPort = String(4270 + Number(slot));
  const appPort = String(4280 + Number(slot));
  const stubUrl = `http://127.0.0.1:${stubPort}`;
  return {
    outputDir: `/tmp/linewatch-playwright-test-results-${slot}`,
    env: {
      LINEWATCH_STUB_PORT: stubPort,
      LINEWATCH_SMOKE_STUB_URL: stubUrl,
      LINEWATCH_APP_PORT: appPort,
      LINEWATCH_SMOKE_APP_URL: `http://127.0.0.1:${appPort}`,
      BACKEND_URL: stubUrl,
      LINEWATCH_BACKEND_URL: stubUrl,
      NEXT_PUBLIC_LINEWATCH_API_BASE_URL: stubUrl,
      NEXT_DIST_DIR: `.next-slot-${slot}`,
    },
  };
}
