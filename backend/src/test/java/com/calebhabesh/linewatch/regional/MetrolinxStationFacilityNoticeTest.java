package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Notices about a station's facilities, rebuilt from published Metrolinx text. Dec. 14, 2026: "Elevator
 * out of service" at Port Credit, filed as {@code Amenity}, was read by the model as no train service with
 * buses replacing trains, and shown, pushed, and counted as a Lakeshore West closure, while Accessibility
 * Outages listed the same record as an elevator. Rouge Hill (Nov. 30) and Scarborough (Dec. 8) were too.
 */
class MetrolinxStationFacilityNoticeTest {
    private static final Instant NOW = Instant.parse("2026-12-14T12:39:37Z");
    private static final String PORT_CREDIT = "The elevator connecting the tunnel to platforms 1 and 2 is out of service. "
        + "Platforms 1 and 2 are currently inaccessible for customers needing a step-free path. While these platforms "
        + "typically serve westbound trains, platform changes may also impact eastbound trains.Alternative travel "
        + "options: For westbound travel to or from Port Credit GO, please use Clarkson GO as an accessible "
        + "alternative. Bus connection:- MiWay #23 Lakeshore provides accessible service between Port Credit GO and "
        + "Clarkson GO.- MiWay is a One Fare Program partner, meaning this bus ride is free for customers traveling "
        + "with PRESTO and connecting to GO service.";
    private static final String WASHROOMS = "Starting Nov. 23 until Dec. 15, construction will be ongoing inside the "
        + "station building to modernize Hamilton GO Centre's washrooms. Here is what you need to know:-Customer "
        + "washrooms will not be available.";

    private final ObjectMapper objectMapper = JsonMapper.builder().findAndAddModules().build();
    private final MetrolinxAlertNormalizer normalizer =
        new MetrolinxAlertNormalizer(objectMapper, Clock.fixed(NOW, ZoneOffset.UTC));

    /** The production reading, and every other way one could claim the same. */
    private static List<RegionalAlertExtraction> falseReadings() {
        List<RegionalAlertExtraction> readings = new ArrayList<>();
        for (String effect : List.of("no-service", "delay")) {
            readings.add(reading(effect, "listed-stations", List.of(), List.of("port-credit")));
            readings.add(reading(effect, "segment-span", List.of("port-credit", "clarkson"), List.of()));
            readings.add(reading(effect, "corridor", List.of(), List.of()));
            readings.add(reading(effect, "unknown", List.of(), List.of()));
        }
        return readings;
    }

    @Test
    void anElevatorOutageIsNeverARailClosureWhateverTheModelReads() {
        MetrolinxFetchedRecord rest = rest("M0000536438", "Amenity", "Elevator-Escalator Disruption",
            " Elevator out of service", PORT_CREDIT, "LW", "PO");
        MetrolinxFetchedRecord gtfs = gtfs("536438", "UNKNOWN_EFFECT", "Elevator out of service", PORT_CREDIT, "LW", "PO");

        // Either feed can be missing from a poll; the GTFS-RT copy carries no category.
        for (List<MetrolinxFetchedRecord> records : List.of(List.of(rest, gtfs), List.of(rest), List.of(gtfs))) {
            MetrolinxFeed feed = feed(records);
            RegionalAlertClassification event = normalizer.classify(feed).getFirst();
            assertThat(event.serviceEffect()).isEqualTo("service-adjustment");
            assertThat(event.replacementService()).isNull();
            assertThat(event.fieldSources()).containsKey(MetrolinxAlertNormalizer.STATION_FACILITY_FIELD);
            for (RegionalAlertExtraction reading : falseReadings()) {
                assertThat(RegionalAlertExtractionPolicy.decide(event, reading, "m").classification()).isSameAs(event);
            }
            assertThat(normalizer.normalize(feed, List.of(event))).as("no closure, delay, or advisory").isEmpty();
        }
        assertThat(new RegionalAccessibilityOutageNormalizer(objectMapper).normalize(List.of(
            new RegionalAccessibilityOutageReadRepository.SourceRecord("M0000536438", rest.rawPayload(),
                OffsetDateTime.ofInstant(NOW, ZoneOffset.UTC))), OffsetDateTime.ofInstant(NOW, ZoneOffset.UTC)))
            .as("it is an elevator outage at the station").singleElement().satisfies(outage -> {
                assertThat(outage.assetType()).isEqualTo("elevator");
                assertThat(outage.stationIds()).containsExactly("port-credit");
            });
    }

