# Transit domain invariants

Behavior rules a change must keep: what LineWatchTO may claim to riders, and the
source quirks that look like bugs to fix. Read the cross-network rules below, then
the area file your change touches. Each area file names its owning code and tests.

| Area | Read when changing |
| --- | --- |
| [Alerts and maps](domain/alerts-and-maps.md) | Impact projection, overlays and badges, spans and directions, Current Service, TTC advisories and titles, notices, Alert History |
| [GO/UP notices](domain/go-up-notices.md) | Metrolinx notice reading: lines, sections, planned work, copies, endings, timetables |
| [GO/UP model readings](domain/go-up-model-readings.md) | Model (Gemini) readings of GO/UP notices: timing, evidence checks, what rules overrule |
| [Arrivals and train markers](domain/arrivals-and-train-markers.md) | Rail arrivals, coach counts, estimated train markers, GO trip changes and cancellations |
| [Surface and wayfinding](domain/surface-and-wayfinding.md) | Bus, streetcar, and GO bus layers, stop departures, vehicle positions, search, Stops Near Me, floor plans |
| [My Commutes](domain/commutes.md) | Commute routing and timing, matching, trip reach, card states |
| [Push](domain/push.md) | Delivery eligibility, re-notification, follow-ups, reconnection catch-up |
| [Reliability](domain/reliability.md) | Reliability analytics, ranges, and public claims |

## Sources, freshness, and offline reads

- Each source and feature has its own enablement and freshness gate: TTC and regional alerts, arrivals, surface connections, train markers, schedules, and supplemental collections. Fresh alerts never make arrivals or train markers live.
- Fixture fallback stays complete, and source labels stay on everything shown.
- A failed supplemental regional collection fails neither the poll nor its last-good rows; stale retained rows still never drive fresh service claims.
- A provider record that cannot be normalized or stored is quarantined instead of failing the TTC or Metrolinx run: its last-good rows stay active (a processing failure is never a clearance), the rest of the feed stays live, and the quarantine is reported in health (`quarantinedRecords`), metrics, and alerts. Broad failure still fails the run, so the dashboard stops claiming freshness. Normalizers keep provider values within the schema ([provider feed incident runbook](provider-feed-incident-runbook.md)).
- Offline public TTC and regional snapshots are separate, last-successful, and at most seven days old. They keep timestamps and saved notices, mark current status unknown, suppress arrivals, markers, and account impact checks, and refresh on reconnect.

## Keeping these files useful

- A rule belongs here when a plausible change could break it and the code alone does not explain it: a rider-facing honesty claim, a privacy line, a source quirk, or an owner decision. State the rule, and add the reason in one clause where the rule looks arbitrary.
- Thresholds, algorithms, copy, colours, and incident narratives belong in code and tests; keep the area's Code and Tests lines pointing at them.
- When behavior changes, edit or delete the rule it changes before adding one. One rule per bullet; a new area gets its own file and a row above.
- `scripts/tests/agent-docs.test.mjs` (CI) holds the budgets: this page 5 KB, each area file 9 KB, all files 45 KB, each line 600 characters. It also checks that every Code, Data, and Tests name exists and that links resolve. Prune or split to fit; a larger budget is the owner's call.
