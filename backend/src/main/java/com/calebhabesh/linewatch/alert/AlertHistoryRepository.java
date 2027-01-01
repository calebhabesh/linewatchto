package com.calebhabesh.linewatch.alert;

import com.calebhabesh.linewatch.ingestion.TtcSubwayClosureParser;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.Collection;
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

    /**
     * An alert that reopens this soon after it cleared never ended: the feed left it out for a poll or
     * two (TTC Live Alerts sometimes answers without its subway alerts for up to about 90 seconds).
     * The clearance and the reopening are dropped, as reliability stitches them
     * ({@code ReliabilityEpisodeSource.LIFECYCLE_STITCH_GAP}); a reopening that changed the alert
     * stays as an update.
     */
    static final Duration STITCH_GAP = Duration.ofMinutes(5);

    /**
     * Whether a snapshot is of planned work ({@code severity}: limited service can be unplanned), and
     * whether its alert is a closure night: linked to its advisory, or planned work whose only period
     * is its own and current ("There is no subway service ...").
     */
    private static final String PLANNED_COLUMNS = """
        c.severity = 'planned' as planned,
                   (exists (
                       select 1 from alerts night
                       where night.id = c.alert_id and night.planned_parent_alert_id is not null
                   ) or (c.severity = 'planned' and exists (
                       select 1 from alert_active_periods period
                       where period.alert_id = c.alert_id
                         and period.source_period_id = 'parent'
                         and period.source_current_continuous
                   ))) as closure_night
        """;

    /**
     * Only an alert with a snapshot in the period can have an occurrence in it. All of its snapshots are
     * still read, so occurrence numbers, stitching and what opened before the period stay the same.
     */
    private static final String TTC_ALERTS_IN_PERIOD = """
        where s.alert_id in (
            select seen.alert_id from snapshots seen
            where seen.snapshot_time >= :since and seen.snapshot_time < :until
        )
        """;

    public List<AlertHistoryRow> findLifecycleRows(
        OffsetDateTime since,
        OffsetDateTime until,
        int limit
    ) {
        return jdbc.query(ttcLifecycleCte(TTC_ALERTS_IN_PERIOD) + """
            ,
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
                   null::text[] as station_ids,
                   """ + PLANNED_COLUMNS + """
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
                .addValue("limit", limit)
                .addValue("stitchGapSeconds", STITCH_GAP.toSeconds()),
            historyRowMapper(true));
    }

    /**
     * Every occurrence of these TTC alerts before {@code until}, newest first within each, read as
     * {@link #findLifecycleRows} reads them: a planned advisory's whole story, whatever the period.
     */
    public List<AlertHistoryRow> findLifecycleRowsForAlerts(Collection<String> alertIds, OffsetDateTime until) {
        if (alertIds == null || alertIds.isEmpty()) {
            return List.of();
        }
        return jdbc.query(ttcLifecycleCte("where s.alert_id in (:alertIds)") + """
            select c.id, c.alert_id, c.source_id, c.line_id, c.line_number, c.line_name,
                   c.title, c.description, c.snapshot_time, c.active, c.source_updated_at,
                   c.event_type, c.source_alert_type, c.impact_kind, c.start_station_id,
                   c.end_station_id, c.direction, c.cause, c.cause_description,
                   c.lifecycle_state, c.occurrence_number,
                   null::text[] as station_ids,
                   """ + PLANNED_COLUMNS + """
            from lifecycle c
            where c.snapshot_time < :until
            order by c.alert_id, c.occurrence_number, c.snapshot_time desc, c.id desc
            """, new MapSqlParameterSource()
                .addValue("alertIds", List.copyOf(alertIds))
                .addValue("until", until)
                .addValue("stitchGapSeconds", STITCH_GAP.toSeconds()),
            historyRowMapper(true));
    }

    /**
     * Every other alert telling the planned advisories these alerts belong to: the closure nights
     * linked to an advisory ({@code alerts.planned_parent_alert_id}), and its TTC.ca copies. A copy has
     * no link of its own: it is the advisory on its line and stretch whose windows, or whose nights'
     * windows, overlap most of the copy's, as ingestion matches them ({@code sameAdvisory}).
     */
    public List<PlannedTelling> findPlannedTellings(Collection<String> alertIds) {
        if (alertIds == null || alertIds.isEmpty()) {
            return List.of();
        }
        return jdbc.query("""
            with copies as (
                select copy.id as alert_id, advisory.id as advisory_id,
                       row_number() over (
                           partition by copy.id
                           order by count(distinct copy_window.source_period_id) desc,
                                    advisory.created_at desc, advisory.id desc
                       ) as rank
                from alerts copy
                join alert_active_periods copy_window on copy_window.alert_id = copy.id
                join alerts advisory
                  on advisory.line_id = copy.line_id
                 and advisory.severity = 'planned'
                 and advisory.planned_parent_alert_id is null
                 and advisory.source_alert_type is distinct from :websiteSource
                 and ((advisory.start_station_id = copy.start_station_id
                         and advisory.end_station_id = copy.end_station_id)
                     or (advisory.start_station_id = copy.end_station_id
                         and advisory.end_station_id = copy.start_station_id))
                join alerts told on told.id = advisory.id or told.planned_parent_alert_id = advisory.id
                join alert_active_periods told_window
                  on told_window.alert_id = told.id
                 and told_window.starts_at < copy_window.ends_at
                 and copy_window.starts_at < told_window.ends_at
                where copy.source_alert_type = :websiteSource
                group by copy.id, advisory.id, advisory.created_at
            ),
            tellings as (
                select id as alert_id, planned_parent_alert_id as advisory_id
                from alerts
                where planned_parent_alert_id is not null
                union all
                select alert_id, advisory_id from copies where rank = 1
            )
            select alert_id, advisory_id
            from tellings
            where advisory_id in (
                select advisory_id from tellings where alert_id in (:alertIds) or advisory_id in (:alertIds)
            )
            order by advisory_id, alert_id
            """, new MapSqlParameterSource()
                .addValue("alertIds", List.copyOf(alertIds))
                .addValue("websiteSource", TtcSubwayClosureParser.SOURCE_ALERT_TYPE),
            (rs, rowNum) -> new PlannedTelling(rs.getString("alert_id"), rs.getString("advisory_id")));
    }

    /** An alert that tells another one's planned advisory. */
    public record PlannedTelling(String alertId, String advisoryId) {}

    /** Stored TTC alert metadata used to assemble a planned advisory's schedule in Alert History. */
    public record TtcPlannedAlertMeta(
        String id,
        String sourceId,
        String title,
        String fullTitle,
        String description,
        String impactKind,
        String sourceAlertType,
        OffsetDateTime activePeriodStart,
        OffsetDateTime activePeriodEnd,
        OffsetDateTime sourceUpdatedAt
    ) {}

    /** Stored GO/UP alert metadata used to identify planned work and service-day windows in Alert History. */
    public record RegionalPlannedAlertMeta(
        String id,
        String lineId,
        String impactKind,
        String title,
        String description,
        String cause,
        OffsetDateTime activePeriodStart,
        OffsetDateTime activePeriodEnd,
        String activePeriodBasis,
        OffsetDateTime publishedAt,
        boolean active
    ) {}

    public java.util.Map<String, TtcPlannedAlertMeta> findTtcPlannedAlertMeta(Collection<String> alertIds) {
        if (alertIds == null || alertIds.isEmpty()) {
            return java.util.Map.of();
        }
        java.util.Map<String, TtcPlannedAlertMeta> result = new java.util.LinkedHashMap<>();
        jdbc.query("""
            select id, source_id, title, full_title, description, impact_kind, source_alert_type,
                   active_period_start, active_period_end, source_updated_at
            from alerts
            where id in (:alertIds)
            """, new MapSqlParameterSource("alertIds", List.copyOf(alertIds)), rs -> {
                TtcPlannedAlertMeta meta = new TtcPlannedAlertMeta(
                    rs.getString("id"),
                    rs.getString("source_id"),
                    rs.getString("title"),
                    rs.getString("full_title"),
                    rs.getString("description"),
                    rs.getString("impact_kind"),
                    rs.getString("source_alert_type"),
                    rs.getObject("active_period_start", OffsetDateTime.class),
                    rs.getObject("active_period_end", OffsetDateTime.class),
                    rs.getObject("source_updated_at", OffsetDateTime.class)
                );
                result.put(meta.id(), meta);
            });
        return result;
    }

    public java.util.Map<String, List<AlertActivePeriodRepository.AlertPeriod>> findAlertPeriods(
        Collection<String> alertIds
    ) {
        if (alertIds == null || alertIds.isEmpty()) {
            return java.util.Map.of();
        }
        java.util.Map<String, List<AlertActivePeriodRepository.AlertPeriod>> result = new java.util.LinkedHashMap<>();
        jdbc.query("""
            select alert_id, source_period_id, starts_at, ends_at, sort_order, source_current_continuous
            from alert_active_periods
            where alert_id in (:alertIds)
            order by alert_id asc, starts_at asc nulls last, sort_order asc
            """, new MapSqlParameterSource("alertIds", List.copyOf(alertIds)), rs -> {
                AlertActivePeriodRepository.AlertPeriod period = new AlertActivePeriodRepository.AlertPeriod(
                    rs.getString("alert_id"),
                    rs.getString("source_period_id"),
                    rs.getObject("starts_at", OffsetDateTime.class),
                    rs.getObject("ends_at", OffsetDateTime.class),
                    rs.getInt("sort_order"),
                    rs.getBoolean("source_current_continuous")
                );
                result.computeIfAbsent(period.alertId(), ignored -> new java.util.ArrayList<>()).add(period);
            });
        return result;
    }

    public java.util.Map<String, RegionalPlannedAlertMeta> findRegionalPlannedAlertMeta(Collection<String> alertIds) {
        if (alertIds == null || alertIds.isEmpty()) {
            return java.util.Map.of();
        }
        java.util.Map<String, RegionalPlannedAlertMeta> result = new java.util.LinkedHashMap<>();
        jdbc.query("""
            select a.id, a.line_id, a.impact_kind, a.title, a.description, a.cause,
                   a.active_period_start, a.active_period_end, a.active_period_basis, a.active,
                   (s.deterministic_classification ->> 'publishedAt')::timestamptz as published_at
            from regional_alerts a
            left join metrolinx_alert_source_records s
              on s.source_system = a.source_system and s.source_id = a.source_id
            where a.id in (:alertIds)
            """, new MapSqlParameterSource("alertIds", List.copyOf(alertIds)), rs -> {
                RegionalPlannedAlertMeta meta = new RegionalPlannedAlertMeta(
                    rs.getString("id"),
                    rs.getString("line_id"),
                    rs.getString("impact_kind"),
                    rs.getString("title"),
                    rs.getString("description"),
                    rs.getString("cause"),
                    rs.getObject("active_period_start", OffsetDateTime.class),
                    rs.getObject("active_period_end", OffsetDateTime.class),
                    rs.getString("active_period_basis"),
                    rs.getObject("published_at", OffsetDateTime.class),
                    rs.getBoolean("active")
                );
                result.put(meta.id(), meta);
            });
        return result;
    }

    public List<RegionalPlannedAlertMeta> findActiveRegionalLineDisruptions(Collection<String> lineIds) {
        if (lineIds == null || lineIds.isEmpty()) {
            return List.of();
        }
        return jdbc.query("""
            select a.id, a.line_id, a.impact_kind, a.title, a.description, a.cause,
                   a.active_period_start, a.active_period_end, a.active_period_basis, a.active,
                   (s.deterministic_classification ->> 'publishedAt')::timestamptz as published_at
            from regional_alerts a
            left join metrolinx_alert_source_records s
              on s.source_system = a.source_system and s.source_id = a.source_id
            where a.active = true
              and a.line_id in (:lineIds)
              and a.impact_kind <> 'advisory'
            """, new MapSqlParameterSource("lineIds", List.copyOf(lineIds)), (rs, rowNum) ->
            new RegionalPlannedAlertMeta(
                rs.getString("id"),
                rs.getString("line_id"),
                rs.getString("impact_kind"),
                rs.getString("title"),
                rs.getString("description"),
                rs.getString("cause"),
                rs.getObject("active_period_start", OffsetDateTime.class),
                rs.getObject("active_period_end", OffsetDateTime.class),
                rs.getString("active_period_basis"),
                rs.getObject("published_at", OffsetDateTime.class),
                rs.getBoolean("active")
            ));
    }

    /**
     * TTC snapshots as lifecycle rows: {@code opened} when an alert becomes listed, {@code updated}
     * while it stays listed, {@code cleared} when it stops, numbered by occurrence. A clearance the
     * alert reopened from within {@link #STITCH_GAP} is dropped, and so is that reopening unless it
     * changed the alert.
     */
    private static String ttcLifecycleCte(String snapshotFilter) {
        return """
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
                       s.severity,
                       lag(s.active) over w as previous_active,
                       lag(s.snapshot_time) over w as previous_time,
                       lead(s.active) over w as next_active,
                       lead(s.snapshot_time) over w as next_time,
                       md5(concat_ws('|', coalesce(s.full_title, s.title, ''), coalesce(s.description, ''),
                           coalesce(s.start_station_id, ''), coalesce(s.end_station_id, ''),
                           coalesce(s.direction, ''), coalesce(s.event_type, ''), coalesce(s.impact_kind, ''),
                           coalesce(s.cause, ''), coalesce(s.cause_description, ''))) as content_key
                from snapshots s
                left join transit_lines l on l.id = s.line_id
                %s
                window w as (partition by s.alert_id order by s.snapshot_time asc, s.id asc)
            ),
            stitched as (
                select c.*,
                       -- An alert's first and last rows have no neighbour: never bridged, not unknown.
                       coalesce(c.active = false and c.next_active = true
                           and c.next_time - c.snapshot_time <= make_interval(secs => :stitchGapSeconds), false)
                           as bridged_clear,
                       coalesce(c.active = true and c.previous_active = false
                           and c.snapshot_time - c.previous_time <= make_interval(secs => :stitchGapSeconds), false)
                           as bridged_reopen,
                       lag(c.content_key, 2) over (
                           partition by c.alert_id order by c.snapshot_time asc, c.id asc
                       ) as content_before_gap
                from classified c
            ),
            lifecycle as (
                select c.*,
                       case
                           when c.active = false then 'cleared'
                           when c.bridged_reopen then 'updated'
                           when c.previous_active is null or c.previous_active = false then 'opened'
                           else 'updated'
                       end as lifecycle_state,
                       sum(case
                           when c.active = true
                                and (c.previous_active is null or c.previous_active = false)
                                and not c.bridged_reopen
                               then 1 else 0
                       end) over (
                           partition by c.alert_id
                           order by c.snapshot_time asc, c.id asc
                       ) as occurrence_number
                from stitched c
                where not c.bridged_clear
                  and not (c.bridged_reopen and c.content_key is not distinct from c.content_before_gap)
            )
            """.formatted(snapshotFilter);
    }

    /**
     * GO/UP rail history. {@code regional_alert_snapshots} stores advisories as inactive, since they
     * are not service impacts (reliability reads that flag), and never records their end. History
     * reads an advisory snapshot as listed instead, and dates its end from the alert's deactivation,
     * so an advisory opens when first seen and ends as No Longer Listed, never Service restored.
     * The synthetic end row carries the negated id of the snapshot it follows.
     * Only alerts with a snapshot in the period, or deactivated in it (which dates an advisory's end),
     * are read, each with all of its snapshots.
     */
    public List<AlertHistoryRow> findRegionalLifecycleRows(
        OffsetDateTime since,
        OffsetDateTime until,
        int limit
    ) {
        return jdbc.query("""
            with candidates as (
                select alert_id
                from regional_alert_snapshots
                where snapshot_time >= :since and snapshot_time < :until
                union
                select id
                from regional_alerts
                where active = false and updated_at >= :since and updated_at < :until
            ),
            recorded as (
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
                where s.alert_id in (select alert_id from candidates)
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
                  and a.id in (select alert_id from candidates)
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
            historyRowMapper(false));
    }

    private RowMapper<AlertHistoryRow> historyRowMapper(boolean ttc) {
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
            stationIds(rs.getArray("station_ids")),
            ttc && rs.getBoolean("planned"),
            ttc && rs.getBoolean("closure_night")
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
        List<String> stationIds,
        /** TTC planned work: an advisory, its TTC.ca copy, or a closure night. */
        boolean planned,
        /** A TTC alert listed for one closure night or weekend of an advisory. */
        boolean closureNight
    ) {
        public AlertHistoryRow {
            stationIds = stationIds == null ? List.of() : List.copyOf(stationIds);
        }

        public AlertHistoryRow(
            Long id, String alertId, String sourceId, String lineId, String lineNumber, String lineName,
            String title, String description, OffsetDateTime snapshotTime, boolean active,
            OffsetDateTime sourceUpdatedAt, String eventType, String sourceAlertType, String impactKind,
            String startStationId, String endStationId, String direction, String cause,
            String causeDescription, String lifecycleState, Long occurrenceNumber, List<String> stationIds
        ) {
            this(id, alertId, sourceId, lineId, lineNumber, lineName, title, description, snapshotTime,
                active, sourceUpdatedAt, eventType, sourceAlertType, impactKind, startStationId,
                endStationId, direction, cause, causeDescription, lifecycleState, occurrenceNumber, stationIds, false, false);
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
                endStationId, direction, cause, causeDescription, lifecycleState, occurrenceNumber, List.of(), false, false);
        }
    }
}
