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
 * Retimed schedules, rebuilt from published Metrolinx text. Metrolinx files them as "Train Delay" or
 * "Pre-Planned Train Delay" with the GTFS-RT effect SIGNIFICANT_DELAYS; read from that category they
 * were delays of unknown scope, and each line showed an advisory for the two weeks they ran.
 */
class MetrolinxTimetableAnnouncementTest {
    private static final Clock NOV_28 = Clock.fixed(Instant.parse("2026-11-28T19:37:00Z"), ZoneOffset.UTC);
    private static final String LAKESHORE_EAST_TITLE = "Nov. 30 – Dec. 13: Service Adjustment";
    private static final String LAKESHORE_EAST_BODY = "Trains will arrive and depart up to two minutes earlier or "
        + "later than regularly scheduled. Please check your schedules before travelling.";
    private static final String STOUFFVILLE_BODY = "After 12:00 on Dec. 1 until Dec. 13, trains will arrive and "
        + "depart up to four minutes earlier or later than regularly scheduled. Please check your schedules before "
        + "travelling.";
    private static final String KITCHENER_BODY = "On Monday, Sept. 21 and Tuesday, Sept. 22, service will be adjusted "
        + "on the Kitchener line.Train arrival and departure times will be slightly adjusted, arriving or departing "
        + "up to ten minutes earlier or later than regularly scheduled. Learn more about this and upcoming "
        + "construction on the Kitchener line.";
    private static final String BARRIE_BODY = "Learn more about these changes and how your commute may be impacted. "
        + "Additional schedule adjustments for planned construction on your line will take place in September. Learn "
        + "more. Plan ahead and check schedules at gotransit.com.";

    private static final String NEW_YEARS_TITLE = "Ride into the new year with FREE service and special train service";
    private static final String NEW_YEARS_FARES = " Plan ahead and check schedules before travelling. GO Transit wants to "
        + "encourage customers to enjoy New Year's Eve safely. Taking GO Transit is a safer alternative to drinking and "
        + "driving. Metrolinx has partnered with Cineplex, The Rec Room, and Playdium to provide free train and bus "
        + "rides from 19:00 on Dec. 31, 2026, until 08:00 on Jan. 1, 2027. Please tap on and off as you normally "
        + "would. You will not be charged a fare between 19:00 on Dec. 31 and 08:00 on Jan. 1.";
    private static final String NEW_YEARS_LAKESHORE_EAST = "We’ve added special late-night train service to help you "
        + "get to and from your celebrations safely. There will be eight trains leaving Union Station after midnight on "
        + "New Year’s Eve. The 07:50 train will be the last Lakeshore East train to depart Union Station." + NEW_YEARS_FARES;
    private static final String NEW_YEARS_STOUFFVILLE = "We’ve added special late-night train service to help you get "
        + "to and from your celebrations safely. There will be two trains leaving Union Station after midnight on New "
        + "Year’s Eve. · 01:00 train departing Union Station, making all stops to Mount Joy GO, arriving at 01:56. · "
        + "03:01 trains departing Union Station, making all stops to Old Elm GO, arriving at 04:14. The 03:01 train "
        + "will be the last Stouffville line train to depart Union Station." + NEW_YEARS_FARES;

    private final ObjectMapper objectMapper = JsonMapper.builder().findAndAddModules().build();
    private final MetrolinxAlertNormalizer normalizer = new MetrolinxAlertNormalizer(objectMapper, NOV_28);

    @Test
    void aRetimedScheduleFiledAsATrainDelayIsATimetableNotice() throws Exception {
        var feed = feed(
            notice("M0000534406", "Train Delay", "2026-11-24 16:15:00", LAKESHORE_EAST_TITLE, LAKESHORE_EAST_BODY, "LE"),
            gtfs("534406", LAKESHORE_EAST_TITLE, LAKESHORE_EAST_BODY, "LE"),
            notice("M0000534408", "Pre-Planned Train Delay", "2026-11-24 16:18:00",
                "Dec.1 – Dec. 13: Service adjustments", STOUFFVILLE_BODY, "ST"));

        var events = normalizer.classify(feed);

        assertThat(events).hasSize(2).allSatisfy(event -> {
            assertThat(event.serviceEffect()).isEqualTo("service-adjustment");
            assertThat(event.scope()).isEqualTo("corridor");
            assertThat(event.spanStationIds()).isEmpty();
            assertThat(event.fieldSources()).containsKey(MetrolinxAlertNormalizer.TIMETABLE_FIELD);
        });
        assertThat(normalizer.normalize(feed, events)).as("no advisory, delay or overlay on either line").isEmpty();
    }

