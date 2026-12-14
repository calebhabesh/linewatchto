package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

/**
 * One Metrolinx text is one event, whatever category each copy is posted under, and one advisory per
 * line. The texts are Metrolinx's published notices.
 */
class MetrolinxSameTextNoticeTest {
    private static final JsonMapper MAPPER = JsonMapper.builder().findAndAddModules().build();
    private static final OffsetDateTime DEC_3 = OffsetDateTime.parse("2026-12-03T11:10:00Z");
    private static final String UP_TITLE = "UP Express - Longer wait time between trains";
    private static final String UP_BODY =
        "You may have a longer than usual wait between UP Express trains until 07:30 due to an equipment issue.";
    private static final List<String> UP_STOPS = List.of("UN", "BL", "MD", "WE", "PA");
    /** The reading the model gives this text: every UP Express train is late. */
    private static final RegionalAlertExtraction LINE_DELAY = new RegionalAlertExtraction(
        "delay", "corridor", List.of(), List.of(), "none", List.of(), null, "high");

    @Test
    void aDelayRepostedAsStationInformationIsOneDelay() {
        var normalizer = normalizer(DEC_3);
        var feed = feed(DEC_3, upDelay(), upStationList());

        var events = normalizer.classify(feed);

        assertThat(events).singleElement().satisfies(event -> {
            assertThat(event.canonicalEventId()).isEqualTo("up-535439");
            assertThat(event.serviceEffect()).isEqualTo("delay");
            assertThat(event.sources()).extracting(RegionalAlertClassification.SourceReference::sourceId)
                .contains("M0000535439", "M0000535440", "535440");
        });
        assertThat(normalizer.consolidate(feed).merges()).containsExactly(new MetrolinxNoticeConsolidator.Merge(
            "up-535439", "up-535440", MetrolinxNoticeConsolidator.MergeReason.SAME_TEXT));
        // On Dec. 3 the reading of each copy put the same delay on the line twice.
        var read = normalizer.settle(feed, events.stream()
            .map(event -> RegionalAlertExtractionPolicy.refine(event, LINE_DELAY, "gemini test")).toList());
        assertThat(normalizer.normalize(feed, read)).singleElement()
            .satisfies(alert -> assertThat(alert.impactKind()).isEqualTo("delay"));
        assertThat(normalizer.possibleDuplicates()).isEmpty();
    }

    @Test
    void theCopiesFoldBeforeTheirGtfsPeriodsArriveAndWhenOneIsUpdated() {
        // Nov. 13: for one poll only the REST records were there, so neither copy had a start time.
        assertThat(normalizer(DEC_3).classify(feed(DEC_3, upDelay().subList(0, 1), upStationList().subList(0, 1))))
            .singleElement().satisfies(event -> assertThat(event.canonicalEventId()).isEqualTo("up-535439"));
        // The station list was then replaced by an update starting three hours after the line notice.
        assertThat(normalizer(DEC_3).classify(feed(DEC_3, upDelay(), notice("535460", "UP",
            "UP Express Station Messages", "UP Station Disruption WEB", UP_STOPS, UP_TITLE, UP_BODY,
            "2026-12-03T14:00:00Z", "2026-12-04T08:00:00Z", "OTHER_EFFECT"))))
            .singleElement().satisfies(event -> assertThat(event.canonicalEventId()).isEqualTo("up-535439"));
    }

    @Test
    void otherWordsTimesStopsOrLinesStaySeparate() {
        var evening = notice("535500", "UP", "Service Disruption", "Train Delay", List.of(), UP_TITLE, UP_BODY,
            "2026-12-04T22:00:00Z", "2026-12-05T02:00:00Z", "SIGNIFICANT_DELAYS");
        var otherWords = notice("535501", "UP", "Service Disruption", "Train Delay", List.of(), UP_TITLE,
            "You may have a longer than usual wait between UP Express trains due to a signal issue.",
            "2026-12-03T10:59:00Z", "2026-12-04T08:00:00Z", "SIGNIFICANT_DELAYS");
        assertThat(normalizer(DEC_3).classify(feed(DEC_3, upDelay(), evening, otherWords))).hasSize(3);

        String closed = "There is no elevator service at this station while we complete repairs to the equipment.";
        var bloor = notice("535502", "UP", "UP Express Station Messages", "UP Station Disruption WEB",
            List.of("BL"), "Elevator out of service", closed, "2026-12-03T10:00:00Z", "2026-12-04T08:00:00Z", "OTHER_EFFECT");
        var weston = notice("535503", "UP", "UP Express Station Messages", "UP Station Disruption WEB",
            List.of("WE"), "Elevator out of service", closed, "2026-12-03T10:00:00Z", "2026-12-04T08:00:00Z", "OTHER_EFFECT");
        assertThat(normalizer(DEC_3).classify(feed(DEC_3, bloor, weston))).hasSize(2);

        String wait = "You may have a longer than usual wait due to an equipment issue.";
        assertThat(normalizer(DEC_3).classify(feed(DEC_3,
            notice("535504", "LW", "Service Disruption", "Train Delay", List.of(), "Longer wait", wait,
                "2026-12-03T10:00:00Z", "2026-12-04T08:00:00Z", "SIGNIFICANT_DELAYS"),
            notice("535505", "LE", "Service Disruption", "Train Delay", List.of(), "Longer wait", wait,
                "2026-12-03T10:00:00Z", "2026-12-04T08:00:00Z", "SIGNIFICANT_DELAYS")))).hasSize(2);
    }

