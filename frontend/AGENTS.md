# Frontend

## Find the owner

- `src/app/globals.css` is the CSS import manifest. Edit the owning file in `src/styles/{foundation,shell,map,station,account,panels,utilities}/`; preserve import order and inspect theme/responsive overrides of the selector. Avoid appending override piles to the manifest. Some panels load their own stylesheets (`PANEL_STYLESHEETS` in `scripts/stylesheet-graph.mjs`); a rule the shell also draws, or that a later global file overrides, belongs in that file's `*-shared.css` (`tests/css-architecture-guardrails.test.mjs` names any that move).
- `src/app/linewatch-data.ts` is the fixture/API-shape seam; preserve complete source-labeled fallback. Follow existing adapters and Server/Client Component boundaries.
- `src/app/dashboard-contract.ts` defines core dashboard contracts and types; `src/app/DataContext.tsx` distributes state to React components.
- `src/components/NetworkMap.tsx` renders the System Maps (one engine, `src/components/system-map/SystemMap.tsx`, with a definition per map in `system-map/system-map-registry.tsx`) and `GeographicNetworkMap.tsx`. Before changing map assets, geometry, IDs, or overlay anchoring, read [the map asset contract](../docs/map-asset-contract.md); each map's manifest is `src/app/map-manifests.ts`.
- TTC and GO/UP must render and behave the same over their SVG maps. Every live overlay (line and station alerts, hover, selection, commute preview) comes from the shared `src/components/map-overlays/` layer; both maps render it in the same React-owned plane stack, over an authored SVG that is artwork only (never inject into it). Map geometry is prepared data (`src/app/map-geometry/`, from `npm --prefix frontend run prepare:map-geometry`); never measure the live SVG. Both maps use one camera, `src/hooks/usePanZoom.ts` (gesture motion in `src/components/map-camera/`); pass map differences as its options, never a second camera. Before changing overlay rendering, motion, or gesture handling in either map, read [map renderer parity](../docs/map-renderer-parity.md) and keep both modes in step.

## UI requirements

- Use a token or shared component before adding a colour, size, or control; `tests/css-architecture-guardrails.test.mjs` enforces ceilings on raw colours, distinct sizes, and theme-only rules (inspect with `npm --prefix frontend run metrics:css`).
- Reuse existing tokens, authored line badges, icons, and component patterns in both networks. Preserve route identity colors; service overlays use red for suspension/closure, orange for delay, chevrons for explicit Reduced Speed Zones, and blue for planned previews.
- Keep map/current status in the first viewport, cards at 8px radius or less, and avoid nested decorative cards or ornamental hero art.
- Use **My Commutes** in user-facing copy. Preserve network-specific capabilities and source/freshness labels.
- Short UI labels use Title Case: badges, chips, pills, status and timing labels, captions, field labels, subheaders, and buttons ("Entire Line", "Schedule Incomplete", "GO Buses", "View Details"). Lowercase short joining words (a, and, or, of, to, at) unless first. Sentences stay sentence case: descriptions, helper text, errors, and empty states. Never re-case provider text (TTC/Metrolinx titles, bodies, station names) or acronyms. Labels the backend sends for display follow the same rule.
- Phone map controls (View Trains, Layers, zoom, legend, switches, status sheet, bottom nav) follow one state, `mobileMapView` (`src/app/mobile-map-view.ts`). A new view over the map gets its state there; never hide a control with its own condition or CSS.
- Controls must retain stable dimensions across toggled/selected/loading states. Preserve keyboard operation, accessible names, visible focus, high contrast, and static/reduced-motion behavior.
- Nothing animates indefinitely at rest, except the selected alert or station's slow breathe on the map: no other pulse, glow, blink, ripple, drift or frame loop runs without end (each redraws the page every display refresh, up to 165 times a second). Motion answers an action or a data change and finishes; spinners turn only while their request is in flight ([map renderer parity](../docs/map-renderer-parity.md) rule 6). `tests/motion-at-rest-guardrails.test.mjs` and `animation-budget.spec.ts` (`still at rest`) enforce it.
- For responsive changes, inspect the affected view at a compact phone (360px) and desktop (1440px), plus either side of any changed media-query breakpoint. Text/controls must not overlap or create page-level horizontal overflow. Preserve deliberate map panning and internal scrolling.
- For shared presentation changes, inspect both TTC and GO/UP and relevant theme states. For a local tweak, inspect only the affected component/states; no whole-app visual tour.

## Verification

Commands run from repo root:

- Local CSS/copy: inspect the diff and affected view; use a focused browser check if needed. No mandatory build or application suite.
- To look at the running app, use `node frontend/scripts/probe.mjs --help` (screenshots, sizes, clicks; importable for more) instead of a new Playwright script. Wait for a selector, never `networkidle` or a fixed sleep. It needs the dev server up and never writes to the account.
- Finished behavior/TypeScript change: `npm --prefix frontend run test:fast`, `npm --prefix frontend run typecheck`, and `npm --prefix frontend run lint` once. Add regression tests for meaningful behavior, not incidental spacing or implementation strings.
- Scripts/tooling: `npm --prefix frontend run test:scripts` covers Node CLI tools; run the affected Bash suite for operational scripts. `npm --prefix frontend run test:scripts:all` covers both for CI and release.
- Rendering, routing, dependencies, bundling, or Server/Client boundaries: also `npm --prefix frontend run build` and relevant smoke/E2E scenarios.
- Shell, navigation, map interaction, or cross-network changes: choose affected `test:shell:*`, `test:map-fit`, `test:lifecycle`, smoke, or E2E scenarios. Use the visual suite for broad shared styling changes; a local rule in a shared file does not require it.
- Release candidate: `npm --prefix frontend run test:release` runs the complete frontend gate. Run `mvn -f backend/pom.xml test` separately for backend verification.
- Before Playwright, read [testing](../docs/testing.md) for build reuse, focused tiers, and platform limitations. For a whole spec or suite use `npm --prefix frontend run test:parallel -- SPEC`; other commands run serially; beside another session, set `LINEWATCH_TEST_SLOT` (1-3) instead of copying the repo. While iterating run the one spec, narrowed with `-g`; run the whole suite once at the end. Review visual differences before updating snapshots.