    @Test
    void readsOtherRetimingWordingAsTimetableNoticesToo() throws Exception {
        var kitchener = feed(notice("M0000526930", "Train Delay", "2026-09-18 12:00:00",
            "Sept. 21-22: Kitchener line service adjustments", KITCHENER_BODY, "GT"));
        var barrie = feed(notice("M0000529473", "Train Delay", "2026-10-09 12:00:00",
            "Barrie line: Service changes in effect", BARRIE_BODY, "BR"));
        var earlierOnly = feed(notice("M0000526587", "Train Delay", "2026-09-22 12:00:00",
            "Barrie line service adjustments in effect", "Barrie line service is adjusted due to planned "
                + "construction. Trains are arriving or departing up to two minutes earlier than regularly scheduled. "
                + "Please plan ahead and check schedules before travelling.", "BR"));
        var upTimes = feed(notice("M0000525809", "Train Delay", "2026-09-11 12:00:00",
            "Service Adjustments from Sept. 14-17", "All UP Express train time will be adjusted up to 3 minutes "
                + "earlier or later.Learn more about this service adjustment.", "UP"));

        for (MetrolinxFeed feed : List.of(kitchener, barrie, earlierOnly, upTimes)) {
            var events = new MetrolinxAlertNormalizer(objectMapper, Clock.fixed(
                Instant.parse("2026-09-20T12:00:00Z"), ZoneOffset.UTC)).classify(feed);
            assertThat(events).singleElement().satisfies(event ->
                assertThat(event.serviceEffect()).isEqualTo("service-adjustment"));
        }
    }

    @Test
    void aClosureOrDelayThatAlsoRetimesTrainsKeepsItsImpact() throws Exception {
        // Barrie, Sept. 14-21: the weekend closure is real; the weekday retiming does not hide it.
        var closure = feed(notice("M0000524722", "Train Delay", "2026-09-11 12:00:00",
            "Barrie line service adjusted Sept. 14- 21",
            "Weekday service is adjusted Sept. 14- 21, due to planned construction. Several trips will depart or "
                + "arrive earlier or later than regularly scheduled. Some trips will begin and end at Maple GO. This "
                + "weekend, Sept. 19- 20, there will be no GO Transit service between Downsview Park GO and Union "
                + "Station due to planned construction.", "BR"));
        var delay = feed(notice("M0000530001", "Train Delay", "2026-11-28 12:00:00", "Lakeshore West - Signal issue",
            "Trains are delayed up to 15 minutes. Arrival and departure times will be adjusted.", "LW"));
        var runningLate = feed(notice("M0000530002", "Train Delay", "2026-11-28 12:00:00", "Lakeshore West - Signal issue",
            "Trains are running up to 15 minutes later than scheduled.", "LW"));

        assertThat(normalizer.classify(closure)).singleElement()
            .satisfies(event -> assertThat(event.serviceEffect()).isEqualTo("no-service"));
        assertThat(normalizer.classify(delay)).singleElement()
            .satisfies(event -> assertThat(event.serviceEffect()).isEqualTo("delay"));
        assertThat(normalizer.classify(runningLate)).singleElement()
            .satisfies(event -> assertThat(event.fieldSources()).doesNotContainKey(MetrolinxAlertNormalizer.TIMETABLE_FIELD));
    }

