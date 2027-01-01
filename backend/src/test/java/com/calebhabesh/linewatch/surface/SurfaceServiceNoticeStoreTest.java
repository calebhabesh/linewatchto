package com.calebhabesh.linewatch.surface;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;

import java.time.OffsetDateTime;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;

@ExtendWith(MockitoExtension.class)
class SurfaceServiceNoticeStoreTest {

    @Mock
    private NamedParameterJdbcTemplate jdbc;

    @InjectMocks
    private SurfaceServiceNoticeStore store;

    @Test
    void upsertNoticeBatchesRoutesAndStopsWithSortOrder() {
        SurfaceServiceNotice notice = new SurfaceServiceNotice(
            "ttc-surface-1", "1", "bypass", "Streetcar", "Title", "Desc", "Header", "http://url",
            "BYPASS", "Bypass", "Both ways", null, null, null, null, null, true, "{}",
            List.of("509", "510"),
            List.of(
                new SurfaceServiceNotice.StopDetail("13366", "Stop A"),
                new SurfaceServiceNotice.StopDetail("13367", "Stop B")
            )
        );

        OffsetDateTime now = OffsetDateTime.now();
        store.upsertNotice(notice, now);

        verify(jdbc).update(contains("insert into surface_service_notices"), any(MapSqlParameterSource.class));
        verify(jdbc).update(eq("delete from surface_service_notice_routes where notice_id = :noticeId"), any(MapSqlParameterSource.class));
        verify(jdbc).update(eq("delete from surface_service_notice_stops where notice_id = :noticeId"), any(MapSqlParameterSource.class));

        ArgumentCaptor<SqlParameterSource[]> routeBatchCaptor = ArgumentCaptor.forClass(SqlParameterSource[].class);
        verify(jdbc).batchUpdate(contains("insert into surface_service_notice_routes"), routeBatchCaptor.capture());
        SqlParameterSource[] routeParams = routeBatchCaptor.getValue();
        assertThat(routeParams).hasSize(2);
        assertThat(routeParams[0].getValue("noticeId")).isEqualTo("ttc-surface-1");
        assertThat(routeParams[0].getValue("routeId")).isEqualTo("509");
        assertThat(routeParams[0].getValue("sortOrder")).isEqualTo(1);
        assertThat(routeParams[1].getValue("noticeId")).isEqualTo("ttc-surface-1");
        assertThat(routeParams[1].getValue("routeId")).isEqualTo("510");
        assertThat(routeParams[1].getValue("sortOrder")).isEqualTo(2);

        ArgumentCaptor<SqlParameterSource[]> stopBatchCaptor = ArgumentCaptor.forClass(SqlParameterSource[].class);
        verify(jdbc).batchUpdate(contains("insert into surface_service_notice_stops"), stopBatchCaptor.capture());
        SqlParameterSource[] stopParams = stopBatchCaptor.getValue();
        assertThat(stopParams).hasSize(2);
        assertThat(stopParams[0].getValue("noticeId")).isEqualTo("ttc-surface-1");
        assertThat(stopParams[0].getValue("stopId")).isEqualTo("13366");
        assertThat(stopParams[0].getValue("stopName")).isEqualTo("Stop A");
        assertThat(stopParams[0].getValue("sortOrder")).isEqualTo(1);
        assertThat(stopParams[1].getValue("noticeId")).isEqualTo("ttc-surface-1");
        assertThat(stopParams[1].getValue("stopId")).isEqualTo("13367");
        assertThat(stopParams[1].getValue("stopName")).isEqualTo("Stop B");
        assertThat(stopParams[1].getValue("sortOrder")).isEqualTo(2);

        verifyNoMoreInteractions(jdbc);
    }

