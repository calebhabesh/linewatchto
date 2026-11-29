package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;

class RegionalRunningSectionsTest {
    @Test
    void anEndWithAlternativeLastStopsReachesTheFartherOne() {
        var reading = RegionalRunningSections.read(
            "On Monday, Nov. 30 until 12:00 on Dec. 1, GO trains will run between Old Elm/Mount Joy GO to Unionville GO.",
            List.of("regional-st"));
        assertThat(reading.clean()).isTrue();
        assertThat(reading.running()).containsExactly(List.of("unionville", "old-elm"));
        assertThat(reading.closed()).containsExactly("union", "unionville");

        assertThat(RegionalRunningSections.read(
            "GO trains will run between Allandale Waterfront/Aurora and Downsview Park GO.", List.of("regional-br"))
            .closed()).containsExactly("union", "downsview-park");
    }

    @Test
    void readsEveryShapeMetrolinxHasPosted() {
        // Sentences without a space after the full stop, as Metrolinx often writes them.
        assertThat(RegionalRunningSections.read("On Saturday, Nov. 14 and Sunday, Nov. 15, GO trains will run between "
            + "Mount Pleasant and Mount Dennis GO.There will be select GO buses running between Stratford or Kitchener GO "
            + "and Hwy 407 Bus Terminal.", List.of("regional-ki")).closed())
            .containsExactly("union", "mount-dennis", "mount-pleasant", "stratford");
        assertThat(RegionalRunningSections.read("GO trains are running between Durham College Oshawa and Ajax GO on an "
            + "hourly schedule.", List.of("regional-le")).closed()).containsExactly("union", "ajax");
        assertThat(RegionalRunningSections.read("GO trains will run between Niagara Falls GO and Aldershot GO, and "
            + "between Oakville GO and Union Station.", List.of("regional-lw")).closed())
            .containsExactly("oakville", "aldershot");
        var only = RegionalRunningSections.read("GO trains will operate between Old Elm / Mount Joy GO and "
            + "Scarborough GO only.", List.of("regional-st"));
        assertThat(only.closed()).containsExactly("union", "kennedy");
        assertThat(only.only()).isTrue();
        // Sept. 19-20 Barrie: "as scheduled" trains to Allandale Waterfront, not only to Aurora.
        assertThat(RegionalRunningSections.read("GO trains will run as scheduled between Allandale Waterfront/Aurora "
            + "and Downsview Park GO.", List.of("regional-br")).closed()).containsExactly("union", "downsview-park");
        // A running section over the whole line closes nothing.
        var whole = RegionalRunningSections.read("GO trains will run between Old Elm GO and Union Station.",
            List.of("regional-st"));
        assertThat(whole.clean()).isTrue();
        assertThat(whole.closed()).isEmpty();
    }

    @Test
    void claimsNoSectionWhenTheEndsAreUnclear() {
        // Four stations joined by "and": which pairs run is for a model reading to decide.
        assertThat(RegionalRunningSections.read("GO trains will run between Niagara Falls GO and Aldershot GO and "
            + "Oakville GO and Union Station; however, some trains will not run.", List.of("regional-lw")).status())
            .isEqualTo(RegionalRunningSections.Status.AMBIGUOUS);
        assertThat(RegionalRunningSections.read("Stouffville trains will run between Old Elm/Mount Joy and Scarborough "
            + "GO only.", List.of("regional-le", "regional-st")).status())
            .isEqualTo(RegionalRunningSections.Status.AMBIGUOUS);
        assertThat(RegionalRunningSections.read("GO trains will run between Kitchener GO.", List.of("regional-ki"))
            .status()).isEqualTo(RegionalRunningSections.Status.AMBIGUOUS);
    }

    @Test
    void ignoresAddedTrainsAndBuses() {
        assertThat(RegionalRunningSections.read("Extra GO trains will run between Union Station and Exhibition GO.",
            List.of("regional-lw")).present()).isFalse();
        assertThat(RegionalRunningSections.read("GO bus service will run between Aurora GO and Allandale Waterfront GO.",
            List.of("regional-br")).present()).isFalse();
        assertThat(RegionalRunningSections.read("GO buses will replace trains.", List.of("regional-br")).present())
            .isFalse();
    }
}
