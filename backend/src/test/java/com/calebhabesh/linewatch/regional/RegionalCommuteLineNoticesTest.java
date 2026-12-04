package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.commute.CommuteResponses.LineNoticeResponse;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeResponses.NoticeDetail;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeResponses.SurfaceServiceNoticesResponse;
import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;

class RegionalCommuteLineNoticesTest {
    private static final OffsetDateTime NOW = OffsetDateTime.parse("2026-12-03T17:00:00Z");

    private final RegionalAlertStore alertStore = mock(RegionalAlertStore.class);
    private final RegionalSurfaceServiceNoticeService notices = mock(RegionalSurfaceServiceNoticeService.class);
    private final RegionalIngestionFreshness freshness = mock(RegionalIngestionFreshness.class);
    private final RegionalCommuteLineNotices service = new RegionalCommuteLineNotices(alertStore, notices, freshness);

    @Test
    void listsALinesPossibleImpactsAndTimetableChangesButNoAlertsOrOtherNotices() {
        when(freshness.isFresh()).thenReturn(true);
        OffsetDateTime dec18 = OffsetDateTime.parse("2026-12-18T05:00:00Z");
        OffsetDateTime dec11 = OffsetDateTime.parse("2026-12-11T05:00:00Z");
        when(alertStore.findActiveAlerts()).thenReturn(List.of(
            alert("regional-go-2-lw", "2", "regional-lw", "advisory", dec18),
            alert("regional-go-1-lw", "1", "regional-lw", "advisory", dec11),
            alert("regional-go-9-le", "9", "regional-le", "advisory", dec11),
            alert("regional-go-3-mi", "3", "regional-mi", "delay", null)));
        when(notices.getSurfaceNotices(null, null, null)).thenReturn(new SurfaceServiceNoticesResponse(
            NOW, true, "Metrolinx GO service notices", List.of(), List.of(
                notice("regional-notice-535232", List.of("BR", "KI", "70"), true),
                notice("regional-notice-bus", List.of("70"), true),
                notice("regional-notice-parking", List.of("LW"), false))));

        List<LineNoticeResponse> current = service.current();

        assertThat(current).extracting(LineNoticeResponse::kind)
            .containsExactly("possible-impact", "possible-impact", "schedule-announcement");
        // One notice posted for two lines is one entry, named once on a commute that rides both.
        assertThat(current).extracting(LineNoticeResponse::lineIds).containsExactly(
            List.of("regional-lw", "regional-le"), List.of("regional-lw"), List.of("regional-br", "regional-ki"));
        assertThat(current.getFirst().startAt()).isEqualTo(dec11);
        assertThat(current.getLast().id()).isEqualTo("regional-notice-535232");
    }

    @Test
    void saysNothingWhileTheSourceIsStale() {
        when(freshness.isFresh()).thenReturn(false);

        assertThat(service.current()).isEmpty();
        verifyNoInteractions(alertStore, notices);
    }

    private static RegionalNormalizedAlert alert(
        String id, String sourceId, String lineId, String kind, OffsetDateTime start
    ) {
        return new RegionalNormalizedAlert(id, MetrolinxSourceSystem.GO_SERVICE_ALERTS, sourceId, lineId, kind,
            "Service adjustments", "Service will be adjusted.", "Construction", start,
            start == null ? null : start.plusDays(2), NOW, List.of(), List.of(), "{}");
    }

    private static NoticeDetail notice(String id, List<String> routes, boolean schedule) {
        return new NoticeDetail(id, "service-change", "GO / UP", routes, id, "Trains leave earlier.", "",
            List.of(), List.of(), null, "Information", null, null, NOW, null, "Metrolinx GO service notices", schedule, null);
    }
}
