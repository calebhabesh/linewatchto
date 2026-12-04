package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Notices Metrolinx posts for riders of other lines, rebuilt from the Nov. 28-29, 2026 published text.
 * The Lakeshore East and Stouffville weekend closure was tagged with Barrie, Kitchener and Lakeshore
 * West only, and drawn as an end-to-end closure of those three running lines.
 */
class MetrolinxCrossLineNoticeTest {
    private static final Clock SATURDAY_AFTERNOON = Clock.fixed(Instant.parse("2026-11-28T19:37:00Z"), ZoneOffset.UTC);
    private static final List<String> RUNNING_LINES = List.of("regional-br", "regional-ki", "regional-lw");

    private static final String LAKESHORE_EAST_BODY = "There will be no GO train service on Lakeshore East. GO buses "
        + "will replace train service. There will be no GO Transit service at Rouge Hill, Guildwood, Eglinton, "
        + "Scarborough or Danforth GO. There will also be some late-evening service adjustments on Friday, Nov. 27. "
        + "If you are taking the TTC, please note there are scheduled service adjustments on Line 2 between Kennedy "
        + "Station and Victoria Park Station. Learn more on their website. Learn more about this and upcoming "
        + "construction on Lakeshore East.";
    private static final String STOUFFVILLE_BODY = "There will be no GO train service on the Stouffville line. GO "
        + "buses will serve Old Elm GO making all stops to Unionville GO, then running direct to Union Station Bus "
        + "Terminal. There will be no GO Transit service at Milliken, Agincourt, and Kennedy GO. If you are taking "
        + "the TTC, please note there are scheduled service adjustments on Line 2 between Kennedy Station and Victoria "
        + "Park Station. Learn more on their website. There will also be service adjustments on Monday, Nov. 30 and "
        + "Tuesday, Dec. 1. Learn more about this and upcoming construction on the Stouffville line.";
    private static final String STOUFFVILLE_WEEKDAY_BODY = "On Monday, Nov. 30 until 12:00 on Dec. 1, GO trains will "
        + "run between Old Elm/Mount Joy GO to Unionville GO. GO buses will depart Unionville GO running direct to Hwy "
        + "407 Bus Terminal to connect to TTC Line 1 to Union Station. There will be no GO Transit service at Milliken, "
        + "Agincourt and Kennedy GO. Please be advised, on Tuesday, Dec. 1, after 12:00, service will be adjusted on "
        + "GO trains departing Union Station. Learn more about this and upcoming construction on the Stouffville line.";
    private static final String CROSS_POST_TITLE = "Nov. 28-29: Lakeshore East and Stouffville line service adjustments";
    private static final String CROSS_POST_BODY = "This weekend, service is adjusted on Lakeshore East and Stouffville "
        + "line due to planned construction.There will be no GO train service on Lakeshore East or the Stouffville "
        + "line due to planned construction.GO buses replace trains at select stations and some stations will have no "
        + "GO Transit service.Learn more about these and upcoming service adjustments on Lakeshore East.Learn more "
        + "about these and upcoming service adjustments on the Stouffville line.";
    private static final String WEEKDAY_CROSS_POST_TITLE = "Nov. 30-Dec. 1: Stouffville line service adjustments";
    private static final String WEEKDAY_CROSS_POST_BODY = "If you are looking to connect to the Stouffville line today, "
        + "there is no GO train service between Union Station and Unionville GO.Please connect to northbound TTC Line 1 "
        + "to Hwy 407 Bus Terminal for GO buses direct to Unionville GO.Train service is running between Unionville GO "
        + "and Mount Joy/Old Elm GO.There is no GO Transit service at Milliken, Agincourt and Kennedy GO.Learn more "
        + "about these and upcoming service adjustments on the Stouffville line.";
    private static final String BANNER_TITLE = "Lakeshore East and Stouffville line service adjustments this weekend.";
    private static final String BANNER_BODY = "If you are looking to travel on a different line this weekend: There is "
        + "no GO train service on Lakeshore East or the Stouffville line due to planned construction.GO buses replace "
        + "trains at select stations and some stations have no GO Transit service.On Monday, Nov. 30 and Tuesday, "
        + "Dec.1, train service will be adjusted on the Stouffville line.Learn more about these and upcoming service "
        + "adjustments on Lakeshore East.Learn more about these and upcoming service adjustments on the Stouffville line.";

    private final ObjectMapper objectMapper = JsonMapper.builder().findAndAddModules().build();

