package com.calebhabesh.linewatch.surfacearrival;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleReadRepository;
import java.sql.ResultSet;
import java.time.Duration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

class TtcSurfaceScheduledArrivalRepositoryTest {
    @Test
    void readsAfterMidnightDeparturesUsingSingleCalendarAndDepartureQuery() throws Exception {
        var jdbc = mock(NamedParameterJdbcTemplate.class);
        var schedules = mock(GtfsScheduleReadRepository.class);
        when(schedules.findActiveImportId()).thenReturn(Optional.of(42L));
        when(jdbc.query(anyString(), anyMap(), org.mockito.ArgumentMatchers.<RowMapper<SurfaceArrivalRecord>>any()))
            .thenAnswer(call -> {
                String sql = call.getArgument(0);
                Map<String, Object> params = call.getArgument(1);
                assertThat(sql)
                    .contains("gtfs_services")
                    .contains("gtfs_service_exceptions")
                    .contains("exception_type = 1")
                    .contains("exception_type = 2");
                assertThat(params)
                    .containsEntry("importId", 42L)
                    .containsEntry("stationId", "york-mills")
                    .containsEntry("date0", LocalDate.parse("2026-09-14"))
                    .containsEntry("from0", 24 * 3600 + 30 * 60)
                    .containsEntry("until0", 26 * 3600 + 30 * 60)
                    .containsEntry("date1", LocalDate.parse("2026-09-15"))
                    .containsEntry("from1", 30 * 60)
                    .containsEntry("until1", 2 * 3600 + 30 * 60)
                    .doesNotContainKey("date2");
                ResultSet rs = mock(ResultSet.class);
                when(rs.getObject("service_date", LocalDate.class)).thenReturn(LocalDate.parse("2026-09-14"));
                when(rs.getInt("departure_seconds")).thenReturn(25 * 3600);
                when(rs.getString("route_short_name")).thenReturn("995");
                when(rs.getString("trip_id")).thenReturn("night-995");
                RowMapper<SurfaceArrivalRecord> mapper = call.getArgument(2);
                return List.of(mapper.mapRow(rs, 0));
            });

        var repository = new TtcSurfaceScheduledArrivalRepository(jdbc, schedules);
        var rows = repository.arrivals("york-mills", OffsetDateTime.parse("2026-09-15T00:30:00-04:00"), Duration.ofHours(2));

        assertThat(rows).singleElement().satisfies(row -> {
            assertThat(row.scheduledAt()).isEqualTo(OffsetDateTime.parse("2026-09-15T01:00:00-04:00"));
            assertThat(row.predictedAt()).isNull();
            assertThat(row.status()).isEqualTo("scheduled");
        });
        verify(schedules, times(1)).findActiveImportId();
        verify(schedules, never()).findActiveServiceIds(anyLong(), any());
        verify(jdbc, times(1)).query(anyString(), anyMap(), org.mockito.ArgumentMatchers.<RowMapper<SurfaceArrivalRecord>>any());
    }

