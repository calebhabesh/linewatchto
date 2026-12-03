package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.regional.RegionalSurfaceServiceNoticeReadRepository.SourceRecord;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeResponses.NoticeDetail;
import java.time.Clock;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import tools.jackson.databind.json.JsonMapper;

/** GO Bus notices come only from GTFS-RT, which gives an effect, a posting time and no real end. */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class RegionalGoBusNoticeTest {
    private static final OffsetDateTime NOW = OffsetDateTime.parse("2026-12-03T20:30:00Z");
    private static final OffsetDateTime POSTED = OffsetDateTime.parse("2026-12-03T14:00:00Z");

    @Mock private RegionalSurfaceServiceNoticeReadRepository repository;
    @Mock private RegionalIngestionFreshness freshness;
    @Mock private MetrolinxProperties properties;
    private RegionalSurfaceServiceNoticeService service;

    @BeforeEach
    void setUp() {
        when(freshness.isFresh()).thenReturn(true);
        when(properties.getMaxDashboardAge()).thenReturn(Duration.ofMinutes(10));
        service = new RegionalSurfaceServiceNoticeService(repository, freshness,
            JsonMapper.builder().findAndAddModules().build(), Clock.fixed(NOW.toInstant(), ZoneOffset.UTC), properties);
    }

    @Test
    void delayedCancelledAndResumingBusesShareAnEffectButNotACategory() {
        listed(
            bus("1", "SIGNIFICANT_DELAYS", "Bus delay – Route 33", "Buses are 50 minutes behind schedule due to construction."),
            bus("2", "SIGNIFICANT_DELAYS", "Update 2 – Route 40",
                "Buses are 20 minutes behind schedule. We’ll provide an update when regular service resumes."),
            bus("3", "SIGNIFICANT_DELAYS", "Bus cancelled - Oakville GO 16:00 - Unionville GO 18:00", "The bus is cancelled."),
            bus("4", "SIGNIFICANT_DELAYS", "Bus resuming regular schedule – Route 15", "Buses are back on schedule."),
            bus("5", "DETOUR", "Bus route modified – Route 88", "GO buses will detour."));

        assertThat(category("1")).isEqualTo("delay");
        assertThat(category("2")).isEqualTo("delay");
        assertThat(category("3")).isEqualTo("trip-cancelled");
        assertThat(category("4")).isEqualTo("notice");
        assertThat(category("5")).isEqualTo("detour");

        var response = service.getSurfaceNotices("delay", null, null);
        assertThat(response.notices()).hasSize(2);
        assertThat(response.categories().stream().mapToInt(summary -> summary.count()).sum()).isEqualTo(5);
    }

    @Test
    void aNoticeStartsOnTheDayItStatesAndClaimsNoEnd() {
        listed(
            bus("1", "DETOUR", "Bus route modified – Whitby Santa Claus Parade", "On Saturday December 5th, buses will detour."),
            bus("2", "DETOUR", "Bus route modified – Route 41", "Buses will not stop at Kingston Road due to construction."
                + "Subscribe to On the GO alerts and receive customized, real-time alerts. Sign up for On The GO alerts here."));

        assertThat(notice("1").startAt()).isEqualTo("2026-12-05T05:00:00Z");
        assertThat(notice("2").startAt()).isEqualTo(POSTED);
        assertThat(notice("2").description()).isEqualTo("Buses will not stop at Kingston Road due to construction.");
        assertThat(service.getSurfaceNotices(null, null, null).notices()).allSatisfy(notice -> {
            assertThat(notice.endAt()).isNull();
            assertThat(notice.updatedAt()).isEqualTo(POSTED);
        });
    }

    @Test
    void alertHistoryKeepsTheFeedsOwnStart() {
        // Recording the read start would log every dated notice as updated by Metrolinx.
        listed(bus("1", "DETOUR", "Bus route modified – Whitby Santa Claus Parade", "On Saturday December 5th, buses will detour."));

        assertThat(service.currentDisplayNotices(NOW)).singleElement()
            .satisfies(display -> assertThat(display.detail().startAt()).isEqualTo(POSTED));
    }

    private void listed(SourceRecord... records) {
        when(repository.findActiveRecords(any())).thenReturn(List.of(records));
    }

    private String category(String id) {
        return notice(id).category();
    }

    private NoticeDetail notice(String id) {
        return service.getSurfaceNotices(null, null, null).notices().stream()
            .filter(notice -> notice.id().equals("regional-notice-" + id)).findFirst().orElseThrow();
    }

    private static SourceRecord bus(String id, String effect, String title, String body) {
        return new SourceRecord(MetrolinxSourceSystem.GO_GTFS_ALERTS, id, """
            {"id":"%s","alert":{"cause":"UNKNOWN_CAUSE","effect":"%s",
             "active_period":[{"start":%d,"end":%d}],
             "header_text":{"translation":[{"language":"en","text":"%s"}]},
             "description_text":{"translation":[{"language":"en","text":"%s"}]},
             "informed_entity":[{"route_id":"11260127-33"}]}}
            """.formatted(id, effect, POSTED.toEpochSecond(), NOW.plusHours(19).toEpochSecond(), title, body), NOW);
    }
}
