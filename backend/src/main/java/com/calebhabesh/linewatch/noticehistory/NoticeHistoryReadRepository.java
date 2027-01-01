package com.calebhabesh.linewatch.noticehistory;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/**
 * Reads recorded notice occurrences for Alert History (plan 18 N4). Like the rail queries, an
 * occurrence is listed when any of its events falls in the period, and then with every event it
 * had before {@code until}.
 */
@Repository
public class NoticeHistoryReadRepository {
    private static final TypeReference<List<String>> STRINGS = new TypeReference<>() {};
    private static final TypeReference<List<NoticeHistorySnapshot.Stop>> STOPS = new TypeReference<>() {};

    private final NamedParameterJdbcTemplate jdbc;
    private final ObjectMapper objectMapper;

    public NoticeHistoryReadRepository(NamedParameterJdbcTemplate jdbc, ObjectMapper objectMapper) {
        this.jdbc = jdbc;
        this.objectMapper = objectMapper;
    }

    public Optional<OffsetDateTime> findRecordingStartedAt(String network) {
        return jdbc.query(
            "select recording_started_at from notice_history_networks where network = :network",
            new MapSqlParameterSource("network", network),
            (resultSet, rowNumber) -> resultSet.getObject("recording_started_at", OffsetDateTime.class)
        ).stream().findFirst();
    }

    /**
     * Events of the {@code limit} occurrences whose latest event in the period is newest, newest
     * occurrence first and each occurrence's events newest first. An occurrence belongs to the mode
     * of its latest event before {@code until}. When any of its events is in the period that one is
     * too, so only the period's events are searched, not the whole history.
     */
    public List<NoticeHistoryRow> findOccurrenceRows(
        String network,
        Set<String> modes,
        OffsetDateTime since,
        OffsetDateTime until,
        int limit
    ) {
        if (modes.isEmpty()) return List.of();
        return jdbc.query("""
            with window_events as (
                select id, occurrence_id, happened_at, mode
                from notice_history_events
                where network = :network and happened_at >= :since and happened_at < :until
            ),
            latest as (
                select distinct on (occurrence_id) occurrence_id, mode
                from window_events
                order by occurrence_id, happened_at desc, id desc
            ),
            matching_occurrences as (
                select e.occurrence_id, max(e.happened_at) as matching_time, max(e.id) as matching_id
                from window_events e
                join latest l on l.occurrence_id = e.occurrence_id
                where l.mode in (:modes)
                group by e.occurrence_id
                order by matching_time desc, matching_id desc
                limit :limit
            )
            select e.id, e.network, e.notice_key, e.occurrence_id, e.state, e.happened_at,
                   e.source_system, e.source_id, e.mode, e.route_type, e.category, e.timing, e.title,
                   e.description, e.location, e.effect, e.cause, e.direction,
                   e.route_ids::text as route_ids, e.stops::text as stops,
                   e.active_period_start, e.active_period_end, e.source_updated_at, e.url,
                   e.before_history
            from notice_history_events e
            join matching_occurrences m on m.occurrence_id = e.occurrence_id
            where e.happened_at < :until
            order by m.matching_time desc, m.matching_id desc, e.occurrence_id,
                     e.happened_at desc, e.id desc
            """, new MapSqlParameterSource()
                .addValue("network", network)
                .addValue("modes", modes)
                .addValue("since", since)
                .addValue("until", until)
                .addValue("limit", limit),
            (resultSet, rowNumber) -> new NoticeHistoryRow(
                resultSet.getLong("id"),
                resultSet.getString("network"),
                resultSet.getString("notice_key"),
                resultSet.getLong("occurrence_id"),
                resultSet.getString("state"),
                resultSet.getObject("happened_at", OffsetDateTime.class),
                resultSet.getString("source_system"),
                resultSet.getString("source_id"),
                resultSet.getString("mode"),
                resultSet.getString("route_type"),
                resultSet.getString("category"),
                resultSet.getString("timing"),
                resultSet.getString("title"),
                resultSet.getString("description"),
                resultSet.getString("location"),
                resultSet.getString("effect"),
                resultSet.getString("cause"),
                resultSet.getString("direction"),
                objectMapper.readValue(resultSet.getString("route_ids"), STRINGS),
                objectMapper.readValue(resultSet.getString("stops"), STOPS),
                resultSet.getObject("active_period_start", OffsetDateTime.class),
                resultSet.getObject("active_period_end", OffsetDateTime.class),
                resultSet.getObject("source_updated_at", OffsetDateTime.class),
                resultSet.getString("url"),
                resultSet.getBoolean("before_history")
            ));
    }

    public record NoticeHistoryRow(
        long id,
        String network,
        String noticeKey,
        long occurrenceId,
        String state,
        OffsetDateTime happenedAt,
        String sourceSystem,
        String sourceId,
        String mode,
        String routeType,
        String category,
        String timing,
        String title,
        String description,
        String location,
        String effect,
        String cause,
        String direction,
        List<String> routeIds,
        List<NoticeHistorySnapshot.Stop> stops,
        OffsetDateTime activePeriodStart,
        OffsetDateTime activePeriodEnd,
        OffsetDateTime sourceUpdatedAt,
        String url,
        boolean beforeHistory
    ) {
        public NoticeHistoryRow {
            routeIds = routeIds == null ? List.of() : List.copyOf(routeIds);
            stops = stops == null ? List.of() : List.copyOf(stops);
        }
    }
}
