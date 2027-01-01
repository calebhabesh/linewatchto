package com.calebhabesh.linewatch.reliability;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.reliability.ReliabilityIntervalCalculator.TimeRange;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

class ReliabilityRequestReadsTest {
    private static final LocalDate MON = LocalDate.parse("2026-11-23");
    private static final LocalDate TUE = MON.plusDays(1);
    private static final LocalDate WED = MON.plusDays(2);

    private final ReliabilityScheduleCapture schedule = mock(ReliabilityScheduleCapture.class);
    private final ReliabilityObservationRollup observed = mock(ReliabilityObservationRollup.class);
    private final ReliabilityRequestReads reads =
        new ReliabilityRequestReads("ttc", 2, null, List::of, schedule, observed);

    @Test
    void aWiderReadAnswersNarrowerDaysButNotDaysOutsideIt() {
        when(schedule.completeScheduleDays("ttc", MON, TUE)).thenReturn(Set.of(MON, TUE));
        when(schedule.completeScheduleDays("ttc", MON, WED)).thenReturn(Set.of(MON, TUE, WED));

        assertThat(reads.completeScheduleDays(MON, TUE)).containsExactlyInAnyOrder(MON, TUE);
        assertThat(reads.completeScheduleDays(TUE, TUE)).containsExactly(TUE);
        verify(schedule, times(1)).completeScheduleDays(any(), any(), any());

        assertThat(reads.completeScheduleDays(MON, WED)).contains(WED);
        verify(schedule, times(2)).completeScheduleDays(any(), any(), any());
    }

    @Test
    void aWiderReadAnswersNarrowerWindowsClippedButNotALaterEnd() {
        when(observed.observationWindows("ttc", at(6), at(12)))
            .thenReturn(List.of(new TimeRange(at(6), at(8)), new TimeRange(at(9), at(12))));
        when(observed.observationWindows("ttc", at(7), at(13)))
            .thenReturn(List.of(new TimeRange(at(7), at(13))));

        reads.observationWindows(at(6), at(12));
        assertThat(reads.observationWindows(at(7), at(10)))
            .containsExactly(new TimeRange(at(7), at(8)), new TimeRange(at(9), at(10)));
        assertThat(reads.observationWindows(at(10), at(10))).isEmpty();
        verify(observed, times(1)).observationWindows(any(), any(), any());

        assertThat(reads.observationWindows(at(7), at(13))).containsExactly(new TimeRange(at(7), at(13)));
        verify(observed, times(2)).observationWindows(any(), any(), any());
    }

    @Test
    void spansAreReusedOnlyForTheSameScopeAndDates() {
        for (int i = 0; i < 2; i++) {
            reads.serviceSpans(null, MON, WED);
            reads.serviceSpans("union", MON, WED);
            reads.serviceSpans(null, TUE, WED);
            reads.capturedAllSpans(MON, WED);
        }
        verify(schedule).serviceSpans("ttc", null, MON, WED);
        verify(schedule).serviceSpans("ttc", "union", MON, WED);
        verify(schedule).serviceSpans("ttc", null, TUE, WED);
        verify(schedule).capturedAllSpans("ttc", MON, WED);
        verifyNoMoreInteractions(schedule);
    }

    private static OffsetDateTime at(int hour) {
        return OffsetDateTime.parse("2026-11-24T%02d:00:00-05:00".formatted(hour));
    }
}
