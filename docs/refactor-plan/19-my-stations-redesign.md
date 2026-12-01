# W — My Stations redesign

Owner request, 2026-11-30: My Stations feels plain and bulky for a list of
saved stations. Each saved station renders a full station-panel arrivals
board, so the list reads like the station panel repeated. Replace it with
compact **station boards**: one card per station, one row per direction, and a
**fixed grid** of arrival tiles.

Mockups: the "My Stations Redesign Options" canvas
(<https://claude.ai/artifact/4XC5iaZeRi3RhhyQLj6bQ7>, owner's account; it
opens with the Artifact tool). Board A, the picker, both edge-case boards and
Themes show the chosen design. B, C and D are rejected options. The mockups
are a guide: this document wins where they differ.

Read first: [frontend/AGENTS.md](../../frontend/AGENTS.md), the
"Arrivals and estimated train markers" section and the offline-snapshot line of
[domain invariants](../domain-invariants.md), and
[testing](../testing.md) before any Playwright work.

## Status

| Phase | Owns | State |
| --- | --- | --- |
| W1 | Station board card for TTC and GO/UP | Done 2026-11-30 |
| W2 | Loading, unavailable, offline, empty and no-match states | Done 2026-11-30 |
| W3 | Add Station picker rows | Done 2026-11-30 |
| W4 | Tests, docs, close | Done 2026-11-30 (onboarding image not recaptured: owner's call) |

Order: W1 → W2 → W3 → W4. One session can run all four. If you stop partway,
leave the Status table accurate.

## Decisions

Owner, 2026-11-30:

- **Station boards (option A) is the only layout.** There is no Compact toggle
  and no one-line glance rows. The owner found the glance rows scattered.
- **Arrival tiles are a fixed grid.** Every tile is the same size, and no
  state, label or badge may change a tile's size or push it out of line.

Left to Claude by the owner, decided 2026-11-30:

- No map hover-to-locate from the cards. It touches the shared overlay layer
  and map parity on both maps, and phones have no hover. It is a possible
  follow-up, separate from this plan.
- Surface Connections and the per-line star buttons leave the cards. Both stay
  in the station panel, which is one tap away.
- The header count circles and the Total / Clear / Affected pills stay as
  they are, matching My Commutes. The owner did not answer whether to trim them.

Owner follow-up, 2026-12-01 (after the 1.6.0 cards shipped):

- **Alerts sit on their own row under the name**, in My Commutes' alert
  summary: "Station Alerts" and a count, worded chips while closed, and List
  View / Hide List, with a divider below. Icon counters beside the bookmark
  were tried first; the owner found they caused mis-taps (bookmark vs
  alerts) and preferred the commute summary. It is sized down (14 px
  heading) so it doesn't overpower the station name. A clear station shows
  only a green check beside the bookmark.
- **Surface Connections returns to the cards** (this reverses the call
  above): a collapsed section under the rows that shows starred routes and
  opens to board rows with the same tiles. Each row has a star, so on a long
  list (King has 18) the few routes a rider uses stay in view while
  collapsed. A star is one route and direction as signed: starring 320A To
  Steeles no longer stars 320, 320S and 320B (the owner found route-wide
  stars surprising). The station panel stars the same way; older route-wide
  stars still work. Narrow cards show two tiles per surface row so route
  names stay readable. The bay is a third line under each route, the station
  panel's meta line ("TTC Bus · North · Bay 3", 52 px rows; narrow cards
  drop the mode, and the bay never truncates). "Bay not supplied" became
  "Bay Unknown" in both the card and the station panel.
- **Train lines are starred from the card too**, in the same star column as
  surface rows, and **More Departures opens in place** to every direction
  instead of opening the station panel.
- **No source footer.** Every tile's live or scheduled mark carries the
  source; the owner found the grey line under the rows to be noise.
- **Larger header and tiles.** Line badges are 24 px and the name 18 px.
  Tiles are 62 × 30 px on cards 400 px and wider (52 × 28 px below) and end
  at the card's right padding, where the bookmark's box ends. The bookmark
  glyph stops 2px inside that edge, which reads as aligned beside the dim,
  rounded last tile, and its 26 × 30 px box is centred on the glyph. GO/UP platforms sit
  left of the tiles, so no row keeps an empty platform slot. The card's side
  padding is equal (12 px).