    @Test
    void metrolinxsOwnClosureEffectOnAnElevatorNoticeDoesNotCloseTheStation() {
        MetrolinxFeed feed = feed(List.of(
            gtfs("536438", "NO_SERVICE", "Elevator out of service", PORT_CREDIT, "LW", "PO")));

        assertThat(normalizer.normalize(feed)).isEmpty();
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
        "Washroom modernization project begins Nov. 23 | HA",
        "Parking garage: planned closure | HA",
        "Passenger Pick-Up and Drop-Off rehabilitation | WR",
        "Overnight tunnel closure begins Dec. 1 | HA",
    })
    void stationWorksAreNotAPossibleImpactOnTheLine(String title, String stop) {
        // Without its GTFS-RT copy the washroom notice was a Lakeshore West advisory on Dec. 13.
        MetrolinxFeed feed = feed(List.of(
            rest("M0000533882", "General Information", "Station General Information", title, WASHROOMS, "LW", stop)));

        assertThat(normalizer.classify(feed)).singleElement().satisfies(event ->
            assertThat(event.fieldSources()).containsKey(MetrolinxAlertNormalizer.STATION_FACILITY_FIELD));
        assertThat(normalizer.normalize(feed)).isEmpty();
    }

    @Test
    void closureWordsAboutSomethingElseDoNotCloseTheLineWithoutAModelEither() {
        // Filed as a service disruption and titled like a line closure, so only its words say what closes.
        MetrolinxFeed feed = feed(List.of(
            rest("M0000900001", "Service Disruption", "Information", "Aurora GO - Planned closure",
                "The parking garage will be closed for planned repairs.", "BR", "AU"),
            rest("M0000900002", "Service Disruption", "Information", "Lakeshore West - Planned closure",
                "There will be no GO train service at this station.", "LW", "PO")));

        assertThat(normalizer.classify(feed)).extracting(RegionalAlertClassification::serviceEffect)
            .containsExactlyInAnyOrder("unknown", "no-service");
    }

    @Test
    void aStationNoticeThatSaysTrainsDoNotServeItIsStillARailNotice() {
        // Filed as station information too, and a real closure (Nov. 20).
        String body = "We have received a report of a fire safety investigation at West Harbour GO and the area is now in "
            + "the hands of emergency personnel. To protect the safety of everyone, trains will not service West Harbour "
            + "GO until it is safe to resume service. Please proceed to Aldershot GO for train service.";
        MetrolinxFeed feed = feed(List.of(
            rest("M0000533936", "General Information", "Station General Information",
                "West Harbour GO - Fire safety investigation", body, "LW", "WR"),
            gtfs("533936", "UNKNOWN_EFFECT", "West Harbour GO - Fire safety investigation", body, "LW", "WR")));
        RegionalAlertClassification event = normalizer.classify(feed).getFirst();

        RegionalAlertClassification read = RegionalAlertExtractionPolicy.refine(event,
            reading("no-service", "listed-stations", List.of(), List.of("west-harbour")), "m");

        assertThat(normalizer.normalize(feed, List.of(read))).singleElement().satisfies(alert -> {
            // An incident ("fire safety investigation"), never planned work.
            assertThat(alert.impactKind()).isEqualTo("suspension");
            assertThat(alert.stationIds()).containsExactly("west-harbour");
        });
        // An elevator notice whose words stop trains is one as well, even in the elevator category.
        assertThat(RegionalStationFacility.describes("Amenity", "Elevator-Escalator Disruption", "Elevator out of service",
            "The elevator is out of service. Trains will not stop at Rouge Hill GO until it is repaired.")).isFalse();
    }

    @Test
    void noGradedNoticeWithoutARailImpactCanBeReadIntoOne() {
        int checked = 0;
        for (NoticeReadingCases.Case notice : NoticeReadingCases.load()) {
            boolean railImpact = notice.accept().stream().anyMatch(accept ->
                accept.effects().stream().anyMatch(effect -> !List.of("service-adjustment", "unknown").contains(effect)));
            if (railImpact) continue;
            // Filed without a telling category, so only the words stand between a false reading and the map.
            MetrolinxFeed feed = feed(List.of(record(notice)));
            List<String> before = drawn(normalizer.normalize(feed));
            List<RegionalAlertClassification> events = normalizer.classify(feed);
            for (String effect : List.of("no-service", "delay")) {
                for (RegionalAlertExtraction reading : List.of(reading(effect, "corridor", List.of(), List.of()),
                    reading(effect, "listed-stations", List.of(), List.of(notice.input().candidateStationIds().getFirst())))) {
                    List<RegionalAlertClassification> read = events.stream()
                        .map(event -> RegionalAlertExtractionPolicy.refine(event, reading, "m")).toList();
                    assertThat(drawn(normalizer.normalize(feed, read)))
                        .as("%s read as %s %s", notice.id(), reading.effect(), reading.scope()).isEqualTo(before);
                }
            }
            checked++;
        }
        assertThat(checked).isGreaterThanOrEqualTo(40);
    }

    private static List<String> drawn(List<RegionalNormalizedAlert> alerts) {
        return alerts.stream().filter(alert -> !"advisory".equals(alert.impactKind())).map(RegionalNormalizedAlert::id).toList();
    }

    private static RegionalAlertExtraction reading(String effect, String scope, List<String> span, List<String> listed) {
        return new RegionalAlertExtraction(effect, scope, span, listed, "bus", List.of(), null, "high");
    }

    private static MetrolinxFeed feed(List<MetrolinxFetchedRecord> records) {
        return new MetrolinxFeed(OffsetDateTime.ofInstant(NOW, ZoneOffset.UTC), records, Map.of());
    }

    private MetrolinxFetchedRecord record(NoticeReadingCases.Case notice) {
        List<Map<String, Object>> lines = notice.lines().stream()
            .map(line -> Map.<String, Object>of("Code", RegionalNetworkCatalog.route(line).orElseThrow().number())).toList();
        return new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000999999", json(Map.of(
            "Code", "M0000999999", "Category", "Service Disruption", "SubCategory", "Information",
            "PostedDateTime", "2026-12-14 06:06:39", "SubjectEnglish", notice.title(), "BodyEnglish", notice.description(),
            "Lines", lines, "Stops", List.of())));
    }

    private MetrolinxFetchedRecord rest(
        String id, String category, String subcategory, String title, String body, String line, String stop
    ) {
        return new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_SERVICE_ALERTS, id, json(Map.of(
            "Code", id, "Category", category, "SubCategory", subcategory, "PostedDateTime", "2026-12-14 06:06:39",
            "SubjectEnglish", title, "BodyEnglish", body, "Lines", List.of(Map.of("Code", line)),
            "Stops", List.of(Map.of("Code", stop)))));
    }

    private MetrolinxFetchedRecord gtfs(String id, String effect, String title, String body, String line, String stop) {
        return new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_GTFS_ALERTS, id, json(Map.of("id", id, "alert", Map.of(
            "effect", effect, "cause", "UNKNOWN_CAUSE",
            "header_text", Map.of("translation", List.of(Map.of("language", "en", "text", title))),
            "description_text", Map.of("translation", List.of(Map.of("language", "en", "text", body))),
            "active_period", List.of(Map.of("start", 1797246060L, "end", 1797320376L)),
            "informed_entity", List.of(Map.of("route_id", "11260127-" + line, "stop_id", stop))))));
    }

    private String json(Object value) {
        return objectMapper.writeValueAsString(value);
    }
}
