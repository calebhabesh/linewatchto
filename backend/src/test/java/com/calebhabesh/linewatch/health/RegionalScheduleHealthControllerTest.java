package com.calebhabesh.linewatch.health;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.regional.RegionalGtfsScheduleRepository;
import com.calebhabesh.linewatch.regional.RegionalArrivalProperties;
import com.calebhabesh.linewatch.regional.RegionalNetworkCatalog;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;

class RegionalScheduleHealthControllerTest {
    @Test
    void reportsCompleteCoverageForActiveGoAndUpImports() {
        RegionalGtfsScheduleRepository repository = mock(RegionalGtfsScheduleRepository.class);
        when(repository.activeCoverage()).thenReturn(RegionalNetworkCatalog.routes().stream()
            .flatMap(route -> route.stationIds().stream().map(stationId ->
                new RegionalGtfsScheduleRepository.Coverage(route.id(), stationId, 1)
            )).toList());
        OffsetDateTime importedAt = OffsetDateTime.parse("2026-07-29T10:00:00-04:00");
        for (String source : List.of("go", "up")) {
            when(repository.activeImport(source)).thenReturn(Optional.of(
                new RegionalGtfsScheduleRepository.ActiveImport(
                    1, source, "https://example.test/" + source, importedAt,
                    LocalDate.parse("2026-07-01"), LocalDate.parse("2026-09-01")
                )
            ));
        }
        RegionalArrivalProperties properties = new RegionalArrivalProperties();
        properties.setScheduleLookaheadDays(7);
        RegionalScheduleHealthController controller = new RegionalScheduleHealthController(
            repository, properties, Clock.fixed(Instant.parse("2026-07-29T14:00:00Z"), ZoneOffset.UTC)
        );

        RegionalScheduleHealthController.Response response = controller.health();

        assertThat(response.status()).isEqualTo("active");
        assertThat(response.scheduleActive()).isTrue();
        assertThat(response.lookaheadCovered()).isTrue();
        assertThat(response.requiredThrough()).isEqualTo(LocalDate.parse("2026-08-05"));
        assertThat(response.missingStationLines()).isEmpty();
    }

    @Test
    void distinguishesCurrentCoverageFromConfiguredFutureLookahead() {
        RegionalGtfsScheduleRepository repository = mock(RegionalGtfsScheduleRepository.class);
        when(repository.activeCoverage()).thenReturn(RegionalNetworkCatalog.routes().stream()
            .flatMap(route -> route.stationIds().stream().map(stationId ->
                new RegionalGtfsScheduleRepository.Coverage(route.id(), stationId, 1)
            )).toList());
        for (String source : List.of("go", "up")) {
            when(repository.activeImport(source)).thenReturn(Optional.of(
                new RegionalGtfsScheduleRepository.ActiveImport(
                    1, source, "https://example.test/" + source,
                    OffsetDateTime.parse("2026-07-29T10:00:00-04:00"),
                    LocalDate.parse("2026-07-01"), LocalDate.parse("2026-08-01")
                )
            ));
        }
        RegionalArrivalProperties properties = new RegionalArrivalProperties();
        properties.setScheduleLookaheadDays(7);
        RegionalScheduleHealthController controller = new RegionalScheduleHealthController(
            repository, properties, Clock.fixed(Instant.parse("2026-07-29T14:00:00Z"), ZoneOffset.UTC)
        );

        RegionalScheduleHealthController.Response response = controller.health();

        assertThat(response.scheduleActive()).isTrue();
        assertThat(response.lookaheadCovered()).isFalse();
        assertThat(response.message()).contains("ends before requiredThrough");
    }

    @Test
    void countsCoverageOncePerImportAndAgainWhenEitherImportChanges() {
        RegionalGtfsScheduleRepository repository = mock(RegionalGtfsScheduleRepository.class);
        var full = RegionalNetworkCatalog.routes().stream()
            .flatMap(route -> route.stationIds().stream().map(stationId ->
                new RegionalGtfsScheduleRepository.Coverage(route.id(), stationId, 1)
            )).toList();
        when(repository.activeImportSignature()).thenReturn("go:1:100,up:2:100", "go:1:100,up:2:100", "go:3:200,up:2:100");
        when(repository.activeCoverage()).thenReturn(full, full.subList(1, full.size()));
        RegionalScheduleHealthController controller = new RegionalScheduleHealthController(
            repository, new RegionalArrivalProperties(), Clock.fixed(Instant.parse("2026-07-29T14:00:00Z"), ZoneOffset.UTC)
        );

        assertThat(controller.health().missingStationLines()).isEmpty();
        assertThat(controller.health().mappedStationLines()).isEqualTo(full.size());
        verify(repository, times(1)).activeCoverage();

        // The new import lost a station: health says so on the next call.
        var afterImport = controller.health();
        assertThat(afterImport.mappedStationLines()).isEqualTo(full.size() - 1);
        assertThat(afterImport.missingStationLines())
            .containsExactly(full.getFirst().lineId() + ":" + full.getFirst().stationId());
    }

    @Test
    void aFailedCountIsNotKept() {
        RegionalGtfsScheduleRepository repository = mock(RegionalGtfsScheduleRepository.class);
        when(repository.activeImportSignature()).thenReturn("go:1:100");
        when(repository.activeCoverage())
            .thenThrow(new IllegalStateException("database unavailable"))
            .thenReturn(List.of(new RegionalGtfsScheduleRepository.Coverage("regional-lw", "union", 1)));
        RegionalScheduleHealthController controller = new RegionalScheduleHealthController(
            repository, new RegionalArrivalProperties(), Clock.fixed(Instant.parse("2026-07-29T14:00:00Z"), ZoneOffset.UTC)
        );

        assertThatThrownBy(controller::health).hasMessage("database unavailable");
        assertThat(controller.health().mappedStationLines()).isEqualTo(1);
    }
}
