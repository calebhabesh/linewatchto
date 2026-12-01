package com.calebhabesh.linewatch.ingestion;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

// Real TTC Live Alerts pairs (2026): the title stops at the first colon after the line label.
class TtcAlertTitlesTest {
    private static final String NIGHTLY_TITLE =
        "There will be no subway service between Bloor-Yonge and Osgoode stations, starting 11";
    private static final String NIGHTLY_HEADER = "Line 1 Yonge-University: There will be no subway service "
        + "between Bloor-Yonge and Osgoode stations, starting 11:59 p.m., nightly Monday, November 30 to "
        + "Thursday, December 3, due to planned track work. Shuttle buses will operate.";
    private static final String NIGHTLY_FULL = NIGHTLY_HEADER.substring("Line 1 Yonge-University: ".length());

    private static final String PLEASE_NOTE_TITLE = "There is no subway service between Lawrence West and "
        + "St George stations due to planned track work. Shuttle buses are running. Please note";
    private static final String PLEASE_NOTE_HEADER = "Line 1 Yonge-University: " + PLEASE_NOTE_TITLE
        + ": On Wednesday, August 12, subway service will end at 1:00 a.m. (early Thursday morning) to "
        + "accommodate customers leaving the concert at Rogers Stadium.";

    private static final String END_NIGHTLY_TITLE = "There is no subway service between Kipling and Jane "
        + "stations due to planned track work. Shuttle buses are running. Subway service on Line 2 between "
        + "Kipling and Jane stations will end nightly at 11";
    private static final String END_NIGHTLY_HEADER = "Line 2 Bloor-Danforth: " + END_NIGHTLY_TITLE
        + ":59 p.m. From Monday, October 19 to Friday, October 23 for planned track work.";

    private static final String STARTING_AT_HEADER = "Line 1 Yonge-University: Starting at 11:59 p.m. tonight, "
        + "Friday, August 14, and all day Saturday and Sunday, there will be no subway service between "
        + "Sheppard West and St Clair West stations due to planned track work. Shuttle buses will operate.";

    @Test
    void completesTitlesCutAtAColonFromTheHeaderWithoutItsLineLabel() {
        assertThat(TtcAlertTitles.fullTitle(NIGHTLY_TITLE, NIGHTLY_HEADER)).isEqualTo(NIGHTLY_FULL);
        assertThat(TtcAlertTitles.fullTitle(PLEASE_NOTE_TITLE, PLEASE_NOTE_HEADER))
            .startsWith(PLEASE_NOTE_TITLE + ": On Wednesday, August 12")
            .endsWith("Rogers Stadium.");
        assertThat(TtcAlertTitles.fullTitle(END_NIGHTLY_TITLE, END_NIGHTLY_HEADER))
            .endsWith("will end nightly at 11:59 p.m. From Monday, October 19 to Friday, October 23 for planned track work.");
        assertThat(TtcAlertTitles.fullTitle("Starting at 11", STARTING_AT_HEADER))
            .startsWith("Starting at 11:59 p.m. tonight, Friday, August 14")
            .doesNotContain("Line 1");
    }

    @Test
    void completesAHeaderWithoutALabelAndComparesCollapsedSpacing() {
        assertThat(TtcAlertTitles.fullTitle(
            "Elevator out of service at Union, starting 11",
            "Elevator out of service at Union, starting 11:00 a.m."
        )).isEqualTo("Elevator out of service at Union, starting 11:00 a.m.");
        assertThat(TtcAlertTitles.fullTitle(
            "There will be no subway service  between Kipling and Jane stations, starting 11",
            "Line 2 Bloor-Danforth: There will be no subway service between Kipling and Jane stations,\n"
                + "starting 11:59 p.m. nightly."
        )).isEqualTo("There will be no subway service between Kipling and Jane stations, starting 11:59 p.m. nightly.");
    }

    @Test
    void leavesTitlesTheHeaderDoesNotMeaningfullyContinue() {
        assertThat(TtcAlertTitles.fullTitle(NIGHTLY_TITLE, null)).isNull();
        assertThat(TtcAlertTitles.fullTitle(null, NIGHTLY_HEADER)).isNull();
        assertThat(TtcAlertTitles.fullTitle("  ", NIGHTLY_HEADER)).isNull();
        // Same wording: nothing to add.
        assertThat(TtcAlertTitles.fullTitle(
            "No service between Finch and Eglinton.",
            "Line 1 Yonge-University: No service between Finch and Eglinton."
        )).isNull();
        // The header only adds punctuation.
        assertThat(TtcAlertTitles.fullTitle("Delays at Union station", "Line 1: Delays at Union station.")).isNull();
        // The title would end inside a word.
        assertThat(TtcAlertTitles.fullTitle("Delays at Union stat", "Line 1: Delays at Union station.")).isNull();
        // Different wording.
        assertThat(TtcAlertTitles.fullTitle(NIGHTLY_TITLE, "Line 1: Trains are running with longer wait times."))
            .isNull();
        // A first colon too far in is not a line label.
        assertThat(TtcAlertTitles.fullTitle(
            "Shuttle buses are running, starting 11",
            "x".repeat(90) + ": Shuttle buses are running, starting 11:59 p.m."
        )).isNull();
        // A title taken from the header when TTC sent none.
        assertThat(TtcAlertTitles.fullTitle(NIGHTLY_HEADER, NIGHTLY_HEADER)).isNull();
    }

