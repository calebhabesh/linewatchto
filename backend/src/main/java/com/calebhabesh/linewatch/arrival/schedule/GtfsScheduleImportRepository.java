package com.calebhabesh.linewatch.arrival.schedule;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;
import org.springframework.jdbc.core.namedparam.SqlParameterSourceUtils;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Repository;

@Repository
public class GtfsScheduleImportRepository {
    private final NamedParameterJdbcTemplate jdbc;

    public GtfsScheduleImportRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public long beginReplacementImport(
        String sourceName,
        String sourceUrl,
        OffsetDateTime importedAt,
        LocalDate serviceStart,
        LocalDate serviceEnd
    ) {
        String sql = """
            insert into gtfs_schedule_imports (
                source_name, source_url, imported_at, service_start, service_end, active
            ) values (
                :sourceName, :sourceUrl, :importedAt, :serviceStart, :serviceEnd, false
            )
            """;
        SqlParameterSource params = new MapSqlParameterSource()
            .addValue("sourceName", sourceName)
            .addValue("sourceUrl", sourceUrl)
            .addValue("importedAt", importedAt)
            .addValue("serviceStart", serviceStart)
            .addValue("serviceEnd", serviceEnd);
        KeyHolder keyHolder = new GeneratedKeyHolder();
        jdbc.update(sql, params, keyHolder, new String[]{"id"});
        Number key = keyHolder.getKey();
        if (key == null) {
            throw new IllegalStateException("Failed to generate import ID");
        }
        return key.longValue();
    }

    public void insertRoutes(long importId, List<GtfsImportModels.RouteRow> rows) {
        if (rows.isEmpty()) return;
        String sql = """
            insert into gtfs_routes (
                import_id, route_id, line_id, route_short_name, route_long_name
            ) values (
                :importId, :routeId, :lineId, :shortName, :longName
            )
            """;
        SqlParameterSource[] batch = rows.stream()
            .map(row -> new MapSqlParameterSource()
                .addValue("importId", importId)
                .addValue("routeId", row.routeId())
                .addValue("lineId", row.lineId())
                .addValue("shortName", row.shortName())
                .addValue("longName", row.longName()))
            .toArray(SqlParameterSource[]::new);
        jdbc.batchUpdate(sql, batch);
    }

    public void insertStops(long importId, List<GtfsImportModels.StopRow> rows) {
        if (rows.isEmpty()) return;
        String sql = """
            insert into gtfs_stops (
                import_id, stop_id, stop_name, parent_station
            ) values (
                :importId, :stopId, :stopName, :parentStation
            )
            """;
        for (int start = 0; start < rows.size(); start += 1_000) {
            List<GtfsImportModels.StopRow> chunk = rows.subList(start, Math.min(start + 1_000, rows.size()));
            SqlParameterSource[] batch = chunk.stream()
                .map(row -> new MapSqlParameterSource()
                    .addValue("importId", importId)
                    .addValue("stopId", row.stopId())
                    .addValue("stopName", row.stopName())
                    .addValue("parentStation", row.parentStation().isEmpty() ? null : row.parentStation()))
                .toArray(SqlParameterSource[]::new);
            jdbc.batchUpdate(sql, batch);
        }
    }

    public void insertServices(long importId, List<GtfsImportModels.ServiceRow> rows) {
        if (rows.isEmpty()) return;
        String sql = """
            insert into gtfs_services (
                import_id, service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday, start_date, end_date
            ) values (
                :importId, :serviceId, :monday, :tuesday, :wednesday, :thursday, :friday, :saturday, :sunday, :startDate, :endDate
            )
            """;
        SqlParameterSource[] batch = rows.stream()
            .map(row -> new MapSqlParameterSource()
                .addValue("importId", importId)
                .addValue("serviceId", row.serviceId())
                .addValue("monday", row.monday())
                .addValue("tuesday", row.tuesday())
                .addValue("wednesday", row.wednesday())
                .addValue("thursday", row.thursday())
                .addValue("friday", row.friday())
                .addValue("saturday", row.saturday())
                .addValue("sunday", row.sunday())
                .addValue("startDate", row.startDate())
                .addValue("endDate", row.endDate()))
            .toArray(SqlParameterSource[]::new);
        jdbc.batchUpdate(sql, batch);
    }

