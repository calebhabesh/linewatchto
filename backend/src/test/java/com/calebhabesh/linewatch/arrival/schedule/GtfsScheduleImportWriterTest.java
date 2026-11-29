package com.calebhabesh.linewatch.arrival.schedule;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.reliability.ReliabilityScheduleCapture;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.springframework.transaction.annotation.Transactional;

class GtfsScheduleImportWriterTest {
    @TempDir
    Path tempDir;

    private final GtfsScheduleImportRepository repository = mock(GtfsScheduleImportRepository.class);
    private final Clock clock = Clock.fixed(Instant.parse("2026-06-04T12:00:00Z"), ZoneOffset.UTC);
    private final ReliabilityScheduleCapture scheduleCapture = mock(ReliabilityScheduleCapture.class);
    private final GtfsScheduleImportWriter writer = new GtfsScheduleImportWriter(repository, scheduleCapture, clock);

    @Test
    void storesBoardableDeparturesAtEveryCatalogStopAndPreservesAfterMidnightTimes() throws Exception {
        Path zip = tempDir.resolve("surface.zip");
        try (ZipOutputStream out = new ZipOutputStream(Files.newOutputStream(zip))) {
            out.putNextEntry(new ZipEntry("stop_times.txt"));
            out.write("""
                trip_id,stop_id,arrival_time,departure_time,stop_sequence,pickup_type
                bus,bay,25:00:00,25:01:00,1,0
                bus,street,25:02:00,25:02:00,2,0
                bus,unlisted,25:02:30,25:02:30,3,0
                bus,bay,25:03:00,25:03:00,4,1
                bus,street,25:04:00,25:04:00,5,2
                bus,bay,25:05:00,25:05:00,6,0
                """.getBytes(StandardCharsets.UTF_8));
        }
        var prepared = new GtfsSchedulePreparedImport(List.of(), List.of(), List.of(), List.of(), List.of(),
            List.of(), List.of(),
            List.of(new GtfsImportModels.SurfaceStationStopRow("bay", "union", "Union at Bay 1", "", "Bay 1")),
            List.of(new GtfsImportModels.SurfaceTripRow("bus", "995", "East", "weekday", 6)),
            List.of(),
            List.of(
                new GtfsImportModels.SurfaceStopRow("bay", "1001", "Union at Bay 1", 43.6, -79.3, "union", "Bay 1"),
                new GtfsImportModels.SurfaceStopRow("street", "9037", "Yonge St at Crescent Rd", 43.7, -79.4, null, "")
            ),
            Set.of(), LocalDate.parse("2026-06-01"), LocalDate.parse("2026-12-31"));
        writer.write(zip, "test", prepared);
        ArgumentCaptor<List<GtfsImportModels.StopTimeRow>> rows = ArgumentCaptor.forClass(List.class);
        verify(repository).insertSurfaceStopTimes(anyLong(), rows.capture());
        // The last stop, no-pickup rows and stops outside the catalog are not departures.
        assertThat(rows.getValue()).extracting(GtfsImportModels.StopTimeRow::stopId, GtfsImportModels.StopTimeRow::departureSeconds)
            .containsExactly(
                org.assertj.core.groups.Tuple.tuple("bay", 25 * 3600 + 60),
                org.assertj.core.groups.Tuple.tuple("street", 25 * 3600 + 120));
        verify(repository).insertSurfaceStops(anyLong(), eq(prepared.surfaceStops()));
        ArgumentCaptor<List<GtfsImportModels.SurfaceStopRouteRow>> stopRoutes = ArgumentCaptor.forClass(List.class);
        verify(repository).insertSurfaceStopRoutes(anyLong(), stopRoutes.capture());
        assertThat(stopRoutes.getValue()).containsExactly(
            new GtfsImportModels.SurfaceStopRouteRow("bay", "995", "East"),
            new GtfsImportModels.SurfaceStopRouteRow("street", "995", "East"));
        verify(repository).markSurfaceScheduleAvailable(anyLong());
        verify(repository).markSurfaceStopCatalogAvailable(anyLong());
    }

