package com.calebhabesh.linewatch.noticehistory;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

@Repository
public class NoticeHistoryStore {
    static final String OPENED = "opened";
    static final String UPDATED = "updated";
    static final String CLEARED = "cleared";

    private final NamedParameterJdbcTemplate jdbc;
    private final ObjectMapper objectMapper;

    public NoticeHistoryStore(NamedParameterJdbcTemplate jdbc, ObjectMapper objectMapper) {
        this.jdbc = jdbc;
        this.objectMapper = objectMapper;
    }

    /** Records when the network's notice history began; true when this poll is its first. */
    boolean startRecordingIfNew(String network, OffsetDateTime now) {
        return jdbc.update("""
            insert into notice_history_networks (network, recording_started_at)
            values (:network, :now)
            on conflict (network) do nothing
            """, new MapSqlParameterSource().addValue("network", network).addValue("now", now)) > 0;
    }

    List<OpenOccurrence> findOpen(String network) {
        return jdbc.query("""
            select listed.occurrence_id, listed.notice_key, listed.member_keys::text as member_keys, listed.fingerprint,
                   listed.source_system, listed.first_missed_at, listed.missed_polls, latest.category, latest.title,
                   latest.description, latest.route_ids::text as route_ids, latest.url, latest.fingerprint as last_fingerprint
            from notice_history_open listed
            join lateral (
                select category, title, description, route_ids, url, fingerprint
                from notice_history_events event
                where event.occurrence_id = listed.occurrence_id
                order by event.id desc
                limit 1
            ) latest on true
            where listed.network = :network
            order by listed.occurrence_id
            """, new MapSqlParameterSource("network", network), (resultSet, rowNumber) -> new OpenOccurrence(
                resultSet.getLong("occurrence_id"),
                resultSet.getString("notice_key"),
                Set.copyOf(objectMapper.readValue(resultSet.getString("member_keys"), new TypeReference<List<String>>() {})),
                resultSet.getString("fingerprint"),
                resultSet.getString("source_system"),
                resultSet.getObject("first_missed_at", OffsetDateTime.class),
                resultSet.getInt("missed_polls"),
                new LastEvent(
                    resultSet.getString("category"),
                    resultSet.getString("title"),
                    resultSet.getString("description"),
                    Set.copyOf(objectMapper.readValue(resultSet.getString("route_ids"), new TypeReference<List<String>>() {})),
                    resultSet.getString("url"),
                    resultSet.getString("last_fingerprint")
                )
            ));
    }

    /** Appends an opening event and its open row; returns the new occurrence ID. */
    long open(String network, NoticeHistorySnapshot notice, OffsetDateTime now, boolean beforeHistory) {
        long id = nextEventId();
        appendEvent(id, id, network, OPENED, notice, now, beforeHistory);
        jdbc.update("""
            insert into notice_history_open (
                occurrence_id, network, notice_key, member_keys, fingerprint, source_system
            ) values (
                :occurrenceId, :network, :noticeKey, cast(:memberKeys as jsonb), :fingerprint, :sourceSystem
            )
            """, openParameters(id, notice).addValue("network", network));
        return id;
    }

    void update(String network, OpenOccurrence open, NoticeHistorySnapshot notice, OffsetDateTime now) {
        appendEvent(nextEventId(), open.occurrenceId(), network, UPDATED, notice, now, false);
        follow(open, notice);
    }

    /** Keeps the open row on the notice as now listed (its panel ID and members) and resets misses. */
    void follow(OpenOccurrence open, NoticeHistorySnapshot notice) {
        jdbc.update("""
            update notice_history_open
            set notice_key = :noticeKey, member_keys = cast(:memberKeys as jsonb), fingerprint = :fingerprint,
                source_system = :sourceSystem, first_missed_at = null, missed_polls = 0
            where occurrence_id = :occurrenceId
            """, openParameters(open.occurrenceId(), notice));
    }

    void miss(OpenOccurrence open, OffsetDateTime now) {
        jdbc.update("""
            update notice_history_open
            set missed_polls = missed_polls + 1, first_missed_at = coalesce(first_missed_at, :now)
            where occurrence_id = :occurrenceId
            """, new MapSqlParameterSource().addValue("occurrenceId", open.occurrenceId()).addValue("now", now));
    }

