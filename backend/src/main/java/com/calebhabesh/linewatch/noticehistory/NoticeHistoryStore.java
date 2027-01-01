package com.calebhabesh.linewatch.noticehistory;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;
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

    /**
     * Writes one poll's changes, a batch per kind of statement. Event IDs follow the order the changes
     * were added, clears last; an opening event's ID is its occurrence's ID.
     */
    void write(String network, PollChanges changes, OffsetDateTime now, boolean beforeHistory) {
        Iterator<Long> ids = nextEventIds(changes.appended.size() + changes.cleared.size()).iterator();
        List<SqlParameterSource> events = new ArrayList<>();
        List<SqlParameterSource> openRows = new ArrayList<>();
        for (Listed change : changes.appended) {
            long id = ids.next();
            if (change.occurrence() == null) {
                events.add(eventParameters(id, id, network, OPENED, change.notice(), now, beforeHistory));
                openRows.add(openParameters(id, change.notice()).addValue("network", network));
            } else {
                events.add(eventParameters(
                    id, change.occurrence().occurrenceId(), network, UPDATED, change.notice(), now, false));
            }
        }
        batch("""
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
            """, events);
        batch("""
            insert into notice_history_open (
                occurrence_id, network, notice_key, member_keys, fingerprint, source_system
            ) values (
                :occurrenceId, :network, :noticeKey, cast(:memberKeys as jsonb), :fingerprint, :sourceSystem
            )
            """, openRows);
        batch("""
            update notice_history_open
            set notice_key = :noticeKey, member_keys = cast(:memberKeys as jsonb), fingerprint = :fingerprint,
                source_system = :sourceSystem, first_missed_at = null, missed_polls = 0
            where occurrence_id = :occurrenceId
            """, changes.followed.stream()
                .<SqlParameterSource>map(change -> openParameters(change.occurrence().occurrenceId(), change.notice()))
                .toList());
        batch("""
            update notice_history_open
            set missed_polls = missed_polls + 1, first_missed_at = coalesce(first_missed_at, :now)
            where occurrence_id = :occurrenceId
            """, changes.missed.stream()
                .<SqlParameterSource>map(open -> new MapSqlParameterSource()
                    .addValue("occurrenceId", open.occurrenceId()).addValue("now", now))
                .toList());
        List<SqlParameterSource> clears = new ArrayList<>();
        for (Cleared change : changes.cleared) {
            clears.add(new MapSqlParameterSource()
                .addValue("id", ids.next())
                .addValue("noticeKey", change.occurrence().noticeKey())
                .addValue("clearedAt", change.clearedAt())
                .addValue("occurrenceId", change.occurrence().occurrenceId()));
        }
        batch("""
            insert into notice_history_events (
                id, network, notice_key, occurrence_id, state, happened_at, source_system, source_id, mode,
                route_type, category, timing, title, description, location, effect, cause, direction,
                route_ids, stops, active_period_start, active_period_end, source_updated_at, url,
                fingerprint, before_history
            )
            select :id, network, :noticeKey, occurrence_id, 'cleared',
                   :clearedAt, source_system, source_id, mode, route_type, category, timing, title,
                   description, location, effect, cause, direction, route_ids, stops, active_period_start,
                   active_period_end, source_updated_at, url, fingerprint, false
            from notice_history_events
            where occurrence_id = :occurrenceId
            order by id desc
            limit 1
            """, clears);
        batch("delete from notice_history_open where occurrence_id = :occurrenceId", clears);
    }

    private void batch(String sql, List<SqlParameterSource> rows) {
        if (!rows.isEmpty()) jdbc.batchUpdate(sql, rows.toArray(SqlParameterSource[]::new));
    }

    private List<Long> nextEventIds(int count) {
        if (count == 0) return List.of();
        return jdbc.queryForList(
            "select nextval('notice_history_events_id_seq') from generate_series(1, :count)",
            new MapSqlParameterSource("count", count), Long.class);
    }

    private MapSqlParameterSource eventParameters(
        long id, long occurrenceId, String network, String state, NoticeHistorySnapshot notice,
        OffsetDateTime happenedAt, boolean beforeHistory
    ) {
        return new MapSqlParameterSource()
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
            .addValue("beforeHistory", beforeHistory);
    }

    private MapSqlParameterSource openParameters(long occurrenceId, NoticeHistorySnapshot notice) {
        return new MapSqlParameterSource()
            .addValue("occurrenceId", occurrenceId)
            .addValue("noticeKey", notice.key())
            .addValue("memberKeys", objectMapper.writeValueAsString(notice.memberKeys().stream().sorted().toList()))
            .addValue("fingerprint", notice.fingerprint())
            .addValue("sourceSystem", notice.sourceSystem());
    }

    /** What one poll changes, collected in order and written together by {@link #write}. */
    static final class PollChanges {
        private final List<Listed> appended = new ArrayList<>();
        private final List<Listed> followed = new ArrayList<>();
        private final List<OpenOccurrence> missed = new ArrayList<>();
        private final List<Cleared> cleared = new ArrayList<>();

        /** Appends an opening event and its open row. */
        void open(NoticeHistorySnapshot notice) {
            appended.add(new Listed(null, notice));
        }

        void update(OpenOccurrence open, NoticeHistorySnapshot notice) {
            appended.add(new Listed(open, notice));
            follow(open, notice);
        }

        /** Keeps the open row on the notice as now listed (its panel ID and members) and resets misses. */
        void follow(OpenOccurrence open, NoticeHistorySnapshot notice) {
            followed.add(new Listed(open, notice));
        }

        void miss(OpenOccurrence open) {
            missed.add(open);
        }

        /** Appends a cleared event copying the last event's display fields, and closes the occurrence. */
        void clear(OpenOccurrence open, OffsetDateTime clearedAt) {
            cleared.add(new Cleared(open, clearedAt));
        }
    }

    /** A listed notice and the open occurrence it continues, null when it opens one. */
    private record Listed(OpenOccurrence occurrence, NoticeHistorySnapshot notice) {}

    private record Cleared(OpenOccurrence occurrence, OffsetDateTime clearedAt) {}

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