- **Rows are two lines, as in the station panel but smaller**: the
  direction ("Northbound") over the destination ("To Vaughan Metropolitan
  Centre"), replacing the compass letter; Terminating follows the
  destination. Surface rows put the route's name over its destination.
  Rows are 38 px (36 px on narrow cards), leaving 8 px between tile rows,
  and tiles sit 8 px apart (6 px on narrow cards): the owner found the
  tighter grid hard to parse.
- **Clock tiles say AM or PM** as a small unit, as countdowns say "min": at
  3:47 AM a bare "5:53" could be read as evening. Countdowns are unchanged.

## Today (measured 2026-11-30, 1440×900 and 360×780, seven saved stations)

The desktop list is 8,056px tall and shows 581px at a time. A TTC
interchange card is 929px, and GO Union is 3,061px (all 8 lines). On phone,
the first station starts at y = 397 with 319px of list visible. The picker
renders 199 rows at 62–74px each, 14,668px in total.

## The card

Code: `SavedStationRow` in `frontend/src/components/MyStationsPanel.tsx`. It has
two near-duplicate branches today (GO/UP from about line 418, TTC from about
line 783). Fold them into one card body that takes per-network rows. Styles
live in `frontend/src/styles/account/my-stations.css`; other stylesheets also
select `my-stations-*` and `saved-station-*` classes (`rg -l` them under
`frontend/src/styles` before renaming anything). Keep the disruption
disclosure on the shared `saved-commute-impact-*` classes it uses today.

### Header

One row: line badges, station name, network label, chevron, status chips,
bookmark.

- **Badges**: 20px `TransitLineBadge`. Show at most 3, then a `+N` pill.
- **Name**: 16px bold. Wraps to a second line on narrow cards and is never
  truncated.
- **Badges, name, network label and chevron form one button** that calls
  `onOpen` (station panel). It replaces the "Open Station" text button.
- **Network label**: quiet outlined text, `TTC` or `GO & UP`, shown only
  when the network filter is All. It tells same-name stations apart. Seven
  names are on both networks: Union, Eglinton, Kipling, Kennedy, Mount Dennis,
  Mount Pleasant and Downsview Park. Eglinton GO and Mount Pleasant GO are not
  even near their TTC namesakes. It replaces the red filled pill shown on every
  card today.
- **Other network**: when `saved.networkId !== activeNetwork`, give the open
  button a `title` and accessible description: "Opens the GO/UP map" or "Opens
  the TTC map". Opening still switches the map network, as
  `handleSearchSelectStation` does today.
- **Status chips**: one chip per disruption kind, in the existing
  `disruptionSummary` order and with the existing labels and kind colours.
  - The chips are the disclosure's summary: activating them opens and closes
    the existing disruption list (`expandedDisruptionStationIds`), with
    `aria-expanded`.
  - A clear station shows a green check and "No Active Disruptions" as text,
    with no chip border.
  - Chips sit right of the name on desktop and wrap under it on narrow cards.
- **Bookmark**: a filled bookmark icon at 32px with a 44px touch target. It
  removes the station, and the inline Undo row is unchanged.
- **Card rim**: the affected-station rim stays. A suspension or closure in
  effect gets the red rim.

### Arrival board (fixed grid)

Rows come from today's helpers: `groupStationArrivals` (3 per direction,
`includeEmptyDirections` when live) and `groupRegionalStationArrivals`, sorted
by `sortArrivalGroupsByPinnedLine`.

