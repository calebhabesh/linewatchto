# Testing LineWatchTO

LineWatchTO uses several test tiers with different purposes. Keep the smallest
tier that can prove a behavior; browser tests should cover integrated rider
flows, not repeat every data-shape or styling assertion from the fast suite.

## Frontend tiers

| Tier | Command | Purpose |
| --- | --- | --- |
| Fast | `npm --prefix frontend run test:fast` | Fixture contracts, pure logic, adapters, reliability range/analytics/chart primitives (`reliability-range`, `reliability-analytics`, `reliability-charts`, `reliability-panel`, `reliability-query-safety`), source guardrails, and CSS architecture checks. |
| Check | `npm --prefix frontend run check` | The fast tier, `typecheck` and `lint` at the same time; prints one line per check, and the output of any that failed. |
| Scripts | `npm --prefix frontend run test:scripts` | Benchmark measurements, OG image generator, Grafana alert rule validation, regional map normalizer CLI tests, and agent doc budgets (`agent-docs.test.mjs`: AGENTS.md line limits, domain invariant sizes, owner names, links). |
| All script tools | `npm --prefix frontend run test:scripts:all` | Node script tool tests plus operational shell suites (production release, off-host backup `prod-backup-offsite.test.sh`, staging, AWS lab). Run in CI. |
| Smoke | `npm --prefix frontend run test:smoke` | A small Chromium desktop/mobile release gate: dashboard boot, map-to-detail flow, cross-network search, and source-honest fallback. |
| Offline snapshot gate | `npm --prefix frontend run test:offline` | PWA offline dashboard fallback, snapshot hydration, and independent network retention on mobile Chromium. Also run in CI. |
| Lifecycle | `npm --prefix frontend run test:lifecycle` | Focused account dialog transitions, service badges, and geographic map camera/instance lifecycle checks. |
| Desktop shell | `npm --prefix frontend run test:shell:desktop` | Focused sidebar sizing, docking/overlay, station detail, collapse/restore, search entry, more navigation, and cross-network layout checks. |
| Mobile shell | `npm --prefix frontend run test:shell:mobile` | Focused pull-up sheet gestures, touch friction, overview scroll, legend pill, map controls per view, default framing, and notice layout checks. |
| Full shell | `npm --prefix frontend run test:shell` | Runs both desktop and mobile shell suites sequentially. |
| E2E regression | `npm --prefix frontend run test:e2e` | Chromium desktop/mobile interaction and layout coverage across core user journeys (including `alert-history-modes.spec.ts` for Alert History's All / trains / surface selector, its per-network remembered choice, notification taps, and View on listed and past notices, and `reliability-analytics.spec.ts` for `/ttc/analytics` and `/go-up/analytics` ranges, charts, table views, drill-down, export, offline/demo states, and responsive themes); stops after five failures. |
| Visual | `npm --prefix frontend run test:visual` | Deliberate screenshot baselines only (`visual-baselines.spec.ts`). |
| Browser compatibility | `npm --prefix frontend run test:browser-compat` | SVG/map geometry in Chrome, Firefox, and WebKit; animation and canvas budgets in Chrome, Firefox, and mobile Chromium. |
| Mobile map fit | `npm --prefix frontend run test:map-fit` | Both rotated maps in mobile Chromium/WebKit: compact and changing viewports, safe areas, deferred gesture resizing, browser page zoom, and physical rotation. Also included in E2E and CI. |
| Map interactions | `npm --prefix frontend run test:map-interactions` | TTC and GO/UP in Diagram, mobile rotated Diagram, and Geographic views: chooser dismissal, native drags, view switching, and camera stability across background refreshes and interrupted gestures. Also included in E2E and CI. |
| Surface | `npm --prefix frontend run test:surface` | Map View streetcars, buses, night and GO bus routes, stop departures, live vehicle positions, the phone Layers sheet, notice View, and stop and route search (Back to Search, stop links, Stops Near Me, idle index prefetch), and loading those files through the schedule manifest (plan 16), on desktop-chrome and mobile-chromium. Also in CI. |
| Analytics | `npm --prefix frontend run test:analytics` | Reliability Analytics pages (`/ttc/analytics` and `/go-up/analytics`): date presets, clipping, charts, table views, drill-down, CSV export, offline/demo/error states, and responsive themes on desktop-chrome and mobile-chromium. Also in CI. |
| Map budgets | `npm --prefix frontend run test:map-budgets` | Manual, local only (real Chrome on a display and GPU; skipped in CI). Plan 09's budgets for every System Map at 2560 × 1309 on heavy data: tile-memory warnings, frame p95, frames over 20 ms, long animation frames, drawing-layer area at rest and one camera commit per gesture, across a wheel burst, a released drag and a hover sweep; plus a phone pass at 4× CPU (station-tap INP, longest frame during a live refresh, layers during a pinch). `LINEWATCH_MAP_BUDGET_URL=http://localhost:3000` measures live data. Run after changing map layers, overlays, gestures or what a selection renders. |
| Map zoom memory | `npm --prefix frontend run test:map-zoom-memory` | Manual, local only (real Chrome on a display and GPU; skipped in CI). Fast-zooms TTC and GO/UP at 2560 × 1309 with the alert chooser open and fails if Chrome logs too many `tile memory limits exceeded` warnings, the cause of page-wide flicker. Run after changing map layers, overlay effects, or zoom handling. |
| Browser sweep | `npm --prefix frontend run test:browser-sweep` | Every browser spec on desktop-chrome and mobile-chromium except the screenshot baselines and tests tagged `@frame-timing` (frame-by-frame fades, mid-gesture cameras and CPU-throttled input, which GitHub's GPU-less runners draw too slowly for; run those locally). Real-Chrome budget specs skip on CI. Runs nightly in GitHub Actions, split over six runners × two isolated lanes (`.github/workflows/browser-sweep.yml`, 08:00 UTC, or by hand); it never deploys or blocks a deploy, it only reports. Most of these specs are in no CI gate, so a red sweep is the first sign one has gone stale. |
| Full release gate | `npm --prefix frontend run test:release` | Consolidated release candidate verification: runs fast tests, all script tools, typecheck, lint, build, smoke, browser-compat, map-fit, map-interactions, offline, and lifecycle gates. |

`test:fixtures` remains as a backwards-compatible alias for `test:fast`, and
`test:regression` aliases `test:e2e`.

When a complete failure inventory is specifically needed, run
`npm --prefix frontend run test:e2e:full`. A healthy `test:e2e` run executes the
catalog without capping; its failure cap matters only when the suite is already
broken.

For sidebar or mobile sheet iteration, select the corresponding shell command
instead of starting the full regression catalog. These commands use existing
specs and stop after three failures. They still start a production app by
default; use the build-reuse procedure below only when the build matches the
code being tested.

CI runs fast frontend tests, operational script tool tests (`test:scripts:all`), smoke gate, browser compatibility,
mobile map fit, map interactions, and the offline snapshot gate. The browser suites are split over several runners,
each with its own build and API stub (the `browser` matrix in `ci.yml`); the `Frontend` check passes only when all of
them and the `Frontend checks` job pass. A `main` push from a merged
pull request skips both jobs when that pull request already passed them with exactly the same files
(`.github/scripts/ci-already-tested.sh`); a direct push, or any doubt, runs them. Starting CI by hand always runs them.
A pull request that changes only Markdown skips both jobs once the tests that read Markdown pass
(`.github/scripts/ci-docs-only.sh`), and so does its merge if the previous `main` passed CI. Images and data under
`docs/` still run everything. A new test that reads a Markdown file belongs in that script's list.
A pull request also leaves out the backend tests or the browser suites when none of its files can affect them
(`.github/scripts/ci-affected-jobs.sh`); `Frontend checks` always runs, and paths the script does not know run everything.
In an emergency, a pushed commit can skip them with a line reading exactly `[skip tests]` in its message
([production runbook](production-vps.md#emergency-deploy-without-tests)). Then
CI builds and publishes native ARM64 production images and checks the published frontend `/healthz` endpoint.

The nightly browser sweep runs everything else, so a spec outside those gates still fails within a day of the change that breaks it.
A night whose commit a sweep already passed in the last five days is skipped (`.github/scripts/ci-already-swept.sh`); a sweep started by hand always runs.

The smoke suite stays intentionally small. Add a scenario only when its failure means
the deployed dashboard is broadly unusable and the behavior is not already
represented by an existing smoke flow. Feature-specific browser coverage
belongs in the E2E regression suite. Pixel-level expectations belong in the
visual suite.

## Waiting for CI

Run one of these in the background; it exits when there is an answer. Do not add a sleep, or wait for a second run
(such as the nightly sweep) in the same command: the slower one hides the other's failure.

```bash
# A pull request: stops at the first failed job. The first line waits until the jobs exist.
until [ "$(gh pr checks 123 --json name -q length 2>/dev/null || echo 0)" -ge 3 ]; do sleep 5; done
gh pr checks 123 --watch --fail-fast

# A push to main, or a deploy: the run's ID appears a few seconds after the push.
until id=$(gh run list --commit "$SHA" --workflow ci.yml --json databaseId -q '.[0].databaseId') && [ -n "$id" ]; do sleep 2; done
gh run watch "$id" --exit-status
```

`gh run view --job ID --log-failed` prints only the failed step.

## Choosing the right layer

- Put data transformation, validation, matching, timing, and fallback rules in
  fast tests that import the production function.
- Use source/CSS guardrails sparingly for architecture rules that cannot be
  observed through a stable public function. Do not use source-string matching
  as a substitute for behavioral coverage.
- Source guardrails about the app shell read `readShellSource()` from
  `frontend/tests/helpers/shell-source.mjs`, which joins `LineWatchShell.tsx`
  with the components and hooks split out of it. When you move shell code into
  a new module, add the module to that list.
- Use Playwright for integrated navigation, browser APIs, responsive layout,
  accessibility roles, and map gestures.
- Avoid fixed sleeps. Prefer a visible element, an attribute, or `expect.poll`
  tied to the state that the rider actually depends on.
- Keep each test independent. The shared API stub is mutable, so Playwright is
  limited to one worker except in `test:parallel`, where each worker has its own.

## Build reuse

Playwright builds a production Next.js application by default. When a matching
test build already exists, skip the rebuild explicitly:

```bash
BACKEND_URL=http://127.0.0.1:4174 \
NEXT_PUBLIC_LINEWATCH_API_BASE_URL=http://127.0.0.1:4174 \
LINEWATCH_TEST_HARNESS=true \
npm --prefix frontend run build

LINEWATCH_PLAYWRIGHT_REUSE_BUILD=true \
npm --prefix frontend run test:smoke
```

Only reuse a build compiled with the API base URL shown above. CI uses this
path so its build validation, smoke gate, compatibility check and drop-in map
proof (`test:drop-in-map`) never build twice on a runner. `LINEWATCH_TEST_HARNESS=true`
adds the test harness routes (`*.harness.tsx` under
`frontend/src/app/test-harness/`), which only `tests/smoke/drop-in-map.spec.ts`
needs. Playwright's own build and CI's test build set it. Production images
are built separately, in the publish job's `frontend/Dockerfile` from a
context without `.next` and with no harness flag, so they have no harness
routes.

## Parallel sessions

Runs share `.next`, the ports 4174 and 4175, the stub's state and one results folder, so two sessions testing at
once break each other. When another session may be testing, take a slot (1, 2 or 3) instead of copying the
repository; copies with `node_modules` are about 2.4 GB each, and `/tmp` is memory:

```bash
LINEWATCH_TEST_SLOT=1 npm --prefix frontend run test:smoke
```

A slot has its own ports, build folder (`frontend/.next-slot-1`) and results folder, never adopts another session's
servers, and rebuilds only when the source changed. A slot already in use fails at once; take another. It tests the
checkout as it is when it builds, so use a Git worktree to test a different commit.

## Several tests at once

`test:parallel` takes `playwright test` arguments and gives each worker its own API stub, app server and copy of
one shared build, so tests cannot see each other's scenario:

```bash
npm --prefix frontend run test:parallel -- dashboard.spec.ts --project=desktop-chrome
```

It uses four workers (`--workers` takes 1 to 8; past four, tests mostly slow each other down). Tests that time
frames or read CPU and GPU at rest (`ONE_AT_A_TIME` in `frontend/scripts/lib/test-lanes.mjs`) then run alone, and
so does anything that failed side by side; only a failure that repeats alone counts. A new spec must set its stub
mode before it loads a page. CI uses `--script <suite> --workers=2` for parallelizable browser runners and keeps
compatibility/animation-budget runners at one worker.

## Local browser support

`playwright install-deps` targets supported Debian/Ubuntu environments and
invokes `apt-get`; it is not an Arch Linux dependency installer. On Arch, run
the Chromium and Firefox projects locally and let the Ubuntu CI job provide
the WebKit compatibility gate. Do not symlink newer ICU or libxml2 libraries
to the older ABI names expected by Playwright's Ubuntu WebKit build. Use a
supported Ubuntu environment or the official Playwright container only when
local WebKit debugging is necessary.

## Broader checks

Backend verification remains separate from frontend verification:

```bash
mvn -f backend/pom.xml test
```

Database integration tests use a local PostgreSQL/PostGIS test database at
`127.0.0.1:5434/linewatch_test` by default; datasource system properties or
`SPRING_DATASOURCE_*` variables can override its connection settings. The backend
CI job supplies PostgreSQL 17/PostGIS so these checks run there. Without a reachable
test database, database-dependent cases skip. This includes the reliability persistence
and read-model suites (`ReliabilityScheduleCaptureIntegrationTest`,
`ReliabilityObservationRollupIntegrationTest`, `ReliabilityDerivationIntegrationTest`,
`ReliabilityRangeIntegrationTest`, and `MaintenanceCleanupStoreIntegrationTest`).
`BootRuntimeIntegrationTest` starts
the complete application in a temporary schema, verifies migrations and Hibernate
validation, API JSON compatibility, account sessions, and management-port
isolation, then drops that schema. Never point test datasource settings at production.

### Model reading eval

GO/UP model readings are measured against a hand-graded set of real notice texts
(`backend/src/test/resources/regional/notice-reading-cases.json`, read by
`NoticeReadingCases`): each distinct text the classifier sent for reading in
Sept.-Nov. 2026, near-duplicates dropped, with every correct reading listed.
`NoticeReadingCasesTest` runs in CI: it keeps the set well formed and checks that
every running section the classifier reads cleanly (which overrules a reading) closes
what the graded answer closes. `RegionalEffectAuthorityTest` files every case under
each Metrolinx train category and applies every possible reading: none may show an
effect its grade does not accept, nor shrink an accepted place to one it does not. Add a case, graded by hand from the notice's own
words, for every misread notice; when it fails, teach `RegionalRailImpact` the wording.

The live run needs a Gemini key, so it is opt-in and never runs in CI:

```bash
scripts/eval-notice-readings.sh                       # configured model, its default thinking
scripts/eval-notice-readings.sh -Dnotice.eval.repeats=3
scripts/eval-notice-readings.sh -Dnotice.eval.model=gemini-3.6-flash -Dnotice.eval.thinking=low
scripts/eval-notice-readings.sh -Dnotice.eval.only='go-533127|Stouffville'
scripts/eval-notice-readings.sh -Dnotice.eval.closures=true -Dnotice.eval.repeats=2  # closure cases only
```

It reads the key from `LINEWATCH_NOTICE_EVAL_KEY` or `.env.local` without printing
it, builds in a private copy of `backend/`, and writes a summary and per-run JSONL to
`backend/target/notice-eval/`. Run it before any `PROMPT_VERSION` bump and compare
against the previous summary: correct readings, wrong readings the policy would
apply (high confidence), and, with repeats, cases whose readings differ between runs.
The summary's headline is readings shown to riders after the production
classifier and policy, and how many of those are wrong; with
`repeats >= 2` it also simulates applying a reading only when two reads agree.
The set also grades the cause each notice states, for the wording rule
(`RegionalStatedCause`): `NoticeReadingCasesTest` allows it none wrong. The model is
not asked for causes: tried Dec. 18, 2026 on the 46 notices where the rule finds none,
it named two causes the rule had missed and six wrong ones. One run each placed 154 of
202 correctly with the question and 161 without, but rereading 29 that differed gave
17 and 18, so compare prompts with repeats.
The JSONL keeps each raw reply, so a change to how replies are validated or
checked can be measured without the model:
`mvn -f backend/pom.xml test -Dtest=NoticeReadingReplayTest -Dnotice.eval.replay=<run.jsonl>`
(build in a copy of `backend/` while a dev backend runs from it; `-Dnotice.eval.only`
and `-Dnotice.eval.closures=true` filter replayed cases the same way).
Each repeat spends 202 requests from the key's quota (68 with
`-Dnotice.eval.closures=true`); the default 4 s pause keeps under the per-minute
limit. The free tier allows 500 requests a day per model (resetting at midnight
Pacific), so plan at most two full runs a day per model (or use closure-only runs
when comparing thinking levels and repeats); a run stopped by quota stops at once
and leaves what it read in `partial.jsonl`. The eval key's quota is separate from
production's. Gemini 3.5 Flash-Lite and later ignore temperature, so only the
model and thinking level (`linewatch.ingestion.metrolinx.extraction.thinking-level`)
are compared; changing either in production also needs a `PROMPT_VERSION` bump,
since stored readings are keyed by model and prompt version.

### GO/UP history replay

A change to how GO/UP notices are classified, read, placed or projected is judged
against production's notice history, not one good example. `RegionalHistoryReplayTest`
(opt-in, never in CI) replays exported `metrolinx_alert_source_records` and stored
readings every 30 minutes through presence (missing copies standing in, as in
production), with both feeds and with each feed missing, and writes
`backend/target/regional-replay/<label>.jsonl` and `.md`: each alert's stored kind,
what riders were shown, its place and window, and the rule that decided each. Run
it at `main` and with the change (`-Dregional.replay.baseline=<main run>.jsonl`), in a
copy of `backend/`, and review every alert the summary lists as changed. The read-only
export queries are in the test's Javadoc; exports hold raw provider payloads, so keep
them in a private scratch directory, never in the repository.

The native `mobile/` workspace has no app or checks yet. Add platform-specific
checks when an Android or iOS project is created.

## Validation policy

The [root guide](../AGENTS.md) defines proportional iteration and honest reporting.
The [frontend](../frontend/AGENTS.md) and [backend](../backend/AGENTS.md)
guides define final checks for their layers. The [mobile guide](../mobile/AGENTS.md)
describes the empty native workspace.
Validate once when stable, unless the user explicitly defers validation. Cross-stack
changes need affected-layer and integration coverage, not unrelated platform suites.

Reuse passing checks when their covered code has not changed. After a fix, rerun
failed checks and those affected by the fix, rather than restarting all suites.
Read final results once; open detailed logs/traces only to investigate a failure or
uncertainty. Run suites sharing mutable stub services serially.

Review image differences before updating visual baselines. Reserve full browser
compatibility sweeps for affected environments or release validation. A small CSS
change does not require a production build just to inspect it; an existing dev
server and focused browser inspection are sufficient for the local feedback loop.

Report checked behavior, failures, and material untested areas concisely. A design
iteration can be ready for review with final validation pending; do not claim
checks passed when skipped, blocked, or invalidated by subsequent edits.
