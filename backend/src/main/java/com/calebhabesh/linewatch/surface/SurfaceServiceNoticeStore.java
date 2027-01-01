package com.calebhabesh.linewatch.surface;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class SurfaceServiceNoticeStore {
    private final NamedParameterJdbcTemplate jdbc;

    public SurfaceServiceNoticeStore(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional
    public void upsertNotice(SurfaceServiceNotice notice, OffsetDateTime now) {
        jdbc.update("""
            insert into surface_service_notices (
                id, source_id, category, route_type, title, description, header_text, url,
                effect, effect_description, direction, cause, cause_description,
                active_period_start, active_period_end, source_updated_at, active,
                raw_payload, alert_class, created_at, updated_at
            ) values (
                :id, :sourceId, :category, :routeType, :title, :description, :headerText, :url,
                :effect, :effectDescription, :direction, :cause, :causeDescription,
                :activePeriodStart, :activePeriodEnd, :sourceUpdatedAt, :active,
                :rawPayload, :alertClass, :now, :now
            )
            on conflict (source_id) do update set
                category = excluded.category,
                route_type = excluded.route_type,
                title = excluded.title,
                description = excluded.description,
                header_text = excluded.header_text,
                url = excluded.url,
                effect = excluded.effect,
                effect_description = excluded.effect_description,
                direction = excluded.direction,
                cause = excluded.cause,
                cause_description = excluded.cause_description,
                active_period_start = excluded.active_period_start,
                active_period_end = excluded.active_period_end,
                source_updated_at = excluded.source_updated_at,
                active = excluded.active,
                raw_payload = excluded.raw_payload,
                alert_class = excluded.alert_class,
                updated_at = excluded.updated_at
            """, new MapSqlParameterSource()
                .addValue("id", notice.id())
                .addValue("sourceId", notice.sourceId())
                .addValue("category", notice.category())
                .addValue("routeType", notice.routeType())
                .addValue("title", notice.title())
                .addValue("description", notice.description())
                .addValue("headerText", notice.headerText())
                .addValue("url", notice.url())
                .addValue("effect", notice.effect())
                .addValue("effectDescription", notice.effectDescription())
                .addValue("direction", notice.direction())
                .addValue("cause", notice.cause())
                .addValue("causeDescription", notice.causeDescription())
                .addValue("activePeriodStart", notice.activePeriodStart())
                .addValue("activePeriodEnd", notice.activePeriodEnd())
                .addValue("sourceUpdatedAt", notice.sourceUpdatedAt())
                .addValue("active", notice.active())
                .addValue("rawPayload", notice.rawPayload())
                .addValue("alertClass", notice.alertClass())
                .addValue("now", now)
        );

        // Replace route children
        jdbc.update(
            "delete from surface_service_notice_routes where notice_id = :noticeId",
            new MapSqlParameterSource("noticeId", notice.id())
        );

        List<String> routeIds = notice.routeIds();
        if (routeIds != null && !routeIds.isEmpty()) {
            SqlParameterSource[] routeParams = new SqlParameterSource[routeIds.size()];
            for (int i = 0; i < routeIds.size(); i++) {
                routeParams[i] = new MapSqlParameterSource()
                    .addValue("noticeId", notice.id())
                    .addValue("routeId", routeIds.get(i))
                    .addValue("sortOrder", i + 1);
            }
            jdbc.batchUpdate("""
                insert into surface_service_notice_routes (notice_id, route_id, sort_order)
                values (:noticeId, :routeId, :sortOrder)
                """, routeParams);
        }

        // Replace stop children
        jdbc.update(
            "delete from surface_service_notice_stops where notice_id = :noticeId",
            new MapSqlParameterSource("noticeId", notice.id())
        );

        List<SurfaceServiceNotice.StopDetail> stops = notice.stops();
        if (stops != null && !stops.isEmpty()) {
            SqlParameterSource[] stopParams = new SqlParameterSource[stops.size()];
            for (int i = 0; i < stops.size(); i++) {
                SurfaceServiceNotice.StopDetail stop = stops.get(i);
                stopParams[i] = new MapSqlParameterSource()
                    .addValue("noticeId", notice.id())
                    .addValue("stopId", stop.stopId())
                    .addValue("stopName", stop.stopName())
                    .addValue("sortOrder", i + 1);
            }
            jdbc.batchUpdate("""
                insert into surface_service_notice_stops (notice_id, stop_id, stop_name, sort_order)
                values (:noticeId, :stopId, :stopName, :sortOrder)
                """, stopParams);
        }
    }

    @Transactional
    public void deactivateMissingNotices(Set<String> activeSourceIds, OffsetDateTime now) {
        List<String> nonNullActiveSourceIds = activeSourceIds == null
            ? List.of()
            : activeSourceIds.stream().filter(Objects::nonNull).toList();
        if (nonNullActiveSourceIds.isEmpty()) {
            jdbc.update("""
                update surface_service_notices
                set active = false, updated_at = :now
                where active = true
                """, new MapSqlParameterSource("now", now));
            return;
        }
        jdbc.update("""
            update surface_service_notices
            set active = false, updated_at = :now
            where active = true
              and source_id not in (:activeSourceIds)
            """, new MapSqlParameterSource()
                .addValue("activeSourceIds", nonNullActiveSourceIds)
                .addValue("now", now));
    }

    /**
     * Active notices whose source ID starts with {@code prefix}, with their route IDs in stored
     * order. A run that could not read a source keeps these as last-good.
     */
    public Map<String, List<String>> findActiveNoticeRouteIds(String prefix) {
        Map<String, List<String>> routeIdsBySourceId = new LinkedHashMap<>();
        jdbc.query("""
            select notice.source_id, route.route_id
            from surface_service_notices notice
            left join surface_service_notice_routes route on route.notice_id = notice.id
            where notice.active = true and starts_with(notice.source_id, :prefix)
            order by notice.source_id, route.sort_order
            """, new MapSqlParameterSource("prefix", prefix), resultSet -> {
                List<String> routeIds = routeIdsBySourceId.computeIfAbsent(
                    resultSet.getString("source_id"), sourceId -> new ArrayList<>());
                String routeId = resultSet.getString("route_id");
                if (routeId != null) {
                    routeIds.add(routeId);
                }
            });
        return routeIdsBySourceId;
    }
}
