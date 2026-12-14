# GO/UP model readings

Optional model readings of Metrolinx rail notices: when they are taken, how they
are checked, and what they never change. The rules they classify by:
[GO/UP notices](go-up-notices.md).

Code: `RegionalAlertExtractionService`, `RegionalAlertExtractionPolicy`, `RegionalReadingEvidence`, `RegionalRailImpact`, `GeminiAlertExtractionClient`
Tests: `RegionalAlertExtractionServiceTest`, `RegionalAlertExtractionPolicyTest`, `RegionalReadingEvidenceTest`, `RegionalRailImpactTest`, `GeminiAlertExtractionClientTest`, `NoticeReadingReplayTest`
Inspect: `/api/health/regional-ingestion` (`modelReadings`, `overruledReadings`), `regional_alert_extractions.last_error` (`evidence:` rejections), `scripts/eval-notice-readings.sh`, `scripts/audit-metrolinx-extractions.sh`

## When a reading is used

- Readings (primary when enabled) classify rail notices; the deterministic classifier is the fallback and checks readings against what a notice states outright. A new notice is read in the poll that first sees it, within a request and time budget, so its first stored version and any push use the reading.
- Unavailable, rate-limited, over-budget, invalid, or below-high-confidence readings keep the deterministic result. Pending text is read later only while the notice is listed and its window open; a later reading updates the event like a source update. Shadow mode only records differences.

## Evidence

- Every section and listed station a reading gives quotes the notice, and a fresh reading is rejected unless each quote is in the notice and names its stations (a tagged station's quote may name none), running-section words say trains run (no buses), and closed-section words say no service, buses replace trains, or trains cannot serve it.
- For a closure stating where trains run, the reading gives the running sections and the closed sections are computed as the rest of the line: readings closed the rest unreliably.
- A closure or delay a reading adds, and a whole line it closes, must be in the notice's words about trains; confidence and a station tag are no evidence. Otherwise the classifier's effect or place stands, plus an advisory if it draws nothing, and health lists the reading (`effect-unstated`, `whole-line-unstated`).

## Limits

- A reading never changes dates, timing, delay minutes, rider text, lines, or provenance; never overrides structured cancellations or explicit resolutions; never moves sections read cleanly from a running section; never turns a closure into a service adjustment, or one train into a whole line or a closure; never resolves an incident; never reclassifies a timetable announcement or station facility notice. Without a place it keeps the classifier's.
- Classified events record the model in `fieldSources.modelReading`. High-confidence readings a rule sets aside are listed with both answers.