    @Test
    void aClosurePostedForOtherLinesNeverClosesThoseLines() throws Exception {
        var normalizer = normalizer();
        var feed = feed(lakeshoreEast(), stouffville(), crossPost(), crossPostGtfs(), banner());

        var events = normalizer.settle(feed, normalizer.classify(feed));
        var alerts = normalizer.normalize(feed, events);

        assertThat(alerts).noneMatch(alert -> RUNNING_LINES.contains(alert.lineId()));
        assertThat(alerts).extracting(RegionalNormalizedAlert::id)
            .containsExactlyInAnyOrder("regional-go-533119-le", "regional-go-533124-st");
        assertThat(alerts).allSatisfy(alert -> {
            assertThat(alert.impactKind()).isEqualTo("planned-closure");
            assertThat(alert.activePeriodStart()).isEqualTo(OffsetDateTime.parse("2026-11-28T00:00-05:00"));
            assertThat(alert.activePeriodEnd()).isEqualTo(OffsetDateTime.parse("2026-11-30T00:00-05:00"));
        });
        // The cross-post and the network banner restate both lines' own notices; they fold, never stack.
        assertThat(normalizer.consolidate(feed).merges()).contains(
            new MetrolinxNoticeConsolidator.Merge("go-533119", "go-534034",
                MetrolinxNoticeConsolidator.MergeReason.CROSS_POSTED),
            new MetrolinxNoticeConsolidator.Merge("go-533119", "go-534031",
                MetrolinxNoticeConsolidator.MergeReason.BANNER));
        assertThat(normalizer.possibleDuplicates()).isEmpty();
        assertThat(normalizer.lineAttribution()).containsExactly(new MetrolinxAlertNormalizer.LineAttributionNote(
            "go-534034", RUNNING_LINES, List.of("regional-le", "regional-st"),
            MetrolinxAlertNormalizer.LineAttributionNote.FOLDED, "go-533119"));
    }

    @Test
    void readsTheLinesACrossPostDescribesFromItsTitle() throws Exception {
        var event = normalizer().classify(feed(crossPost(), crossPostGtfs())).getFirst();

        assertThat(event.lineIds()).containsExactly("regional-le", "regional-st");
        assertThat(event.crossPost()).isTrue();
        assertThat(event.lineAttribution()).isEqualTo(new RegionalAlertClassification.LineAttribution(
            RUNNING_LINES, RUNNING_LINES, RegionalAlertClassification.LineAttribution.TITLE_LINES));
    }

    @Test
    void aCrossPostIsShownOnlyOnALineWithoutANoticeOfItsOwn() throws Exception {
        var normalizer = normalizer();
        var feed = feed(stouffville(), crossPost(), crossPostGtfs());

        var alerts = normalizer.normalize(feed, normalizer.classify(feed));

        // Stouffville published its own notice; Lakeshore East did not, so the cross-post speaks for it.
        assertThat(alerts).extracting(RegionalNormalizedAlert::id)
            .containsExactlyInAnyOrder("regional-go-533124-st", "regional-go-534034-le");
        assertThat(normalizer.lineAttribution()).containsExactly(new MetrolinxAlertNormalizer.LineAttributionNote(
            "go-534034", RUNNING_LINES, List.of("regional-le"),
            MetrolinxAlertNormalizer.LineAttributionNote.SHOWN, null));
    }

    @Test
    void aConnectionNoticeForEveryOtherLineFoldsIntoTheLinesOwnNotice() throws Exception {
        var normalizer = normalizer();
        var weekday = notice("M0000533127", "Information", "Service Disruption", "2026-11-25 06:33:47",
            "Nov. 30-Dec. 1: Service adjustments", STOUFFVILLE_WEEKDAY_BODY, "ST");
        var connection = notice("M0000534035", "Information", "Service Disruption", "2026-11-27 07:08:42",
            WEEKDAY_CROSS_POST_TITLE, WEEKDAY_CROSS_POST_BODY, "BR", "GT", "LE", "LW", "MI", "RH");
        var feed = feed(weekday, connection);

        var alerts = normalizer.normalize(feed, normalizer.classify(feed));

        assertThat(alerts).extracting(RegionalNormalizedAlert::lineId).containsOnly("regional-st");
        assertThat(normalizer.consolidate(feed).merges()).containsExactly(new MetrolinxNoticeConsolidator.Merge(
            "go-533127", "go-534035", MetrolinxNoticeConsolidator.MergeReason.CROSS_POSTED));
    }

    @Test
    void aNoticeTaggedForALineItDoesNotDescribeIsOnlyAnAdvisoryThere() throws Exception {
        var normalizer = normalizer();
        // No line in the title and no "travelling on a different line" wording: attribution keeps the tag,
        // and the projection guard stops the closure from being drawn on Kitchener.
        var feed = feed(notice("M0000534099", "Information", "Service Disruption", "2026-11-27 07:09:23",
            "Nov. 28-29: Service adjustments",
            "There will be no GO train service on Lakeshore East or the Stouffville line due to planned construction.",
            "GT"));

        var events = normalizer.classify(feed);
        var alerts = normalizer.normalize(feed, events);

        assertThat(events.getFirst().lineIds()).containsExactly("regional-ki");
        assertThat(alerts).singleElement().satisfies(alert -> {
            assertThat(alert.lineId()).isEqualTo("regional-ki");
            assertThat(alert.impactKind()).isEqualTo("advisory");
            assertThat(alert.affectedSegmentIds()).isEmpty();
            assertThat(alert.description())
                .startsWith("Posted for this line, but describes the Lakeshore East Line and Stouffville Line.");
        });
        assertThat(normalizer.lineAttribution()).containsExactly(new MetrolinxAlertNormalizer.LineAttributionNote(
            "go-534099", List.of("regional-ki"), List.of("regional-ki"),
            MetrolinxAlertNormalizer.LineAttributionNote.UNCONFIRMED_LINE, null));
    }

