# On-Demand Staging

This document describes the owner-only staging environments for LineWatchTO: the on-demand one on the development server, and [the one on the VPS](#staging-on-the-vps) that each release runs on before production.

Staging is intended to be production-functional for owner testing, while remaining isolated from production:

- It builds images from the current checkout on the development server.
- It uses a separate Compose project name.
- It uses separate Postgres, Redis, and Caddy volumes.
- It uses a separate `.env.staging` file.
- It can be exposed through Cloudflare Tunnel.
- It should be protected with Cloudflare Access before sharing beyond the owner. It is open today, so a Cloudflare WAF rule ("Block Raw Alert Records on Staging") blocks `/api/diagnostics/raw-alerts*` on the public hostname; use the local port for the raw-record viewer.

Do not copy production secrets or production database dumps into staging.

## First-Time Setup

Create the staging env file:

```bash
cp .env.staging.example .env.staging
chmod 600 .env.staging
```

Edit `.env.staging`:

- Replace `POSTGRES_PASSWORD`.
- Set `LINEWATCH_STAGING_HOSTNAME` to the staging hostname.
- Set `LINEWATCH_STAGING_PUBLIC_ORIGIN` to `https://<staging-hostname>`.
- Update `LINEWATCH_AUTH_ALLOWED_ORIGINS` to the same public origin.
- Update `LINEWATCH_PASSWORD_RESET_FRONTEND_BASE_URL` to the same public origin.
- Configure staging-owned SMTP credentials so mandatory registration verification and password-reset email can be exercised.
- Configure staging-owned VAPID keys if Web Push should be exercised.
- Leave Grafana and Cloudflare Web Analytics values blank unless observability or analytics are under test.

## Functional Parity Boundary

Staging should match production for app behavior: auth rate limits, mandatory email verification, password-reset mode, alert ingestion polling and freshness, scheduled-arrival refresh, TTC performance refresh, dashboard cache TTLs, and Web Push enablement/timing.

Staging may differ for environment identity and isolation: database name/user/password, hostname/origin, local port, Compose project, build label, Cloudflare tunnel token, `LINEWATCH_ENVIRONMENT`, observability host/project labels, SMTP secret, VAPID secrets, Grafana credentials, and Cloudflare Web Analytics token.

Check tracked env examples with:

```bash
scripts/check-env-functional-parity.sh
```

Check the local staging env against the production example with:

```bash
scripts/check-env-functional-parity.sh .env.production.example .env.staging
```

## Cloudflare Tunnel

Recommended hostname:

```text
staging.linewatchto.ca
```

Create a named Cloudflare Tunnel and route the staging hostname to it using the Cloudflare dashboard or `cloudflared`.

The tunnel service inside Compose forwards to Caddy inside the staging Compose network:

```text
cloudflared -> caddy:8080 -> frontend:3000
                         -> backend:8080 for /api/*
```

Add the tunnel token to `.env.staging`:

```bash
LINEWATCH_CLOUDFLARED_TUNNEL_TOKEN=replace_with_cloudflare_tunnel_token
```

Protect the hostname with Cloudflare Access before sharing it with testers. A simple owner-only policy is enough for routine testing.

If Cloudflare Access blocks unauthenticated Node smoke checks, use the default local smoke check instead of the public hostname. The default smoke origin is:

```text
http://127.0.0.1:8090
```

## Start Staging

Run:

```bash
scripts/staging-up.sh
```

This command:

- validates Compose configuration;
- builds local backend, frontend, and PostGIS images;
- derives the frontend app version from `frontend/package.json` unless `NEXT_PUBLIC_LINEWATCH_APP_VERSION` is explicitly set in the shell;
- derives the staging build label from the current Git SHA unless `LINEWATCH_STAGING_BUILD_LABEL` is explicitly set in the shell; when the checkout has uncommitted or untracked changes the label reads `staging-<sha>-dirty-<UTC time>`, because the images include those changes;
- starts Postgres, Redis, backend, frontend, Caddy, and optionally cloudflared;
- waits for health checks;
- prints local and public URLs.

If `.env.staging` has no tunnel token, staging still starts locally at:

```text
http://127.0.0.1:8090
```

To force local-only staging even when a tunnel token exists:

```bash
LINEWATCH_STAGING_SKIP_TUNNEL=true scripts/staging-up.sh
```

## Smoke Check

Run:

```bash
scripts/staging-smoke.sh
```

By default this checks the local Caddy port so it works even when the public staging hostname is protected by Cloudflare Access.

To smoke-check the public hostname:

```bash
LINEWATCH_STAGING_SMOKE_ORIGIN=https://staging.linewatchto.ca scripts/staging-smoke.sh
```

## Routine Operations

Check containers:

```bash
scripts/staging-compose.sh ps
```

Read logs:

```bash
scripts/staging-compose.sh logs -f caddy frontend backend
```

Stop staging without deleting data:

```bash
scripts/staging-down.sh
```

Reset staging data and volumes:

```bash
LINEWATCH_STAGING_RESET_CONFIRM=reset-staging scripts/staging-reset.sh
```

The reset command deletes only volumes under the staging Compose project. It does not target the production Compose project or production volumes.

## Staging Monitoring

Observability is optional in staging and uses a separate compose profile `observability`.

To run observability in staging:
1. Populate Grafana Cloud variables in `.env.staging`.
2. Start the staging Alloy collector:
   ```bash
   scripts/staging-observability-up.sh
   ```
3. Stop the collector:
   ```bash
   scripts/staging-compose.sh stop alloy
   ```

Actuator endpoints run on private port `9090` and are blocked publicly at the edge. Verify public blocking:
```bash
curl -i http://127.0.0.1:8090/actuator/prometheus
# Expected: HTTP 404
```

## Staging on the VPS

There are two stagings:

| | On-demand staging (above) | VPS staging |
|---|---|---|
| Address | `staging.linewatchto.ca` | `next.linewatchto.ca`, behind Cloudflare Access (owner only) |
| Runs on | The development server | The production VPS, in its own checkout `/home/ubuntu/apps/linewatchto-staging` |
| Runs what | The working tree, committed or not | The ARM64 images CI published for a commit on `main` |
| Started by | `scripts/staging-up.sh` | Each production deploy, or `scripts/staging-vps.sh` |

**Before each production deploy**, `scripts/prod-remote-release.sh` checks out the release in the staging checkout and runs `scripts/staging-vps.sh rehearse`: start the same image digests, let Flyway migrate the staging database, wait for health, run the smoke check through Caddy, then stop staging. If it fails, the deploy stops before the production backup and nothing in production changes. The rehearsal is skipped, with a line in the deploy log, when:

- the release is the live one or an earlier one, so a rollback is never held up;
- `/home/ubuntu/apps/linewatchto-staging/.skip-rehearsal` exists (create it when staging itself is broken, and delete it afterwards);
- staging is not set up, or the release predates `scripts/staging-vps.sh`.

The staging database keeps its data between runs, so each release's migrations run on what the previous release left. It holds no production data, so a migration that depends on production's rows or size is not proven by a rehearsal.

By hand, on the VPS in `/home/ubuntu/apps/linewatchto-staging`:

```bash
scripts/staging-vps.sh start    # the last release, to open on a phone
scripts/staging-vps.sh status
scripts/staging-vps.sh stop     # keeps the data
scripts/staging-vps.sh deploy <full-sha>   # another published commit; check it out first
```

A staging that is already running when a deploy starts is moved to the new release and left running. Stop it when you are done: it polls the same feeds as production from the same address.

Limits and differences from production:

- Every container runs in `linewatch-staging.slice` (`infra/systemd/linewatch-staging.slice`): 1.5 cores, 6 GB and low CPU and disk priority for the whole stack. The script refuses to start without it.
- `.env.staging` there has its own database password and hostname. Google sign-in, model extraction, the station-notice monitor and observability are off, and the subway feed is polled every 15 seconds instead of every second.
- Raw alert diagnostics are off (`docker-compose.staging-vps.yml`).
- The page title has no "Staging" label: the label is built into the image, and this is production's image.
- A schedule import takes longer than a rehearsal. After a new TTC or GO schedule, staging shows the old one until it is left running long enough to import it.

Setup, once:

1. `git clone https://github.com/calebhabesh/linewatchto.git /home/ubuntu/apps/linewatchto-staging`.
2. Install the slice: `sudo install -m 644 infra/systemd/linewatch-staging.slice /etc/systemd/system/ && sudo systemctl daemon-reload`. Reinstall it when the file changes.
3. Create `.env.staging` (mode 600) from `.env.staging.example` with the differences above and `LINEWATCH_STAGING_HTTP_PORT=8190` (8090 is taken on the VPS).
4. In Cloudflare, create the Access application for the hostname **before** its DNS record, then a tunnel that routes the hostname to `http://caddy:8080`. Do not reuse the on-demand staging tunnel's token: Cloudflare would split traffic between the two machines.
5. Put the tunnel token in `secrets/cloudflared-staging-tunnel-token` (`sudo chown 65532:65532`, `chmod 400`).

## Validation Checklist Before Production Deployment

Use staging to verify:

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
- PWA install/update behavior works on a real phone when testing through HTTPS tunnel.
- Web Push works when staging VAPID keys are configured, browser permission is granted, and fresh dashboard-visible impacts exist.

Do not describe staging data as production data or official TTC/Metrolinx data. LineWatchTO remains an unofficial dashboard using source-linked data. Keep any staging Metrolinx developer key only in ignored `.env.staging` configuration, never in the example file or frontend variables.
