package com.calebhabesh.linewatch.alert;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class AlertHistoryRepository {
    private final NamedParameterJdbcTemplate jdbc;

    public AlertHistoryRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public List<AlertHistoryRow> findLifecycleRows(
        OffsetDateTime since,
        OffsetDateTime until,
        int limit
    ) {
        return jdbc.query("""
            with classified as (
                select s.id,
                       s.alert_id,
                       s.source_id,
                       s.line_id,
                       l.number as line_number,
                       l.name as line_name,
                       coalesce(s.full_title, s.title) as title,
                       s.description,
                       s.snapshot_time,
                       s.active,
                       s.source_updated_at,
                       s.event_type,
                       s.source_alert_type,
                       s.impact_kind,
                       s.start_station_id,
                       s.end_station_id,
                       s.direction,
                       s.cause,
                       s.cause_description,
                       lag(s.active) over (
                           partition by s.alert_id
                           order by s.snapshot_time asc, s.id asc
                       ) as previous_active
                from snapshots s
                left join transit_lines l on l.id = s.line_id
            ),
            lifecycle as (
                select c.*,
                       case
                           when c.active = false then 'cleared'
                           when c.previous_active is null or c.previous_active = false then 'opened'
                           else 'updated'
                       end as lifecycle_state,
                       sum(case
                           when c.active = true
                                and (c.previous_active is null or c.previous_active = false)
                               then 1 else 0
                       end) over (
                           partition by c.alert_id
                           order by c.snapshot_time asc, c.id asc
                       ) as occurrence_number
                from classified c
            ),
            matching_occurrences as (
                select alert_id, occurrence_number,
                       max(snapshot_time) as matching_time,
                       max(id) as matching_id
                from lifecycle
                where snapshot_time >= :since and snapshot_time < :until
                group by alert_id, occurrence_number
                order by matching_time desc, matching_id desc
                limit :limit
            )
            select c.id, c.alert_id, c.source_id, c.line_id, c.line_number, c.line_name,
                   c.title, c.description, c.snapshot_time, c.active, c.source_updated_at,
                   c.event_type, c.source_alert_type, c.impact_kind, c.start_station_id,
                   c.end_station_id, c.direction, c.cause, c.cause_description,
                   c.lifecycle_state, c.occurrence_number,
                   null::text[] as station_ids
            from lifecycle c
            join matching_occurrences m
              on m.alert_id = c.alert_id
             and m.occurrence_number = c.occurrence_number
            where c.snapshot_time < :until
            order by m.matching_time desc, m.matching_id desc,
                     c.alert_id, c.occurrence_number,
                     c.snapshot_time desc, c.id desc
            """, new MapSqlParameterSource()
                .addValue("since", since)
                .addValue("until", until)
                .addValue("limit", limit),
            historyRowMapper());
    }

    /**
     * GO/UP rail history. {@code regional_alert_snapshots} stores advisories as inactive, since they
     * are not service impacts (reliability reads that flag), and never records their end. History
     * reads an advisory snapshot as listed instead, and dates its end from the alert's deactivation,
     * so an advisory opens when first seen and ends as No Longer Listed, never Service restored.
     * The synthetic end row carries the negated id of the snapshot it follows.
     */
    public List<AlertHistoryRow> findRegionalLifecycleRows(
        OffsetDateTime since,
        OffsetDateTime until,
        int limit
    ) {
        return jdbc.query("""
            with recorded as (
                select s.id,
                       s.alert_id,
                       a.source_id,
                       s.line_id,
                       s.title,
                       a.description,
                       s.snapshot_time,
                       s.active,
                       (s.active or s.impact_kind = 'advisory') as listed,
                       a.source_updated_at,
                       s.impact_kind,
                       s.station_ids,
                       a.cause,
                       a.source_system
                from regional_alert_snapshots s
                left join regional_alerts a on a.id = s.alert_id
            ),
            advisory_ends as (
                select -latest.id as id,
                       a.id as alert_id,
                       a.source_id,
                       latest.line_id,
                       latest.title,
                       a.description,
                       greatest(a.updated_at, latest.snapshot_time) as snapshot_time,
                       false as active,
                       false as listed,
                       a.source_updated_at,
                       latest.impact_kind,
                       latest.station_ids,
                       a.cause,
                       a.source_system
                from regional_alerts a
                join lateral (
                    select s.id, s.line_id, s.title, s.impact_kind, s.station_ids, s.snapshot_time
                    from regional_alert_snapshots s
                    where s.alert_id = a.id
                    order by s.snapshot_time desc, s.id desc
                    limit 1
                ) latest on true
                where a.active = false and latest.impact_kind = 'advisory'
            ),
            classified as (
                select r.*,
                       case when jsonb_array_length(r.station_ids) > 0
                           then r.station_ids ->> 0 end as start_station_id,
                       case when jsonb_array_length(r.station_ids) > 0
                           then r.station_ids ->> (jsonb_array_length(r.station_ids) - 1) end as end_station_id,
                       lag(r.listed) over (
                           partition by r.alert_id
                           order by r.snapshot_time asc, r.id asc
                       ) as previous_listed
                from (
                    select * from recorded
                    union all
                    select * from advisory_ends
                ) r
            ),
            lifecycle as (
                select c.*,
                       case
                           when c.listed = false then 'cleared'
                           when c.previous_listed is null or c.previous_listed = false then 'opened'
                           else 'updated'
                       end as lifecycle_state,
                       sum(case
                           when c.listed = true
                                and (c.previous_listed is null or c.previous_listed = false)
                               then 1 else 0
                       end) over (
                           partition by c.alert_id
                           order by c.snapshot_time asc, c.id asc
                       ) as occurrence_number
                from classified c
            ),
            matching_occurrences as (
                select alert_id, occurrence_number,
                       max(snapshot_time) as matching_time,
                       max(id) as matching_id
                from lifecycle
                where snapshot_time >= :since and snapshot_time < :until
                group by alert_id, occurrence_number
                order by matching_time desc, matching_id desc
                limit :limit
            )
            select c.id, c.alert_id, c.source_id, c.line_id,
                   null::varchar as line_number, null::varchar as line_name,
                   c.title, c.description, c.snapshot_time, c.active, c.source_updated_at,
                   c.impact_kind as event_type, c.source_system as source_alert_type,
                   c.impact_kind, c.start_station_id, c.end_station_id,
                   null::varchar as direction, c.cause, null::varchar as cause_description,
                   c.lifecycle_state, c.occurrence_number,
                   array(select jsonb_array_elements_text(c.station_ids)) as station_ids
            from lifecycle c
            join matching_occurrences m
              on m.alert_id = c.alert_id
             and m.occurrence_number = c.occurrence_number
            where c.snapshot_time < :until
            order by m.matching_time desc, m.matching_id desc,
                     c.alert_id, c.occurrence_number,
                     c.snapshot_time desc, c.id desc
            """, new MapSqlParameterSource()
                .addValue("since", since)
                .addValue("until", until)
                .addValue("limit", limit),
            historyRowMapper());
    }

    private RowMapper<AlertHistoryRow> historyRowMapper() {
        return (rs, rowNum) -> new AlertHistoryRow(
            rs.getLong("id"),
            rs.getString("alert_id"),
            rs.getString("source_id"),
            rs.getString("line_id"),
            rs.getString("line_number"),
            rs.getString("line_name"),
            rs.getString("title"),
            rs.getString("description"),
            rs.getObject("snapshot_time", OffsetDateTime.class),
            rs.getBoolean("active"),
            rs.getObject("source_updated_at", OffsetDateTime.class),
            rs.getString("event_type"),
            rs.getString("source_alert_type"),
            rs.getString("impact_kind"),
            rs.getString("start_station_id"),
            rs.getString("end_station_id"),
            rs.getString("direction"),
            rs.getString("cause"),
            rs.getString("cause_description"),
            rs.getString("lifecycle_state"),
            rs.getLong("occurrence_number"),
            stationIds(rs.getArray("station_ids"))
        );
    }

    private static List<String> stationIds(java.sql.Array array) throws java.sql.SQLException {
        if (array == null) {
            return List.of();
        }
        Object values = array.getArray();
        if (!(values instanceof Object[] items)) {
            return List.of();
        }
        return java.util.Arrays.stream(items)
            .filter(String.class::isInstance)
            .map(String.class::cast)
            .toList();
    }

    public Optional<OffsetDateTime> findLatestClearedSnapshotTime(String alertId) {
        if (alertId == null || alertId.isBlank()) {
            return Optional.empty();
        }
        List<OffsetDateTime> rows = jdbc.query("""
            select snapshot_time
            from snapshots
            where alert_id = :alertId and active = false
            order by snapshot_time desc, id desc
            limit 1
            """, new MapSqlParameterSource("alertId", alertId.trim()),
            (rs, rowNum) -> rs.getObject("snapshot_time", OffsetDateTime.class));
        return rows.stream().findFirst();
    }

    public Optional<OffsetDateTime> findLatestOpenedSnapshotTime(String alertId) {
        if (alertId == null || alertId.isBlank()) {
            return Optional.empty();
        }
        List<OffsetDateTime> rows = jdbc.query("""
            with classified as (
                select id,
                       snapshot_time,
                       active,
                       lag(active) over (
                           partition by alert_id
                           order by snapshot_time asc, id asc
                       ) as previous_active
                from snapshots
                where alert_id = :alertId
            )
            select snapshot_time
            from classified
            where active = true
              and (previous_active is null or previous_active = false)
            order by snapshot_time desc, id desc
            limit 1
            """, new MapSqlParameterSource("alertId", alertId.trim()),
            (rs, rowNum) -> rs.getObject("snapshot_time", OffsetDateTime.class));
        return rows.stream().findFirst();
    }

    public record AlertHistoryRow(
        Long id,
        String alertId,
        String sourceId,
        String lineId,
        String lineNumber,
        String lineName,
        String title,
        String description,
        OffsetDateTime snapshotTime,
        boolean active,
        OffsetDateTime sourceUpdatedAt,
        String eventType,
        String sourceAlertType,
        String impactKind,
        String startStationId,
        String endStationId,
        String direction,
        String cause,
        String causeDescription,
        String lifecycleState,
        Long occurrenceNumber,
        /** Every station the snapshot names, in source order (GO/UP); empty for TTC, which names only its ends. */
        List<String> stationIds
    ) {
        public AlertHistoryRow {
            stationIds = stationIds == null ? List.of() : List.copyOf(stationIds);
        }

        public AlertHistoryRow(
            Long id, String alertId, String sourceId, String lineId, String lineNumber, String lineName,
            String title, String description, OffsetDateTime snapshotTime, boolean active,
            OffsetDateTime sourceUpdatedAt, String eventType, String sourceAlertType, String impactKind,
            String startStationId, String endStationId, String direction, String cause,
            String causeDescription, String lifecycleState, Long occurrenceNumber
        ) {
            this(id, alertId, sourceId, lineId, lineNumber, lineName, title, description, snapshotTime,
                active, sourceUpdatedAt, eventType, sourceAlertType, impactKind, startStationId,
                endStationId, direction, cause, causeDescription, lifecycleState, occurrenceNumber, List.of());
        }
    }
}
