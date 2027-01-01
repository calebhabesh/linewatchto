package com.calebhabesh.linewatch.observability;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.ingestion.IngestionRunSnapshot;
import com.calebhabesh.linewatch.regional.MetrolinxProperties;
import com.calebhabesh.linewatch.regional.RegionalIngestionFreshness;
import com.calebhabesh.linewatch.regional.RegionalIngestionRunStore;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;

class RegionalIngestionHealthMetricsTest {
    private static final Instant NOW = Instant.parse("2026-06-20T19:00:00Z");

    @Test
    void reportsNaNAndSkipsQueriesWhenDisabledOrUnconfigured() {
        RegionalIngestionRunStore runStore = mock(RegionalIngestionRunStore.class);
        MetrolinxProperties disabled = new MetrolinxProperties();
        disabled.setEnabled(false);
        disabled.setApiKey("secret-key");
        Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);

        RegionalIngestionHealthMetrics disabledMetrics = new RegionalIngestionHealthMetrics(
            runStore, new RegionalIngestionFreshness(runStore, disabled, clock), disabled, clock);
        SimpleMeterRegistry disabledRegistry = new SimpleMeterRegistry();
        disabledMetrics.bindTo(disabledRegistry);

        assertThat(disabledRegistry.get("linewatch_regional_ingestion_live").gauge().value()).isNaN();
        assertThat(disabledRegistry.get("linewatch_regional_ingestion_records_quarantined").gauge().value()).isNaN();

        MetrolinxProperties unconfigured = new MetrolinxProperties();
        unconfigured.setEnabled(true);
        unconfigured.setApiKey("   ");
        RegionalIngestionHealthMetrics unconfiguredMetrics = new RegionalIngestionHealthMetrics(
            runStore, new RegionalIngestionFreshness(runStore, unconfigured, clock), unconfigured);
        SimpleMeterRegistry unconfiguredRegistry = new SimpleMeterRegistry();
        unconfiguredMetrics.bindTo(unconfiguredRegistry);

        assertThat(unconfiguredRegistry.get("linewatch_regional_ingestion_live").gauge().value()).isNaN();
        assertThat(unconfiguredRegistry.get("linewatch_regional_ingestion_records_quarantined").gauge().value()).isNaN();
        verifyNoInteractions(runStore);
    }

    @Test
    void deduplicatesLatestSuccessfulQueryAcrossScrapeAndRefreshesAfterTtl() {
        RegionalIngestionRunStore runStore = mock(RegionalIngestionRunStore.class);
        MetrolinxProperties properties = activeProperties();
        MutableTestClock clock = new MutableTestClock(NOW);
        RegionalIngestionFreshness freshness = new RegionalIngestionFreshness(runStore, properties, clock);

        IngestionRunSnapshot freshRun = runSnapshot(1L, OffsetDateTime.ofInstant(NOW.minusSeconds(120), ZoneOffset.UTC), 3);
        IngestionRunSnapshot staleRun = runSnapshot(2L, OffsetDateTime.ofInstant(NOW.minusSeconds(900), ZoneOffset.UTC), 7);
        when(runStore.findLatestSuccessful()).thenReturn(Optional.of(freshRun), Optional.of(staleRun));

        RegionalIngestionHealthMetrics metrics = new RegionalIngestionHealthMetrics(runStore, freshness, properties, clock);
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        metrics.bindTo(registry);

        assertThat(registry.get("linewatch_regional_ingestion_live").gauge().value()).isEqualTo(1.0);
        assertThat(registry.get("linewatch_regional_ingestion_records_quarantined").gauge().value()).isEqualTo(3.0);
        verify(runStore, times(1)).findLatestSuccessful();

        clock.set(NOW.plusSeconds(4));
        assertThat(registry.get("linewatch_regional_ingestion_live").gauge().value()).isEqualTo(1.0);
        assertThat(registry.get("linewatch_regional_ingestion_records_quarantined").gauge().value()).isEqualTo(3.0);
        verify(runStore, times(1)).findLatestSuccessful();

        clock.set(NOW.plusSeconds(5));
        assertThat(registry.get("linewatch_regional_ingestion_live").gauge().value()).isEqualTo(0.0);
        assertThat(registry.get("linewatch_regional_ingestion_records_quarantined").gauge().value()).isEqualTo(7.0);
        verify(runStore, times(2)).findLatestSuccessful();
    }

    @Test
    void reportsNotLiveAndZeroQuarantinedWhenNoSuccessfulRunExists() {
        RegionalIngestionRunStore runStore = mock(RegionalIngestionRunStore.class);
        MetrolinxProperties properties = activeProperties();
        Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
        when(runStore.findLatestSuccessful()).thenReturn(Optional.empty());

        RegionalIngestionHealthMetrics metrics = new RegionalIngestionHealthMetrics(
            runStore, new RegionalIngestionFreshness(runStore, properties, clock), properties, clock);
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        metrics.bindTo(registry);

        assertThat(registry.get("linewatch_regional_ingestion_live").gauge().value()).isEqualTo(0.0);
        assertThat(registry.get("linewatch_regional_ingestion_records_quarantined").gauge().value()).isEqualTo(0.0);
        verify(runStore, times(1)).findLatestSuccessful();
    }

    @Test
    void keepsLiveAndQuarantinedConsistentWhenRunCompletesMidScrape() {
        RegionalIngestionRunStore runStore = mock(RegionalIngestionRunStore.class);
        MetrolinxProperties properties = activeProperties();
        Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
        IngestionRunSnapshot staleRun = runSnapshot(1L, OffsetDateTime.ofInstant(NOW.minusSeconds(900), ZoneOffset.UTC), 1);
        IngestionRunSnapshot freshRun = runSnapshot(2L, OffsetDateTime.ofInstant(NOW.minusSeconds(60), ZoneOffset.UTC), 4);
        when(runStore.findLatestSuccessful()).thenReturn(Optional.of(staleRun), Optional.of(freshRun));

        RegionalIngestionHealthMetrics metrics = new RegionalIngestionHealthMetrics(
            runStore, new RegionalIngestionFreshness(runStore, properties, clock), properties, clock);
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        metrics.bindTo(registry);

        assertThat(registry.get("linewatch_regional_ingestion_live").gauge().value()).isEqualTo(0.0);
        assertThat(registry.get("linewatch_regional_ingestion_records_quarantined").gauge().value()).isEqualTo(1.0);
        verify(runStore, times(1)).findLatestSuccessful();
    }

    private static MetrolinxProperties activeProperties() {
        MetrolinxProperties properties = new MetrolinxProperties();
        properties.setEnabled(true);
        properties.setApiKey("test-key");
        properties.setMaxDashboardAge(Duration.ofMinutes(10));
        return properties;
    }

    private static IngestionRunSnapshot runSnapshot(long id, OffsetDateTime completedAt, int quarantined) {
        return new IngestionRunSnapshot(
            id,
            "success",
            completedAt.minusSeconds(30),
            completedAt,
            50,
            45,
            42,
            3,
            completedAt.minusSeconds(30),
            null,
            false,
            0,
            quarantined,
            List.of()
        );
    }
}
