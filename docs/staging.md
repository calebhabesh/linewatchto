# Staging

Staging runs on the production VPS, on the ARM64 images CI published for a commit on `main`. Each release starts there before it reaches production. It is at `https://staging.linewatchto.ca`, behind Cloudflare Access (owner only).

To try uncommitted work in a production-like build, use the [local build](#local-build) instead. It runs only on the development server and has no public address.

Do not copy production secrets or production database dumps into either one.

## What happens on each deploy

`scripts/prod-remote-release.sh` checks out the release in the staging checkout, `/home/ubuntu/apps/linewatchto-staging`, and runs `scripts/staging-vps.sh rehearse`: start the same image digests production will get, let Flyway migrate the staging database, wait for health, run the smoke check through Caddy, then remove the containers. If it fails, the deploy stops before the production backup and nothing in production changes. From stopped, a rehearsal takes about a minute. It starts from nothing, so it does not show the gap riders see when production's containers are replaced.

It is skipped, with a line in the deploy log, when:

- the release is the live one or an earlier one, so a rollback is never held up;
- `/home/ubuntu/apps/linewatchto-staging/.skip-rehearsal` exists (create it when staging itself is broken, and delete it afterwards);
- staging is not set up, or the release predates `scripts/staging-vps.sh`.

The staging database keeps its data between runs, so each release's migrations run on what the previous release left. It holds no production data, so a migration that depends on production's rows or size is not proven by a rehearsal.

## Approval for risky releases

A release that changes database migrations, sign-in, push notifications (including saved-commute notification rules and the `alert`, `commute`, `ingestion` and `regional` code that decides what gets sent) or the service worker waits for the owner before production. `scripts/prod-release-risks.sh` holds the paths — watching those packages fail-closed while excluding self-contained non-notification areas such as arrivals, vehicle markers, accessibility outages, GO surface notices and alert-history presentation — and compares the release with the one that is live, so a risky commit still counts when a later one ships it. Everything else deploys on its own.

1. The **Start on staging** job runs the release on staging and leaves it up. If it does not start or fails the smoke check, the run ends there.
2. The run waits at **Approve after trying staging**. GitHub notifies the reviewer according to their notification settings, and the run's summary lists the files that caused it.
3. Open `https://staging.linewatchto.ca` and try the change; see the [manual checklist](#manual-checklist).
4. On the run's page choose **Review deployments**, then approve or reject. Approving deploys the same image digests. GitHub rejects the run by itself after 30 days.
5. Either way, the last job stops staging.

While a release waits, **no later release deploys, and neither does a manual rollback**: they share one queue. Reject or cancel the waiting run first. The newest green commit then goes next, and asks again if it still carries the risky change.

Rollbacks and redeploys of the live release never ask. To try any other release the same way, run Deploy Production by hand with **require_approval**.

The pause is the required reviewer on the GitHub environment `production-approval`, which holds no secrets and allows only `main`. The server credentials stay in `production`, which has no reviewer. Adding one there would stop every deploy, and would ask before staging had run.

## Use it by hand

On the VPS, in `/home/ubuntu/apps/linewatchto-staging`:

```bash
scripts/staging-vps.sh start    # the last release, to open in a browser or on a phone
scripts/staging-vps.sh status   # containers, release and disk used
scripts/staging-vps.sh stop
scripts/staging-vps.sh deploy <full-sha>   # another published commit; check it out first
```

While staging is stopped, the address shows a Cloudflare error after the login. A staging that is already running when a deploy starts is moved to the new release and left running. Stop it when you are done: it polls the same feeds as production from the same address.

## Disk and load limits

- Every container runs in `linewatch-staging.slice` (`infra/systemd/linewatch-staging.slice`): 1.5 cores, 6 GB and low CPU and disk priority for the whole stack. The script refuses to start without it.
- `stop` and the end of a rehearsal remove the containers and their logs. The images are the ones production runs after the deploy; production's deploy prunes any others.
- The data volumes stay, at about 2 GB. When the database passes 5 GB (`LINEWATCH_STAGING_MAX_DATABASE_MB`), the next `stop` or rehearsal deletes the staging volumes, accounts included, and the following start is a fresh one. Keep nothing in staging that you need.
- Schedule imports wait 5 minutes after startup, so a rehearsal never starts one and cuts it off. After a new TTC or GO schedule, staging shows the old one until it has been left running for about 10 minutes.

## Differences from production

- `.env.staging` on the VPS has its own database password, keys and origin. Model extraction, the station-notice monitor and observability are off, and the subway feed is polled every 15 seconds instead of every second.
- `X-Robots-Tag: noindex` on every response.
- The page title has no "Staging" label: the label is built into the image, and this is production's image.

Raw alert diagnostics stay off there (`docker-compose.staging-vps.yml`); the local build has them.

## Set it up again

1. `git clone https://github.com/calebhabesh/linewatchto.git /home/ubuntu/apps/linewatchto-staging`.
2. Install the slice: `sudo install -m 644 infra/systemd/linewatch-staging.slice /etc/systemd/system/ && sudo systemctl daemon-reload`. Reinstall it when the file changes.
3. Create `.env.staging` (mode 600) from `.env.staging.example`, with a new `POSTGRES_PASSWORD`, staging-owned SMTP, VAPID, Metrolinx and Google credentials, the differences above, and:

   ```text
   LINEWATCH_STAGING_HTTP_PORT=8190
   JAVA_TOOL_OPTIONS=-Xmx1400m
   LINEWATCH_ARRIVALS_LIVE_GTFS_RT_FIXED_DELAY=PT15S
   LINEWATCH_ARRIVALS_GTFS_REFRESH_INITIAL_DELAY=PT5M
   LINEWATCH_REGIONAL_ARRIVALS_SCHEDULE_REFRESH_INITIAL_DELAY=PT5M
   LINEWATCH_STATION_NOTICES_MONITOR_ENABLED=false
   ```

4. In Cloudflare, create the Access application for the hostname **before** its DNS record, then a tunnel that routes the hostname to `http://caddy:8080`.
5. Put the tunnel token in `secrets/cloudflared-staging-tunnel-token` (`sudo chown 65532:65532`, `chmod 400`).
6. `git checkout --detach <live full SHA>`, then `scripts/staging-vps.sh deploy <live full SHA>`.

## Local build

`docker-compose.staging.yml` can also build the current checkout, committed or not, on the development server. It uses its own Compose project (`linewatch-staging`), volumes and `.env.staging`.

```bash
cp .env.staging.example .env.staging && chmod 600 .env.staging   # once; set POSTGRES_PASSWORD
scripts/staging-up.sh      # build, start, wait for health: http://127.0.0.1:8090
scripts/staging-smoke.sh
scripts/staging-compose.sh logs -f caddy frontend backend
```

Remove all of it when you are done; it restarts with the machine otherwise:

```bash
LINEWATCH_STAGING_RESET_CONFIRM=reset-staging scripts/staging-reset.sh   # containers and data
docker image prune -a --filter label=com.docker.compose.project=linewatch-staging
```

`scripts/staging-down.sh` removes only the containers and keeps the data.

- The build label is `staging-<sha>`, or `staging-<sha>-dirty-<UTC time>` when the checkout has uncommitted or untracked changes, because the images include them.
- Leave `LINEWATCH_CLOUDFLARED_TUNNEL_TOKEN` blank. The VPS staging's token would make Cloudflare split its traffic between the two machines.
- Metrics are optional: set the Grafana Cloud variables, then `scripts/staging-observability-up.sh`; stop with `scripts/staging-compose.sh stop alloy`.

## Settings parity

Staging should match production for app behavior: auth rate limits, mandatory email verification, password-reset mode, alert ingestion polling and freshness, TTC performance refresh, dashboard cache TTLs, and Web Push enablement and timing. It may differ in identity, credentials, hostnames, ports, observability labels, and the limits listed above.

```bash
scripts/check-env-functional-parity.sh                                        # the tracked examples
scripts/check-env-functional-parity.sh .env.production.example .env.staging   # a real staging env
```

## Manual checklist

The smoke check covers health and the main API responses. For risky changes, start staging and also check:

- `/api/health` returns `status: ok`.
- `/api/health/ingestion` reports whether dashboard data is fresh.
- `/api/health/schedule` reports schedule import and latest refresh status.
- `/api/health/regional-ingestion` reports whether Metrolinx is configured and whether GO/UP dashboard data is fresh.
- Map overlays render and can be tapped/clicked.
- Station detail opens and arrival state is clearly source-labeled.
- Account register/login/logout works.
- Email-only registration requires and completes email verification.
- Password reset email flow works when staging SMTP credentials are configured.
- My Commutes creation and impact matching works.
- PWA install/update behavior works on a real phone.
- Web Push works when staging VAPID keys are configured, browser permission is granted, and fresh dashboard-visible impacts exist.

Do not describe staging data as production data or official TTC/Metrolinx data. LineWatchTO remains an unofficial dashboard using source-linked data. Keep any staging Metrolinx developer key only in ignored `.env.staging` configuration, never in the example file or frontend variables.
