package com.calebhabesh.linewatch.stationnotice;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class TtcStationNoticeMonitorStore {
    private final NamedParameterJdbcTemplate jdbc;

    public TtcStationNoticeMonitorStore(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public List<KnownStation> findKnownStations() {
        return jdbc.query(
            "select id, name from stations order by id",
            new MapSqlParameterSource(),
            (rs, rowNumber) -> new KnownStation(rs.getString("id"), rs.getString("name"))
        );
    }

    public Optional<PageObservation> findObservation(String stationId) {
        List<PageObservation> rows = jdbc.query("""
            select station_id, page_url, source_last_modified, page_content_hash,
                   first_observed_at, last_checked_at
            from ttc_station_page_observations
            where station_id = :stationId
            """, new MapSqlParameterSource("stationId", stationId), (rs, rowNumber) -> new PageObservation(
                rs.getString("station_id"),
                rs.getString("page_url"),
                rs.getObject("source_last_modified", LocalDate.class),
                rs.getString("page_content_hash"),
                rs.getObject("first_observed_at", OffsetDateTime.class),
                rs.getObject("last_checked_at", OffsetDateTime.class)
            ));
        return rows.stream().findFirst();
    }

    public void saveObservation(PageObservation observation) {
        jdbc.update("""
            insert into ttc_station_page_observations (
                station_id, page_url, source_last_modified, page_content_hash,
                first_observed_at, last_checked_at
            ) values (
                :stationId, :pageUrl, :sourceLastModified, :pageContentHash,
                :firstObservedAt, :lastCheckedAt
            )
            on conflict (station_id) do update set
                page_url = excluded.page_url,
                source_last_modified = excluded.source_last_modified,
                page_content_hash = excluded.page_content_hash,
                notice_fingerprint = null,
                notice_text = null,
                notice_detail_url = null,
                last_checked_at = excluded.last_checked_at
            """, new MapSqlParameterSource()
                .addValue("stationId", observation.stationId())
                .addValue("pageUrl", observation.pageUrl())
                .addValue("sourceLastModified", observation.sourceLastModified())
                .addValue("pageContentHash", observation.pageContentHash())
                .addValue("firstObservedAt", observation.firstObservedAt())
                .addValue("lastCheckedAt", observation.lastCheckedAt()));
    }

    /** The station's listed notices by id, with when each was first seen. */
    public Map<String, OffsetDateTime> findActiveNotices(String stationId) {
        Map<String, OffsetDateTime> firstSeen = new LinkedHashMap<>();
        jdbc.query(
            "select id, created_at from ttc_station_notices where station_id = :stationId and active",
            new MapSqlParameterSource("stationId", stationId),
            rs -> {
                firstSeen.put(rs.getString("id"), rs.getObject("created_at", OffsetDateTime.class));
            }
        );
        return firstSeen;
    }

    /** Lists exactly these notices for the station, in page order; any other it listed is taken down. */
    @Transactional
    public void publish(String stationId, List<PageNotice> notices, OffsetDateTime checkedAt) {
        jdbc.update("""
            update ttc_station_notices set active = false, updated_at = :checkedAt
            where station_id = :stationId and active and not (id = any(:ids))
            """, new MapSqlParameterSource("stationId", stationId)
                .addValue("checkedAt", checkedAt)
                .addValue("ids", notices.stream().map(PageNotice::id).toArray(String[]::new)));
        for (int index = 0; index < notices.size(); index++) {
            PageNotice notice = notices.get(index);
            jdbc.update("""
                insert into ttc_station_notices (
                    id, station_id, category, title, summary, source_url, effective_end,
                    last_verified_at, source, active, sort_order, created_at, updated_at
                ) values (
                    :id, :stationId, :category, :title, :summary, :sourceUrl, :effectiveEnd,
                    :checkedAt, 'TTC station page', true, :sortOrder, :checkedAt, :checkedAt
                )
                on conflict (id) do update set
                    category = excluded.category,
                    source_url = excluded.source_url,
                    effective_end = excluded.effective_end,
                    last_verified_at = excluded.last_verified_at,
                    active = true,
                    sort_order = excluded.sort_order,
                    created_at = case when ttc_station_notices.active
                        then ttc_station_notices.created_at else excluded.created_at end,
                    updated_at = excluded.updated_at
                """, new MapSqlParameterSource("id", notice.id())
                    .addValue("stationId", stationId)
                    .addValue("category", notice.category())
                    .addValue("title", notice.heading())
                    .addValue("summary", notice.text())
                    .addValue("sourceUrl", notice.sourceUrl())
                    .addValue("effectiveEnd", notice.effectiveEnd())
                    .addValue("sortOrder", index)
                    .addValue("checkedAt", checkedAt));
        }
    }

    public long startRun(OffsetDateTime startedAt) {
        Long id = jdbc.queryForObject("""
            insert into ttc_station_notice_monitor_runs (status, started_at)
            values ('running', :startedAt)
            returning id
            """, new MapSqlParameterSource("startedAt", startedAt), Long.class);
        if (id == null) throw new IllegalStateException("Unable to start TTC station notice monitor run");
        return id;
    }

    public void finishRun(long id, RunCompletion completion) {
        jdbc.update("""
            update ttc_station_notice_monitor_runs set
                status = :status,
                completed_at = :completedAt,
                sitemap_pages_discovered = :sitemapPagesDiscovered,
                mapped_station_pages = :mappedStationPages,
                pages_fetched = :pagesFetched,
                pages_unchanged = :pagesUnchanged,
                notice_changes = :noticeChanges,
                page_failures = :pageFailures,
                error_message = :errorMessage
            where id = :id
            """, new MapSqlParameterSource()
                .addValue("id", id)
                .addValue("status", completion.status())
                .addValue("completedAt", completion.completedAt())
                .addValue("sitemapPagesDiscovered", completion.sitemapPagesDiscovered())
                .addValue("mappedStationPages", completion.mappedStationPages())
                .addValue("pagesFetched", completion.pagesFetched())
                .addValue("pagesUnchanged", completion.pagesUnchanged())
                .addValue("noticeChanges", completion.noticeChanges())
                .addValue("pageFailures", completion.pageFailures())
                .addValue("errorMessage", completion.errorMessage()));
    }

    public Optional<MonitorRun> findLatestRun() {
        List<MonitorRun> rows = jdbc.query("""
            select id, status, started_at, completed_at, sitemap_pages_discovered,
                   mapped_station_pages, pages_fetched, pages_unchanged,
                   notice_changes, page_failures, error_message
            from ttc_station_notice_monitor_runs
            order by started_at desc
            limit 1
            """, new MapSqlParameterSource(), (rs, rowNumber) -> new MonitorRun(
                rs.getLong("id"),
                rs.getString("status"),
                rs.getObject("started_at", OffsetDateTime.class),
                rs.getObject("completed_at", OffsetDateTime.class),
                rs.getInt("sitemap_pages_discovered"),
                rs.getInt("mapped_station_pages"),
                rs.getInt("pages_fetched"),
                rs.getInt("pages_unchanged"),
                rs.getInt("notice_changes"),
                rs.getInt("page_failures"),
                rs.getString("error_message")
            ));
        return rows.stream().findFirst();
    }

    public int countActiveNotices() {
        Integer count = jdbc.queryForObject(
            "select count(*) from ttc_station_notices where active",
            new MapSqlParameterSource(),
            Integer.class
        );
        return count == null ? 0 : count;
    }

    public record KnownStation(String id, String name) {}

    public record PageObservation(
        String stationId,
        String pageUrl,
        LocalDate sourceLastModified,
        String pageContentHash,
        OffsetDateTime firstObservedAt,
        OffsetDateTime lastCheckedAt
    ) {}

    /** @param heading the TTC's own heading, empty when it gave none */
    public record PageNotice(
        String id,
        String category,
        String heading,
        String text,
        String sourceUrl,
        LocalDate effectiveEnd
    ) {}

    public record RunCompletion(
        String status,
        OffsetDateTime completedAt,
        int sitemapPagesDiscovered,
        int mappedStationPages,
        int pagesFetched,
        int pagesUnchanged,
        int noticeChanges,
        int pageFailures,
        String errorMessage
    ) {}

    public record MonitorRun(
        long id,
        String status,
        OffsetDateTime startedAt,
        OffsetDateTime completedAt,
        int sitemapPagesDiscovered,
        int mappedStationPages,
        int pagesFetched,
        int pagesUnchanged,
        int noticeChanges,
        int pageFailures,
        String errorMessage
    ) {}
}