    @Test
    void readsAStopsAfterMidnightDeparturesFromThePreviousTorontoServiceDay() throws Exception {
        var jdbc = mock(NamedParameterJdbcTemplate.class);
        var schedules = mock(GtfsScheduleReadRepository.class);
        when(schedules.findActiveImportId()).thenReturn(Optional.of(42L));
        when(jdbc.query(anyString(), anyMap(), org.mockito.ArgumentMatchers.<RowMapper<TtcSurfaceStopArrival>>any()))
            .thenAnswer(call -> {
                Map<String, Object> params = call.getArgument(1);
                assertThat(params)
                    .containsEntry("importId", 42L)
                    .containsEntry("stopId", "2120")
                    .containsEntry("date0", LocalDate.parse("2026-09-14"))
                    .containsEntry("from0", 24 * 3600 + 30 * 60)
                    .containsEntry("until0", 26 * 3600 + 30 * 60)
                    .containsEntry("date1", LocalDate.parse("2026-09-15"))
                    .containsEntry("from1", 30 * 60)
                    .containsEntry("until1", 2 * 3600 + 30 * 60)
                    .doesNotContainKey("date2");
                ResultSet rs = mock(ResultSet.class);
                when(rs.getObject("service_date", LocalDate.class)).thenReturn(LocalDate.parse("2026-09-14"));
                when(rs.getInt("departure_seconds")).thenReturn(24 * 3600 + 50 * 60);
                when(rs.getString("route_short_name")).thenReturn("304");
                when(rs.getString("trip_headsign")).thenReturn("West - 304 King");
                when(rs.getString("trip_id")).thenReturn("night-1");
                RowMapper<TtcSurfaceStopArrival> mapper = call.getArgument(2);
                return List.of(mapper.mapRow(rs, 0));
            });

        var rows = new TtcSurfaceScheduledArrivalRepository(jdbc, schedules)
            .stopArrivals("2120", OffsetDateTime.parse("2026-09-15T00:30:00-04:00"), Duration.ofHours(2));

        assertThat(rows).singleElement().satisfies(row -> {
            assertThat(row.scheduledAt()).isEqualTo(OffsetDateTime.parse("2026-09-15T00:50:00-04:00"));
            assertThat(row.predictedAt()).isNull();
            assertThat(row.status()).isEqualTo("scheduled");
        });
        verify(schedules, times(1)).findActiveImportId();
        verify(schedules, never()).findActiveServiceIds(anyLong(), any());
        verify(jdbc, times(1)).query(anyString(), anyMap(), org.mockito.ArgumentMatchers.<RowMapper<TtcSurfaceStopArrival>>any());
    }

    @Test
    void stopArrivalsWithKnownImportSkipsActiveImportLookupAndBuildsThreeDayWindowFor24HourLookahead() throws Exception {
        var jdbc = mock(NamedParameterJdbcTemplate.class);
        var schedules = mock(GtfsScheduleReadRepository.class);
        when(jdbc.query(anyString(), anyMap(), org.mockito.ArgumentMatchers.<RowMapper<TtcSurfaceStopArrival>>any()))
            .thenAnswer(call -> {
                Map<String, Object> params = call.getArgument(1);
                assertThat(params)
                    .containsEntry("importId", 7L)
                    .containsEntry("stopId", "2120")
                    .containsEntry("date0", LocalDate.parse("2026-09-14"))
                    .containsEntry("from0", 34 * 3600)
                    .containsEntry("until0", 58 * 3600)
                    .containsEntry("date1", LocalDate.parse("2026-09-15"))
                    .containsEntry("from1", 10 * 3600)
                    .containsEntry("until1", 34 * 3600)
                    .containsEntry("date2", LocalDate.parse("2026-09-16"))
                    .containsEntry("from2", 0)
                    .containsEntry("until2", 10 * 3600)
                    .doesNotContainKey("date3");
                return List.of();
            });

        var rows = new TtcSurfaceScheduledArrivalRepository(jdbc, schedules)
            .stopArrivals(7L, "2120", OffsetDateTime.parse("2026-09-15T10:00:00-04:00"), Duration.ofHours(24));

        assertThat(rows).isEmpty();
        verifyNoInteractions(schedules);
        verify(jdbc, times(1)).query(anyString(), anyMap(), org.mockito.ArgumentMatchers.<RowMapper<TtcSurfaceStopArrival>>any());
    }

