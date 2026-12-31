import assert from "node:assert/strict";
import { it } from "node:test";

import { devProdAnalyticsOrigin } from "../src/app/dev-prod-analytics.ts";

it("reads production analytics only in development, and only when asked", () => {
  const flag = { LINEWATCH_DEV_PROD_ANALYTICS: "true" };
  assert.equal(devProdAnalyticsOrigin({ ...flag, NODE_ENV: "development" }), "https://linewatchto.ca");
  assert.equal(devProdAnalyticsOrigin({ ...flag, NODE_ENV: "production" }), null);
  assert.equal(devProdAnalyticsOrigin({ ...flag, NODE_ENV: "test" }), null);
  assert.equal(devProdAnalyticsOrigin({ NODE_ENV: "development" }), null);
});