    @Test
    void batchesStopTimesAndActivatesImportOnSuccess() throws Exception {
        Path zip = tempDir.resolve("gtfs_large.zip");
        writeLargeZip(zip, 2501);

        when(repository.beginReplacementImport(
            eq("TTC merged GTFS schedule"),
            eq("test-source"),
            any(),
            eq(LocalDate.parse("2026-06-01")),
            eq(LocalDate.parse("2026-12-31"))
        )).thenReturn(42L);

        GtfsSchedulePreparedImport prepared = new GtfsSchedulePreparedImport(
            List.of(new GtfsImportModels.RouteRow("1", "line-1", "1", "Yonge-University")),
            List.of(new GtfsImportModels.StopRow("UNION", "Union Station", "")),
            List.of(new GtfsImportModels.ServiceRow("WEEKDAY", true, true, true, true, true, false, false, LocalDate.parse("2026-06-01"), LocalDate.parse("2026-12-31"))),
            Collections.emptyList(),
            List.of(new GtfsImportModels.TripRow("L1_N_1", "1", "WEEKDAY", "Northbound", 0)),
            List.of(new GtfsImportModels.StationStopRow("UNION", "line-1", "UNION")),
            Set.of("L1_N_1"),
            LocalDate.parse("2026-06-01"),
            LocalDate.parse("2026-12-31")
        );

        GtfsScheduleImportService.ImportSummary summary =
            writer.write(zip, "test-source", prepared);

        ArgumentCaptor<List<GtfsImportModels.StopTimeRow>> batches =
            ArgumentCaptor.forClass(List.class);
        verify(repository, times(3)).insertStopTimes(eq(42L), batches.capture());

        assertThat(batches.getAllValues())
            .extracting(List::size)
            .containsExactly(1000, 1000, 501);
        assertThat(batches.getAllValues())
            .allSatisfy(batch -> assertThat(batch).hasSizeLessThanOrEqualTo(1000));
        assertThat(summary.stopTimes()).isEqualTo(2501);

        InOrder order = inOrder(repository, scheduleCapture);
        order.verify(repository).beginReplacementImport(any(), any(), any(), any(), any());
        order.verify(repository).insertRoutes(eq(42L), any());
        order.verify(repository).insertStops(eq(42L), any());
        order.verify(repository).markFullStopCatalogAvailable(42L);
        order.verify(repository).insertServices(eq(42L), any());
        order.verify(repository).insertServiceExceptions(eq(42L), any());
        order.verify(repository).insertTrips(eq(42L), any());
        order.verify(repository, times(3)).insertStopTimes(eq(42L), any());
        order.verify(repository).insertStationStops(eq(42L), any());
        order.verify(repository).activateImport(42L);
        order.verify(repository).refreshPlannerStatistics();
        order.verify(scheduleCapture).capture(ReliabilityScheduleCapture.ScheduleSource.TTC);
    }

    @Test
    void futureDatedImportIsWrittenButNotActivated() throws Exception {
        Path zip = tempDir.resolve("gtfs_future.zip");
        writeLargeZip(zip, 3);

        when(repository.beginReplacementImport(
            eq("TTC merged GTFS schedule"),
            eq("test-source"),
            any(),
            eq(LocalDate.parse("2026-06-05")),
            eq(LocalDate.parse("2026-07-19"))
        )).thenReturn(43L);

        GtfsSchedulePreparedImport prepared = new GtfsSchedulePreparedImport(
            List.of(new GtfsImportModels.RouteRow("1", "line-1", "1", "Yonge-University")),
            List.of(new GtfsImportModels.StopRow("UNION", "Union Station", "")),
            List.of(new GtfsImportModels.ServiceRow("WEEKDAY", true, true, true, true, true, false, false, LocalDate.parse("2026-06-05"), LocalDate.parse("2026-07-19"))),
            Collections.emptyList(),
            List.of(new GtfsImportModels.TripRow("L1_N_1", "1", "WEEKDAY", "Northbound", 0)),
            List.of(new GtfsImportModels.StationStopRow("UNION", "line-1", "UNION")),
            Set.of("L1_N_1"),
            LocalDate.parse("2026-06-05"),
            LocalDate.parse("2026-07-19")
        );

        GtfsScheduleImportService.ImportSummary summary =
            writer.write(zip, "test-source", prepared);

        assertThat(summary.importId()).isEqualTo(43L);
        verify(repository, never()).activateImport(43L);
        verify(repository).refreshPlannerStatistics();
    }

