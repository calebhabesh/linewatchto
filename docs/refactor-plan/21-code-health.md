# Code health: shell, CSS and the checks around them

Status: done 2026-12-18 (H1–H9). Baseline measured at `f7194a3c`;
line numbers are from that commit, so find the named symbol again before editing.

Two files' worth of work keep growing back after each cleanup: the dashboard
shell and the stylesheets. Both grow for the same reason. New features have no
shared place to put navigation state, colours or controls, so each adds its own.
This plan builds those shared places first and moves code second.

Preserve appearance and behaviour unless a step says the owner must approve a
visible change. There is no line-count target.

## Order

| Step | Change | Depends on | State |
| --- | --- | --- | --- |
| H1 | Fix the nightly browser sweep | – | Done 2026-12-17 (PR #59) |
| H2 | Remove the shell's duplicated panels and map | – | Done 2026-12-17 (PR #60) |
| H3 | Stop the CSS growing: metrics and ceilings | – | Done 2026-12-17 (PR #61) |
| H4 | One owner for Back navigation | H2 | Done 2026-12-17 (PR #62) |
| H5 | Design tokens, then shared components | H3 | Done 2026-12-17 (H5a PR #64; H5b PR #76 and the scale PRs after it; H5c PRs #65, #72–#75 and the inline count) |
| H6 | Extract the shell's layout | H4 | Done 2026-12-17 (PRs #66, #67, H6d) |
| H7 | Split `GeographicNetworkMap` | H6 | Done 2026-12-17 (PRs #69, #70, H7c) |
| H8 | Load panel CSS with its panel | H5 | Done 2026-12-18 (PRs #84, #85) |
| H9 | Decide what the release gate watches | owner decision | Done 2026-12-17 (PR #63) |

Plan 20 reached production on 2026-12-16 (`abb930ac`), so nothing blocks H1–H3.
Each step is its own reviewable change; H4 and H5 are several.

### Picking this up later

1. Check whether the nightly sweep still fails (H1).
2. Measure again ([how](#how-this-was-measured)). If the shell or the CSS has
   grown much since, do H3 first.
3. Get the owner's answers on the two open decisions: building our own design
   system (H5) and what the release gate watches (H9).
4. H1, H2 and H3 need neither answer and change nothing on screen.

Source-text tests come along with each step. Replace the assertions covering a
piece with behaviour checks before moving it (see [Tests](#source-text-tests)).

## Shell

[LineWatchShell](../../frontend/src/components/LineWatchShell.tsx) is 5,039
lines, with 74 `useState`, 50 `useEffect` and 63 `useCallback`.

| Date | Lines |
| --- | ---: |
| 2026-09-19 | 7,109 |
| 2026-11-04 | 4,455 |
| 2026-12-15 | 5,039 |

It is also the most-changed file: 91 of the 407 commits since 2026-09-16.

### H2: Duplicated rendering

Done 2026-12-17 (PR #60). Desktop and mobile each render their own copy of these, ignoring indentation:

| Component | Desktop line | Mobile line | Difference |
| --- | ---: | ---: | --- |
| `StationDetailPanel` | 3745 | 4810 | None |
| `RegionalStationDetailPanel` | 3768 | 4833 | None |
| `NetworkMap` | 4572 | 4646 | `isMapActive`; desktop also passes `onNetworkChange` |
| `StationSearchPanel` | 3795 | 4210 | Close, return label, expanded line and input ref |

Build each element or its props once and place it twice. Keep the two
`NetworkMap` differences explicit. Do not remount the map: its position in the
tree must not change when the layout does not.

Also remove the unused `useRouter()` call (line 286) and the empty `if` in
`handleStationSelectImpact`.

### H4: One owner for Back

Done 2026-12-17 (PR #62).

[useNavigationTransitions](../../frontend/src/hooks/useNavigationTransitions.ts)
owns Back for alerts, stations, search and commutes. The shell has a second
system for stops, routes and notices: `selectedSurfaceStop`,
`selectedSurfaceRoute`, `surfaceNoticeView`, `surfaceNoticeRestore`,
`surfaceStopNoticeReturn`, `surfaceRouteReturn`, `surfaceRoutePlace`,
`surfaceSearchReturn` and `surfaceHistoryDepthRef`. They are joined by
`onBrowserBack` and `onDesktopEscape` callbacks.

This is the riskiest code in the file and the most useful to move.

1. Write the transition table: every way into a stop, route or notice, and what
   in-app Back, browser Back, Escape and Close each do. `surfaceBackStep` is a
   start.
2. Move the state and its handlers into one hook with a small interface. Do not
   pass it a bag of setters.
3. Then decide whether the two owners should become one history stack.

Check with `surface-notice-view`, `stops-near-me`, `surface-buses` and the shell
suites, on desktop and phone.

### H6: Layout

Extract the desktop sidebar (`renderDesktopSidebarContent`, 230 lines),
`renderPanelContent` (378 lines), the mobile top bar, and network switching
(`handleNetworkChange`, 146 lines). Done earlier, this only moves the same 50
props into more files.

- **H6a, network switching (done 2026-12-17, PR #66):** `useNetworkMapSwitch` owns the map
  surface, the switch's progress (target, preparing map, error, retry) and the
  idle warm-up of the other network's map, and cancels a switch when the map
  view, theme or motion changes. The shell passes each switch one request:
  the destination's density, how to check its status, what to `apply` at the
  crossfade and how to `revert`. Where the switch lands and the status check
  are pure functions in `app/network-switch.ts`, with unit tests replacing the
  rail-destination source match.
- **H6b, desktop sidebar (done 2026-12-17, PR #67):** one `openStatusCategory` in the shell
  serves the desktop Status overview, the phone Status sheet and Current
  Service, which each had a copy of the routing. What an entry opens
  (`statusCategoryTarget`), which panel the sidebar shows
  (`desktopSidebarPanel`) and its key are pure functions in
  `app/status-categories.ts` with unit tests. `SourceStatusPanel` replaces the
  two identical source-status panels.
- **H6c, mobile top bar (done 2026-12-17, PR #67):** `MobileAppTopBar` renders the phone's
  search field, Account or Close button and shortcut chips from fourteen
  props, with no shell state of its own.
- **H6d, panel content (2026-12-17):** `renderPanelContent` stays in the shell
  as the view switch: each case hands the shell's own state to one panel, so a
  separate module would only carry the same props. What repeated is shared
  instead: the Alerts, Delays, Reduced Speed Zones and Planned Advisories lists
  and Line Impacts take one `impactPanelProps`, and the four lists come from
  `IMPACT_LIST_PANELS` by view (same element types and keys, so nothing
  remounts). The sign-in props stay written out:
  `account-ui-source.test.mjs` counts the four surfaces that get Google.

`LineWatchShell.tsx` went from 4,327 lines after H4 to 4,037.

## CSS

### What is there

45,540 authored lines, against 56,037 lines of TSX. About 18% of the global
stylesheets is blank lines and comments.

| Date | CSS lines |
| --- | ---: |
| 2026-08-01 | 20,711 |
| 2026-09-24 | 41,363 |
| 2026-11-01 | 38,099 |
| 2026-12-16 | 45,540 |

The September refactor ([plan 05](05-css.md)) split the stylesheet into owned
files and set ceilings on `!important` and substring selectors. Shrinking it was
explicitly not a goal, and nothing limited growth.

It is not mostly dead or copied code:

- At most 62 of 2,054 classes have no visible user in `src`. Some of those style
  SVG or MapLibre markup, so the real number is lower.
- 159 of 6,176 rules repeat another rule's declarations exactly (3% of
  declarations).

It is the same decision made again each time, slightly differently:

| Value | Distinct in use |
| --- | ---: |
| Raw colours | 947 |
| Paddings | 278 |
| Shadows | 251 |
| Transitions | 176 |
| Font sizes | 101 |
| Gaps | 98 |
| Corner radii | 35 |
| Font weights | 12 |

- **Colour tokens exist but are rarely used.**
  [themes.css](../../frontend/src/styles/foundation/themes.css) defines `--panel`,
  `--border`, `--text` and more for light, dark and high contrast. 682 colour
  declarations use a variable; 3,835 contain a raw colour.
- **Themes are written by hand.** 1,333 rules (6,045 lines) only repaint
  something for dark or high contrast. A rule that uses tokens needs none.
- **There are no shared controls.** 97 files hold 398 plain `<button>` elements,
  and there is no shared Button, Chip or Card. `.current-service-rsz-pill` and
  `.desktop-status-rsz-pill` are the same pill: 17 identical declarations.
- **Screens are styled from several files.** 94 classes are styled in four or
  more.
- **Two styling systems are mixed.** Components also use 781 Tailwind `dark:`
  utilities and 509 arbitrary values, which do not draw on the same tokens.

The largest built stylesheet is 961 KB, 147 KB gzipped (build `ab83a3e0`). Every
visitor downloads it before first paint, including styles for panels they never
open.

### Is it too much?

Yes, but less than the line count suggests, and it is not urgent.

- **Much of it is justified.** The app has two networks, two kinds of map,
  separate phone and desktop layouts, three themes, and custom badges, sheets and
  map controls.
- **It is still more than the app needs.** A rough guess, not a target: the same
  app, looking the same, would fit in 25,000 to 30,000 lines. The clearest excess
  is theme-only rules, then pills, buttons and cards styled again per screen.
- **Riders pay little.** The download is heavy for CSS but cached afterwards. Its
  effect on first load has not been measured.
- **Development pays more.** A small visual change can mean finding rules in
  several files and checking three themes, and similar controls drift apart.
- **Growth matters more than size:** about 7,400 lines between 2026-11-01 and
  2026-12-16.

So add the limits first (H3), then shrink it as screens are worked on. Do not
pause features for one large CSS cleanup: it risks a carefully tuned design for
little that riders would notice.

### Decision: our own small design system, not a styled library

Decided 2026-12-17 (confirmed recommended path):

- **No styled library** (MUI, Mantine, Chakra, shadcn). Most of this CSS is the
  app's own layouts, badges and map chrome, which a library does not supply. Its
  controls would need restyling to match, adding a third system.
- **Keep Tailwind,** pointed at the same tokens through `@theme`.
- **Use a headless library** (Base UI, Radix, React Aria) only to fix a specific
  focus or keyboard problem in a dialog, menu or picker. It would save
  TypeScript, not CSS.

### H3: Stop the growth

Done 2026-12-17.

1. Extended [stylesheet-graph.mjs](../../frontend/scripts/stylesheet-graph.mjs)
   and `npm --prefix frontend run metrics:css`
   ([measure-css.mjs](../../frontend/scripts/measure-css.mjs)) to report raw
   colour declarations, distinct non-token font sizes, paddings and corner
   radii, and theme-only rules across both the resolved graph and all authored
   CSS (excluding `@keyframes` and pure `var(...)` token values so H5 token
   adoption never trips ceilings).
2. Added `<=` ceilings (`CSS_GROWTH_CEILINGS`) to
   [css-architecture-guardrails](../../frontend/tests/css-architecture-guardrails.test.mjs)
   reusing `analyzeCssAst()`: resolved graph `3,893` / `98` / `275` / `35` /
   `1,337`; all authored `3,945` / `107` / `293` / `39` / `1,361`. They only go
   down.
3. Added the token/shared-component rule to
   [frontend/AGENTS.md](../../frontend/AGENTS.md).

This changes nothing on screen, and the rest is not worth doing without it.

### H5: Tokens, then components

1. **Colour (H5a, zero visual change, done 2026-12-17, PR #64):** extended
   [tokens.css](../../frontend/src/styles/foundation/tokens.css) and
   [themes.css](../../frontend/src/styles/foundation/themes.css) across light,
   dark and high contrast with semantic status tones (`--status-closure*`,
   `--status-delay*`, `--status-planned*`, `--status-speed-zone*` — base, ink,
   soft fill and border) and wired shared theme and status tokens into Tailwind
   v4 via `@theme inline`. Migrated an initial status-colour slice across
   Current Service, Desktop Chrome, Alerts, Alert History, Station Search, Card
   Elevation, Overlap Chooser, Surface Notices and Reliability, tightening H3
   ceilings (`3,893 → 3,832` graph raw colours, `1,337 → 1,308` graph
   theme-only rules; `3,945 → 3,884` / `1,361 → 1,332` authored). Route colours
   stay as they are.
2. **Scales:** choose a short list of font sizes, weights, spacing, radii,
   shadows and durations. Merging near-identical values moves some things by a
   pixel, so show the owner before and after.
   - **One spelling per value (H5b, 2026-12-17, zero visual change):** durations are
     written in ms, pill corners as `999px`, and numbers without trailing zeros. The
     built CSS is byte-identical to `main`'s except for 43 pill corners that were
     `9999px`, which draw the same on anything under 1,998px on its short side. The
     guardrails test rejects the old spellings. Radii: `35 → 34` graph, `39 → 38`
     authored.
   - **The scales (H5b, approved by the owner 2026-12-17 from before and after
     images):** each list is its own PR, and a `SCALES` check in the guardrails test
     rejects any value that isn't on its list. The maps and the transit guides keep
     their own sizes, spacing, corners and shadows.
     - **Weights:** 400, 500, 600 and 700. Switzer has nothing heavier, so the 458
       heavier weights already drew as 700 and nothing changes on screen. "Live" stays
       at 850 because it is set in Inter. This one covers the maps too.
     - **Text sizes:** whole pixels, and Tailwind's `text-xs` to `text-xl` are 13, 15,
       17, 19 and 21px instead of fractions. 352 sizes changed. Sizes under 10px, fluid
       sizes and `em` sizes stay. `98 → 56` graph, `107 → 75` authored.
     - **Spacing:** 1 to 8, then 10, 12, 14, 16, 18, 20 and 24. Fractions under 5px,
       which place glyphs and badges, and one-off offsets over 20px stay, and so do the
       commute alert boxes and the phone status badges. Distinct paddings: `275 → 218`
       graph, `293 → 235` authored.
     - **Corners and shadows:** corners are 4, 6, 8, 12 and 16px or fully round; bars
       and markers keep 1 to 2.5px, and sheets 22px and up. Neutral shadows are 11
       tokens in `tokens.css`: `--rim-*` for the lighter top edge, then
       `--shadow-resting*`, `--shadow-raised-*` and `--shadow-floating-*`. Coloured
       glows keep their own. Radii: `34 → 29` graph, `38 → 32` authored. Raw colours:
       `3,763 → 3,567` graph, `3,815 → 3,618` authored.
     - **Timings:** hover and press feedback takes 120, 150 or 180ms; 110 changed, each
       by 20ms or less. The sidebar, bottom bar, sheets, network switch, maps, commute
       alert reveal and anything that moves layout keep theirs, because code waits on
       them or the owner tuned them.
3. **Components,** one at a time, replacing every use before starting the next:
   status pill and count chip, button and icon button, card, panel header, list
   row.
   - **Line advisory pill (H5c, 2026-12-17, zero visual change):** the Reduced
     Speed Zones, Possible Impacts and Service Notices pills under a line's Other
     Advisories are one `LineServicePill` in
     [LineServiceStatus](../../frontend/src/components/LineServiceStatus.tsx):
     `LineSpeedZonePill` and `LineNoticePills` in Current Service and the desktop
     sidebar. One `.line-service-pill` rule set in `current-service.css` with a
     `data-tone` per colour replaces the `current-service-` and
     `desktop-status-` copies (`*-rsz-pill`, `*-badge-incident-button`) and
     `.line-service-notice-pill`. Computed styles (rest and hover) and
     screenshots matched exactly across TTC and GO/UP, light, dark and high
     contrast, desktop and phone. Ceilings: `3,832 → 3,792` / `1,308 → 1,303`
     graph; `3,884 → 3,844` / `1,332 → 1,327` authored.
   - **Icon count chip (H5c, 2026-12-17, zero visual change):** the count on the
     corner of a station's outage or impact icon is one
     [IconCountChip](../../frontend/src/components/IconCountChip.tsx), drawn by
     `OverlappingCountBadge`: the Access Outages and Schedule May Be Disrupted
     banners (TTC and GO/UP stations, and surface stops), and the outage icons in
     TTC search results and the My Stations picker. One `.icon-count-chip` rule set
     in `badges.css`, with a `data-tone` (`outage` red, `impact` orange) and a
     `data-size` for the 30px and 22px icons, replaces
     `.station-access-outage-count`, `.station-search-outage-count` and
     `.station-disruption-count`. The old rules loaded before
     `.overlapping-count-badge`, which already overrode their digit size, display
     and line height; those declarations are gone.
     Boxes and computed styles (rest, hover and focus) of 216 chips matched
     `main` across light, dark and high contrast at 360px and 1440px, except the
     wrapper's `font-weight`, which paints nothing. Of 156 screenshots, 152 were
     identical; the other four differ the same way between two runs of `main`.
     Ceilings: `3,792 → 3,788` / `1,303 → 1,302` graph; `3,844 → 3,840` /
     `1,327 → 1,326` authored.
   - **Count pill (H5c, 2026-12-17):** the count beside a section heading, panel title
     or menu row is one [CountPill](../../frontend/src/components/CountPill.tsx): 23 uses
     across the More sheet, TTC, GO/UP and surface stop panels, Accessibility Outages and
     the My Commutes and My Stations headers. One `.count-pill` rule set in `badges.css`
     with a `data-tone` per colour replaces `.desktop-menu-count-badge` and its
     `.desktop-menu-count-*` colours, and `.my-stations-count` with its overrides in
     `my-stations.css`, `floating-panels.css` and `mobile-sheets.css`. The unused `alerts`,
     `surface`, `announcements` and `stations` colours are gone. My Stations' Station
     Alerts count keeps only `.saved-commute-impact-total`, the commute alert boxes' count.
     Screenshots, boxes and computed styles of 1,080 pill states (TTC and GO/UP, three
     themes, 360px and 1440px, zero, one and two digits) matched `main`, except that a
     two-digit count in My Stations' header is up to 0.75px wider, as in My Commutes', and
     a phone Accessibility Outages digit moves by less than 1px in the dark theme.
     Ceilings: `3,788 → 3,769` / `1,302 → 1,296` graph; `3,840 → 3,821` /
     `1,326 → 1,320` authored; `!important` `414 → 412`.
   - **Buttons (H5c, 2026-12-17, zero visual change):** most of the 394 buttons have no
     near-copy, so only those that do are shared:
     - [PanelIconButton](../../frontend/src/components/PanelIconButton.tsx)
       (`.panel-icon-button`) is the 44px close, back and refresh button in panel, sheet and
       map card headers. It replaces four class names that already shared a rule, and the
       copies of that rule in `mobile-sheets.css` and `responsive-density.css`.
     - `ImpactLinkButton` (`.impact-link-button`, `data-tone`) is From Planned Advisory and
       Active Now, on impact cards and in the mobile inspector.
     - `.saved-commute-confirm-button` (`data-tone`) is Delete and Cancel in the delete
       commute box.
     Boxes, computed styles and screenshots at rest, hovered, pressed and focused matched
     `main` across three themes, 360px and 1440px. Ceilings: `3,769 → 3,768` graph;
     `3,821 → 3,820` authored.
     Left: `.station-detail-close-button` (its dark rule has no hover colour),
     `.account-dialog-close` (36px, with its own hover ink) and `.overlap-chooser-close`
     (a 36px circle) differ in more than size; the rest of the X buttons are one of a kind.
   - **Cards, panel headers and rows (H5c, 2026-12-17, zero visual change):** the desktop
     More panel's setting rows and link rows are one `.desktop-more-row`, drawn by
     `MoreSettingRow` and `MoreLinkRow` in
     [DesktopMorePanel](../../frontend/src/components/DesktopMorePanel.tsx), which replace
     fifteen copies of the markup. Its account card was a plain stack like the section
     around it, so it is gone. Boxes and screenshots of every row at rest, hovered, pressed
     and focused matched `main` in three themes.
     Panel headers need nothing more: the list panels use `PanelHeader`, and the station,
     stop and route panels use `StationDetailHeader`. `LineStatusPanel`, the only other
     header, was imported nowhere and is deleted with its `.line-list` and `.line-row` rules.
     Ceilings: `3,768 → 3,763` / `1,296 → 1,290` graph; `3,820 → 3,815` /
     `1,320 → 1,314` authored.
   - **Inline count (H5c, 2026-12-17):** the neutral count after a label inside a button
     or row is one [InlineCount](../../frontend/src/components/InlineCount.tsx): My
     Stations' Surface Connections and More Departures, the stations' Jump To buttons,
     Filter Amenities, the Service Notices slider, and a surface route's branches and
     directions. One `.inline-count` rule set in `badges.css` (19px, 11px digits on an
     11px line) replaces `.saved-station-board-count`, `.station-submenu-count-badge`,
     `.station-search-amenity-chip-count`, `.regional-notices-tab-count` and
     `.surface-route-filter-count`. In a pressed button it takes the button's own ink,
     so the Service Notices slider's count is no longer green. High contrast outlines
     every one, as it did only on that slider. The Jump To buttons' gap is 4px on a
     phone, so no label is cut that fitted before. Ceilings: `3,567 → 3,547` / `1,290 → 1,285`
     graph; `3,618 → 3,598` / `1,314 → 1,309` authored.
   - **Counts left as they are.** None is a neutral count after a label:
     - `.current-service-active-count` is a red gradient pill with a separate zero
       state, and a 25px outlined one in section headers.
     - `.surface-search-stop-count` shares its rules with the stop code plate beside
       it: a bordered 5px-radius plate, not a chip.
     - `.overlap-chooser-header-count` and `.overlap-chooser-filter-count` are the
       overlap badge's red bubble, kept as they are by owner decision.
4. **Themes (2026-12-17, zero visual change):** every shared component above has one
   rule set per theme in place of its copies'. On top of that, 23 dark and high-contrast
   declarations that only repeated the light rule are gone, and the phone status badges'
   Trip Changes rules, which repeated Reduced Speed Zones', are merged with them, as are
   eight pairs of neighbouring rules with the same body. About 150 more repeat a value
   but stay, because another rule could reach the same element in between.

**H5 is done (2026-12-17).** The finish line, confirmed by the owner, was the near-copies of
the count pill, button, card and row, plus the scales. Everything else is converted when its
screen is worked on anyway. Final ceilings, graph / authored: raw colours `3,533 / 3,584`, text sizes
`56 / 75`, paddings `217 / 234`, corner radii `29 / 32`, theme-only rules `1,283 / 1,307`,
`!important` `412`.

**Left, and why:** buttons and counts that are one of a kind (listed above); the maps' and
transit guides' own sizes; and the count pill's inherited line height, which puts its digit up
to 1px higher in station headings than in panel headers. A fixed 20px line and a 28px circle
would fix that, but the owner hasn't seen it.

Convert a screen when it is being worked on anyway; do not rewrite all of them
at once. Compare TTC and GO/UP in light, dark and high contrast, at 360px and
1440px. The visual suite is not in CI, so compare the branch with `main`.

Keep settled owner decisions: red count bubbles, route badge colours, the
section divider spacing and My Commutes' alert boxes.

### H8: Load less

Done 2026-12-18 (H8a PR #84, H8b PR #85). Five panels now import their own
stylesheets: Reliability, Feedback, Accessibility Outages, and My Commutes with
My Stations, which share theirs through `components/saved-panel-styles.ts`.
The first download carries 152 KB less CSS.

Not with cascade layers, as first planned. The CSS has 413 `!important`
declarations, which reverse layer order, and MapLibre's stylesheet and CSS
modules are unlayered, so they would beat every layered rule. Panel stylesheets
stay unlayered and load after all the global CSS. Two guardrail tests make that
safe whichever panel opens first:

- A panel stylesheet styles only elements that its own panels render, judged
  by the import graph. Classes the shell or another panel also draws stay global.
- No global rule after its old place ties one of its rules (same specificity,
  importance and property, on an element the panel renders). The panel file
  would now win that tie.

Rules that fail either test stay in the matching `*-shared.css`, which keeps
the old place in `globals.css` along with the keyframes. `PANEL_STYLESHEETS`
in `scripts/stylesheet-graph.mjs` puts each panel file back in its old place,
so the colour, size and scale checks still read every file. Other panels' CSS
stays global, because the first screen draws it too (alert lists, the station
sheet, notices).

Each figure is the median of five cold loads of a production build over HTTP/2
(like production), run twice. Phone: Pixel 5, 4x CPU, 150 ms and 1.6 Mbit/s.

| | Before | H8a | H8b |
| --- | ---: | ---: | ---: |
| First-load CSS | 951 KB (144 KB gzip) | 927 KB (141 KB) | 799 KB (122 KB) |
| Phone first paint | 6.52 s | 6.48 s | 6.14 s |
| Phone first paint, scripts blocked | 3.78 s | – | 3.51 s |
| Desktop first paint | 108 ms | 108 ms | 108 ms |

Phone noise was about ±30 ms. Desktop ranged 68–132 ms in every build, so it
did not change. The panels' CSS (25 KB gzip in all) preloads with their scripts
once the map is ready, adding about 12 ms of main-thread work.

Nothing looks different. Computed styles of every element matched the old
build in TTC and GO/UP, light, dark and high contrast, at 360px and 1440px: each
Reliability tab, and My Commutes and My Stations opened directly, in the other
order and after the preload. At 400 kbit/s no frame was drawn unstyled. With the
service worker, the panels opened styled offline and in a page left open across
a deploy, so the worker needed no change.

## Source-text tests

Many fast tests read source files and match them with regular expressions:

| Matched text | Assertions | Files |
| --- | ---: | ---: |
| The shell and its modules | 500 | 48 |
| Stylesheets | 1,959 | 60 |

They fail on harmless refactors and can pass while behaviour is broken. Keep the
ones that guard architecture: import order, ceilings, nothing animating at rest,
asset IDs and security. Replace the rest with behaviour or computed-style checks
as H2–H8 reach them, not in a separate pass.

## Geographic map

### H7

[GeographicNetworkMap](../../frontend/src/components/GeographicNetworkMap.tsx) is
4,522 lines with 52 effects and 67 refs. `attachMapListeners` alone is about 450.
Separate listener wiring, surface layers and selection sync. Read
[map renderer parity](../map-renderer-parity.md) first, and measure frame cost
before and after.

- **H7a, listener wiring (2026-12-17):** `attachGeographicMapListeners`
  ([geographic-map-listeners.ts](../../frontend/src/components/geographic-map-listeners.ts))
  wires the pointer, press and camera events once per map through a host of
  reads and intents (hover an alert or badge, a press, the camera moved), and
  owns the station hover and alert hover fades. What a press lands on is pure
  in [geographic-map-press.ts](../../frontend/src/components/geographic-map-press.ts):
  `resolveGeographicMapPress` (badge, station, vehicle, stop, surface line or
  the empty map, front to back), `impactTargetPress` (one alert or the
  chooser) and the hit tests, unit-tested over a fake MapLibre map
  (`tests/helpers/fake-maplibre-map.mjs`). Source checks read the Map View's
  modules through `readGeographicMapSource()` (`tests/helpers/map-source.mjs`).
  `GeographicNetworkMap.tsx` went from 4,523 lines to 4,018.
  - Measured with a temporary probe on the production build, in real Chrome
    on the GPU (1680 × 905; phone 412 × 915 at 4× CPU), TTC and GO/UP: a
    wheel burst, a drag, a 240-move hover sweep, 12 presses and 12 phone taps,
    two runs before and three after. Script time, frame p95 and long frames
    stayed within run-to-run noise (TTC hover sweep 278–379 ms of script
    before, 384–388 after; GO/UP 511–536 and 506–564), with no tile-memory
    warnings.
- **H7b, surface layers (2026-12-17):** `useGeographicSurfaceLayers`
  ([useGeographicSurfaceLayers.ts](../../frontend/src/components/useGeographicSurfaceLayers.ts))
  loads the streetcar, TTC bus, night and GO bus catalogs and stop files as
  a switch, the zoom or a selection needs them, reinstalls their layers after
  each style change (`styleRevision`) and loads the station floor plans. It
  takes a host of map reads and two intents (redraw the selection, close the
  streetcar routes' card), not setters. The layer syncs themselves are pure:
  `syncTtcBusLayers` and `syncGoBusLayers` in
  [geographic-surface-layer-sync.ts](../../frontend/src/components/geographic-surface-layer-sync.ts).
  The three live vehicle feeds share one reader, `pollVehiclePositions`
  ([geographic-vehicle-polling.ts](../../frontend/src/components/geographic-vehicle-polling.ts)):
  it reads at the server's cadence while the page is visible, follows the
  view for the bus feeds, and drops overtaken reads. `useVehiclePositions`
  adds the 5 s age tick. `useStreetcarVehicles`, `useBusVehicles` and
  `useGoBusVehicles`
  ([useGeographicSurfaceVehicles.ts](../../frontend/src/components/useGeographicSurfaceVehicles.ts))
  draw each feed and build its card. A card closes through
  `vehicleCardOutlives`. Each hook is called where its effects used to sit,
  so the map's effect order is unchanged. Unit tests run over the fake map,
  which now keeps sources, style layers and the view's bounds.
  `GeographicNetworkMap.tsx` went from 4,018 lines to 3,400, and from 72
  effects to 51.
  - Contract left for H7c: `syncSurfaceSelection` stays in the map. It reads
    `busesShownRef`, `goBusesShownRef` and `streetcarRoutesShownRef`, the
    cached catalogs and stop files (`cached*()`), and the hook's files
    (`nightStops` and the rest) in its redraw deps. The layer syncs call it
    through `syncSurfaceSelectionRef` when they take a layer off.
  - Measured as for H7a, two runs before and two after, plus a pass with
    Bus Routes, GO Buses and live vehicles on. It was zoomed in past the
    vehicle and stop zooms (TTC 15.8, GO/UP 13.4), with each feed serving
    120 to 240 moving vehicles every 5 s, over 16 s of polls, a drag, a
    hover sweep and presses. Script time, frame p95 and long frames stayed
    within run-to-run noise. TTC hover sweep: 358–376 ms of script before,
    329–364 after. GO/UP: 509–514 and 469–475. Surface pass idle polls: TTC
    192 and 107 ms before, 206 and 207 after; GO/UP 19 and 19 before, 18
    and 13 after. There were no tile-memory warnings.
- **H7c, selection sync (2026-12-17):** the map's effects still decide when a
  selection is new; what they call now lives in four modules.
  - `createGeographicSelectionAttention`
    ([geographic-selection-attention-loops.ts](../../frontend/src/components/geographic-selection-attention-loops.ts))
    owns both attention clocks (the selected alert, and the selected surface
    route or stop), their frame loops and the wait for the camera. The map
    calls `select`, `deselect`, `refresh` and `reset`, and `landed` when the
    camera stops. It also tells the alert's card when its glow starts.
  - `useGeographicSelectionAttention` and `useGeographicSelectionFlight`
    ([useGeographicSelection.ts](../../frontend/src/components/useGeographicSelection.ts))
    tie them, and the one deferred flight, to the map's lifetime.
  - `syncSurfaceSelectionLayers`
    ([geographic-surface-selection-sync.ts](../../frontend/src/components/geographic-surface-selection-sync.ts))
    draws the surface selection from the loaded files and the switches. The
    map's `syncSurfaceSelection` only gathers those, so the H7b contract
    (`redrawSurfaceSelection`) is unchanged.
  - [geographic-selection-framing.ts](../../frontend/src/components/geographic-selection-framing.ts)
    holds the frames and paddings, moved as they were.

  The effects stayed where they were, in the same order.
  `GeographicNetworkMap.tsx` went from 3,400 lines to 2,691, from 51 effects
  to 47 and from 60 refs to 46.
  - One fix came with it: unmounting the map now stops the alert's frame loop
    as well as the surface one. Before, switching to the System Map with an
    alert open left a loop asking for a frame on every display refresh.
    `animation-budget.spec.ts` covers it, and fails on the H7b build.
  - Measured on the production build in real Chrome (1680 × 905), TTC and
    GO/UP: an alert's View, 10 s of its breathe, a hop to a second alert and
    back, closing it, a station, a stop and a route, with the H7b and H7c
    builds interleaved. At 165 Hz frame p95 was 6.1–6.2 ms for both, with no
    tile-memory warnings. Script time stayed within run-to-run noise, for
    example the 10 s breathe: TTC 1,541–1,687 ms before and 1,620–1,728
    after; GO/UP 1,447–1,681 and 1,492–1,742. Only the breathe asked for
    frames, and nothing did once the selection closed.

## Checks and releases

### H1: Nightly browser sweep

Done 2026-12-17 (verified green on `main` in sweep run `50124412251`).

- Confirmed `sidebar-list-scroll.spec.ts:152` (phone Notifications step, failing
  on runs 49709589768, 49873751498 and 50080050611) was matching the
  out-of-flow `.sr-only` label from #52. Updated all container scroll checks in
  `sidebar-list-scroll.spec.ts` to skip screen-reader-only elements (`.sr-only`
  and clip-hidden labels) and verify the lowest rendered visible element.
- Fixed the other failure from run 50080050611 (`desktop-profiles-and-collapse.spec.ts:107`):
  observing the 160 ms `width` transition via `transitionrun` instead of racing
  `getAnimations()` across Playwright IPC.
- Fixed the flaky tests from runs 49709589768, 49873751498 and 50080050611:
  - `network-fade.spec.ts`: observed the glider's `transform` transition via
    `transitionrun`, measured click-to-fade latency from the in-page click
    timestamp rather than pre-IPC `click()`, and tagged the two 4× CPU-throttled
    frame-budget tests `@frame-timing`.
  - `dashboard.spec.ts`: awaited `waitForNetworkTransition(page, "regional")`
    before selecting the regional delay (`regional segment selections flash
    quickly then breathe`), and in `regional corridor hover encloses the entire
    referenced impact` targeted the topmost Lakeshore West corridor delay after
    the focus-reveal pan settles.
  - `map-chooser-keepouts.ts` (`useMapOverlapChooser.ts`, `GeographicNetworkMap.tsx`):
    used `restingSidebarRight` for `.desktop-sidebar-container` so an expanding
    overlay sidebar at 1024 px no longer places the alert chooser against a
    mid-slide edge (`overlapping-count-badges.spec.ts:509`).

### H9: Release gate

Done 2026-12-17.

[prod-release-risks.sh](../../scripts/prod-release-risks.sh) previously held a
release for approval only when it touched the backend `push` package, so plan 20
changed what push sends (in `regional`, `alert`, `commute` and `ingestion`)
without triggering it and production had to be paused by hand.

Decision: watch all four packages (`regional`, `alert`, `commute`, `ingestion`)
fail-closed, plus the saved-commute notification-rule helpers in `account`
(`SavedCommuteAlertRules`, `SavedCommuteNotificationSchedule`,
`SavedCommuteRoutes`, `SavedCommuteTripTimes`), and exclude only self-contained
non-notification sub-areas using the same package-plus-exclude pattern already
used for `account`:

- `alert`: exclude Alert History UI/API presentation (`AlertHistoryController`,
  `AlertHistoryResponses`, `AlertHistoryService`, `RawAlertPage`,
  `RegionalAlertHistoryCopies`, `TtcPlannedAdvisoryHistory`) while keeping
  `AlertHistoryRepository` (called by `PushNotificationDispatchService`) and
  `AlertCategoryLabels` (called by `PushNotificationFormatter`) watched.
- `regional`: exclude station arrivals (`RegionalArrivalController/Feed/Record/Responses/Service`,
  `RegionalScheduledArrivalProvider`), live train/bus markers
  (`RegionalTrainMarker*`, `MetrolinxVehiclePositionClient`,
  `MetrolinxGoVehiclePositionSnapshots`, `GoTrainCoachCountFeed`), accessibility
  outages (`RegionalAccessibilityOutage*`), GO surface notices
  (`RegionalSurfaceServiceNotice*`, `RegionalCommuteLineNotices`), and read-only
  HTTP/dashboard facades (`RegionalDashboardService`,
  `RegionalTripChangeController`). Keep `RegionalArrivalProperties` (used by
  `RegionalGtfsScheduleRefreshJob`) and `MetrolinxArrivalClient` (used by
  `MetrolinxTripUpdateSnapshots`) watched.
- `commute` and `ingestion`: watch in full (all files feed commute matching or
  TTC alert ingestion).

Watching the packages with narrow exclusions avoids silent bypasses when new
alert or presence files are added (as happened in plan 20 with
`RegionalSourcePresence`, `RegionalReadingEvidence` and `RegionalSpans`) without
gating unrelated arrival, vehicle-marker, accessibility, surface-notice or
history-UI edits. [prod-release-risks.test.sh](../../scripts/tests/prod-release-risks.test.sh)
verifies fail-closed behavior on new files, exclusion coverage, real-path
existence, and that `push/` never imports an excluded class.

## Not proposed

Eleven backend files are over 800 lines, led by `ReliabilityRangeService`
(1,808), `AlertDashboardService` (1,577) and `MetrolinxAlertNormalizer` (1,501).
Only their size was checked. Do not split them without evidence of duplicated
rules or mixed responsibilities.

## How this was measured

- CSS rules, values and theme rules: PostCSS over `frontend/src/styles`,
  excluding keyframes. "Theme-only" means a `.dark` or `.high-contrast` selector
  whose declarations are all paint properties or variables.
- Unused classes: names with no literal match in `src`, less those whose prefix
  is built dynamically. A candidate list, not proof.
- Test assertions: `assert.match` and `doesNotMatch` whose first argument is a
  variable holding source text. Approximate.
- CSS and TSX totals by date: files on `main` at the end of that day.