    public void insertServiceExceptions(long importId, List<GtfsImportModels.ServiceExceptionRow> rows) {
        if (rows.isEmpty()) return;
        String sql = """
            insert into gtfs_service_exceptions (
                import_id, service_id, service_date, exception_type
            ) values (
                :importId, :serviceId, :serviceDate, :exceptionType
            )
            """;
        SqlParameterSource[] batch = rows.stream()
            .map(row -> new MapSqlParameterSource()
                .addValue("importId", importId)
                .addValue("serviceId", row.serviceId())
                .addValue("serviceDate", row.serviceDate())
                .addValue("exceptionType", row.exceptionType()))
            .toArray(SqlParameterSource[]::new);
        jdbc.batchUpdate(sql, batch);
    }

    public void insertTrips(long importId, List<GtfsImportModels.TripRow> rows) {
        if (rows.isEmpty()) return;
        String sql = """
            insert into gtfs_trips (
                import_id, trip_id, route_id, service_id, trip_headsign, direction_id
            ) values (
                :importId, :tripId, :routeId, :serviceId, :tripHeadsign, :directionId
            )
            """;
        SqlParameterSource[] batch = rows.stream()
            .map(row -> new MapSqlParameterSource()
                .addValue("importId", importId)
                .addValue("tripId", row.tripId())
                .addValue("routeId", row.routeId())
                .addValue("serviceId", row.serviceId())
                .addValue("tripHeadsign", row.tripHeadsign())
                .addValue("directionId", row.directionId()))
            .toArray(SqlParameterSource[]::new);
        jdbc.batchUpdate(sql, batch);
    }

    public void insertStopTimes(long importId, List<GtfsImportModels.StopTimeRow> rows) {
        if (rows.isEmpty()) return;
        String sql = """
            insert into gtfs_stop_times (
                import_id, trip_id, stop_id, arrival_seconds, departure_seconds, stop_sequence
            ) values (
                :importId, :tripId, :stopId, :arrivalSeconds, :departureSeconds, :stopSequence
            )
            """;
        SqlParameterSource[] batch = rows.stream()
            .map(row -> new MapSqlParameterSource()
                .addValue("importId", importId)
                .addValue("tripId", row.tripId())
                .addValue("stopId", row.stopId())
                .addValue("arrivalSeconds", row.arrivalSeconds())
                .addValue("departureSeconds", row.departureSeconds())
                .addValue("stopSequence", row.stopSequence()))
            .toArray(SqlParameterSource[]::new);
        jdbc.batchUpdate(sql, batch);
    }

    public void insertSurfaceStopTimes(long importId, List<GtfsImportModels.StopTimeRow> rows) {
        if (rows.isEmpty()) return;
        jdbc.batchUpdate("""
            insert into ttc_surface_stop_times(import_id, trip_id, stop_id, stop_sequence, departure_seconds)
            values (:importId, :tripId, :stopId, :sequence, :departure)
            """, rows.stream().map(row -> new MapSqlParameterSource()
                .addValue("importId", importId).addValue("tripId", row.tripId())
                .addValue("stopId", row.stopId()).addValue("sequence", row.stopSequence())
                .addValue("departure", row.departureSeconds())).toArray(SqlParameterSource[]::new));
    }

    public void markSurfaceScheduleAvailable(long importId) {
        jdbc.update("update gtfs_schedule_imports set surface_schedule_available = true where id = :id",
            java.util.Map.of("id", importId));
    }

    public void recordSourceVersion(long importId, String sourceVersion) {
        jdbc.update("update gtfs_schedule_imports set source_version = :version where id = :id",
            java.util.Map.of("id", importId, "version", sourceVersion));
    }

    public boolean hasCompleteImportOfSourceVersion(String sourceVersion) {
        Boolean exists = jdbc.queryForObject("""
            select exists (
                select 1 from gtfs_schedule_imports
                where source_version = :version
                  and surface_schedule_available = true
                  and full_stop_catalog_available = true
                  and surface_stop_catalog_available = true
                  and pathways_available = true
            )
            """, java.util.Map.of("version", sourceVersion), Boolean.class);
        return Boolean.TRUE.equals(exists);
    }

