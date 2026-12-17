# Reliability

What reliability counts, how ranges are read, and what pages may claim.

Code: `ReliabilityIntervalCalculator`, `ReliabilityEpisodeSource`, `ReliabilityService`, `ReliabilityRangeService`, `ReliabilityRepository`
Tests: `ReliabilityIntervalCalculatorTest`, `ReliabilityEpisodeSourceTest`, `ReliabilityDerivationIntegrationTest`, `ReliabilityRangeIntegrationTest`, `ReliabilityObservationRollupTest`, `reliability-range.test.mjs`, `reliability-analytics.test.mjs`

## Counting

- Count service-impact intervals only where verified polling (preserved daily observation windows), frozen GTFS-derived daily service spans, and applicable closure windows overlap. Days missing polling or schedule coverage are gaps, never zero disruption. Unique impact time stays distinct from additive incident-hours, and polling coverage from schedule-date coverage; confidence uses the weaker coverage.
- Counted episodes fall into three classes labelled through `AlertCategoryLabels`: Service Stopped (`suspension`, `closure`, and `planned-closure` within its applicable window; GO/UP: stated dates, else while shown), Delays (`delay`, `limited-service`), and Slow Zones (`reduced-speed-zone`, never Service Stopped). Each is flagged planned (`planned-closure`) or unplanned. GO/UP advisories stay excluded and train cancellations separate.
- Station-weighted class shares integrate the instantaneous union of affected stations over each line's stations with scheduled service that date; alerts without listed stations cover the whole line, and interchanges count on each of their lines. Unweighted Time With Any Alert stays as a secondary continuity figure beside Service-Stopped Hours.

## Ranges and history

- Ranges use inclusive Toronto service dates. A range starting before the network's first analyzable date is clipped and says so. The current service day, and yesterday before the nightly derive, is computed on request and labelled Today So Far. Every series bucket carries its own coverage and has no values when none of its days is analyzable.
- Completed dates read only preserved schedule days, final observation roll-ups, and derived read-model tables, never live GTFS tables, raw polling runs, or full-range request-time calculation. Cleanup keeps successful alert polling runs until every Toronto date their 10-minute observation window touches has a final roll-up row.
- An episode spanning days counts once in a range; minutes are sums of daily rows. GO/UP cancellation trends carry their own tracking coverage, with null untracked buckets, outside reliability minutes.
- Derived history is versioned by `methodology_version`: a rule change rebuilds the new version beside the current one from preserved inputs and switches reads atomically, so responses never mix versions.

## Public claims

- Analytics pages show a range's numbers only under that range's dates and say when offline numbers were loaded. Demo numbers appear only on request, labelled Demo Data, never as a fallback. Comparisons name the previous period's coverage.
- Claim active analytics or telemetry only with configured credentials and observed data, and implemented geometry, caching, or capabilities only with code and passing verification.
