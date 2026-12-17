# GO/UP model readings

Optional model readings of Metrolinx rail notices: when taken, how checked, what
they never change. Rules: [GO/UP notices](go-up-notices.md).

Code: `RegionalAlertExtractionService`, `RegionalAlertExtractionPolicy`, `RegionalReadingEvidence`, `RegionalRailImpact`, `GeminiAlertExtractionClient`
Tests: `RegionalEffectAuthorityTest`, `RegionalAlertExtractionServiceTest`, `RegionalAlertExtractionPolicyTest`, `RegionalReadingEvidenceTest`, `RegionalRailImpactTest`, `GeminiAlertExtractionClientTest`, `NoticeReadingReplayTest`
Inspect: `/api/health/regional-ingestion` (`modelReadings`, `overruledReadings`), `regional_alert_extractions.last_error` (`evidence:` rejections), `scripts/eval-notice-readings.sh`, `scripts/audit-metrolinx-extractions.sh`

## When a reading is used

- Readings (primary when enabled) place rail notices, checked against what a notice states. A new notice is read in the poll that first sees it, within a request and time budget, so its first stored version and any push use the reading.
- Unavailable, invalid, or below-high-confidence readings keep the deterministic result. Pending text is read later only while the notice is listed and its window open; a later reading updates the event like a source update. Shadow mode only records differences.

## Evidence

- Each section and listed station a reading gives quotes the notice; a fresh reading is rejected unless each quote is in it and names its stations (a tagged station's may not), running words say trains run (no buses), and closed words say trains do not.
- For a closure stating where trains run, the reading gives the running sections and the closed sections are computed as the rest of the line.
- A reading may settle an effect only where the words leave it open, close a whole line only where a sentence does, and narrow a place only where the words bound it (running sections, "between X and Y", passed stations); confidence and a station tag are no evidence. Otherwise the classifier's effect or place stands, plus an advisory if it draws nothing, and health lists the reading (`effect-unstated`, `whole-line-unstated`, `place-unbounded`).

## Limits

- A reading never changes dates, timing, delay minutes, rider text, lines, or provenance; never overrides structured cancellations or explicit resolutions; never moves sections read cleanly from a running section or the stations trains pass; never lowers or dismisses an effect, or makes one train a whole line or a closure; never resolves an incident; never reclassifies a timetable announcement or station facility notice. Without a place it keeps the classifier's.
- Classified events record the model in `fieldSources.modelReading`. High-confidence readings a rule sets aside are listed with both answers.