    public void markSurfaceStopCatalogAvailable(long importId) {
        jdbc.update("update gtfs_schedule_imports set surface_stop_catalog_available = true where id = :id",
            java.util.Map.of("id", importId));
    }

    public void insertSurfaceStops(long importId, List<GtfsImportModels.SurfaceStopRow> rows) {
        String sql = """
            insert into ttc_surface_stops (
                import_id, stop_id, stop_code, stop_name, latitude, longitude, station_id, bay_platform
            ) values (
                :importId, :stopId, :stopCode, :stopName, :latitude, :longitude, :stationId, :bayPlatform
            )
            """;
        for (int start = 0; start < rows.size(); start += 1_000) {
            SqlParameterSource[] batch = rows.subList(start, Math.min(start + 1_000, rows.size())).stream()
                .map(row -> new MapSqlParameterSource()
                    .addValue("importId", importId)
                    .addValue("stopId", row.stopId())
                    .addValue("stopCode", row.stopCode().isBlank() ? null : row.stopCode())
                    .addValue("stopName", row.stopName())
                    .addValue("latitude", row.latitude())
                    .addValue("longitude", row.longitude())
                    .addValue("stationId", row.stationId())
                    .addValue("bayPlatform", row.bayPlatform().isBlank() ? null : row.bayPlatform()))
                .toArray(SqlParameterSource[]::new);
            jdbc.batchUpdate(sql, batch);
        }
    }

    public void insertSurfaceStopRoutes(long importId, List<GtfsImportModels.SurfaceStopRouteRow> rows) {
        String sql = """
            insert into ttc_surface_stop_routes (import_id, stop_id, route_id, destination)
            values (:importId, :stopId, :routeId, :destination)
            """;
        for (int start = 0; start < rows.size(); start += 1_000) {
            SqlParameterSource[] batch = rows.subList(start, Math.min(start + 1_000, rows.size())).stream()
                .map(row -> new MapSqlParameterSource()
                    .addValue("importId", importId)
                    .addValue("stopId", row.stopId())
                    .addValue("routeId", row.routeId())
                    .addValue("destination", row.destination()))
                .toArray(SqlParameterSource[]::new);
            jdbc.batchUpdate(sql, batch);
        }
    }

    public void markFullStopCatalogAvailable(long importId) {
        jdbc.update("update gtfs_schedule_imports set full_stop_catalog_available = true where id = :id",
            java.util.Map.of("id", importId));
    }

    public void insertStationStops(long importId, List<GtfsImportModels.StationStopRow> rows) {
        if (rows.isEmpty()) return;
        String sql = """
            insert into gtfs_station_stops (
                import_id, station_id, line_id, stop_id
            ) values (
                :importId, :stationId, :lineId, :stopId
            )
            """;
        SqlParameterSource[] batch = rows.stream()
            .map(row -> new MapSqlParameterSource()
                .addValue("importId", importId)
                .addValue("stationId", row.stationId())
                .addValue("lineId", row.lineId())
                .addValue("stopId", row.stopId()))
            .toArray(SqlParameterSource[]::new);
        jdbc.batchUpdate(sql, batch);
    }

    public void insertPathways(long importId, List<GtfsImportModels.PathwayRow> rows) {
        if (rows.isEmpty()) return;
        String sql = """
            insert into gtfs_pathways (
                import_id, pathway_id, from_stop_id, to_stop_id, pathway_mode,
                is_bidirectional, traversal_seconds, length_meters
            ) values (
                :importId, :pathwayId, :fromStopId, :toStopId, :pathwayMode,
                :bidirectional, :traversalSeconds, :lengthMeters
            )
            on conflict (import_id, pathway_id) do nothing
            """;
        SqlParameterSource[] batch = rows.stream()
            .map(row -> new MapSqlParameterSource()
                .addValue("importId", importId)
                .addValue("pathwayId", row.pathwayId())
                .addValue("fromStopId", row.fromStopId())
                .addValue("toStopId", row.toStopId())
                .addValue("pathwayMode", row.pathwayMode())
                .addValue("bidirectional", row.bidirectional())
                .addValue("traversalSeconds", row.traversalSeconds())
                .addValue("lengthMeters", row.lengthMeters()))
            .toArray(SqlParameterSource[]::new);
        jdbc.batchUpdate(sql, batch);
    }