    /**
     * Dec. 1-3, 2026: Metrolinx filed the Lakeshore East and Stouffville copies of its New Year's Eve notice
     * as "Train Delay" and the other lines' as "Information". Read as delays with no single window, the two
     * showed an undated advisory on their lines from Dec. 3, four weeks early; the others showed none.
     */
    @Test
    void addedTrainsFiledAsATrainDelayAreAServiceAdjustmentLikeTheirInformationCopies() throws Exception {
        Clock dec3 = Clock.fixed(Instant.parse("2026-12-03T22:00:00Z"), ZoneOffset.UTC);
        var feed = feed(
            notice("M0000535473", "Train Delay", "2026-12-03 08:45:56", NEW_YEARS_TITLE, NEW_YEARS_LAKESHORE_EAST, "LE"),
            notice("M0000535223", "Train Delay", "2026-12-01 13:41:22", NEW_YEARS_TITLE, NEW_YEARS_STOUFFVILLE, "ST"));
        var normalizer = new MetrolinxAlertNormalizer(objectMapper, dec3);

        var events = normalizer.classify(feed);

        assertThat(events).hasSize(2).allSatisfy(event -> {
            assertThat(event.serviceEffect()).isEqualTo("service-adjustment");
            assertThat(event.impacts()).noneMatch(impact -> impact.start() == null);
            assertThat(event.fieldSources()).doesNotContainKey(MetrolinxAlertNormalizer.TIMETABLE_FIELD);
        });
        assertThat(normalizer.normalize(feed, events)).as("no advisory on either line").isEmpty();
    }

    @Test
    void addedTrainsBesideADisruptionKeepTheDisruption() throws Exception {
        var delayed = feed(notice("M0000530003", "Train Delay", "2026-11-28 12:00:00", "Lakeshore East - Signal issue",
            "We’ve added extra trains from Oshawa GO. Trains are delayed up to 15 minutes.", "LE"));
        var replaced = feed(notice("M0000530004", "Train Delay", "2026-11-28 12:00:00", "Lakeshore East - Signal issue",
            "We’ve added extra trains between Union Station and Pickering GO. GO buses replace trains between "
                + "Pickering GO and Oshawa GO.", "LE"));

        assertThat(normalizer.classify(delayed)).singleElement()
            .satisfies(event -> assertThat(event.serviceEffect()).isEqualTo("delay"));
        assertThat(normalizer.classify(replaced)).singleElement()
            .satisfies(event -> assertThat(event.serviceEffect()).isNotEqualTo("service-adjustment"));
    }

    @Test
    void aModelReadingCannotTurnATimetableNoticeIntoADisruption() throws Exception {
        var event = normalizer.classify(feed(
            notice("M0000534406", "Train Delay", "2026-11-24 16:15:00", LAKESHORE_EAST_TITLE, LAKESHORE_EAST_BODY, "LE")))
            .getFirst();

        for (String effect : List.of("delay", "no-service")) {
            var reading = new RegionalAlertExtraction(effect, "corridor", List.of(), List.of(), "none", List.of(),
                null, "high");
            assertThat(RegionalAlertExtractionPolicy.refine(event, reading, "gemini test")).isSameAs(event);
        }
    }

    private MetrolinxFetchedRecord notice(
        String code, String subcategory, String posted, String title, String body, String line
    ) throws Exception {
        return new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_SERVICE_ALERTS, code, objectMapper.writeValueAsString(
            Map.of("Code", code, "Status", "INIT", "Category", "Service Disruption", "SubCategory", subcategory,
                "PostedDateTime", posted, "SubjectEnglish", title, "BodyEnglish", body,
                "Lines", List.of(Map.of("Code", line)), "Stops", List.of(), "Trips", List.of())));
    }

    private MetrolinxFetchedRecord gtfs(String id, String title, String body, String line) throws Exception {
        return new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_GTFS_ALERTS, id, """
            {"id":"%s","alert":{"effect":"SIGNIFICANT_DELAYS","cause":"UNKNOWN_CAUSE",
             "header_text":{"translation":[{"language":"en","text":%s}]},
             "description_text":{"translation":[{"language":"en","text":%s}]},
             "informed_entity":[{"route_id":"11260127-%s"}]}}
            """.formatted(id, objectMapper.writeValueAsString(title), objectMapper.writeValueAsString(body), line));
    }

    private MetrolinxFeed feed(MetrolinxFetchedRecord... records) {
        return new MetrolinxFeed(OffsetDateTime.parse("2026-11-28T19:37:00Z"), List.of(records), Map.of());
    }
}
