package com.calebhabesh.linewatch.surface;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import java.sql.ResultSet;
import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

@ExtendWith(MockitoExtension.class)
class SurfaceServiceNoticeReadRepositoryTest {
    private static final OffsetDateTime START = OffsetDateTime.parse("2026-12-01T10:00:00Z");
    private static final OffsetDateTime END = OffsetDateTime.parse("2026-12-01T16:00:00Z");
    private static final OffsetDateTime UPDATED = OffsetDateTime.parse("2026-12-01T12:00:00Z");

    @Mock
    private NamedParameterJdbcTemplate jdbc;

    @InjectMocks
    private SurfaceServiceNoticeReadRepository repository;

    @Test
    @SuppressWarnings("unchecked")
    void findActiveNoticesOmitsRawPayloadFromSelectAndLeavesRawPayloadNull() throws Exception {
        ResultSet noticeRs = mock(ResultSet.class);
        when(noticeRs.getString("id")).thenReturn("ttc-surface-101");
        when(noticeRs.getString("source_id")).thenReturn("101");
        when(noticeRs.getString("category")).thenReturn("detour");
        when(noticeRs.getString("route_type")).thenReturn("Bus");
        when(noticeRs.getString("title")).thenReturn("29 Dufferin: Detour");
        when(noticeRs.getString("description")).thenReturn("Allow extra travel time.");
        when(noticeRs.getString("header_text")).thenReturn("29 Dufferin");
        when(noticeRs.getString("url")).thenReturn("https://www.ttc.ca/service-advisories/101");
        when(noticeRs.getString("effect")).thenReturn("DETOUR");
        when(noticeRs.getString("effect_description")).thenReturn("Detour");
        when(noticeRs.getString("direction")).thenReturn("Both ways");
        when(noticeRs.getString("cause")).thenReturn("CONSTRUCTION");
        when(noticeRs.getString("cause_description")).thenReturn("Construction");
        when(noticeRs.getObject("active_period_start", OffsetDateTime.class)).thenReturn(START);
        when(noticeRs.getObject("active_period_end", OffsetDateTime.class)).thenReturn(END);
        when(noticeRs.getObject("source_updated_at", OffsetDateTime.class)).thenReturn(UPDATED);
        when(noticeRs.getBoolean("active")).thenReturn(true);
        when(noticeRs.getString("alert_class")).thenReturn(SurfaceServiceNotice.SERVICE_ALERT);

        ResultSet routeRs = mock(ResultSet.class);
        when(routeRs.getString("notice_id")).thenReturn("ttc-surface-101");
        when(routeRs.getString("route_id")).thenReturn("29");

        ResultSet stopRs = mock(ResultSet.class);
        when(stopRs.getString("notice_id")).thenReturn("ttc-surface-101");
        when(stopRs.getString("stop_id")).thenReturn("13366");
        when(stopRs.getString("stop_name")).thenReturn("Exhibition Loop");

        when(jdbc.query(anyString(), any(RowMapper.class))).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0, String.class);
            RowMapper<Object> mapper = invocation.getArgument(1, RowMapper.class);
            if (sql.contains("from surface_service_notices")) {
                return List.of(mapper.mapRow(noticeRs, 0));
            }
            if (sql.contains("from surface_service_notice_routes")) {
                mapper.mapRow(routeRs, 0);
                return List.of();
            }
            if (sql.contains("from surface_service_notice_stops")) {
                mapper.mapRow(stopRs, 0);
                return List.of();
            }
            throw new AssertionError("Unexpected SQL: " + sql);
        });

        List<SurfaceServiceNotice> notices = repository.findActiveNotices();

        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        verify(jdbc, times(3)).query(sqlCaptor.capture(), any(RowMapper.class));
        assertThat(sqlCaptor.getAllValues())
            .allSatisfy(sql -> assertThat(sql.toLowerCase()).doesNotContain("raw_payload"));

        assertThat(notices).singleElement().isEqualTo(new SurfaceServiceNotice(
            "ttc-surface-101",
            "101",
            "detour",
            "Bus",
            "29 Dufferin: Detour",
            "Allow extra travel time.",
            "29 Dufferin",
            "https://www.ttc.ca/service-advisories/101",
            "DETOUR",
            "Detour",
            "Both ways",
            "CONSTRUCTION",
            "Construction",
            START,
            END,
            UPDATED,
            true,
            null,
            List.of("29"),
            List.of(new SurfaceServiceNotice.StopDetail("13366", "Exhibition Loop")),
            SurfaceServiceNotice.SERVICE_ALERT
        ));
    }

    @Test
    @SuppressWarnings("unchecked")
    void findActiveNoticesSkipsChildQueriesWhenNoActiveNoticesExist() {
        when(jdbc.query(anyString(), any(RowMapper.class))).thenReturn(List.of());

        List<SurfaceServiceNotice> notices = repository.findActiveNotices();

        assertThat(notices).isEmpty();
        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        verify(jdbc).query(sqlCaptor.capture(), any(RowMapper.class));
        assertThat(sqlCaptor.getValue().toLowerCase())
            .contains("from surface_service_notices")
            .doesNotContain("raw_payload");
        verifyNoMoreInteractions(jdbc);
    }
}
