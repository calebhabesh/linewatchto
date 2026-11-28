package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import com.calebhabesh.linewatch.regional.RegionalAlertClassification.LineAttribution;
import java.util.List;
import org.junit.jupiter.api.Test;

class RegionalLineAttributionTest {
    @Test
    void namesLinesListedBeforeLineOrCorridor() {
        assertThat(RegionalLineAttribution.namedLines(
            "Today, service is adjusted on Lakeshore East and the Kitchener, Barrie and Stouffville lines."))
            .containsExactly("regional-br", "regional-ki", "regional-le", "regional-st");
        assertThat(RegionalLineAttribution.namedLines("Kitchener and Barrie line service adjustments."))
            .containsExactly("regional-br", "regional-ki");
        assertThat(RegionalLineAttribution.namedLines("Milton line – Weather related track conditions"))
            .containsExactly("regional-mi");
        assertThat(RegionalLineAttribution.namedLines("Delays in the Richmond Hill corridor"))
            .containsExactly("regional-rh");
    }

    @Test
    void namesLinesWhoseNamesNoStationSharesWithoutTheWordLine() {
        assertThat(RegionalLineAttribution.namedLines("Oct. 17-18: Service adjustments on Lakeshore West"))
            .containsExactly("regional-lw");
        assertThat(RegionalLineAttribution.namedLines("Connect to the Union Pearson Express at Weston GO."))
            .containsExactly("regional-up");
        assertThat(RegionalLineAttribution.namedLines("UP Express - Longer wait time between trains"))
            .containsExactly("regional-up");
    }

    @Test
    void stationsNamedLikeTheirLinesAreNotLines() {
        assertThat(RegionalLineAttribution.namedLines(
            "There will be select GO buses running between Stratford or Kitchener GO to Georgetown GO. "
                + "Elevator out of service at Barrie South GO, Milton GO and Richmond Hill GO. "
                + "Connect to TTC Line 1 at Union Station.")).isEmpty();
    }

    @Test
    void tagsTheTitleDoesNotNameAreAudiencesOfACrossPost() {
        var attributed = RegionalLineAttribution.attribute(
            List.of("regional-br", "regional-ki", "regional-le", "regional-st"),
            "Oct. 17-18: Service adjustments on Lakeshore West",
            "This weekend, service is adjusted on Lakeshore West due to planned construction. "
                + "Some stations will have no GO Transit service.");

        assertThat(attributed.lineIds()).containsExactly("regional-lw");
        assertThat(attributed.attribution()).isEqualTo(new LineAttribution(
            List.of("regional-br", "regional-ki", "regional-le", "regional-st"),
            List.of("regional-br", "regional-ki", "regional-le", "regional-st"), LineAttribution.TITLE_LINES));
    }

    @Test
    void keepsATaggedLineTheNoticeStillDescribes() {
        String title = "UP Express - Track issue near Weston";
        var described = RegionalLineAttribution.attribute(List.of("regional-up", "regional-ki"), title,
            "Kitchener line trains are also delayed.");
        var byStation = RegionalLineAttribution.attribute(List.of("regional-up", "regional-ki"), title,
            "Trains are holding at Malton GO.");
        var sharedStationOnly = RegionalLineAttribution.attribute(List.of("regional-up", "regional-ki"), title,
            "Trains are holding at Bloor GO.");

        assertThat(described.lineIds()).containsExactly("regional-up", "regional-ki");
        assertThat(byStation.lineIds()).containsExactly("regional-up", "regional-ki");
        assertThat(sharedStationOnly.lineIds()).containsExactly("regional-up");
        assertThat(sharedStationOnly.attribution().audienceLineIds()).containsExactly("regional-ki");
    }

    @Test
    void readsAudienceWordingWhenTheTitleNamesNoLine() {
        var attributed = RegionalLineAttribution.attribute(List.of("regional-br", "regional-ki"),
            "Nov. 30-Dec. 1: Service adjustments",
            "If you are looking to connect to the Stouffville line today, there is no GO train service between "
                + "Union Station and Unionville GO.");

        assertThat(attributed.lineIds()).containsExactly("regional-st");
        assertThat(attributed.attribution().basis()).isEqualTo(LineAttribution.AUDIENCE_WORDING);
    }

    @Test
    void keepsTheTagsWhenTheWordsNameNoOtherLine() {
        List<String> tags = List.of("regional-le");
        var untitled = RegionalLineAttribution.attribute(tags, "Nov. 28-29: Service adjustments",
            "There will be no GO train service on Lakeshore East.");
        var ownConnection = RegionalLineAttribution.attribute(List.of("regional-ki"), "Service adjustments",
            "If you are looking to connect to the Kitchener line, take GO buses from Bramalea GO.");
        // Network-wide wording on one line's copy is not addressed to that line's riders about others.
        var holiday = RegionalLineAttribution.attribute(tags,
            "We are running on a Saturday schedule on September 7 for Labour Day",
            "There will be no GO train service on Richmond Hill or Milton lines.");

        assertThat(untitled).isEqualTo(new RegionalLineAttribution.Attributed(tags, LineAttribution.sourceTags(tags)));
        assertThat(ownConnection.lineIds()).containsExactly("regional-ki");
        assertThat(holiday.lineIds()).containsExactly("regional-le");
        assertThat(RegionalLineAttribution.attribute(List.of(), "Lakeshore East service adjustments", "").lineIds())
            .isEmpty();
    }

    @Test
    void aClosureIsUnconfirmedOnALineWhenTheNoticeDescribesOnlyOthers() {
        String body = "There will be no GO train service on Lakeshore East or the Stouffville line.";

        assertThat(RegionalLineAttribution.unconfirmed("Nov. 28-29: Service adjustments", body, "regional-ki"))
            .isEqualTo("Posted for this line, but describes the Lakeshore East Line and Stouffville Line");
        assertThat(RegionalLineAttribution.unconfirmed("Nov. 28-29: Service adjustments", body, "regional-le")).isNull();
        assertThat(RegionalLineAttribution.unconfirmed("Service adjustments",
            "No GO train service between Bramalea GO and Union Station. Connect to UP Express at Weston GO.",
            "regional-ki")).as("a station on the line confirms it").isNull();
        assertThat(RegionalLineAttribution.unconfirmed("Service adjustments",
            "No GO train service to Union Station. Connect to UP Express.", "regional-ki"))
            .as("Union is on every line and confirms none").isNotNull();
        assertThat(RegionalLineAttribution.unconfirmed("Service suspended", "Trains are not running.", "regional-ki"))
            .as("a notice naming no line leaves its tags standing").isNull();
    }
}