    /** Appends a cleared event copying the last event's display fields, and closes the occurrence. */
    void clear(OpenOccurrence open, OffsetDateTime clearedAt) {
        jdbc.update("""
            insert into notice_history_events (
                id, network, notice_key, occurrence_id, state, happened_at, source_system, source_id, mode,
                route_type, category, timing, title, description, location, effect, cause, direction,
                route_ids, stops, active_period_start, active_period_end, source_updated_at, url,
                fingerprint, before_history
            )
            select nextval('notice_history_events_id_seq'), network, :noticeKey, occurrence_id, 'cleared',
                   :clearedAt, source_system, source_id, mode, route_type, category, timing, title,
                   description, location, effect, cause, direction, route_ids, stops, active_period_start,
                   active_period_end, source_updated_at, url, fingerprint, false
            from notice_history_events
            where occurrence_id = :occurrenceId
            order by id desc
            limit 1
            """, new MapSqlParameterSource()
                .addValue("noticeKey", open.noticeKey())
                .addValue("clearedAt", clearedAt)
                .addValue("occurrenceId", open.occurrenceId()));
        jdbc.update("delete from notice_history_open where occurrence_id = :occurrenceId",
            new MapSqlParameterSource("occurrenceId", open.occurrenceId()));
    }

    private long nextEventId() {
        Long id = jdbc.getJdbcTemplate().queryForObject("select nextval('notice_history_events_id_seq')", Long.class);
        return id;
    }

    private void appendEvent(
        long id, long occurrenceId, String network, String state, NoticeHistorySnapshot notice,
        OffsetDateTime happenedAt, boolean beforeHistory
    ) {
        jdbc.update("""
            insert into notice_history_events (
                id, network, notice_key, occurrence_id, state, happened_at, source_system, source_id, mode,
                route_type, category, timing, title, description, location, effect, cause, direction,
                route_ids, stops, active_period_start, active_period_end, source_updated_at, url,
                fingerprint, before_history
            ) values (
                :id, :network, :noticeKey, :occurrenceId, :state, :happenedAt, :sourceSystem, :sourceId, :mode,
                :routeType, :category, :timing, :title, :description, :location, :effect, :cause, :direction,
                cast(:routeIds as jsonb), cast(:stops as jsonb), :activePeriodStart, :activePeriodEnd,
                :sourceUpdatedAt, :url, :fingerprint, :beforeHistory
            )
            """, new MapSqlParameterSource()
                .addValue("id", id)
                .addValue("network", network)
                .addValue("noticeKey", notice.key())
                .addValue("occurrenceId", occurrenceId)
                .addValue("state", state)
                .addValue("happenedAt", happenedAt)
                .addValue("sourceSystem", notice.sourceSystem())
                .addValue("sourceId", notice.sourceId())
                .addValue("mode", notice.mode())
                .addValue("routeType", notice.routeType())
                .addValue("category", notice.category())
                .addValue("timing", notice.timing())
                .addValue("title", notice.title())
                .addValue("description", notice.description())
                .addValue("location", notice.location())
                .addValue("effect", notice.effect())
                .addValue("cause", notice.cause())
                .addValue("direction", notice.direction())
                .addValue("routeIds", objectMapper.writeValueAsString(notice.routeIds()))
                .addValue("stops", objectMapper.writeValueAsString(notice.stops()))
                .addValue("activePeriodStart", notice.activePeriodStart())
                .addValue("activePeriodEnd", notice.activePeriodEnd())
                .addValue("sourceUpdatedAt", notice.sourceUpdatedAt())
                .addValue("url", notice.url())
                .addValue("fingerprint", notice.fingerprint())
                .addValue("beforeHistory", beforeHistory));
    }

    private MapSqlParameterSource openParameters(long occurrenceId, NoticeHistorySnapshot notice) {
        return new MapSqlParameterSource()
            .addValue("occurrenceId", occurrenceId)
            .addValue("noticeKey", notice.key())
            .addValue("memberKeys", objectMapper.writeValueAsString(notice.memberKeys().stream().sorted().toList()))
            .addValue("fingerprint", notice.fingerprint())
            .addValue("sourceSystem", notice.sourceSystem());
    }

    record OpenOccurrence(
        long occurrenceId,
        String noticeKey,
        Set<String> memberKeys,
        String fingerprint,
        String sourceSystem,
        OffsetDateTime firstMissedAt,
        int missedPolls,
        LastEvent lastEvent
    ) {}

    /** What history last recorded for an open occurrence; the open row may follow the notice past it. */
    record LastEvent(
        String category, String title, String description, Set<String> routeIds, String url, String fingerprint
    ) {}
}