    @Test
    void theMostSevereCopyLeadsSoAFoldNeverHidesAPossibleImpact() {
        // One wording is one effect, whichever category each copy is filed under; the earlier copy leads.
        var information = notice("535430", "UP", "Service Disruption", "Service Updates", List.of(), UP_TITLE, UP_BODY,
            "2026-12-03T10:50:00Z", "2026-12-04T08:00:00Z", "OTHER_EFFECT");
        assertThat(normalizer(DEC_3).classify(feed(DEC_3, information, upDelay()))).singleElement()
            .satisfies(event -> {
                assertThat(event.serviceEffect()).isEqualTo("delay");
                assertThat(event.canonicalEventId()).isEqualTo("up-535430");
            });

        // Words that state no effect are at most a possible impact, which the copy filed as a delay shows.
        String words = "Repair personnel continue to work on the signal issue near Acton GO.";
        assertThat(normalizer(DEC_3).classify(feed(DEC_3,
            notice("535430", "GT", "Service Disruption", "Service Updates", List.of(), "Signal issue", words,
                "2026-12-03T10:50:00Z", "2026-12-04T08:00:00Z", "OTHER_EFFECT"),
            notice("535439", "GT", "Service Disruption", "Train Delay", List.of(), "Signal issue", words,
                "2026-12-03T10:55:00Z", "2026-12-04T08:00:00Z", "SIGNIFICANT_DELAYS")))).singleElement()
            .satisfies(event -> {
                assertThat(RegionalAlertExtractionPolicy.unconfirmed(event)).isTrue();
                assertThat(event.canonicalEventId()).isEqualTo("go-535439");
            });
    }

    @Test
    void eventsThatOnlyReadingsMadeAlikeFoldAfterTheReadings() {
        // A restatement with a sentence added: the rules read a delay in one copy only.
        var first = event("go-535600", "delay", "corridor", "Trains may be delayed due to a signal issue.");
        var later = event("go-535601", "service-adjustment", "unknown",
            "Trains may be delayed due to a signal issue. Please listen for announcements.");
        var feed = feed(DEC_3);
        var normalizer = normalizer(DEC_3);
        assertThat(normalizer.settle(feed, List.of(first, later))).hasSize(2);

        var read = RegionalAlertExtractionPolicy.refine(later, LINE_DELAY, "gemini test");
        assertThat(read.serviceEffect()).isEqualTo("delay");
        assertThat(normalizer.settle(feed, List.of(first, read))).singleElement().satisfies(event -> {
            assertThat(event.canonicalEventId()).isEqualTo("go-535600");
            assertThat(event.sources()).extracting(RegionalAlertClassification.SourceReference::sourceId)
                .containsExactly("535600", "535601");
        });
    }

    @Test
    void duplicatesAreReviewedAsTheReadingsLeaveThem() {
        var delay = event("go-535610", "delay", "corridor", "Trains may be delayed due to a signal issue at Guildwood.");
        var other = event("go-535611", "service-adjustment", "unknown", "Expect longer trips this morning near Scarborough.");
        var normalizer = normalizer(DEC_3);
        normalizer.settle(feed(DEC_3), List.of(delay, other));
        assertThat(normalizer.possibleDuplicates()).isEmpty();

        // Read as a second delay on the line, in its own words: too different to fold, so it is reported.
        normalizer.settle(feed(DEC_3), List.of(delay, RegionalAlertExtractionPolicy.refine(other, LINE_DELAY, "gemini test")));
        assertThat(normalizer.possibleDuplicates()).singleElement().satisfies(pair -> {
            assertThat(pair.firstEventId()).isEqualTo("go-535610");
            assertThat(pair.secondEventId()).isEqualTo("go-535611");
            assertThat(pair.serviceEffect()).isEqualTo("delay");
        });
    }

