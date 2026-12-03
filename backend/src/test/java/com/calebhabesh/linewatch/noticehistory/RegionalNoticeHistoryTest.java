package com.calebhabesh.linewatch.noticehistory;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import com.calebhabesh.linewatch.regional.MetrolinxProperties;
import com.calebhabesh.linewatch.regional.MetrolinxSourceSystem;
import com.calebhabesh.linewatch.regional.RegionalIngestionFreshness;
import com.calebhabesh.linewatch.regional.RegionalSurfaceServiceNoticeReadRepository;
import com.calebhabesh.linewatch.regional.RegionalSurfaceServiceNoticeService;
import com.calebhabesh.linewatch.regional.RegionalSurfaceServiceNoticeService.DisplayNotice;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeResponses.NoticeDetail;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class RegionalNoticeHistoryTest {
    private static final OffsetDateTime SEEN = OffsetDateTime.parse("2026-11-30T20:50:00Z");
    private static final OffsetDateTime POSTED = OffsetDateTime.parse("2026-11-30T14:00:00Z");

    private final RegionalNoticeHistory history = new RegionalNoticeHistory(
        new RegionalSurfaceServiceNoticeService(mock(RegionalSurfaceServiceNoticeReadRepository.class),
            mock(RegionalIngestionFreshness.class), JsonMapper.builder().build(), Clock.systemUTC(),
            new MetrolinxProperties()),
        mock(NoticeHistoryRecorder.class));

    @Test
    void anOrdinaryNoticeAnswersToItsRecordsCodeAndBareNumber() {
        // An edit that makes it a timetable announcement moves the panel ID to the bare number.
        var snapshot = history.snapshot(display(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000534406",
            detail("regional-notice-534406", "GO / UP", List.of("LE"), POSTED)));

        assertThat(snapshot.memberKeys())
            .containsExactlyInAnyOrder("regional-notice-534406", "regional-notice-M0000534406");
        assertThat(snapshot.sourceSystem()).isEqualTo(MetrolinxSourceSystem.GO_SERVICE_ALERTS);
        assertThat(snapshot.sourceId()).isEqualTo("M0000534406");
        assertThat(snapshot.mode()).isEqualTo(NoticeHistorySnapshot.MODE_RAIL);
        assertThat(snapshot.timing()).isNull();
        assertThat(snapshot.sourceUpdatedAt()).isEqualTo(POSTED);
    }

    @Test
    void aClauseNoticeIsKeyedByItsReadingsClauseAlone() {
        // Its update time is the record's last poll, which is not a Metrolinx time.
        var snapshot = history.snapshot(display(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000533642",
            detail("regional-notice-533642-timetable-1", "GO / UP", List.of("LW"), SEEN)));

        assertThat(snapshot.memberKeys()).containsExactly("regional-notice-533642-timetable-1");
        assertThat(snapshot.sourceUpdatedAt()).isNull();
    }

    @Test
    void onlyTheJsonFeedsEndsAreRecorded() {
        // GO GTFS-RT ends every alert a fixed time after the fetch, so its end moves on every poll.
        OffsetDateTime end = OffsetDateTime.parse("2026-12-01T16:05:03Z");
        var gtfs = new NoticeDetail("regional-notice-500637", "service-change", "GO Bus", List.of("88"), "Title",
            "Body", "", List.of(), List.of(), null, "Unknown cause", POSTED, end, SEEN, null,
            "Metrolinx GO service notices", false, null);
        var json = new NoticeDetail("regional-notice-M0000534406", "service-change", "GO / UP", List.of("LE"),
            "Title", "Body", "", List.of(), List.of(), null, null, POSTED, end, POSTED, null,
            "Metrolinx GO service notices", false, null);

        assertThat(history.snapshot(display(MetrolinxSourceSystem.GO_GTFS_ALERTS, "500637", gtfs)).activePeriodEnd())
            .isNull();
        assertThat(history.snapshot(display(MetrolinxSourceSystem.GO_GTFS_ALERTS, "500637", gtfs)).activePeriodStart())
            .isEqualTo(POSTED);
        assertThat(history.snapshot(display(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000534406", json)).activePeriodEnd())
            .isEqualTo(end);
    }

    @Test
    void goBusAndBusOnlyNoticesAreTheSurfaceMode() {
        assertThat(RegionalNoticeHistory.mode("GO Bus", List.of("31"))).isEqualTo("surface");
        assertThat(RegionalNoticeHistory.mode("GO / UP", List.of("56"))).isEqualTo("surface");
        assertThat(RegionalNoticeHistory.mode("GO / UP", List.of("41", "94"))).isEqualTo("surface");
        assertThat(RegionalNoticeHistory.mode("GO / UP", List.of("KI", "RH"))).isEqualTo("rail");
        assertThat(RegionalNoticeHistory.mode("GO / UP", List.of("LW", "56"))).isEqualTo("rail");
        assertThat(RegionalNoticeHistory.mode("GO / UP", List.of())).isEqualTo("rail");
    }

    private static DisplayNotice display(String sourceSystem, String sourceId, NoticeDetail detail) {
        return new DisplayNotice(sourceSystem, sourceId, SEEN, detail, Set.of());
    }

    private static NoticeDetail detail(String id, String routeType, List<String> routes, OffsetDateTime updatedAt) {
        return new NoticeDetail(id, "service-change", routeType, routes, "Title", "Body", "", List.of(), List.of(),
            null, "Timetable", null, null, updatedAt, null, "Metrolinx GO service notices", true, null);
    }
}
