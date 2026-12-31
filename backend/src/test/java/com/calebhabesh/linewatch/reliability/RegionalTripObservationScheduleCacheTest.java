package com.calebhabesh.linewatch.reliability;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.regional.GoTripUpdateFeed;
import com.calebhabesh.linewatch.regional.MetrolinxProperties;
import com.calebhabesh.linewatch.regional.MetrolinxTripUpdateSnapshots;
import com.calebhabesh.linewatch.reliability.RegionalTripObservationRepository.ScheduledTripMeta;
import com.calebhabesh.linewatch.reliability.RegionalTripObservationRepository.TripObservationRow;
import java.time.Clock;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

/** The day's schedule is read when the active import or the service date changes, not on every poll. */
class RegionalTripObservationScheduleCacheTest {
    private static final LocalDate MONDAY = LocalDate.parse("2026-11-23");
    private static final LocalDate TUESDAY = LocalDate.parse("2026-11-24");

    private final RegionalTripObservationRepository repository = mock(RegionalTripObservationRepository.class);
    private final RegionalTripObservationService service = new RegionalTripObservationService(
        repository, mock(MetrolinxTripUpdateSnapshots.class), new MetrolinxProperties(),
        new ReliabilitySourcesProperties(), Clock.systemUTC());

    @BeforeEach
    void setUp() {
        when(repository.activeImportId("go")).thenReturn(Optional.of(1L));
        when(repository.activeScheduledTrips("go", MONDAY)).thenReturn(List.of(trip("regional-lw")));
        when(repository.activeScheduledTrips("go", TUESDAY)).thenReturn(List.of(trip("regional-le")));
    }

    @Test
    void repeatedPollsReadTheScheduleOnce() {
        assertThat(lineRecordedAt("2026-11-23T15:00:00Z")).isEqualTo("regional-lw");
        assertThat(lineRecordedAt("2026-11-23T15:00:30Z")).isEqualTo("regional-lw");
        verify(repository, times(1)).activeScheduledTrips(anyString(), any());
    }

    @Test
    void theServiceDateRollsOverAtHalfPastThree() {
        // 3:29 AM in Toronto still belongs to Monday; 3:30 AM is Tuesday.
        assertThat(lineRecordedAt("2026-11-24T08:29:00Z")).isEqualTo("regional-lw");
        assertThat(lineRecordedAt("2026-11-24T08:30:00Z")).isEqualTo("regional-le");
    }

    @Test
    void aNewImportIsReadAtTheNextPoll() {
        assertThat(lineRecordedAt("2026-11-23T15:00:00Z")).isEqualTo("regional-lw");
        when(repository.activeImportId("go")).thenReturn(Optional.of(2L));
        when(repository.activeScheduledTrips("go", MONDAY)).thenReturn(List.of(trip("regional-ki")));
        assertThat(lineRecordedAt("2026-11-23T15:00:30Z")).isEqualTo("regional-ki");
    }

    @Test
    void aScheduleReadWhileTheImportChangedIsNotKept() {
        when(repository.activeImportId("go")).thenReturn(Optional.of(1L), Optional.of(2L), Optional.of(2L));
        lineRecordedAt("2026-11-23T15:00:00Z");
        lineRecordedAt("2026-11-23T15:00:30Z");
        verify(repository, times(2)).activeScheduledTrips("go", MONDAY);
    }

    @SuppressWarnings("unchecked")
    private String lineRecordedAt(String instant) {
        service.recordGoFeed(new GoTripUpdateFeed(
            OffsetDateTime.parse(instant), List.of(new GoTripUpdateFeed.Trip("T-1", List.of())), List.of()));
        ArgumentCaptor<List<TripObservationRow>> rows = ArgumentCaptor.forClass(List.class);
        verify(repository, org.mockito.Mockito.atLeastOnce()).upsertObservations(rows.capture());
        return rows.getValue().getFirst().lineId();
    }

    private static ScheduledTripMeta trip(String lineId) {
        return new ScheduledTripMeta("T-1", lineId, "101", "exhibition", 30_600);
    }
}
