package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

/**
 * The words a closure or delay must rest on, held to every graded notice ({@link NoticeReadingCases}):
 * each way Metrolinx has said trains stopped is recognised, and nothing it has said about a station's
 * facilities, fares, or timetables is.
 */
class RegionalRailImpactTest {
    private static final List<NoticeReadingCases.Case> CASES = NoticeReadingCases.load();

    @Test
    void everyGradedClosureStatesOneInItsWords() {
        List<NoticeReadingCases.Case> closures = CASES.stream().filter(notice -> effects(notice).equals(Set.of("no-service"))).toList();
        assertThat(closures).hasSizeGreaterThanOrEqualTo(55);
        assertThat(closures).allSatisfy(notice -> assertThat(
            // A notice saying only where trains still run closes the rest; its sections are evidence of their own.
            RegionalRailImpact.statesClosure(notice.title(), notice.description())
                || !RegionalRunningSections.read(notice.description(), notice.lines()).closed().isEmpty())
            .as("%s: %s", notice.id(), notice.description()).isTrue());
    }

    @Test
    void noGradedNoticeAboutAnythingElseStatesAClosureOrADelay() {
        // Elevators, ramps, parking, washrooms, power outages, events, fares, retimings.
        List<NoticeReadingCases.Case> others = CASES.stream()
            .filter(notice -> Set.of("service-adjustment", "unknown").containsAll(effects(notice))).toList();
        assertThat(others).hasSizeGreaterThanOrEqualTo(40);
        assertThat(others).allSatisfy(notice -> {
            assertThat(RegionalRailImpact.statesClosure(notice.title(), notice.description()))
                .as("closure, %s: %s", notice.id(), notice.description()).isFalse();
            assertThat(RegionalRailImpact.statesDelay(notice.title(), notice.description()))
                .as("delay, %s: %s", notice.id(), notice.description()).isFalse();
        });
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "To protect the safety of everyone, trains will not service West Harbour GO until it is safe to resume service.",
        "The police investigation between Etobicoke North GO and Malton GO is ongoing and service is temporarily suspended.",
        "No GO train service at this station.",
        "UP Express service is not running to or from Union Station.",
        "GO buses replace train service, on the Stouffville line, due to planned construction.",
        "Northbound trains will proceed as far as Maple GO.",
        "Kitchener trains are temporarily bypassing Bloor GO.",
        "The elevator is out of service and trains will not stop at Rouge Hill GO.",
    })
    void recognisesTrainsStopping(String text) {
        assertThat(RegionalRailImpact.statesClosure("Notice", text)).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "The elevator connecting the tunnel to platforms 1 and 2 is out of service.",
        "Platforms 1 and 2 are currently inaccessible for customers needing a step-free path.",
        "There is no elevator access to the train platforms while the elevators are out of service.",
        "Bus connection:- MiWay #23 Lakeshore provides accessible service between Port Credit GO and Clarkson GO.",
        "The pedestrian tunnel connecting to the train platforms and the station building is closed Monday to Friday.",
        "The parking garage will be closed on Nov. 14 due to a planned closure.",
        "Until further notice, trains will not stop at platform 2; please use platform 1.",
        "The elevator is out of service due to the platform not in use at this time.",
        "Elevator service is suspended in the east tunnel.",
        "There will be no Station Ambassador service available today.",
        "Train and bus services are not impacted and will run as scheduled.",
        "Eastbound trains are bypassing Lisgar GO and Meadowvale GO.",
        "The 00:47 train departing Union Station to West Harbour GO will not run.",
    })
    void doesNotMistakeAnythingElseForTrainsStopping(String text) {
        assertThat(RegionalRailImpact.statesClosure("Notice", text)).isFalse();
    }

    /** One wording, one effect: what each way Metrolinx has put it plainly states. */
    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
        SUSPENDED | Delay | At this time eastbound GO train service is suspended.
        SUSPENDED | Update 3 | Eastbound service on the Lakeshore East line is still temporarily suspended.
        SUSPENDED | Update 4 | All service on the Lakeshore East line is now partially suspended.
        SUSPENDED | Barrie Line Service Adjusted | There is no Barrie line service at Union Station due to planned construction.
        SUSPENDED | UP Express service modified | UP Express service is not running to or from Union Station.
        SUSPENDED | UP Express | There will be no service between Weston and Pearson.
        SUSPENDED | Service adjusted | The last train departs at 21:40. GO buses will replace trains between Oakville GO and Aldershot GO.
        SKIPPED   | Freight train issue | GO trains will be unable to service Langstaff GO.
        SKIPPED   | Notice | Kitchener trains are temporarily bypassing Bloor GO.
        LATE      | Trains bypassing Lisgar GO | Eastbound trains are bypassing Lisgar GO and Meadowvale GO.
        LATE      | Police investigation | Trains will not be able to move through the area until given permission.
        LATE      | Person struck by a train | Trains will travel as far as possible and hold at stations.
        LATE      | Longer wait time between trains | You may have a longer than usual wait between UP Express trains.
        LATE      | Longer wait time between trains | You may have up to a 30 minute wait between UP trains until 17:30.
        LATE      | Corridor delay | Service is operating with delays across the corridor.
        LATE      | Train trip modified - Milton GO 07:00 - Union Station 08:03 | Customers can board the next train, with a 27 minute delay.
        TRIPS     | Train trip modified - Milton GO 07:00 - Union Station 08:03 | The Milton GO 07:00 - Union Station 08:03 train will run express from Erindale GO.
        TRIPS     | Dec. 11-12: Service adjustments | The 00:47 train departing Union Station will not run. GO buses will replace train service.
        POSSIBLE  | Barrie - Track conditions | All trains travelling northbound will proceed as far as Maple GO.
        POSSIBLE  | Today, service is adjusted on UP Express | GO buses will run direct between Pearson Airport and Union Station Bus Terminal.
        POSSIBLE  | Notice | Expect service to be slower this afternoon.
        UNSTATED  | Elevator out of service | The elevator to platform 3 is out of service.
        UNSTATED  | Website unavailable | Train and bus services are not impacted and will run as scheduled.
        POSSIBLE  | Update 2 - Milton - Signal Issue | The signal issue between Cooksville GO and Dixie GO is not resolved.
        UNSTATED  | Lakeshore East Service Adjustments | Hourly train service due to planned construction.
        UNSTATED  | Pedestrian bridge repairs | This will add an additional 10 minutes to your commute.
        """)
    void eachWordingStatesOneEffect(RegionalRailImpact.Stated stated, String title, String text) {
        assertThat(RegionalRailImpact.stated(title, text)).isEqualTo(stated);
    }

    @Test
    void namesTheStationsTrainsPass() {
        assertThat(RegionalReadingEvidence.stationsNotServed("Freight train issue near Langstaff GO",
            "GO trains will be unable to service Langstaff GO. GO shuttle buses run from Richmond Hill GO.",
            List.of("regional-rh"), List.of("richmond-hill"))).containsExactly("langstaff");
        assertThat(RegionalReadingEvidence.stationsNotServed("Notice", "Trains will not stop at this station.",
            List.of("regional-rh"), List.of("oriole"))).containsExactly("oriole");
    }

    @Test
    void tellsReplacementBusesFromABusRidersMayTake() {
        assertThat(CASES).filteredOn(notice -> notice.accept().stream().allMatch(accept ->
            accept.effects().contains("no-service") && accept.replacements() != null
                && Set.of("go-bus", "bus").containsAll(accept.replacements())))
            .hasSizeGreaterThanOrEqualTo(20).allSatisfy(notice -> assertThat(
                RegionalRailImpact.statesReplacementBuses(notice.title(), notice.description())).as(notice.id()).isTrue());
        assertThat(RegionalRailImpact.statesReplacementBuses("Elevator out of service",
            "Bus connection:- MiWay #23 Lakeshore provides accessible service between Port Credit GO and Clarkson GO.- "
                + "MiWay is a One Fare Program partner, meaning this bus ride is free.")).isFalse();
    }

    @Test
    void closesAWholeLineOnlyWhereANoticeSaysTheLineIsClosed() {
        // Every other graded closure is of part of its line; the running sections and tagged stations say which.
        assertThat(CASES).filteredOn(notice -> effects(notice).equals(Set.of("no-service"))).allSatisfy(notice -> {
            boolean wholeLine = notice.accept().stream().flatMap(accept -> accept.places().stream()).anyMatch(place ->
                List.of("corridor", "any").contains(place.kind()));
            if (!wholeLine) {
                assertThat(RegionalReadingEvidence.closesWholeLine(notice.title(), notice.description(), notice.lines()))
                    .as("%s: %s", notice.id(), notice.description()).isFalse();
            }
        });
        assertThat(RegionalReadingEvidence.closesWholeLine("Nov. 14-15: Service adjustments",
            "There will be no GO train service on the Barrie line. GO buses will run to Rutherford GO.", List.of("regional-br"))).isTrue();
        assertThat(RegionalReadingEvidence.closesWholeLine("Today, service is adjusted",
            "GO buses will run direct between Pearson Airport Terminal 1 and Union Station Bus Terminal.", List.of("regional-up"))).isTrue();
        assertThat(RegionalReadingEvidence.closesWholeLine("Barrie Line Service Adjusted Sept. 12- 21",
            "There is no Barrie line service at Union Station due to planned construction.", List.of("regional-br"))).isFalse();
        assertThat(RegionalReadingEvidence.closesWholeLine("Barrie and Stouffville line service adjustments",
            "There will be no GO train service on the Barrie line.", List.of("regional-br", "regional-st"))).isFalse();
    }

    private static Set<String> effects(NoticeReadingCases.Case notice) {
        return notice.accept().stream().flatMap(accept -> accept.effects().stream()).collect(Collectors.toSet());
    }
}