    public void markPathwaysAvailable(long importId) {
        jdbc.update("update gtfs_schedule_imports set pathways_available = true where id = :id",
            java.util.Map.of("id", importId));
    }

    public List<String> findMissingStationLines(long importId) {
        return jdbc.query("""
            select station_line.station_id || ':' || station_line.line_id as station_line
            from station_lines station_line
            where station_line.line_id in ('line-1', 'line-2', 'line-4', 'line-5', 'line-6')
              and not exists (
                  select 1
                  from gtfs_station_stops mapping
                  where mapping.import_id = :importId
                    and mapping.station_id = station_line.station_id
                    and mapping.line_id = station_line.line_id
              )
            order by station_line.line_id, station_line.sort_order, station_line.station_id
            """, Map.of("importId", importId), (rs, rowNum) -> rs.getString("station_line"));
    }

    /** Rapid-transit stops with scheduled trips on a line that map to none of that line's stations. */
    public List<String> findUnmappedRapidTransitStops(long importId) {
        return jdbc.query("""
            select distinct route.line_id || ':' || stop_time.stop_id || ' (' || stop.stop_name || ')' as unmapped
            from gtfs_stop_times stop_time
            join gtfs_trips trip
              on trip.import_id = stop_time.import_id and trip.trip_id = stop_time.trip_id
            join gtfs_routes route
              on route.import_id = trip.import_id and route.route_id = trip.route_id
            join gtfs_stops stop
              on stop.import_id = stop_time.import_id and stop.stop_id = stop_time.stop_id
            where stop_time.import_id = :importId
              and not exists (
                  select 1
                  from gtfs_station_stops mapping
                  where mapping.import_id = stop_time.import_id
                    and mapping.stop_id = stop_time.stop_id
                    and mapping.line_id = route.line_id
              )
            order by unmapped
            """, Map.of("importId", importId), (rs, rowNum) -> rs.getString("unmapped"));
    }

    public void insertSurfaceRoutes(long importId, List<GtfsImportModels.SurfaceRouteRow> rows) {
        if (rows.isEmpty()) return;
        String sql = """
            insert into ttc_surface_routes (
                import_id, route_id, route_short_name, route_long_name, mode
            ) values (
                :importId, :routeId, :shortName, :longName, :mode
            )
            """;
        SqlParameterSource[] batch = rows.stream()
            .map(row -> new MapSqlParameterSource()
                .addValue("importId", importId)
                .addValue("routeId", row.routeId())
                .addValue("shortName", row.shortName())
                .addValue("longName", row.longName())
                .addValue("mode", row.mode()))
            .toArray(SqlParameterSource[]::new);
        jdbc.batchUpdate(sql, batch);
    }

    public void insertSurfaceStationStops(
        long importId,
        List<GtfsImportModels.SurfaceStationStopRow> rows
    ) {
        if (rows.isEmpty()) return;
        String sql = """
            insert into ttc_surface_station_stops (
                import_id, stop_id, station_id, stop_name, parent_station, bay_platform
            ) values (
                :importId, :stopId, :stationId, :stopName, :parentStation, :bayPlatform
            )
            """;
        SqlParameterSource[] batch = rows.stream()
            .map(row -> new MapSqlParameterSource()
                .addValue("importId", importId)
                .addValue("stopId", row.stopId())
                .addValue("stationId", row.stationId())
                .addValue("stopName", row.stopName())
                .addValue("parentStation", row.parentStation())
                .addValue("bayPlatform", row.bayPlatform().isBlank() ? null : row.bayPlatform()))
            .toArray(SqlParameterSource[]::new);
        jdbc.batchUpdate(sql, batch);
    }