    @Test
    void displayTitlePrefersTheCompleteWording() {
        assertThat(TtcAlertTitles.displayTitle(NIGHTLY_TITLE, NIGHTLY_FULL)).isEqualTo(NIGHTLY_FULL);
        assertThat(TtcAlertTitles.displayTitle(NIGHTLY_TITLE, null)).isEqualTo(NIGHTLY_TITLE);
        assertThat(TtcAlertTitles.displayTitle(NIGHTLY_TITLE, " ")).isEqualTo(NIGHTLY_TITLE);
    }

    @Test
    void notificationTitleKeepsOnlyCompleteClauses() {
        assertThat(TtcAlertTitles.notificationTitle(NIGHTLY_TITLE, NIGHTLY_FULL))
            .isEqualTo("There will be no subway service between Bloor-Yonge and Osgoode stations");
        assertThat(TtcAlertTitles.notificationTitle(
            PLEASE_NOTE_TITLE, TtcAlertTitles.fullTitle(PLEASE_NOTE_TITLE, PLEASE_NOTE_HEADER)
        )).isEqualTo("There is no subway service between Lawrence West and St George stations due to planned "
            + "track work. Shuttle buses are running.");
        assertThat(TtcAlertTitles.notificationTitle(
            END_NIGHTLY_TITLE, TtcAlertTitles.fullTitle(END_NIGHTLY_TITLE, END_NIGHTLY_HEADER)
        )).isEqualTo("There is no subway service between Kipling and Jane stations due to planned track work. "
            + "Shuttle buses are running.");
    }

    @Test
    void notificationTitleFallsBackToTheCompleteWordingWhenNoClauseIsComplete() {
        String full = TtcAlertTitles.fullTitle("Starting at 11", STARTING_AT_HEADER);

        assertThat(TtcAlertTitles.notificationTitle("Starting at 11", full)).isEqualTo(full);
    }

    @Test
    void notificationTitleLeavesCompleteTitlesAndKeepsTheOlderTrimWithoutAHeader() {
        String complete = "There is no subway service between Finch and Eglinton due to a medical emergency";

        assertThat(TtcAlertTitles.notificationTitle(complete, complete + ". Shuttle buses are running."))
            .isEqualTo(complete);
        assertThat(TtcAlertTitles.notificationTitle(complete, null)).isEqualTo(complete);
        assertThat(TtcAlertTitles.notificationTitle(NIGHTLY_TITLE, null))
            .isEqualTo("There will be no subway service between Bloor-Yonge and Osgoode stations");
        assertThat(TtcAlertTitles.notificationTitle("Starting at 11", null)).isEqualTo("Starting at 11");
        assertThat(TtcAlertTitles.notificationTitle(null, NIGHTLY_FULL)).isNull();
    }

    @Test
    void sentenceEndsSkipStreetAbbreviationsAndLowercaseContinuations() {
        String title = "No service between St. Clair and Union stations from 6 a.m. to 11";
        String header = "Line 1: " + title + ":00 a.m. Shuttle buses are running.";

        assertThat(TtcAlertTitles.notificationTitle(title, TtcAlertTitles.fullTitle(title, header)))
            .isEqualTo(TtcAlertTitles.fullTitle(title, header));
    }

    @Test
    void looksCutOffFlagsDanglingHoursAndLeadIns() {
        assertThat(TtcAlertTitles.looksCutOff(NIGHTLY_TITLE)).isTrue();
        assertThat(TtcAlertTitles.looksCutOff(END_NIGHTLY_TITLE)).isTrue();
        assertThat(TtcAlertTitles.looksCutOff(PLEASE_NOTE_TITLE)).isTrue();
        assertThat(TtcAlertTitles.looksCutOff("Starting at 11")).isTrue();

        assertThat(TtcAlertTitles.looksCutOff("Delays on Line 1")).isFalse();
        assertThat(TtcAlertTitles.looksCutOff(
            "No service between Finch and Eglinton due to an emergency alarm on board a train")).isFalse();
        assertThat(TtcAlertTitles.looksCutOff("Service resumes at 11.")).isFalse();
        assertThat(TtcAlertTitles.looksCutOff("TTC service alert")).isFalse();
        assertThat(TtcAlertTitles.looksCutOff(null)).isFalse();
    }

    @Test
    void withoutDanglingStartDropsOnlyTheCutStartClause() {
        assertThat(TtcAlertTitles.withoutDanglingStart(NIGHTLY_TITLE))
            .isEqualTo("There will be no subway service between Bloor-Yonge and Osgoode stations");
        assertThat(TtcAlertTitles.withoutDanglingStart("Shuttle buses starting at 9"))
            .isEqualTo("Shuttle buses");
        assertThat(TtcAlertTitles.withoutDanglingStart("Starting at 11")).isEqualTo("Starting at 11");
        assertThat(TtcAlertTitles.withoutDanglingStart(END_NIGHTLY_TITLE)).isEqualTo(END_NIGHTLY_TITLE);
    }
}