    /** A delay with no one window: an undated part ("Timing not verified") and a part for each date. */
    private static final String TRACK_WORK_BODY = "Trains may be delayed up to 10 minutes while crews repair the track. "
        + "Crews will also be on the line overnight on Dec. 31, 2026 and again on Jan. 1, 2027.";

    @Test
    void aNoticeNamingSeveralDatesIsOneAdvisoryPerLine() {
        var trackWork = notice("535480", "LE", "Service Disruption", "Train Delay", List.of(),
            "Lakeshore East - Track repairs", TRACK_WORK_BODY,
            "2026-12-03T13:45:00Z", "2026-12-04T15:29:56Z", "SIGNIFICANT_DELAYS");

        var advisory = assertThat(advisories(DEC_3, trackWork)).singleElement().actual();
        assertThat(advisory.id()).isEqualTo("regional-go-535480-le-advisory");
        assertThat(advisory.impactKind()).isEqualTo("advisory");
        assertThat(advisory.affectedSegmentIds()).isEmpty();
        // Part of it is undated, so its dates are not claimed for the whole notice.
        assertThat(advisory.activePeriodStart()).isNull();
        assertThat(advisory.description()).startsWith("Timing not verified. Scope and effect uncertain. Trains may be delayed")
            .containsOnlyOnce("Trains may be delayed up to 10 minutes");
        // The same alert once a date has passed.
        assertThat(advisories(OffsetDateTime.parse("2027-01-01T15:00:00Z"), trackWork)).singleElement()
            .satisfies(alert -> assertThat(alert.id()).isEqualTo(advisory.id()));
    }

    @Test
    void theOneAdvisorySpansItsRemainingDatesAndLeavesTheClosureAlone() {
        var dates = List.of(
            impact("window-0", "no-service", "corridor", "2026-12-05", "2026-12-07", null),
            impact("unresolved-1", "no-service", "unknown", "2026-12-12", "2026-12-13", "Scope and effect uncertain"),
            impact("unresolved-2", "no-service", "unknown", "2026-12-19", "2026-12-20", "Scope and effect uncertain"));
        var closure = event("go-535620", "no-service", "corridor", "No service on Dec. 5-6, and on Dec. 12 and 19.", dates);

        var alerts = normalizer(DEC_3).normalize(feed(DEC_3), List.of(closure));
        assertThat(alerts).extracting(RegionalNormalizedAlert::id, RegionalNormalizedAlert::impactKind)
            .containsExactlyInAnyOrder(tuple("regional-go-535620-le", "planned-closure"),
                tuple("regional-go-535620-le-advisory", "advisory"));
        assertThat(alerts).filteredOn(alert -> alert.impactKind().equals("advisory")).singleElement().satisfies(alert -> {
            assertThat(alert.activePeriodStart()).isEqualTo(day("2026-12-12"));
            assertThat(alert.activePeriodEnd()).isEqualTo(day("2026-12-20"));
        });

        // After Dec. 12 the same advisory starts at the next date; after the last one it is gone.
        OffsetDateTime later = day("2026-12-15");
        assertThat(normalizer(later).normalize(feed(later), List.of(closure))).singleElement().satisfies(alert -> {
            assertThat(alert.id()).isEqualTo("regional-go-535620-le-advisory");
            assertThat(alert.activePeriodStart()).isEqualTo(day("2026-12-19"));
        });
        OffsetDateTime after = day("2026-12-21");
        assertThat(normalizer(after).normalize(feed(after), List.of(closure))).isEmpty();
    }

    private static RegionalAlertClassification.Impact impact(
        String id, String effect, String scope, String from, String until, String uncertainty
    ) {
        return new RegionalAlertClassification.Impact(id, effect, scope, List.of(), day(from), day(until),
            "text-date-range", "date in the text", uncertainty);
    }

    private static OffsetDateTime day(String date) {
        return OffsetDateTime.parse(date + "T00:00:00-05:00");
    }

    private static List<RegionalNormalizedAlert> advisories(OffsetDateTime at, List<MetrolinxFetchedRecord> notice) {
        var normalizer = normalizer(at);
        var feed = feed(at, notice);
        return normalizer.normalize(feed, normalizer.settle(feed, normalizer.classify(feed)));
    }

