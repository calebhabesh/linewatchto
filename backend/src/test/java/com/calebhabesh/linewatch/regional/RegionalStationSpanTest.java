package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;

/** Wording below follows published Metrolinx notices. */
class RegionalStationSpanTest {

    @Test
    void namedTripTowardUnionRunsInboundAndNamesItsTerminal() {
        var span = RegionalStationSpan.describe(alert("regional-br", "delay",
            "Update 1 - Train trip reinstated - Allandale Waterfront GO 7:08 AM - Union Station 8:54 AM",
            "The Allandale Waterfront GO 7:08 AM - Union Station 8:54 AM train will be reinstated at Aurora GO "
                + "scheduled to depart at 8:01 AM with an estimated delay of 15 to 20 minutes.",
            List.of("aurora", "allandale-waterfront")));

        assertThat(span.displayLocation()).isEqualTo("Allandale Waterfront → Aurora");
        assertThat(span.displayDirection()).isEqualTo("Towards Union Station");
    }

    @Test
    void namedTripAwayFromUnionRunsOutbound() {
        var span = RegionalStationSpan.describe(alert("regional-br", "suspension",
            "Modified service - Maple GO to Aurora GO",
            "The Union Station 12:54 PM - Aurora GO 1:44 PM train will end at Maple GO. "
                + "Northbound - A GO bus shuttle will be making all stops to Aurora GO.",
            List.of("maple", "king-city", "aurora")));

        assertThat(span.displayLocation()).isEqualTo("Maple → Aurora");
        assertThat(span.displayDirection()).isEqualTo("Towards Aurora");
    }

    @Test
    void singleStationTripKeepsTheStationAndStatesDirection() {
        var span = RegionalStationSpan.describe(alert("regional-ki", "delay",
            "Train delay - Stratford GO 6:16 AM - Union Station 8:47 AM",
            "The Stratford GO 6:16 AM - Union Station 8:47 AM train is estimated to be delayed 30 minutes "
                + "from Stratford GO due to an operational issue.",
            List.of("stratford")));

        assertThat(span.displayLocation()).isEqualTo("Stratford");
        assertThat(span.displayDirection()).isEqualTo("Towards Union Station");
    }

    @Test
    void trackConditionsAffectEveryTrainThroughTheArea() {
        var span = RegionalStationSpan.describe(alert("regional-ki", "delay",
            "Kitchener Line – Track speed reductions",
            "Due to the track conditions between Kitchener GO and Stratford GO, trains will require to operate "
                + "at reduced speeds. As a result, trips may experience delays of up 20 minutes.",
            List.of("kitchener", "stratford")));

        assertThat(span.displayLocation()).isEqualTo("Kitchener ⇄ Stratford");
        assertThat(span.displayDirection()).isNull();
    }

    @Test
    void signalIssueAffectsBothDirections() {
        var span = RegionalStationSpan.describe(alert("regional-mi", "delay",
            "Milton - Signal issue",
            "There is a signal issue between Streetsville GO and Cooksville GO. Repair personnel are working on "
                + "the problem, but there will be delays of up to 30 minutes until the situation is resolved.",
            List.of("cooksville", "erindale", "streetsville")));

        assertThat(span.displayLocation()).isEqualTo("Cooksville ⇄ Streetsville");
    }

    @Test
    void plannedClosureWithEveningTimingStillAffectsBothDirections() {
        var span = RegionalStationSpan.describe(alert("regional-lw", "planned-closure",
            "Oct. 24-25: Lakeshore West service adjustments",
            "After 9:00 PM there will be no GO train service between Aldershot GO and Union Station.",
            List.of("union", "aldershot")));

        assertThat(span.displayLocation()).isEqualTo("Union ⇄ Aldershot");
    }

    @Test
    void oneNamedDirectionWithoutATripStaysUnspecified() {
        var span = RegionalStationSpan.describe(alert("regional-le", "delay",
            "Lakeshore East trains operating with delays",
            "Eastbound trains are delayed between Pickering GO and Whitby GO.",
            List.of("pickering", "ajax", "whitby")));

        assertThat(span.displayLocation()).isEqualTo("Pickering to Whitby");
        assertThat(span.displayDirection()).isNull();
    }

    @Test
    void unresolvedTripTimingStaysUnspecified() {
        var span = RegionalStationSpan.describe(alert("regional-le", "delay",
            "Lakeshore East train delayed",
            "The 5:10 PM train is delayed between Pickering GO and Whitby GO.",
            List.of("pickering", "whitby")));

        assertThat(span.displayLocation()).isEqualTo("Pickering to Whitby");
    }