    public void insertSurfaceTrips(long importId, List<GtfsImportModels.SurfaceTripRow> rows) {
        if (rows.isEmpty()) return;
        String sql = """
            insert into ttc_surface_trips (
                import_id, trip_id, route_id, trip_headsign, service_id
            ) values (
                :importId, :tripId, :routeId, :tripHeadsign, :serviceId
            )
            """;
        for (int start = 0; start < rows.size(); start += 1000) {
            int end = Math.min(start + 1000, rows.size());
            SqlParameterSource[] batch = rows.subList(start, end).stream()
                .map(row -> new MapSqlParameterSource()
                    .addValue("importId", importId)
                    .addValue("tripId", row.tripId())
                    .addValue("routeId", row.routeId())
                    .addValue("tripHeadsign", row.tripHeadsign())
                    .addValue("serviceId", row.serviceId()))
                .toArray(SqlParameterSource[]::new);
            jdbc.batchUpdate(sql, batch);
        }
    }

    public void insertSurfaceStationConnections(long importId, List<GtfsImportModels.SurfaceStationConnectionRow> rows) {
        if (rows.isEmpty()) return;
        String sql = """
            insert into ttc_surface_station_connections (
                import_id, station_id, stop_id, route_id, mode,
                route_short_name, route_long_name, destination, bay_platform, stop_name
            ) values (
                :importId, :stationId, :stopId, :routeId, :mode,
                :routeShortName, :routeLongName, :destination, :bayPlatform, :stopName
            ) on conflict do nothing
            """;
        for (int start = 0; start < rows.size(); start += 1000) {
            int end = Math.min(start + 1000, rows.size());
            SqlParameterSource[] batch = rows.subList(start, end).stream()
                .map(row -> new MapSqlParameterSource()
                    .addValue("importId", importId)
                    .addValue("stationId", row.stationId())
                    .addValue("stopId", row.stopId())
                    .addValue("routeId", row.routeId())
                    .addValue("mode", row.mode())
                    .addValue("routeShortName", row.routeShortName())
                    .addValue("routeLongName", row.routeLongName())
                    .addValue("destination", row.destination())
                    .addValue("bayPlatform", row.bayPlatform().isBlank() ? null : row.bayPlatform())
                    .addValue("stopName", row.stopName()))
                .toArray(SqlParameterSource[]::new);
            jdbc.batchUpdate(sql, batch);
        }
    }

    public void activateImport(long importId) {
        jdbc.update(
            "update gtfs_schedule_imports set active = false where active = true",
            Map.of()
        );
        jdbc.update(
            "update gtfs_schedule_imports set active = true where id = :importId",
            Map.of("importId", importId)
        );
    }

    public void refreshPlannerStatistics() {
        jdbc.getJdbcTemplate().execute("""
            analyze gtfs_schedule_imports, gtfs_routes, gtfs_stops, gtfs_services,
                    gtfs_service_exceptions, gtfs_trips, gtfs_stop_times,
                    gtfs_station_stops, ttc_surface_routes, ttc_surface_station_stops,
                    ttc_surface_trips, ttc_surface_station_connections, ttc_surface_stops,
                    ttc_surface_stop_routes, ttc_surface_stop_times
            """);
    }

    public Optional<Long> activateLatestImportCoveringDate(LocalDate serviceDate) {
        List<ActivationCandidate> candidates = jdbc.query("""
            select id, active
            from gtfs_schedule_imports
            where service_start <= :serviceDate
              and service_end >= :serviceDate
            order by service_start desc,
                     imported_at desc,
                     id desc
            limit 1
            """, new MapSqlParameterSource(Map.of(
                "serviceDate", serviceDate
            )), (rs, rowNum) -> new ActivationCandidate(
                rs.getLong("id"),
                rs.getBoolean("active")
            ));

        Optional<ActivationCandidate> candidate = candidates.stream().findFirst();
        candidate
            .filter(importCandidate -> !importCandidate.active())
            .ifPresent(importCandidate -> activateImport(importCandidate.id()));
        return candidate.map(ActivationCandidate::id);
    }

    public void deleteInactiveImport(long importId) {
        jdbc.update(
            "delete from gtfs_schedule_imports where id = :importId and active = false",
            Map.of("importId", importId)
        );
    }

    private record ActivationCandidate(long id, boolean active) {
    }
}
