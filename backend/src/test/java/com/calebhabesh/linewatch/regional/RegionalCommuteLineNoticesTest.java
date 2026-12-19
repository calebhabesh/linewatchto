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

    private final RegionalSurfaceServiceNoticeService notices = mock(RegionalSurfaceServiceNoticeService.class);
    private final RegionalIngestionFreshness freshness = mock(RegionalIngestionFreshness.class);
    private final RegionalCommuteLineNotices service = new RegionalCommuteLineNotices(notices, freshness);

    @Test
    void listsALinesTimetableChangesButNoOtherNotices() {
        when(freshness.isFresh()).thenReturn(true);
        when(notices.getSurfaceNotices(null, null, null)).thenReturn(new SurfaceServiceNoticesResponse(
            NOW, true, "Metrolinx GO service notices", List.of(), List.of(
                notice("regional-notice-535232", List.of("BR", "KI", "70"), true),
                notice("regional-notice-bus", List.of("70"), true),
                notice("regional-notice-parking", List.of("LW"), false))));

        List<LineNoticeResponse> current = service.current();

        assertThat(current).singleElement().satisfies(entry -> {
            assertThat(entry.kind()).isEqualTo("schedule-announcement");
            assertThat(entry.id()).isEqualTo("regional-notice-535232");
            assertThat(entry.lineIds()).containsExactly("regional-br", "regional-ki");
        });
    }

    @Test
    void saysNothingWhileTheSourceIsStale() {
        when(freshness.isFresh()).thenReturn(false);

        assertThat(service.current()).isEmpty();
        verifyNoInteractions(notices);
    }

    private static NoticeDetail notice(String id, List<String> routes, boolean schedule) {
        return new NoticeDetail(id, "service-change", "GO / UP", routes, id, "Trains leave earlier.", "",
            List.of(), List.of(), null, "Information", null, null, NOW, null, "Metrolinx GO service notices", schedule, null);
    }
}