    private static List<MetrolinxFetchedRecord> upDelay() {
        return notice("535439", "UP", "Service Disruption", "Train Delay", List.of(), UP_TITLE, UP_BODY,
            "2026-12-03T10:59:00Z", "2026-12-04T06:03:34Z", "SIGNIFICANT_DELAYS");
    }

    private static List<MetrolinxFetchedRecord> upStationList() {
        return notice("535440", "UP", "UP Express Station Messages", "UP Station Disruption WEB", UP_STOPS, UP_TITLE, UP_BODY,
            "2026-12-03T11:00:00Z", "2026-12-04T06:03:34Z", "OTHER_EFFECT");
    }

    private static final OffsetDateTime START = OffsetDateTime.parse("2026-12-03T10:00:00Z");
    private static final OffsetDateTime END = OffsetDateTime.parse("2026-12-04T08:00:00Z");

    private static RegionalAlertClassification event(String id, String effect, String scope, String body) {
        return event(id, effect, scope, body, List.of(new RegionalAlertClassification.Impact("window-0", effect, scope,
            List.of(), START, END, "source-active-period", "explicit service window", null)));
    }

    private static RegionalAlertClassification event(
        String id, String effect, String scope, String body, List<RegionalAlertClassification.Impact> impacts
    ) {
        return new RegionalAlertClassification(id,
            List.of(new RegionalAlertClassification.SourceReference(MetrolinxSourceSystem.GO_GTFS_ALERTS, id.substring(3))),
            List.of("regional-le"), List.of(), "current", effect, null, scope, "Signal issue", null, null,
            "Lakeshore East line delays", body, START, END, "source-active-period", START, END, START,
            List.of(), "corridor".equals(scope) ? List.of("union", "durham-college-oshawa") : List.of(), Map.of(), Map.of(), "{}", impacts);
    }

    private static MetrolinxAlertNormalizer normalizer(OffsetDateTime at) {
        return new MetrolinxAlertNormalizer(MAPPER, Clock.fixed(Instant.from(at), ZoneOffset.UTC));
    }

    @SafeVarargs
    private static MetrolinxFeed feed(OffsetDateTime at, List<MetrolinxFetchedRecord>... notices) {
        List<MetrolinxFetchedRecord> records = new ArrayList<>();
        for (var notice : notices) records.addAll(notice);
        return new MetrolinxFeed(at, records, Map.of());
    }

    /** One notice as Metrolinx publishes it: the REST record, then its GTFS-RT alert. */
    private static List<MetrolinxFetchedRecord> notice(
        String number, String line, String category, String subcategory, List<String> stops,
        String title, String body, String start, String end, String effect
    ) {
        Map<String, Object> rest = new LinkedHashMap<>();
        rest.put("Code", "M0000" + number);
        rest.put("Lines", List.of(Map.of("Code", line)));
        rest.put("Stops", stops.stream().map(stop -> Map.of("Code", stop)).toList());
        rest.put("Trips", List.of());
        rest.put("Category", category);
        rest.put("SubCategory", subcategory);
        rest.put("SubjectEnglish", title);
        rest.put("BodyEnglish", body);
        rest.put("PostedDateTime", "2026-12-03 06:03:34");
        Map<String, Object> period = new LinkedHashMap<>();
        period.put("start", Instant.parse(start).getEpochSecond());
        if (end != null) period.put("end", Instant.parse(end).getEpochSecond());
        List<Map<String, Object>> informed = stops.isEmpty()
            ? List.of(Map.of("route_id", line, "stop_id", ""))
            : stops.stream().map(stop -> Map.<String, Object>of("route_id", "UP".equals(line) ? "" : line, "stop_id", stop)).toList();
        Map<String, Object> gtfs = Map.of("id", number, "is_deleted", false, "alert", Map.of(
            "effect", effect, "cause", "UNKNOWN_CAUSE", "active_period", List.of(period), "informed_entity", informed,
            "header_text", translation(title), "description_text", translation(body)));
        return List.of(
            new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000" + number, MAPPER.writeValueAsString(rest)),
            new MetrolinxFetchedRecord("UP".equals(line) ? MetrolinxSourceSystem.UP_GTFS_ALERTS
                : MetrolinxSourceSystem.GO_GTFS_ALERTS, number, MAPPER.writeValueAsString(gtfs)));
    }

    private static Map<String, Object> translation(String text) {
        return Map.of("translation", List.of(Map.of("text", text, "language", "en")));
    }
}
