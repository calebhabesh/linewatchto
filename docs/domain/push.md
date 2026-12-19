# Push

When a push may be sent, re-sent, caught up, or followed up. Which alerts lie on a
commute and reach its trips: [My Commutes](commutes.md).

Code: `PushCandidateResolver`, `SavedCommutePushPlanner`, `LineSubscriptionPushPlanner`, `RegionalLineSubscriptionPushPlanner`, `PlannedClosureFollowUpPolicy`, `PushNotificationUpdateDetector`, `PushNotificationDispatchService`, `PushEndpointPolicy`, `push-subscription-check.ts`, `sw.js`
Tests: `SavedCommutePushPlannerTest`, `CrossNetworkCommutePushPlannerTest`, `LineSubscriptionPushPlannerTest`, `PlannedClosureFollowUpPolicyTest`, `PushNotificationUpdateDetectorTest`, `PushNotificationDispatchServiceTest`, `PushCatchUpSummaryTextTest`, `push-subscription-check.test.mjs`

## Eligibility

- Device push enablement is separate from account preferences. Delivery requires permission, VAPID configuration, enabled push, relevant fresh network data, and matching stream, event, and route rules.
- Commute pushes follow the leg's open notification window, not trip reach: an impact that begins outside the window may notify once when the window opens, if it is still on. Planned and restored commute pushes respect the open window; restored also requires its toggle and a prior active commute delivery.
- Planned work pushes for the first listed window meeting trip times, never `outsideTripTimes`. Current delays and suspensions with no dependable end push, except GO/UP ones naming no place and Residual Delays (live with no feed start: current from posting).
- A cross-network commute judges each part on its own trip times, the later part's window extended by the time to reach it, and keeps both networks' notifications out of cleanup while either source is stale.
- Commute cancellation pushes also require exact schedule matching, at least two ordered path stops in the matching direction, the scheduled trip inside the leg's schedule, and the current time inside its notification window.
- Enabling or editing route rules silently baselines active impacts.

## Lifecycle

- Keep distinct update re-notification, unchanged-snapshot deduplication, separate active and restored lifecycle entries, high transport urgency, and non-silent persistent display requests. Browser policy can still remove notifications.
- Planned-advisory follow-up policy (Smart, Within 24 Hours, Day Of, Announcements Only) is shared by commute and line streams and emits one applicable timing candidate per evaluation.

## Reconnection catch-up

- Catch-up is not route-rule baselining. It applies only to a replacement endpoint of the same installation whose enablement continued (browser rotation or push-service 404/410), never to a rider's enable or disable.
- It sends only still-active, uncleared alerts that became eligible while the installation was enabled, once per endpoint, and never one that any endpoint of the installation, or one it continued, already displayed; the browser can report a new installation id with the new endpoint. Planned-advisory announcements are not caught up; reminders and started windows are.
- Two or more alerts, or any alert when cleared alerts or announcements were also missed, go as one batch: each shown silently, and one summary alerts once, naming the outage, counting what was left out, and opening Alert History or Planned Advisories.
- A new endpoint is evaluated promptly, and the open page re-saves a newly obtained endpoint shortly after, so one found dead on its first send is replaced while the app is open. In the background, only an endpoint the server reports rejected (404/410) is replaced, and an unchanged endpoint is never re-saved, so a device the rider turned off stays off. Devices store and report endpoint hashes only.
