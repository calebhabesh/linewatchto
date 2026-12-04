package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;

class RegionalAccessibilityOutageNormalizerTest {
    private static final OffsetDateTime NOW = OffsetDateTime.parse("2026-07-28T15:00:00Z");
    private final RegionalAccessibilityOutageNormalizer normalizer = new RegionalAccessibilityOutageNormalizer();

    @Test
    void mapsVerifiedAmenityOutageToReviewedRailStationAndCorridor() {
        var records = List.of(source("""
            {
              "Code":"LW-SCENARIO-AG-ELEVATOR",
              "SubjectEnglish":"Elevator out of service",
              "BodyEnglish":"The elevators are unavailable from 20:00 to 24:00.",
              "Category":"Amenity",
              "SubCategory":"Elevator-Escalator Disruption",
              "PostedDateTime":"2026-07-27 08:50:33",
              "Lines":[{"Code":"ST"}],
              "Stops":[{"Code":"AG"}]
            }
            """));

        assertThat(normalizer.normalize(records, NOW)).singleElement().satisfies(outage -> {
            assertThat(outage.id()).isEqualTo("regional-accessibility-lw-scenario-ag-elevator");
            assertThat(outage.assetType()).isEqualTo("elevator");
            assertThat(outage.description()).isEqualTo(
                "The elevators are unavailable from 8:00 PM to 12:00 AM."
            );
            assertThat(outage.stationIds()).containsExactly("agincourt");
            assertThat(outage.lineIds()).containsExactly("regional-st");
            assertThat(outage.restoration()).isFalse();
        });
    }

    @Test
    void retainsRestorationAsLifecycleSignalAndDropsBusOnlyAmenity() {
        var records = List.of(
            source("""
                {
                  "Code":"M0000508874",
                  "SubjectEnglish":"Elevator back in service",
                  "BodyEnglish":"The elevator has returned to service.",
                  "Category":"Amenity",
                  "SubCategory":"Elevator-Escalator Disruption",
                  "PostedDateTime":"2026-07-28 10:00:00",
                  "Lines":[{"Code":"LW"}],
                  "Stops":[{"Code":"EX"}]
                }
                """),
            source("""
                {
                  "Code":"M0000519270",
                  "SubjectEnglish":"Elevator out of service",
                  "BodyEnglish":"The elevator at a bus terminal is out of service.",
                  "Category":"Amenity",
                  "SubCategory":"Elevator-Escalator Disruption",
                  "PostedDateTime":"2026-07-28 09:00:00",
                  "Lines":[{"Code":"19"}],
                  "Stops":[{"Code":"00736"}]
                }
                """)
        );

        assertThat(normalizer.normalize(records, NOW)).singleElement().satisfies(outage -> {
            assertThat(outage.stationIds()).containsExactly("exhibition");
            assertThat(outage.restoration()).isTrue();
        });
    }

    @Test
    void supportsScheduledElevatorMaintenanceWithoutInventingAnEscalator() {
        var records = List.of(source("""
            {
              "Code":"LW-SCENARIO-UN-MAINTENANCE",
              "SubjectEnglish":"Elevator Maintenance Notice - York Concourse",
              "BodyEnglish":"Synthetic scenario: a Union elevator is unavailable for a test maintenance window.",
              "Category":"Amenity",
              "SubCategory":"Elevator-Escalator Disruption",
              "PostedDateTime":"2026-07-26 00:01:59",
              "Lines":[{"Code":"BR"},{"Code":"GT"},{"Code":"LE"},{"Code":"LW"},{"Code":"MI"},{"Code":"RH"},{"Code":"ST"}],
              "Stops":[{"Code":"UN"}]
            }
            """));

        assertThat(normalizer.normalize(records, NOW)).singleElement().satisfies(outage -> {
            assertThat(outage.assetType()).isEqualTo("elevator");
            assertThat(outage.stationIds()).containsExactly("union");
            assertThat(outage.lineIds()).hasSize(7);
        });
    }