    @Test
    void aWeekendBannerIsDatedByItsWeekendNotTheWeekdaysItAlsoMentions() throws Exception {
        var event = normalizer().classify(feed(banner())).getFirst();

        assertThat(event.lineIds()).containsExactly("regional-le", "regional-st");
        assertThat(event.activePeriodStart()).isEqualTo(OffsetDateTime.parse("2026-11-28T00:00-05:00"));
        assertThat(event.activePeriodEnd()).isEqualTo(OffsetDateTime.parse("2026-11-30T00:00-05:00"));
        // "On Monday, Nov. 30 and Tuesday, Dec.1, train service will be adjusted" is a timetable clause.
        assertThat(event.impacts()).filteredOn(impact -> impact.id().startsWith("timetable-"))
            .extracting(RegionalAlertClassification.Impact::serviceEffect)
            .containsOnly("service-adjustment").hasSize(2);
    }

    @Test
    void storedClassificationsKeepTheirAttributionAndOlderOnesReadAsTagged() throws Exception {
        var event = normalizer().classify(feed(crossPost())).getFirst();
        String json = objectMapper.writeValueAsString(event);

        var stored = objectMapper.readValue(json, RegionalAlertClassification.class);
        var older = objectMapper.readValue(json.replaceFirst(",\"lineAttribution\":\\{[^}]*\\}", ""),
            RegionalAlertClassification.class);

        assertThat(stored.lineAttribution()).isEqualTo(event.lineAttribution());
        assertThat(stored.crossPost()).isTrue();
        assertThat(json).doesNotContain("crossPost");
        assertThat(older.lineAttribution()).isEqualTo(RegionalAlertClassification.LineAttribution.sourceTags(
            List.of("regional-le", "regional-st")));
        assertThat(older.crossPost()).isFalse();
    }

    private MetrolinxAlertNormalizer normalizer() {
        return new MetrolinxAlertNormalizer(objectMapper, SATURDAY_AFTERNOON);
    }

    private MetrolinxFetchedRecord lakeshoreEast() throws Exception {
        return notice("M0000533119", "Information", "Service Disruption", "2026-11-25 05:55:06",
            "Nov. 28-29: Service adjustments", LAKESHORE_EAST_BODY, "LE");
    }

    private MetrolinxFetchedRecord stouffville() throws Exception {
        return notice("M0000533124", "Information", "Service Disruption", "2026-11-25 05:50:51",
            "Nov. 28-29: Service adjustments", STOUFFVILLE_BODY, "ST");
    }

    private MetrolinxFetchedRecord crossPost() throws Exception {
        return notice("M0000534034", "Information", "Service Disruption", "2026-11-27 07:09:23",
            CROSS_POST_TITLE, CROSS_POST_BODY, "BR", "GT", "LW");
    }

    private MetrolinxFetchedRecord crossPostGtfs() throws Exception {
        return new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_GTFS_ALERTS, "534034", """
            {"id":"534034","alert":{"effect":"OTHER_EFFECT","cause":"UNKNOWN_CAUSE",
             "header_text":{"translation":[{"language":"en","text":%s}]},
             "description_text":{"translation":[{"language":"en","text":%s}]},
             "informed_entity":[{"route_id":"11260127-BR"},{"route_id":"11260127-GT"},{"route_id":"11260127-LW"}]}}
            """.formatted(objectMapper.writeValueAsString(CROSS_POST_TITLE),
                objectMapper.writeValueAsString(CROSS_POST_BODY)));
    }

    private MetrolinxFetchedRecord banner() throws Exception {
        return notice("M0000534031", "Top Red Banner", "Disruptions", "2026-11-28 03:02:34",
            BANNER_TITLE, BANNER_BODY, "LE", "ST");
    }

    private MetrolinxFetchedRecord notice(
        String code, String subcategory, String category, String posted, String title, String body, String... lines
    ) throws Exception {
        String json = objectMapper.writeValueAsString(Map.of(
            "Code", code,
            "Status", "INIT",
            "Category", category,
            "SubCategory", subcategory,
            "PostedDateTime", posted,
            "SubjectEnglish", title,
            "BodyEnglish", body,
            "Lines", java.util.Arrays.stream(lines).map(line -> Map.of("Code", line)).toList(),
            "Stops", List.of(),
            "Trips", List.of()
        ));
        return new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_SERVICE_ALERTS, code, json);
    }

    private MetrolinxFeed feed(MetrolinxFetchedRecord... records) {
        return new MetrolinxFeed(OffsetDateTime.parse("2026-11-28T19:37:00Z"), List.of(records), Map.of());
    }
}
