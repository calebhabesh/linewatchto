package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.OffsetDateTime;
import org.junit.jupiter.api.Test;

class RegionalAlertTextDateParserTest {
    private static final OffsetDateTime SATURDAY = OffsetDateTime.parse("2026-11-14T00:00:00-05:00");
    private static final OffsetDateTime MONDAY = OffsetDateTime.parse("2026-11-16T00:00:00-05:00");

    @Test
    void aStatedTimeOnTheLastDayEndsTheWindowThen() {
        var window = RegionalAlertTextDateParser.ranges("Nov. 30-Dec. 1: Service adjustments",
            OffsetDateTime.parse("2026-11-12T13:00:00-05:00")).getFirst();
        assertThat(RegionalAlertTextDateParser.statedEnd(
            "On Monday, Nov. 30 until 12:00 on Dec. 1, GO trains will run between Old Elm/Mount Joy GO to Unionville GO.",
            window)).isEqualTo(OffsetDateTime.parse("2026-12-01T12:00:00-05:00"));
        assertThat(RegionalAlertTextDateParser.statedEnd("Service is adjusted until 3 p.m. on Tuesday, Dec. 1.", window))
            .isEqualTo(OffsetDateTime.parse("2026-12-01T15:00:00-05:00"));
        // Only a time on the window's last day ends it; a bare hour is not a clock time.
        assertThat(RegionalAlertTextDateParser.statedEnd("Trains run until 12:00 on Nov. 30.", window)).isNull();
        assertThat(RegionalAlertTextDateParser.statedEnd("Trains run until 12 on Dec. 1.", window)).isNull();
        assertThat(RegionalAlertTextDateParser.statedEnd("On Tuesday, Dec. 1, after 12:00 PM, service will be adjusted.",
            window)).isNull();
    }

    @Test
    void thisWeekendIsTheSaturdayAndSundayOfTheWeekItWasPublished() {
        for (String published : new String[] {
            "2026-11-09T09:00:00-05:00", "2026-11-13T03:01:59-05:00", "2026-11-14T10:00:00-05:00",
            "2026-11-15T23:00:00-05:00"
        }) {
            assertThat(RegionalAlertTextDateParser.thisWeekend(
                "This weekend, GO buses replace UP Express trains due to planned construction.",
                OffsetDateTime.parse(published)))
                .as(published)
                .singleElement().satisfies(range -> {
                    assertThat(range.start()).isEqualTo(SATURDAY);
                    assertThat(range.endExclusive()).isEqualTo(MONDAY);
                });
        }
        assertThat(RegionalAlertTextDateParser.thisWeekend("Service changes this coming weekend.",
            OffsetDateTime.parse("2026-11-12T12:00:00-05:00"))).hasSize(1);
    }

    @Test
    void thisWeekendNeedsThePhraseAndAPublicationTime() {
        assertThat(RegionalAlertTextDateParser.thisWeekend("Weekend schedule in effect.",
            OffsetDateTime.parse("2026-11-12T12:00:00-05:00"))).isEmpty();
        assertThat(RegionalAlertTextDateParser.thisWeekend("This weekend, GO buses replace trains.", null)).isEmpty();
        // Stated dates are read by ranges(); "this weekend" adds nothing there.
        assertThat(RegionalAlertTextDateParser.ranges("This weekend, Nov. 21-22, GO buses replace trains.",
            OffsetDateTime.parse("2026-11-12T12:00:00-05:00"))).singleElement()
            .satisfies(range -> assertThat(range.start()).isEqualTo(OffsetDateTime.parse("2026-11-21T00:00:00-05:00")));
    }

    @Test
    void readsADayWrittenStraightAfterTheMonthsFullStop() {
        OffsetDateTime published = OffsetDateTime.parse("2026-11-24T14:00:00-05:00");

        assertThat(RegionalAlertTextDateParser.ranges("Dec.1 – Dec. 13: Service adjustments", published))
            .singleElement().satisfies(range -> {
                assertThat(range.start()).isEqualTo(OffsetDateTime.parse("2026-12-01T00:00:00-05:00"));
                assertThat(range.endExclusive()).isEqualTo(OffsetDateTime.parse("2026-12-14T00:00:00-05:00"));
            });
        assertThat(RegionalAlertTextDateParser.ranges("On Monday, Nov. 30 and Tuesday, Dec.1, service is adjusted.",
            published)).extracting(RegionalAlertTextDateParser.DateRange::start).containsExactly(
                OffsetDateTime.parse("2026-11-30T00:00:00-05:00"), OffsetDateTime.parse("2026-12-01T00:00:00-05:00"));
    }
}
