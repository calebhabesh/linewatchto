# Operations and scenario routing

Read the relevant runbook before changing deployment/configuration or running an
operational workflow. Routine frontend styling does not require these documents.

## Infrastructure

- Local data services: `docker compose up -d postgres redis`.
- Full analytics history in local dev: `scripts/dev-live-frontend.sh` reads `/api/reliability/*` from linewatchto.ca (public, read-only, no cookies sent); everything else stays on the local backend. Set `LINEWATCH_DEV_PROD_ANALYTICS=false` when working on the analytics backend. Scenario launchers stay local, and builds ignore it.
- Production: [VPS runbook](production-vps.md). Successful `main` CI builds ARM64 images and publishes them to public GHCR; the Deploy Production workflow then backs up and deploys the recorded image digests automatically ([pause, roll back, or deploy by hand](production-vps.md#deploy-through-github-actions)). The VPS pulls releases selected through `.env.release` and does not build them. The custom PostGIS image uses official multi-architecture PostgreSQL 17 because the selected `postgis/postgis` tag is AMD64-only.
- Backups and restore drill: [production VPS, Backups](production-vps.md#backups) (nightly encrypted off-host copies, retention, staleness alert).
- Staging: [staging runbook](staging.md). It runs on the VPS, where each release starts before production gets it; an optional local build runs uncommitted work. Keep `.env.staging`, volumes, and locally built images isolated. Never point staging at `.env.production`, `.env.release`, production volumes/tags, or copy production secrets into staging.
- Metrics/logging: [observability](observability.md). Actuator is private on port 9090 and blocked at Caddy; configured collectors/tokens are required for data claims.
- Load incidents: [traffic-spike runbook](traffic-spike-runbook.md).
- Provider feed incidents (a TTC or Metrolinx record LineWatch cannot process, quarantined records, source switches): [provider feed incident runbook](provider-feed-incident-runbook.md).
- Performance measurements: `node scripts/measure-portfolio-performance.mjs --help`; retain workload/environment/success/failure metadata.
- Script and tooling catalog: [script inventory](script-inventory.md).
- Schedule-derived map and search files: the `schedule-assets` service publishes them at runtime ([production VPS](production-vps.md#schedule-assets), [plan 16](refactor-plan/16-runtime-schedule-assets.md)); new TTC or GO schedules need no release. Its health is `/api/health/schedule-assets`.
- Daily maintenance cleanup (`MaintenanceCleanupService`, `LINEWATCH_MAINTENANCE_CLEANUP_*`, first run 10 minutes after start, then every 24 hours) logs one line with each table's deletions. Retention variables: `LINEWATCH_MAINTENANCE_INGESTION_RUN_RETENTION` and `LINEWATCH_MAINTENANCE_ALERT_SOURCE_RECORD_RETENTION` (code default `P90D`; production's ingestion-run value is in [production VPS, Reliability analytics](production-vps.md#reliability-analytics)); `LINEWATCH_MAINTENANCE_NOTICE_HISTORY_RETENTION` (plan 18), the age past which an ended Alert History notice occurrence is deleted whole, default and minimum `P31D` (a smaller value is raised to 31 days, one day over the 30-day period for the daily cadence; open occurrences are never deleted). Rail alert history (`snapshots`, `regional_alert_snapshots`) is never pruned: Reliability Analytics reads it. Recorder failures: `linewatch_notice_history_recorder_failures_total` ([observability](observability.md)).
- Reliability analytics derivation and rebuilds: nightly 04:30 America/Toronto derive job, 15-minute observation roll-up, schedule-span capture, one-off `ReliabilityRebuildRunner`, retention guard, and `/api/health/reliability` ([production VPS, Reliability analytics](production-vps.md#reliability-analytics), [plan 17](refactor-plan/17-reliability-analytics.md)).

## Alert scenarios

Edit source catalogs, then regenerate; generated fixtures are not the source of truth.

| Network | Catalog | Generator | Fixture directory |
| --- | --- | --- | --- |
| TTC | `scripts/alert-scenario-catalog.mjs` | `node scripts/generate-alert-scenarios.mjs` | `backend/src/test/resources/fixtures/ttc-alert-scenarios/` |
| Regional | `scripts/regional-alert-scenario-catalog.mjs` | `node scripts/generate-regional-alert-scenarios.mjs` | `backend/src/test/resources/fixtures/metrolinx-alert-scenarios/` |

Use `scripts/dev-alert-scenario-backend.sh <scenario-name>` and
`scripts/dev-alert-scenario-frontend.sh <scenario-name>` for TTC, or the corresponding
`dev-regional-alert-scenario-backend.sh` / `dev-regional-alert-scenario-frontend.sh`
scripts for GO/UP. The shared `all-alert-types` backend serves both source shapes;
TTC-focused scenarios disable regional ingestion to avoid leaking configured live
regional data into a synthetic scenario. All committed scenario records are authored
synthetic examples, including the reusable templates in `scripts/alert-scenario-templates.mjs`.
They are never current public service information. `all-alert-types` holds one record per alert case
for each network, modeled on the shapes and wording in recorded alert history, and
lists them in its `coverageMatrix` (TTC) or `coverage` (GO/UP); add a case there
rather than a second record of one already covered. Timed GO notices come from GO
GTFS-RT alerts, as live, so their windows stay current for the whole dev session.