- **Row layout**, left to right:
  - **Line spine** (24px): consecutive rows of one line share a 3px spine in
    the line colour. A 16px line badge marks the first row and a node marks
    each later row. A starred line gets a small star beside its badge.
  - **Compass letter** (14px): N, S, E or W. Hidden when the card is narrower
    than 400px, and always in the row's accessible name.
  - **Destination**: takes the remaining width and ends in an ellipsis, with
    the full text in `title` and the accessible name. It is the row's primary
    label, because compass letters repeat (Union's two Northbound rows).
  - **Tiles**: three of them (see below).
  - **Platform** (28px, GO/UP only): the next train's platform. Hidden on
    cards narrower than 400px; each tile's accessible name carries its own
    platform.
- **Tiles are 52 × 26px with a 4px gap, at every width.** All three slots
  always render, and a missing arrival keeps an empty dashed slot. The tile
  column is right-aligned, so tiles line up across every row and every card.
- **Tile label** is today's tile primary text: `formatArrivalTileLabel`
  (detailed countdown on the first tile) for TTC, and
  `regionalArrivalTimeDisplay(...).primary` for GO/UP. A label that would
  overflow 52px shows the clock time instead; TTC's "1 hr 5 min" is one.
  Check "Due", "<1 min", "1–2 min", "59 min" and "12:59" fit.
- **Tile emphasis**: the first tile is emphasised, Due is red, and soon or
  detailed is green, with the same meanings as today's `is-due` and `is-soon`.
- **Every tile carries its own live or scheduled mark** (domain invariants:
  stop departures and station arrivals mark every time shown). Use the compact
  `ArrivalTileSourceIndicator`, or an equivalent mark of about 5px, inset in
  the top-right corner. A mark only per row is not enough.
- **GO/UP delay**: a `+N` badge overlapping the tile's top-left corner,
  absolutely positioned. The tile shows the expected time. The accessible name
  and `title` carry the timetable time: "Scheduled 5:00 PM, expected 5:04 PM".
- **A live direction with no trains** renders one dashed box spanning all
  three slots: "No Trains Reported". Today it shows "—".
- **Terminating**: keep `ArrivalTerminatingBadge` after the destination.
- **Accessible name per tile**: label, clock time, platform when GO/UP, delay
  when late, and live or scheduled.
- **Row cap**: when a station has more than four direction rows, show the four
  soonest after starred lines (starred first), then a "More Departures" button
  that opens the station. GO Union has 16 direction rows.
- **Card footer**: one 11px line, shown only when a row is not live. Use
  `formatArrivalSourceSummary(detail.arrivals, detail.arrivalsSource)` for TTC
  and the regional snapshot's source for GO/UP. Demo fallback keeps "Showing
  local demo station data."

### What leaves the card

- The "Train Arrivals" heading and its source caption (replaced by the marks
  and the footer)
- The "Open Station" text
- The red network pill
- Per-line section headers with 32px badges and star buttons
- The 64–88px tiles with clock, destination, platform and coach-count lines
- `SurfaceConnectionsSection` (`variant="saved-station"`)

## States (W2)

- **Loading**: the header renders from the saved station. The rows are
  skeleton bars at final row height.
- **Unavailable**: chips still render (they come from the dashboard, not the
  arrivals feed). One row reads "Arrival Data Unavailable".
- **No service**: "No Scheduled Service" (GO/UP `no-service`) and "No Arrivals
  Available" (empty) keep today's copy.
- **Offline snapshot** (the `dashboard.snapshot` branch): keep the banner text.
  Rows are 44px name rows with badges and a chevron, and nothing that claims
  current status.
- **Empty**: "No Saved Stations", the helper "Save stations to see their next
  trains and disruptions here.", and an Add Station button.
- **No match**: "No Saved Stations Match" with Clear Filters. Clear Filters now
  also resets the network filter (today it clears only search and line).
- **Signed out, account unavailable**: today's preview and
  `AccountAvailabilityNotice`, with tighter spacing only.

## Add Station picker (W3)

- Rows are 44px list rows with dividers, not separate cards. Disruption icons
  (`StationImpactTypeBadges`, `StationOutageBadge`) sit inline after the name,
  so every row is the same height.
- Line headings are 36px with a 2px underline in the line colour.
- The action is a text button with a bookmark icon, "Save" or "Saved"
  (`aria-pressed`). Both states share one width (about 80px), so rows never
  shift.
- Search results stay split under TTC and GO & UP headings.

## Unchanged

Everything not listed above stays as it is. In particular:

- The toolbar: search and Add, the All / TTC / GO & UP filter, the Line menu,
  and the Total / Clear / Affected pills
- The header count circles
- The attention sort
- The 15s refresh and request sessions
- Per-network `DataProvider`
- `routeImpactSelections`
- `listModeEpoch`
- The disruption list rows and their View Alert / View Outage actions
- The Undo row

## Phases

**W1: card.** Build the card above for both networks. Done when both networks
render through one card body, and every rule in "The card" holds for the
seven-station set (below) at 360, 767, 768 and 1440 px. Then measure tile
bounding boxes across Due, soon, delayed, scheduled, empty-slot and "No Trains
Reported" rows; every tile must measure the same.

**W2: states.** Done when every state in "States" renders with stubbed data at
360 and 1440 px, in dark, light and High Contrast.

**W3: picker.** Done when picker rows measure 44px with and without condition
icons, and Save and Saved buttons measure the same width.

**W4: close.**

- **Tests**: replace the assertions this redesign invalidates with behaviour
  tests. These are the implementation-string checks in
  `frontend/tests/my-stations-ui.test.mjs` and
  `frontend/tests/account-ui-source.test.mjs`, and the My Stations selectors in
  `frontend/tests/smoke/dashboard.spec.ts` ("signed-in riders save, browse,
  remove, undo, and reload My Stations", and the save notice test that opens
  `.saved-station-disruption-disclosure`).
- **New regression tests**:
  - Three tile slots always render.
  - Labels of 60 minutes or more show clock times.
  - Every tile carries a live or scheduled mark.
  - The row cap and More Departures appear above four direction rows.
  - The network label appears only in All.
  - The other-network description appears.
  - Surface Connections is absent from the cards.
  - Clear Filters resets the network.
- **Checks**: run the frontend checks from `frontend/AGENTS.md` once, then the
  affected smoke specs per `docs/testing.md`.
- **Docs**: update the My Stations entry in
  [feature reference](../feature-reference.md) (it says rows reuse station
  summaries; add station boards, the row cap and the removed Surface
  Connections).
- **Onboarding image**: the onboarding carousel has a "My Stations panel"
  image (`tests/onboarding/capture.spec.ts`). Ask the owner before
  recapturing it.

Done when those pass, the docs match, and the Status table says Done.

## Verification recipe

The owner runs the dev servers (`:3000` frontend, `:8080` backend). Ask if one
is down; starting a second `next dev` rewrites tracked files. Drive
`http://localhost:3000`; with `127.0.0.1` the page never hydrates.

1. **Context**: Playwright `newContext({ serviceWorkers: "block" })` (route
   stubs miss reads that the service worker serves).
2. **localStorage**:
   - `linewatch-welcome-seen-v1` and `linewatch-unofficial-notice-ack-v1` set
     to `"true"`
   - `linewatch-seen-release-notes-version` set to the current release
   - `linewatch-theme-v1` set to `light` or `dark`
   - `linewatch-high-contrast-enabled-v1` set to `"true"` for High Contrast
3. **Routes**:
   - `**/api/auth/me` returns `{ authenticated: true, user: { …, demo: false } }`.
   - `**/api/account/commutes` returns `{ commutes: [] }`.
   - `**/api/account/stations` returns the seven-station set as
     `{ stations: [{ networkId, station, savedAt }] }`:
     - TTC: `bloor-yonge`, `union`, `spadina`, `st-george` and `finch-west`,
       using entries from `GET :8080/api/stations`.
     - GO/UP: `union` (all eight `regional-*` line ids) and `oakville`
       (`regional-lw`), shaped like `regionalStationSummaries` entries.
4. **Open the panel**: on desktop, click
   `.desktop-rail-item[data-dest="stations"]`. On a phone, tap the bottom-nav
   Saved button.

Live arrivals come from the real backend. To force due, delayed, empty or
scheduled tiles, route the station detail and
`**/api/regional/stations/*/arrivals` reads to fixtures. Before `test:fast`
or a build, unset `NODE_ENV` and the `LINEWATCH_*` dev variables. Run
Playwright specs in an isolated copy on another port; other sessions share
`.next`, ports and results.
