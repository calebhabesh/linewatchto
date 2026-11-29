package com.calebhabesh.linewatch.commute;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import java.util.List;
import org.junit.jupiter.api.Test;

class TimetableMathTest {
    @Test
    void regularServiceWaitsHalfTheHeadway() {
        int[] departures = {0, 300, 600, 900, 1200};

        assertThat(TimetableMath.expectedWait(departures, departures.length, 0, 1200).orElseThrow())
            .isCloseTo(150.0, within(0.01));
    }

    @Test
    void unevenServiceWaitsLongerThanHalfTheMeanHeadway() {
        // Gaps of 2 and 8 minutes: the mean headway is 5 min, but riders land in the long gap more often.
        int[] departures = {0, 120, 600, 720, 1200};

        double wait = TimetableMath.expectedWait(departures, departures.length, 0, 1200).orElseThrow();

        assertThat(wait).isCloseTo((120.0 * 120 + 480.0 * 480) / (2 * 600), within(0.01));
        assertThat(wait).isGreaterThan(150.0);
    }

    @Test
    void aWindowOpeningBeforeServiceStartsCountsFromAboutOneGapBeforeTheFirstTrain() {
        int[] departures = {3600, 3900, 4200, 4500};

        assertThat(TimetableMath.expectedWait(departures, departures.length, 0, 4500).orElseThrow())
            .isCloseTo(150.0, within(0.01));
    }

    @Test
    void usesTheFirstTrainAfterTheWindowForLateArrivals() {
        int[] departures = {0, 600, 1200};

        // Riders arriving in the first 600 s wait 300 s on average; later ones wait for the 1,200 s train.
        assertThat(TimetableMath.expectedWait(departures, departures.length, 0, 900).orElseThrow())
            .isCloseTo((600.0 * 300 + 300.0 * 450) / 900, within(0.01));
    }

    @Test
    void needsTwoDeparturesForAnEstimate() {
        assertThat(TimetableMath.expectedWait(new int[] {100}, 1, 0, 900)).isEmpty();
        assertThat(TimetableMath.expectedWait(new int[] {}, 0, 0, 900)).isEmpty();
    }

    @Test
    void medianAveragesTheMiddlePairOfAnEvenCount() {
        assertThat(TimetableMath.median(List.of(100, 300, 120, 200)).orElseThrow()).isEqualTo(160);
        assertThat(TimetableMath.median(List.of(5, 1, 3)).orElseThrow()).isEqualTo(3);
        assertThat(TimetableMath.median(List.of())).isEmpty();
    }
}