    @Test
    void failureDuringWritesAbortsAndDoesNotActivate() throws Exception {
        Path zip = tempDir.resolve("gtfs_fail.zip");
        writeLargeZip(zip, 2501);

        when(repository.beginReplacementImport(
            eq("TTC merged GTFS schedule"),
            eq("test-source"),
            any(),
            eq(LocalDate.parse("2026-06-01")),
            eq(LocalDate.parse("2026-12-31"))
        )).thenReturn(42L);

        GtfsSchedulePreparedImport prepared = new GtfsSchedulePreparedImport(
            List.of(new GtfsImportModels.RouteRow("1", "line-1", "1", "Yonge-University")),
            List.of(new GtfsImportModels.StopRow("UNION", "Union Station", "")),
            List.of(new GtfsImportModels.ServiceRow("WEEKDAY", true, true, true, true, true, false, false, LocalDate.parse("2026-06-01"), LocalDate.parse("2026-12-31"))),
            Collections.emptyList(),
            List.of(new GtfsImportModels.TripRow("L1_N_1", "1", "WEEKDAY", "Northbound", 0)),
            List.of(new GtfsImportModels.StationStopRow("UNION", "line-1", "UNION")),
            Set.of("L1_N_1"),
            LocalDate.parse("2026-06-01"),
            LocalDate.parse("2026-12-31")
        );

        doNothing()
            .doThrow(new IllegalStateException("database write failed"))
            .when(repository)
            .insertStopTimes(eq(42L), any());

        assertThatThrownBy(() -> writer.write(zip, "test-source", prepared))
            .isInstanceOf(IllegalStateException.class)
            .hasMessage("database write failed");

        verify(repository, never()).activateImport(anyLong());
        verify(repository, never()).refreshPlannerStatistics();
        verifyNoInteractions(scheduleCapture);
    }

    @Test
    void incompleteStationCoverageRollsBackBeforeActivation() throws Exception {
        Path zip = tempDir.resolve("gtfs_incomplete.zip");
        writeLargeZip(zip, 1);

        when(repository.beginReplacementImport(any(), any(), any(), any(), any())).thenReturn(44L);
        when(repository.findMissingStationLines(44L)).thenReturn(List.of(
            "aga-khan-park-and-museum:line-5",
            "humber-college:line-6"
        ));

        GtfsSchedulePreparedImport prepared = new GtfsSchedulePreparedImport(
            List.of(new GtfsImportModels.RouteRow("5", "line-5", "5", "Eglinton Crosstown")),
            List.of(new GtfsImportModels.StopRow("AGA_E", "Aga Khan Park & Museum", "")),
            List.of(new GtfsImportModels.ServiceRow("DAILY", true, true, true, true, true, true, true,
                LocalDate.parse("2026-06-01"), LocalDate.parse("2026-12-31"))),
            Collections.emptyList(),
            List.of(new GtfsImportModels.TripRow("L1_N_1", "5", "DAILY", "Eastbound", 0)),
            List.of(new GtfsImportModels.StationStopRow("aga-khan-park-and-museum", "line-5", "AGA_E")),
            Set.of("L1_N_1"),
            LocalDate.parse("2026-06-01"),
            LocalDate.parse("2026-12-31")
        );

        assertThatThrownBy(() -> writer.write(zip, "test-source", prepared))
            .isInstanceOf(IllegalStateException.class)
            .hasMessageContaining("aga-khan-park-and-museum:line-5")
            .hasMessageContaining("humber-college:line-6");

        verify(repository, never()).activateImport(anyLong());
        verify(repository, never()).refreshPlannerStatistics();
    }

