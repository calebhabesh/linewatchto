import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  defaultPushNotificationPreferences,
  normalizePlannedClosureFollowUpPolicy,
} from "../src/app/push-data.ts";

describe("push notification preferences schema", () => {
  it("maps legacy reminder switches to the new single follow-up policy", () => {
    assert.equal(normalizePlannedClosureFollowUpPolicy(undefined, {
      closure24h: true,
      closureMorning: true,
    }), "smart");
    assert.equal(normalizePlannedClosureFollowUpPolicy(undefined, {
      closure24h: true,
      closureMorning: false,
    }), "within-24-hours");
    assert.equal(normalizePlannedClosureFollowUpPolicy(undefined, {
      closure24h: false,
      closureMorning: true,
    }), "day-of");
    assert.equal(normalizePlannedClosureFollowUpPolicy(undefined, {
      closure24h: false,
      closureMorning: false,
    }), "announcements-only");
  });

  it("exports default push notification preferences with all TTC lines and regional corridors unsubscribed", () => {
    assert.equal(defaultPushNotificationPreferences.commuteNotificationsEnabled, true);
    assert.equal(defaultPushNotificationPreferences.plannedClosureNotificationsEnabled, true);
    assert.equal(defaultPushNotificationPreferences.savedCommutes.currentDisruptions, true);
    assert.equal(defaultPushNotificationPreferences.savedCommutes.plannedClosureReminders, true);
    assert.equal(defaultPushNotificationPreferences.savedCommutes.eventTypes.reducedSpeedZones, true);
    assert.equal(defaultPushNotificationPreferences.lineSubscriptions.lines.length, 13);
    assert.equal(
      defaultPushNotificationPreferences.lineSubscriptions.lines.filter((line) => line.lineId.startsWith("regional-")).length,
      8,
    );

    // All lines must be unsubscribed by default
    for (const line of defaultPushNotificationPreferences.lineSubscriptions.lines) {
      assert.equal(line.subscribed, false);
    }

    // Line-wide Reduced Speed Zones must be enabled by default
    assert.equal(defaultPushNotificationPreferences.lineSubscriptions.eventTypes.reducedSpeedZones, true);

    assert.equal(defaultPushNotificationPreferences.plannedClosureFollowUp, "smart");
  });
});
