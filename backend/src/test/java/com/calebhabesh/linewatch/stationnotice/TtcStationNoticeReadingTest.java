package com.calebhabesh.linewatch.stationnotice;

import static org.assertj.core.api.Assertions.assertThat;

import com.calebhabesh.linewatch.stationnotice.TtcStationPageNoticeParser.DetectedNotice;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class TtcStationNoticeReadingTest {
    private static final LocalDate FIRST_SEEN = LocalDate.parse("2026-12-19");

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
        "The entrance is closed until March 31, 2027. | 2027-03-31",
        "Out of service beginning September 21, 2025 until the end of 2026. | 2026-12-31",
        "Closed until the end of February 2027 for repairs. | 2027-02-28",
        "Closed until January 5, then again until January 9. | 2027-01-09",
        "A power outage will take place overnight at Example Station on December 18, from 12:01 a.m. | 2026-12-18",
        "Work takes place on Saturday, January 3. | 2027-01-03",
    })
    void readsTheLastDayTheNoticeStates(String text, LocalDate expected) {
        assertThat(TtcStationNoticeReading.endDate(notice("", text), FIRST_SEEN)).contains(expected);
    }

    @ParameterizedTest
    @ValueSource(strings = {
        // A start, a target, and a season are not an end.
        "As early as December 31, 2026, the lot will no longer be managed by the TTC.",
        "Starting September 6, 2026, routes will board on the street.",
        "The project is set to be completed by Q4 2026.",
        "The entrance will be closed until Fall 2026.",
        "The entrance will be closed until further notice.",
        // Two dates: the day of the event is not plainly the last.
        "Work will take place on December 18. The next phase starts January 20.",
        "Closed until February 30, 2027.",
    })
    void claimsNoEndWhenTheWordsDoNotStateOne(String text) {
        assertThat(TtcStationNoticeReading.endDate(notice("", text), FIRST_SEEN)).isEmpty();
    }

    @Test
    void recognizesAGreetingOnlyAtTheStart() {
        assertThat(TtcStationNoticeReading.isGreeting(notice("Welcome to Example Station", "It has a new name."))).isTrue();
        assertThat(TtcStationNoticeReading.isGreeting(notice("", "Welcome to Example Station. It has a new name."))).isTrue();
        assertThat(TtcStationNoticeReading.isGreeting(notice("", "The west entrance is closed. Riders are welcome to use the east one."))).isFalse();
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
        "The parking lot closes after construction. | facility",
        "Due to construction, route 1 is relocated. | construction",
        "Route 1 will divert to Other Station. | service-change",
        "The escalator is out of service. | facility",
        "Some digital screens may be incorrect. | other",
    })
    void namesTheCategory(String text, String expected) {
        assertThat(TtcStationNoticeReading.category(notice("", text))).isEqualTo(expected);
    }

    private DetectedNotice notice(String heading, String text) {
        return new DetectedNotice(heading, text, "https://www.ttc.ca/subway-stations/example-station");
    }
}
