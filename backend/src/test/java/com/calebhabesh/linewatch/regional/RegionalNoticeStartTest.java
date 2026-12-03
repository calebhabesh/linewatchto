package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.OffsetDateTime;
import org.junit.jupiter.api.Test;

/** Titles and bodies as Metrolinx published them, September to December 2026. */
class RegionalNoticeStartTest {
    private static final OffsetDateTime DEC_3 = OffsetDateTime.parse("2026-12-03T11:00:00-05:00");

    @Test
    void readsTheDayTheTitleNames() {
        assertThat(start("Dec. 5-6: Service adjustments", "GO buses will replace trains.")).isEqualTo("2026-12-05T05:00:00Z");
        assertThat(start("Dec. 18-19: Service adjustments", "On Friday, Dec. 18, trains will be adjusted."))
            .isEqualTo("2026-12-18T05:00:00Z");
        assertThat(start("Service Changes start Dec. 19", "Regular rail service will return starting January 4, 2027."))
            .isEqualTo("2026-12-19T05:00:00Z");
    }

    @Test
    void readsTheDayTheFirstSentenceStartsOn() {
        assertThat(start("Bus Route Modified - Route 92 – Whitby Santa Claus Parade",
            "On Saturday December 5th, Whitby will be hosting their annual Santa Claus Parade. Road closures will be in effect."))
            .isEqualTo("2026-12-05T05:00:00Z");
        assertThat(start("Bus route modified – Route 29, 31 and 33",
            "The City of Guelph will be hosting its annual Santa Claus Parade on Saturday, December 5th, between 4 p.m. and 8 p.m."))
            .isEqualTo("2026-12-05T05:00:00Z");
        assertThat(start("Temporary platform changes", "Starting Dec. 14 until end of service on Dec. 15, platforms change."))
            .isEqualTo("2026-12-14T05:00:00Z");
    }

    @Test
    void neverCallsANoticeInEffectUpcoming() {
        assertThat(start("Temporary stop relocation – Route 33", "The stop is out of service until December 21st, 2026.")).isNull();
        assertThat(start("Stop closed until Dec. 21", "Use the next stop.")).isNull();
        assertThat(start("Temporary stop closure", "The stop will reopen on Dec. 10.")).isNull();
        assertThat(start("Temporary stop closure", "The stop is closed for construction. On Dec. 10, work moves north.")).isNull();
        assertThat(start("Dec. 4-5: Service adjustments", "Tonight, there are some service adjustments.This weekend, more follow.")).isNull();
        assertThat(start("Bus delay – Route 33", "Buses on your route are approximately 50 minutes behind schedule.")).isNull();
    }

    @Test
    void aDayNotAfterThePostingOrTooFarAheadIsNotAStart() {
        assertThat(start("Dec.1 – Dec. 13: Service adjustments", "Trains will arrive up to four minutes earlier.")).isNull();
        // Two months past, so without a year it reads as next October.
        assertThat(start("Oct. 3: Stop relocation", "The stop has moved.")).isNull();
        assertThat(RegionalNoticeStart.statedAfter("Dec. 5-6: Service adjustments", "", null)).isNull();
        assertThat(start(null, null)).isNull();
    }

    private static OffsetDateTime start(String title, String description) {
        return RegionalNoticeStart.statedAfter(title, description, DEC_3);
    }
}