    @Test
    void sortsCombinedResultsByScheduledInstantThenTripId() throws Exception {
        var jdbc = mock(NamedParameterJdbcTemplate.class);
        var schedules = mock(GtfsScheduleReadRepository.class);
        when(jdbc.query(anyString(), anyMap(), org.mockito.ArgumentMatchers.<RowMapper<TtcSurfaceStopArrival>>any()))
            .thenAnswer(call -> {
                RowMapper<TtcSurfaceStopArrival> mapper = call.getArgument(2);
                ResultSet yesterdayTie = mock(ResultSet.class);
                when(yesterdayTie.getObject("service_date", LocalDate.class)).thenReturn(LocalDate.parse("2026-09-14"));
                when(yesterdayTie.getInt("departure_seconds")).thenReturn(24 * 3600 + 30 * 60);
                when(yesterdayTie.getString("trip_id")).thenReturn("trip-z");
                ResultSet todayTie = mock(ResultSet.class);
                when(todayTie.getObject("service_date", LocalDate.class)).thenReturn(LocalDate.parse("2026-09-15"));
                when(todayTie.getInt("departure_seconds")).thenReturn(30 * 60);
                when(todayTie.getString("trip_id")).thenReturn("trip-a");
                ResultSet earlier = mock(ResultSet.class);
                when(earlier.getObject("service_date", LocalDate.class)).thenReturn(LocalDate.parse("2026-09-15"));
                when(earlier.getInt("departure_seconds")).thenReturn(20 * 60);
                when(earlier.getString("trip_id")).thenReturn("trip-m");
                return List.of(
                    mapper.mapRow(yesterdayTie, 0),
                    mapper.mapRow(todayTie, 1),
                    mapper.mapRow(earlier, 2)
                );
            });

        var rows = new TtcSurfaceScheduledArrivalRepository(jdbc, schedules)
            .stopArrivals(7L, "2120", OffsetDateTime.parse("2026-09-15T00:15:00-04:00"), Duration.ofHours(1));

        assertThat(rows).extracting(TtcSurfaceStopArrival::tripId)
            .containsExactly("trip-m", "trip-a", "trip-z");
    }

    @Test
    void skipsNegativeUntilWindowOnFallBackMorningBeforeServiceOrigin() {
        var jdbc = mock(NamedParameterJdbcTemplate.class);
        var schedules = mock(GtfsScheduleReadRepository.class);
        when(jdbc.query(anyString(), anyMap(), org.mockito.ArgumentMatchers.<RowMapper<TtcSurfaceStopArrival>>any()))
            .thenAnswer(call -> {
                Map<String, Object> params = call.getArgument(1);
                // On fall-back day 2026-11-01, GTFS origin is 01:00 EDT (05:00Z), so 00:15..00:45 EDT
                // falls strictly before 2026-11-01's origin and only queries 2026-10-31 post-midnight.
                assertThat(params)
                    .containsEntry("date0", LocalDate.parse("2026-10-31"))
                    .containsEntry("from0", 24 * 3600 + 15 * 60)
                    .containsEntry("until0", 24 * 3600 + 45 * 60)
                    .doesNotContainKey("date1");
                return List.of();
            });

        var rows = new TtcSurfaceScheduledArrivalRepository(jdbc, schedules)
            .stopArrivals(7L, "2120", OffsetDateTime.parse("2026-11-01T00:15:00-04:00"), Duration.ofMinutes(30));

        assertThat(rows).isEmpty();
        verify(jdbc, times(1)).query(anyString(), anyMap(), org.mockito.ArgumentMatchers.<RowMapper<TtcSurfaceStopArrival>>any());
    }

    @Test
    void doesNotInventDeparturesWithoutAnActiveImportOrEligibleService() {
        var jdbc = mock(NamedParameterJdbcTemplate.class);
        var schedules = mock(GtfsScheduleReadRepository.class);
        var repository = new TtcSurfaceScheduledArrivalRepository(jdbc, schedules);
        var now = OffsetDateTime.parse("2026-09-13T11:00:00-04:00");

        assertThat(repository.arrivals("york-mills", now, Duration.ofHours(2))).isEmpty();
        assertThat(repository.stopArrivals("2120", now, Duration.ofHours(2))).isEmpty();
        assertThat(repository.arrivals(42L, "york-mills", now, Duration.ofMinutes(-1))).isEmpty();
        verifyNoInteractions(jdbc);

        when(schedules.findActiveImportId()).thenReturn(Optional.of(42L));
        when(jdbc.query(anyString(), anyMap(), org.mockito.ArgumentMatchers.<RowMapper<SurfaceArrivalRecord>>any()))
            .thenReturn(List.of());
        assertThat(repository.arrivals("york-mills", now, Duration.ofHours(2))).isEmpty();
        verify(jdbc, times(1)).query(anyString(), anyMap(), org.mockito.ArgumentMatchers.<RowMapper<SurfaceArrivalRecord>>any());
    }
}