    @Test
    void writeMethodIsTransactional() throws Exception {
        Transactional transactional = GtfsScheduleImportWriter.class
            .getMethod("write", Path.class, String.class, GtfsSchedulePreparedImport.class)
            .getAnnotation(Transactional.class);

        assertThat(transactional).isNotNull();
        assertThat(transactional.rollbackFor()).contains(Exception.class);
    }

    @Test
    void storesInStationPathwaysBeforeActivatingTheImport() throws Exception {
        Path zip = tempDir.resolve("pathways.zip");
        try (ZipOutputStream out = new ZipOutputStream(Files.newOutputStream(zip))) {
            entry(out, "stop_times.txt", "trip_id,stop_id,arrival_time,departure_time,stop_sequence\n");
            entry(out, "pathways.txt", """
                pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional,length,traversal_time,stair_count
                202750,13855,102534,1,1,41.45,30,
                202744,102533,102534,2,1,,10,
                202761,13856,102538,1,0,14.9,,
                broken,13855,,1,1,,10,
                """);
        }
        var prepared = new GtfsSchedulePreparedImport(List.of(), List.of(), List.of(), List.of(), List.of(),
            List.of(), Set.of(), LocalDate.parse("2026-06-01"), LocalDate.parse("2026-12-31"));

        writer.write(zip, "test", prepared);

        ArgumentCaptor<List<GtfsImportModels.PathwayRow>> rows = ArgumentCaptor.forClass(List.class);
        verify(repository, org.mockito.Mockito.atLeastOnce()).insertPathways(anyLong(), rows.capture());
        // A row without both ends is skipped; a missing traversal time stays unknown (its length times it).
        assertThat(rows.getAllValues().stream().flatMap(List::stream).toList()).containsExactly(
            new GtfsImportModels.PathwayRow("202750", "13855", "102534", 1, true, 30, 41.45),
            new GtfsImportModels.PathwayRow("202744", "102533", "102534", 2, true, 10, null),
            new GtfsImportModels.PathwayRow("202761", "13856", "102538", 1, false, null, 14.9)
        );
        InOrder order = inOrder(repository);
        order.verify(repository).markPathwaysAvailable(anyLong());
        order.verify(repository).activateImport(anyLong());
    }

    @Test
    void anArchiveWithoutPathwaysStillCountsAsRead() throws Exception {
        Path zip = tempDir.resolve("no-pathways.zip");
        try (ZipOutputStream out = new ZipOutputStream(Files.newOutputStream(zip))) {
            entry(out, "stop_times.txt", "trip_id,stop_id,arrival_time,departure_time,stop_sequence\n");
        }
        var prepared = new GtfsSchedulePreparedImport(List.of(), List.of(), List.of(), List.of(), List.of(),
            List.of(), Set.of(), LocalDate.parse("2026-06-01"), LocalDate.parse("2026-12-31"));

        writer.write(zip, "test", prepared);

        verify(repository, never()).insertPathways(anyLong(), any());
        verify(repository).markPathwaysAvailable(anyLong());
    }

    private void writeLargeZip(Path zip, int stopTimesCount) throws IOException {
        try (ZipOutputStream output = new ZipOutputStream(Files.newOutputStream(zip))) {
            StringBuilder stopTimesBuilder = new StringBuilder();
            stopTimesBuilder.append("trip_id,arrival_time,departure_time,stop_id,stop_sequence\n");
            for (int i = 0; i < stopTimesCount; i++) {
                stopTimesBuilder.append("L1_N_1,09:00:00,09:00:00,UNION,1\n");
            }
            // surface row
            stopTimesBuilder.append("QUEEN_1,09:01:00,09:01:00,QUEEN_SURFACE,1\n");

            entry(output, "stop_times.txt", stopTimesBuilder.toString());
        }
    }

    private void entry(ZipOutputStream output, String name, String body) throws IOException {
        output.putNextEntry(new ZipEntry(name));
        output.write(body.getBytes(StandardCharsets.UTF_8));
        output.closeEntry();
    }
}