    @Test
    void readsAnOutageFiledInAnotherCategoryFromItsTitle() {
        OffsetDateTime now = OffsetDateTime.parse("2026-12-03T17:00:00Z");
        var outages = normalizer.normalize(List.of(
            titled("M0000526074", "General Information", "Station General Information", "Elevator closures",
                "The elevators are out of service, for major repairs and upgrades. Learn more.",
                "2026-12-02 13:56:16", "LE", "DA"),
            titled("M0000533857", "General Information", "Station General Information", "Elevators out of service",
                "From Monday to Sunday, the elevators are out of service between 01:00 and 05:00. They will be back in service daily.",
                "2026-11-20 13:14:57", "GT", "BR"),
            titled("M0000527620", "UP Express Station Messages", "UP Station Disruption WEB", "Elevator out of service",
                "The elevator connecting the north tunnel to platforms 2 and 3 is out of service.",
                "2026-12-01 20:37:46", "UP", "BL")
        ), now);

        assertThat(outages).extracting(RegionalAccessibilityOutage::stationIds)
            .containsExactly(List.of("danforth"), List.of("brampton-innovation-district"), List.of("bloor"));
        assertThat(outages).extracting(RegionalAccessibilityOutage::lineIds)
            .containsExactly(List.of("regional-le"), List.of("regional-ki"), List.of("regional-up"));
        assertThat(outages).allSatisfy(outage -> {
            assertThat(outage.assetType()).isEqualTo("elevator");
            assertThat(outage.restoration()).isFalse();
            // "Station General Information" says nothing about why.
            assertThat(outage.cause()).isEmpty();
        });
    }

    @Test
    void leavesOtherStationInformationThatMentionsAnElevatorAlone() {
        OffsetDateTime now = OffsetDateTime.parse("2026-12-03T17:00:00Z");
        assertThat(normalizer.normalize(List.of(
            titled("M1", "General Information", "Station General Information", "Elevator back in service",
                "The elevator was out of service.", "2026-12-02 09:00:00", "LE", "DA"),
            titled("M2", "General Information", "Station General Information", "North entrance closed, use the elevator",
                "Use the south entrance.", "2026-12-02 09:00:00", "LE", "DA"),
            titled("M3", "General Information", "Station General Information", "Tunnel closure",
                "Use the elevator to the platform. The elevator in the lot is closed.", "2026-12-02 09:00:00", "LE", "DA")
        ), now)).isEmpty();
    }

    @Test
    void anUpcomingClosureIsAnOutageFromTheDayItStates() {
        var record = List.of(titled("M0000533991", "General Information", "Station General Information",
            "Nov. 23-24: Elevator at Randolph Avenue station entrance closed",
            "On Nov. 23 and 24, the elevator at Randolph Avenue station entrance will be closed for emergent repairs.",
            "2026-11-20 12:00:31", "GT", "BL"));

        assertThat(normalizer.normalize(record, OffsetDateTime.parse("2026-11-22T17:00:00Z"))).isEmpty();
        assertThat(normalizer.normalize(record, OffsetDateTime.parse("2026-11-23T17:00:00Z"))).hasSize(1);
    }

    private RegionalAccessibilityOutageReadRepository.SourceRecord titled(
        String code, String category, String subCategory, String title, String body, String postedAt, String line, String stop
    ) {
        return new RegionalAccessibilityOutageReadRepository.SourceRecord(code, """
            {"Code":"%s","SubjectEnglish":"%s","BodyEnglish":"%s","Category":"%s","SubCategory":"%s",
             "PostedDateTime":"%s","Lines":[{"Code":"%s"}],"Stops":[{"Code":"%s"}]}
            """.formatted(code, title, body, category, subCategory, postedAt, line, stop),
            OffsetDateTime.parse("2026-12-03T17:00:00Z"));
    }

    private RegionalAccessibilityOutageReadRepository.SourceRecord source(String payload) {
        return new RegionalAccessibilityOutageReadRepository.SourceRecord(
            payload.contains("LW-SCENARIO-AG-ELEVATOR") ? "LW-SCENARIO-AG-ELEVATOR"
                : payload.contains("M0000508874") ? "M0000508874"
                : payload.contains("M0000519270") ? "M0000519270"
                : "LW-SCENARIO-UN-MAINTENANCE",
            payload,
            OffsetDateTime.parse("2026-07-28T15:00:00Z")
        );
    }
}
