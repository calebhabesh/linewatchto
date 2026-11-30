package com.calebhabesh.linewatch.alert;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.cache.DashboardCacheProperties;
import com.calebhabesh.linewatch.cache.DashboardCacheService;
import tools.jackson.core.type.TypeReference;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class AlertHistoryControllerTest {
    private final AlertHistoryService alertHistoryService = mock(AlertHistoryService.class);
    private final DashboardCacheService cache = mock(DashboardCacheService.class);
    private final DashboardCacheProperties cacheProperties = new DashboardCacheProperties();
    private final AlertHistoryController controller = new AlertHistoryController(
        alertHistoryService,
        cache,
        cacheProperties
    );

    @BeforeEach
    @SuppressWarnings("unchecked")
    void passCacheMissesThroughToTheService() {
        when(cache.getOrCompute(
            any(String.class),
            any(TypeReference.class),
            any(Duration.class),
            any(Supplier.class)
        )).thenAnswer(invocation -> ((Supplier<?>) invocation.getArgument(3)).get());
    }

    @Test
    void returnsAlertHistory() {
        AlertHistoryResponses.AlertHistoryResponse history = response("today", "surface");
        when(alertHistoryService.history("regional", "today", "surface", 5_000)).thenReturn(history);

        Object response = controller.getAlertHistory("regional", "today", "surface", 5_000);

        assertThat(response).isEqualTo(history);
        verify(cache).getOrCompute(
            eq("alert-history:regional:today:surface:5000"),
            any(TypeReference.class),
            eq(Duration.ofMinutes(1)),
            any(Supplier.class)
        );
    }

    @Test
    void normalizesEquivalentRequestsIntoOneCacheKey() {
        AlertHistoryResponses.AlertHistoryResponse history = response("30d", "all");
        when(alertHistoryService.history("ttc", "30d", "all", 5_000)).thenReturn(history);

        Object response = controller.getAlertHistory("unknown", "month", "ALL", 10_000);

        assertThat(response).isEqualTo(history);
        verify(cache).getOrCompute(
            eq("alert-history:ttc:30d:all:5000"),
            any(TypeReference.class),
            eq(Duration.ofMinutes(1)),
            any(Supplier.class)
        );
    }

    @Test
    void aMissingOrUnknownModeIsTheAlertsOnlyHistory() {
        // Clients that send no mode keep the rail alert history they always saw.
        when(alertHistoryService.history("regional", "today", "alerts", 5_000)).thenReturn(response("today", "alerts"));

        controller.getAlertHistory("regional", "today", null, 5_000);
        controller.getAlertHistory("regional", "today", "trains", 5_000);

        verify(alertHistoryService, org.mockito.Mockito.times(2)).history("regional", "today", "alerts", 5_000);
        verify(cache, org.mockito.Mockito.times(2)).getOrCompute(
            eq("alert-history:regional:today:alerts:5000"),
            any(TypeReference.class),
            eq(Duration.ofMinutes(1)),
            any(Supplier.class)
        );
    }

    private static AlertHistoryResponses.AlertHistoryResponse response(String period, String mode) {
        return new AlertHistoryResponses.AlertHistoryResponse(
            OffsetDateTime.parse("2026-06-23T12:30:00-04:00"),
            period,
            OffsetDateTime.parse("2026-06-23T00:00:00-04:00"),
            OffsetDateTime.parse("2026-06-23T12:30:00-04:00"),
            List.of(),
            mode,
            null
        );
    }
}
