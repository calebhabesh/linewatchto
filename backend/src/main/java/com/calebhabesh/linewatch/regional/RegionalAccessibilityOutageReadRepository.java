package com.calebhabesh.linewatch.regional;

import java.time.OffsetDateTime;
import java.util.List;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class RegionalAccessibilityOutageReadRepository {
    private final NamedParameterJdbcTemplate jdbc;

    public RegionalAccessibilityOutageReadRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record SourceRecord(String sourceId, String rawPayload, OffsetDateTime lastSeenAt) {}

    /**
     * Active records about an elevator or escalator seen since {@code seenAfter}: Metrolinx's outage
     * category, and others by their title (see RegionalAccessibilityOutageNormalizer).
     */
    public List<SourceRecord> findActiveElevatorRecords(OffsetDateTime seenAfter) {
        return jdbc.query("""
            select source_id, payload::text, last_seen_at
            from metrolinx_alert_source_records
            where source_system in (:sourceSystems)
              and active = true
              and last_seen_at >= :seenAfter
              and (lower(payload ->> 'SubCategory') = 'elevator-escalator disruption'
                or payload ->> 'SubjectEnglish' ~* '(elevator|escalator)')
            order by last_seen_at desc, source_id
            """, new MapSqlParameterSource("sourceSystems", List.of(
                MetrolinxSourceSystem.GO_SERVICE_ALERTS, MetrolinxSourceSystem.GO_INFORMATION_ALERTS
            )).addValue("seenAfter", seenAfter),
            (resultSet, rowNumber) -> new SourceRecord(
                resultSet.getString("source_id"),
                resultSet.getString("payload"),
                resultSet.getObject("last_seen_at", OffsetDateTime.class)
            ));
    }
}
