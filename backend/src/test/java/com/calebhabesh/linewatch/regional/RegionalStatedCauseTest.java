package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

/** Wordings from Metrolinx notices, July to Dec. 2026; {@link NoticeReadingCasesTest} checks whole notices. */
class RegionalStatedCauseTest {
    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
        You may have a longer than usual wait between UP Express trains until 9:25 PM due to an equipment issue. | Equipment issue
        The train is delayed due to an earlier equipment issue on a train ahead. | Equipment issue
        This train will not run because of VIA train traffic. | VIA train traffic
        The train has been delayed as a result of a police investigation at Guildwood GO station, westbound trains may hold. | Police investigation
        The 10:34 PM train is delayed due to freight train traffic, the current delay is 40 minutes. | Freight train traffic
        The train is holding due to a person having been struck by an earlier train. | Person struck by a train
        The train is holding due to a police investigation on the tracks ahead. | Police investigation on the tracks
        Buses will be available due to an earlier vehicle on the tracks. Northbound buses run to Aurora GO. | Vehicle on the tracks
        This adjustment is being made due to crew constraints and will help reduce unexpected cancellations. | Crew constraints
        Service is delayed due to localized flooding between St. Catharines GO and Niagara Falls GO. | Localized flooding
        The 4:48 PM train is holding at Bloor GO due an equipment issue. | Equipment issue
        The train is late due to an earlier train delay caused by Welland Canal boat traffic. | Welland Canal boat traffic
        The train is late due to track congestion caused by track speed reductions. | Track congestion
        This weekend, GO buses replace UP Express trains for planned construction. | Planned construction
        On Saturday, planned construction is taking place on the Barrie line. Learn more about upcoming construction. | Planned construction
        There is a track switch issue between Danforth GO and Kennedy GO. | Track switch issue
        The signal issue between Barrie South GO and Bradford GO has been resolved and trains are running. | Signal issue
        The train with equipment issues at Downsview Park GO has been removed. | Equipment issues
        """)
    void readsTheCauseANoticeStates(String description, String cause) {
        assertThat(RegionalStatedCause.read("Service update", description)).isEqualTo(cause);
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
        Barrie - Equipment Issue | Equipment issue
        Final - Lakeshore West – Railway Crossing Issue | Railway crossing issue
        Final update - Lakeshore East - Unplanned track repairs completed | Unplanned track repairs
        Final update - Lakeshore East - Person struck by a train west of Long Branch GO | Person struck by a train
        Final - Lakeshore West – Bridge struck by a vehicle | Bridge struck by a vehicle
        Kitchener- Signal issue | Signal issue
        """)
    void readsTheCauseATitleNames(String title, String cause) {
        assertThat(RegionalStatedCause.read(title, "Our teams are working to resolve this issue quickly and safely."))
            .isEqualTo(cause);
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "Customers can expect delays.",
        "We do not anticipate any further delays due to this issue.",
        "The next train is due to arrive at 9:25 PM.",
        // What happened to service is not why.
        "Due to adjusted train service, station buildings and platforms may be busier than usual.",
        "Your connection may be missed due to train delays.",
        // Two causes: which one is behind the notice is not ours to pick.
        "The train is delayed due to an equipment issue. Expect another 20 minutes due to a signal issue.",
        // Not about the trains.
        "This schedule is subject to change due to weather conditions or unforeseen circumstances.",
        "Buses will experience longer than usual travel times due to heavy morning rush hour traffic.",
        "Learn more about this and upcoming construction on Lakeshore East."
    })
    void leavesOutACauseTheNoticeDoesNotClearlyState(String description) {
        assertThat(RegionalStatedCause.read("UP Express - Longer wait time between trains", description)).isNull();
    }

    @Test
    void ofTwoStatedCausesTheOneInTheTitleIsTheNotices() {
        assertThat(RegionalStatedCause.read("Lakeshore East - Unplanned track repairs",
            "Service is suspended due to unplanned track repairs. Westbound trains are late due to heavy customer volume."))
            .isEqualTo("Unplanned track repairs");
        // The fuller wording of one cause is not a second cause.
        assertThat(RegionalStatedCause.read("Service adjusted",
            "Service is adjusted due to construction. Trains will not run due to planned construction."))
            .isEqualTo("Planned construction");
    }

    @Test
    void aLabelIsAPhraseAndNotASentence() {
        assertThat(RegionalStatedCause.label("fire alarm was triggered")).isNull();
        assertThat(RegionalStatedCause.label("trains are holding")).isNull();
        // Except the one Metrolinx writes both ways.
        assertThat(RegionalStatedCause.label("Person has been struck by a train")).isEqualTo("Person struck by a train");
    }

    @Test
    void ridersSeeTheStatedCauseElseAFiledOneThatSaysWhy() {
        assertThat(RegionalStatedCause.forRiders("Equipment issue", "UNKNOWN_CAUSE")).isEqualTo("Equipment issue");
        // The notice's words are closer than the category it was filed under.
        assertThat(RegionalStatedCause.forRiders("Police investigation", "construction")).isEqualTo("Police investigation");
        assertThat(RegionalStatedCause.forRiders(null, "TECHNICAL_PROBLEM")).isEqualTo("Technical problem");
        assertThat(RegionalStatedCause.forRiders(null, "crew constraints")).isEqualTo("Crew constraints");
        for (String filed : new String[] {null, "", "UNKNOWN_CAUSE", "Other cause", "Train Delay", "Modified Trip", "Information"}) {
            assertThat(RegionalStatedCause.forRiders(null, filed)).as(filed).isEqualTo(RegionalStatedCause.UNKNOWN);
        }
    }
}