    @Test
    void tripsInOppositeDirectionsStayUnspecified() {
        var span = RegionalStationSpan.describe(alert("regional-mi", "delay",
            "Milton trains delayed",
            "The Milton GO 7:00 AM - Union Station 8:03 AM train and the Union Station 4:30 PM - Milton GO "
                + "5:31 PM train are delayed between Erindale GO and Cooksville GO.",
            List.of("cooksville", "erindale")));

        assertThat(span.displayLocation()).isEqualTo("Cooksville to Erindale");
        assertThat(span.displayDirection()).isNull();
    }

    @Test
    void noServiceBetweenStationsAffectsBothDirectionsDespiteListedTrips() {
        var span = RegionalStationSpan.describe(alert("regional-lw", "suspension",
            "Starting Tonight, Service Will Be Adjusted On Lakeshore West Due To Planned Construction",
            "The 11:24 PM train departing West Harbour GO to Union Station will not run. If you're travelling "
                + "westbound from Union Station to Port Credit GO, there will be GO bus service. There will be "
                + "no GO train service between Aldershot GO and Union Station.",
            List.of("union", "aldershot")));

        assertThat(span.displayLocation()).isEqualTo("Union ⇄ Aldershot");
        assertThat(span.displayDirection()).isNull();
    }

    @Test
    void cancelledTripsWithoutAServiceGapStayUnspecified() {
        var span = RegionalStationSpan.describe(alert("regional-lw", "suspension",
            "Lakeshore West trips cancelled",
            "The 11:24 PM train departing West Harbour GO to Union Station will not run.",
            List.of("union", "west-harbour")));

        assertThat(span.displayLocation()).endsWith(" to West Harbour");
    }

    @Test
    void aWholeLineImpactNamesTheLinesTerminalsLikeAnyOtherSpan() {
        var closure = alert("regional-up", "planned-closure", "Tonight, there are some late-evening service adjustments.",
            "This weekend, GO buses replace UP Express trains due to planned construction. GO buses will run direct "
                + "between Union Station Bus Terminal and Pearson Airport Terminal 1.", List.of());

        assertThat(RegionalStationSpan.coversWholeLine(closure)).isTrue();
        assertThat(RegionalStationSpan.describe(closure).displayLocation()).isEqualTo("Union ⇄ Pearson Airport");

        // Without mapped track the impact keeps the line name and is not called whole-line.
        var advisory = alert("regional-up", "advisory", "UP Express update", "Service changes this weekend.", List.of());
        assertThat(RegionalStationSpan.coversWholeLine(advisory)).isFalse();
        assertThat(RegionalStationSpan.describe(advisory).displayLocation()).isEqualTo("UP Express");
    }

    @Test
    void aNoticeListingEveryStopOfItsLineIsWholeLine() {
        var waits = alert("regional-up", "delay", "UP Express - Longer wait time between trains",
            "You may have up to a 20 minute wait between UP trains until 7:00 PM due to an equipment issue.",
            List.of("union", "bloor", "mount-dennis", "weston", "pearson-airport"));
        assertThat(RegionalStationSpan.coversWholeLine(waits)).isTrue();
        // The time is when the waits end, not when a train runs: every train is affected.
        assertThat(RegionalStationSpan.describe(waits).displayLocation()).isEqualTo("Union ⇄ Pearson Airport");
        assertThat(RegionalStationSpan.describe(waits).displayDirection()).isNull();

        // Both terminals bound the whole line too; one stop short does not.
        assertThat(RegionalStationSpan.coversWholeLine(alert("regional-le", "planned-closure", "Service adjustments",
            "There will be no GO train service between Union Station and Durham College Oshawa GO.",
            List.of("union", "durham-college-oshawa")))).isTrue();
        assertThat(RegionalStationSpan.coversWholeLine(alert("regional-le", "planned-closure", "Service adjustments",
            "There will be no GO train service between Union Station and Whitby GO.",
            List.of("union", "whitby")))).isFalse();
    }