    @Test
    void upsertNoticeSkipsChildBatchInsertsWhenRoutesAndStopsAreEmpty() {
        SurfaceServiceNotice notice = new SurfaceServiceNotice(
            "ttc-surface-empty", "empty", "notice", "Bus", "Title", "Desc", "Header", "http://url",
            "OTHER_EFFECT", "Notice", null, null, null, null, null, null, true, "{}",
            List.of(),
            List.of()
        );

        OffsetDateTime now = OffsetDateTime.now();
        store.upsertNotice(notice, now);

        verify(jdbc).update(contains("insert into surface_service_notices"), any(MapSqlParameterSource.class));
        verify(jdbc).update(eq("delete from surface_service_notice_routes where notice_id = :noticeId"), any(MapSqlParameterSource.class));
        verify(jdbc).update(eq("delete from surface_service_notice_stops where notice_id = :noticeId"), any(MapSqlParameterSource.class));
        verify(jdbc, never()).batchUpdate(anyString(), any(SqlParameterSource[].class));
        verifyNoMoreInteractions(jdbc);
    }

    @Test
    void deactivateMissingNoticesUsesSingleBulkUpdateWhenActiveIdsProvided() {
        OffsetDateTime now = OffsetDateTime.now();

        store.deactivateMissingNotices(Set.of("2", "3"), now);

        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<MapSqlParameterSource> paramsCaptor = ArgumentCaptor.forClass(MapSqlParameterSource.class);
        verify(jdbc).update(sqlCaptor.capture(), paramsCaptor.capture());

        assertThat(sqlCaptor.getValue())
            .contains("update surface_service_notices")
            .contains("where active = true")
            .contains("source_id not in (:activeSourceIds)");
        assertThat(paramsCaptor.getValue().getValue("now")).isEqualTo(now);
        @SuppressWarnings("unchecked")
        Collection<String> activeIds = (Collection<String>) paramsCaptor.getValue().getValue("activeSourceIds");
        assertThat(activeIds).containsExactlyInAnyOrder("2", "3");
        verifyNoMoreInteractions(jdbc);
    }

    @Test
    void deactivateMissingNoticesUpdatesAllActiveWhenSetIsEmpty() {
        OffsetDateTime now = OffsetDateTime.now();

        store.deactivateMissingNotices(Set.of(), now);

        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<MapSqlParameterSource> paramsCaptor = ArgumentCaptor.forClass(MapSqlParameterSource.class);
        verify(jdbc).update(sqlCaptor.capture(), paramsCaptor.capture());

        assertThat(sqlCaptor.getValue())
            .contains("update surface_service_notices")
            .contains("where active = true")
            .doesNotContain("not in");
        assertThat(paramsCaptor.getValue().getValue("now")).isEqualTo(now);
        verifyNoMoreInteractions(jdbc);
    }

    @Test
    void deactivateMissingNoticesUpdatesAllActiveWhenSetIsNull() {
        OffsetDateTime now = OffsetDateTime.now();

        store.deactivateMissingNotices(null, now);

        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<MapSqlParameterSource> paramsCaptor = ArgumentCaptor.forClass(MapSqlParameterSource.class);
        verify(jdbc).update(sqlCaptor.capture(), paramsCaptor.capture());

        assertThat(sqlCaptor.getValue())
            .contains("update surface_service_notices")
            .contains("where active = true")
            .doesNotContain("not in");
        assertThat(paramsCaptor.getValue().getValue("now")).isEqualTo(now);
        verifyNoMoreInteractions(jdbc);
    }

    @Test
    void deactivateMissingNoticesFiltersNullEntriesFromActiveSet() {
        OffsetDateTime now = OffsetDateTime.now();
        Set<String> idsWithNull = new HashSet<>();
        idsWithNull.add("2");
        idsWithNull.add(null);

        store.deactivateMissingNotices(idsWithNull, now);

        ArgumentCaptor<MapSqlParameterSource> paramsCaptor = ArgumentCaptor.forClass(MapSqlParameterSource.class);
        verify(jdbc).update(contains("source_id not in (:activeSourceIds)"), paramsCaptor.capture());
        @SuppressWarnings("unchecked")
        Collection<String> activeIds = (Collection<String>) paramsCaptor.getValue().getValue("activeSourceIds");
        assertThat(activeIds).containsExactly("2");
        verifyNoMoreInteractions(jdbc);
    }
}