    /** Dec. 18: "longer waits ... until 9:25 PM" on the whole line showed a dash, as if it might be one train. */
    @Test
    void theTimeAWholeLineImpactEndsIsNotATrain() {
        for (String text : List.of(
            "You may have a longer than usual wait between UP Express trains until 9:25 PM due to an equipment issue.",
            "You may have a longer than usual wait between UP Express trains until approximately 12:00 PM due to a person being struck by a train.",
            "You may have up to a 20 minute wait between UP trains until 7:00 p.m. UP Express train service then returns to normal."
        )) {
            var waits = alert("regional-up", "delay", "UP Express - Longer wait time between trains", text, List.of());
            assertThat(RegionalStationSpan.describe(waits).displayLocation()).as(text).isEqualTo("Union ⇄ Pearson Airport");
        }
        for (String text : List.of(
            // Any other time may be a train's.
            "You may have a longer wait between UP Express trains from 8:00 PM until 9:25 PM.",
            // One train, or one direction.
            "The UP Express train is holding until 9:25 PM due to an equipment issue.",
            "The next UP Express train will not depart until 9:25 PM.",
            "Eastbound UP Express trains are running with longer waits until 9:25 PM."
        )) {
            var unclear = alert("regional-up", "delay", "UP Express - Longer wait time between trains", text, List.of());
            assertThat(RegionalStationSpan.describe(unclear).displayLocation()).as(text).isEqualTo("Union to Pearson Airport");
        }
        // Part of a line keeps the caution: a short stretch with a time is usually one held train.
        var section = alert("regional-le", "delay", "Lakeshore East delays",
            "Expect delays between Pickering GO and Whitby GO until 5:10 PM.", List.of("pickering", "ajax", "whitby"));
        assertThat(RegionalStationSpan.describe(section).displayLocation()).isEqualTo("Pickering to Whitby");
    }

    @Test
    void oneTrainRunningTheLinesLengthIsNotTheEntireLine() {
        var trip = alert("regional-st", "delay", "Train cancelled - Union Station 4:30 PM - Old Elm GO 5:43 PM",
            "The Union Station 4:30 PM - Old Elm GO 5:43 PM train has been cancelled due to an operational issue.",
            List.of("union", "kennedy", "agincourt", "milliken", "unionville", "centennial", "markham", "mount-joy",
                "stouffville", "old-elm"));
        assertThat(RegionalStationSpan.coversWholeLine(trip)).isFalse();
        assertThat(RegionalStationSpan.describe(trip).displayLocation()).isEqualTo("Union → Old Elm");
        assertThat(RegionalStationSpan.describe(trip).displayDirection()).isEqualTo("Towards Old Elm");
    }

    @Test
    void aWholeLineNoticeAboutOneDirectionRunsThatWay() {
        var outbound = RegionalStationSpan.describe(alert("regional-le", "suspension", "Lakeshore East - Track issue",
            "At this time eastbound GO train service is suspended.", List.of()));
        assertThat(outbound.displayLocation()).isEqualTo("Union → Durham College Oshawa");
        assertThat(outbound.displayDirection()).isEqualTo("Towards Durham College Oshawa");

        var inbound = RegionalStationSpan.describe(alert("regional-le", "delay", "Lakeshore East - Track issue",
            "Westbound trains are experiencing significant delays.", List.of()));
        assertThat(inbound.displayLocation()).isEqualTo("Durham College Oshawa → Union");
        assertThat(inbound.displayDirection()).isEqualTo("Towards Union Station");
    }

    @Test
    void aWholeLineNoticeThatOnlyMentionsADirectionClaimsNone() {
        for (String text : List.of(
            "Customers may take the next eastbound train.",
            "Eastbound GO train service is suspended. Westbound trains are running as scheduled.",
            "Eastbound trains are running as scheduled.",
            "Northbound trains are delayed."
        )) {
            var span = RegionalStationSpan.describe(
                alert("regional-le", "delay", "Lakeshore East - Track issue", text, List.of()));
            assertThat(span.displayLocation()).as(text).isEqualTo("Union to Durham College Oshawa");
            assertThat(span.displayDirection()).as(text).isNull();
        }
    }

    private static RegionalNormalizedAlert alert(
        String lineId, String impactKind, String title, String description, List<String> stationIds
    ) {
        return new RegionalNormalizedAlert(
            "alert-" + lineId, MetrolinxSourceSystem.GO_SERVICE_ALERTS, "source", lineId, impactKind,
            title, description, "Operational issue", OffsetDateTime.parse("2026-10-22T10:00:00Z"), null,
            // Span alerts carry the track between their stations, as the normalizer produces them.
            OffsetDateTime.parse("2026-10-22T10:05:00Z"), stationIds,
            "advisory".equals(impactKind) ? List.of() : RegionalNetworkCatalog.segmentIds(lineId, stationIds), ""
        );
    }
}
