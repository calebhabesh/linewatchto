package com.calebhabesh.linewatch.arrival.schedule;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class GtfsScheduleReadRepository {
    private final NamedParameterJdbcTemplate jdbc;

    public GtfsScheduleReadRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<Long> findActiveImportId() {
        List<Long> ids = jdbc.query("""
            select id
            from gtfs_schedule_imports
            where active = true
            order by imported_at desc
            limit 1
            """, (rs, rowNum) -> rs.getLong("id"));
        return ids.stream().findFirst();
    }

    public Map<String, String> findActiveStopNames(Collection<String> stopIds) {
        if (stopIds.isEmpty()) {
            return Map.of();
        }
        List<Map.Entry<String, String>> rows = jdbc.query("""
            select stop.stop_id, stop.stop_name
            from gtfs_stops stop
            join gtfs_schedule_imports schedule on schedule.id = stop.import_id
            where schedule.active = true
              and stop.stop_id in (:stopIds)
            """, new MapSqlParameterSource("stopIds", stopIds), (rs, rowNum) ->
                Map.entry(rs.getString("stop_id"), rs.getString("stop_name")));
        Map<String, String> names = new LinkedHashMap<>();
        rows.forEach(entry -> names.put(entry.getKey(), entry.getValue()));
        return Map.copyOf(names);
    }

    public Optional<Long> findImportIdForServiceDate(LocalDate serviceDate) {
        List<Long> ids = jdbc.query("""
            select id
            from gtfs_schedule_imports
            where service_start <= :serviceDate
              and service_end >= :serviceDate
            order by service_start desc,
                     imported_at desc,
                     id desc
            limit 1
            """, new MapSqlParameterSource(Map.of(
                "serviceDate", serviceDate
            )), (rs, rowNum) -> rs.getLong("id"));
        return ids.stream().findFirst();
    }

    public Optional<ActiveScheduleImport> findActiveImport() {
        List<ActiveScheduleImport> imports = jdbc.query("""
            select id,
                   source_name,
                   source_url,
                   imported_at,
                   service_start,
                   service_end
            from gtfs_schedule_imports
            where active = true
            order by imported_at desc
            limit 1
            """, (rs, rowNum) -> new ActiveScheduleImport(
                rs.getLong("id"),
                rs.getString("source_name"),
                rs.getString("source_url"),
                rs.getObject("imported_at", OffsetDateTime.class),
                rs.getObject("service_start", LocalDate.class),
                rs.getObject("service_end", LocalDate.class)
            ));
        return imports.stream().findFirst();
    }

    public Optional<ScheduleImport> findLatestImport() {
        List<ScheduleImport> imports = jdbc.query("""
            select id,
                   source_name,
                   source_url,
                   imported_at,
                   service_start,
                   service_end
            from gtfs_schedule_imports
            order by service_end desc nulls last,
                     service_start desc nulls last,
                     imported_at desc,
                     id desc
            limit 1
            """, (rs, rowNum) -> new ScheduleImport(
                rs.getLong("id"),
                rs.getString("source_name"),
                rs.getString("source_url"),
                rs.getObject("imported_at", OffsetDateTime.class),
                rs.getObject("service_start", LocalDate.class),
                rs.getObject("service_end", LocalDate.class)
            ));
        return imports.stream().findFirst();
    }

    public boolean hasSurfaceCatalog(long importId) {
        Boolean available = jdbc.queryForObject("""
            select exists (
                       select 1 from gtfs_schedule_imports
                       where id = :importId
                         and surface_schedule_available = true
                         and full_stop_catalog_available = true
                         and surface_stop_catalog_available = true
                   )
               and exists (
                       select 1 from ttc_surface_routes where import_id = :importId
                   )
               and exists (
                       select 1 from ttc_surface_station_stops where import_id = :importId
                   )
               and exists (
                       select 1 from ttc_surface_trips where import_id = :importId
                   )
            """, Map.of("importId", importId), Boolean.class);
        return Boolean.TRUE.equals(available);
    }

    /** Whether the import has read pathways.txt (imports made before transfer walks re-import once). */
    public boolean hasPathways(long importId) {
        Boolean available = jdbc.queryForObject("""
            select exists (
                select 1 from gtfs_schedule_imports
                where id = :importId and pathways_available = true
            )
            """, Map.of("importId", importId), Boolean.class);
        return Boolean.TRUE.equals(available);
    }

    public ScheduleCoverage findStationLineCoverage(long importId) {
        List<String> missing = jdbc.query("""
            select station_line.station_id || ':' || station_line.line_id as station_line
            from station_lines station_line
            where station_line.line_id in ('line-1', 'line-2', 'line-4', 'line-5', 'line-6')
              and not exists (
                  select 1 from gtfs_station_stops mapping
                  where mapping.import_id = :importId
                    and mapping.station_id = station_line.station_id
                    and mapping.line_id = station_line.line_id
              )
            order by station_line.line_id, station_line.sort_order, station_line.station_id
            """, Map.of("importId", importId), (rs, row) -> rs.getString("station_line"));
        Integer total = jdbc.queryForObject("""
            select count(*)
            from station_lines
            where line_id in ('line-1', 'line-2', 'line-4', 'line-5', 'line-6')
            """, Map.of(), Integer.class);
        return new ScheduleCoverage(total == null ? 0 : total, missing);
    }

    public List<String> findActiveServiceIds(long importId, LocalDate serviceDate) {
        return jdbc.query("""
            select service_id
            from gtfs_services
            where import_id = :importId
              and start_date <= :serviceDate
              and end_date >= :serviceDate
              and case extract(isodow from cast(:serviceDate as date))
                    when 1 then monday
                    when 2 then tuesday
                    when 3 then wednesday
                    when 4 then thursday
                    when 5 then friday
                    when 6 then saturday
                    when 7 then sunday
                  end = true
              and service_id not in (
                    select service_id
                    from gtfs_service_exceptions
                    where import_id = :importId
                      and service_date = :serviceDate
                      and exception_type = 2
              )
            union
            select service_id
            from gtfs_service_exceptions
            where import_id = :importId
              and service_date = :serviceDate
              and exception_type = 1
            order by service_id
            """, new MapSqlParameterSource(Map.of(
                "importId", importId,
                "serviceDate", serviceDate
            )), (rs, rowNum) -> rs.getString("service_id"));
    }

    public List<StationMapping> findStationMappings(
        long importId,
        String lineId,
        List<String> stopIds
    ) {
        if (stopIds.isEmpty()) {
            return List.of();
        }
        return jdbc.query("""
            with station_positions as (
                select line_id,
                       station_a_id as station_id,
                       sort_order * 2 as sort_order
                from line_segments
                union all
                select line_id,
                       station_b_id as station_id,
                       sort_order * 2 + 1 as sort_order
                from line_segments
            ),
            station_position as (
                select line_id, station_id, min(sort_order) as sort_order
                from station_positions
                group by line_id, station_id
            )
            select station_stop.stop_id,
                   station_stop.station_id,
                   station_position.sort_order
            from gtfs_station_stops station_stop
            join station_position
              on station_position.station_id = station_stop.station_id
             and station_position.line_id = station_stop.line_id
            where station_stop.import_id = :importId
              and station_stop.line_id = :lineId
              and station_stop.stop_id in (:stopIds)
            order by station_position.sort_order, station_stop.stop_id
            """, new MapSqlParameterSource()
                .addValue("importId", importId)
                .addValue("lineId", lineId)
                .addValue("stopIds", stopIds),
            (rs, rowNum) -> new StationMapping(
                rs.getString("stop_id"),
                rs.getString("station_id"),
                rs.getInt("sort_order")
            ));
    }

    public List<ScheduledDeparture> findUpcomingDepartures(
        long importId,
        String stationId,
        List<String> lineIds,
        List<String> activeServiceIds,
        int minDepartureSeconds,
        int maxDepartureSeconds,
        int limitPerDirection
    ) {
        if (lineIds.isEmpty() || activeServiceIds.isEmpty()) {
            return List.of();
        }
        return jdbc.query("""
            select route.line_id,
                   coalesce(nullif(trip.trip_headsign, ''), route.route_long_name) as direction,
                   stop_time.departure_seconds
            from gtfs_station_stops station_stop
            join gtfs_stop_times stop_time
              on stop_time.import_id = station_stop.import_id
             and stop_time.stop_id = station_stop.stop_id
            join gtfs_trips trip
              on trip.import_id = stop_time.import_id
             and trip.trip_id = stop_time.trip_id
            join gtfs_routes route
              on route.import_id = trip.import_id
             and route.route_id = trip.route_id
             and route.line_id = station_stop.line_id
            where station_stop.import_id = :importId
              and station_stop.station_id = :stationId
              and route.line_id in (:lineIds)
              and trip.service_id in (:activeServiceIds)
              and stop_time.departure_seconds >= :minDepartureSeconds
              and stop_time.departure_seconds <= :maxDepartureSeconds
            order by route.line_id asc, stop_time.departure_seconds asc
            """, new MapSqlParameterSource()
                .addValue("importId", importId)
                .addValue("stationId", stationId)
                .addValue("lineIds", lineIds)
                .addValue("activeServiceIds", activeServiceIds)
                .addValue("minDepartureSeconds", minDepartureSeconds)
                .addValue("maxDepartureSeconds", maxDepartureSeconds),
            (rs, rowNum) -> new ScheduledDeparture(
                rs.getString("line_id"),
                rs.getString("direction"),
                rs.getString("departure_seconds") != null ? rs.getInt("departure_seconds") : 0,
                null
            )).stream()
            .collect(java.util.stream.Collectors.groupingBy(
                departure -> new DepartureDirectionKey(departure.lineId(), departure.direction()),
                java.util.LinkedHashMap::new,
                java.util.stream.Collectors.toList()
            ))
            .values()
            .stream()
            .flatMap(rows -> rows.stream().limit(limitPerDirection))
            .toList();
    }

    private record DepartureDirectionKey(String lineId, String direction) {
    }

    public record ScheduledDeparture(String lineId, String direction, int departureSeconds, LocalDate serviceDate) {
        public ScheduledDeparture withServiceDate(LocalDate date) {
            return new ScheduledDeparture(lineId, direction, departureSeconds, date);
        }
    }

    public record StationMapping(String stopId, String stationId, int sortOrder) {}

    public record ActiveScheduleImport(
        long id,
        String sourceName,
        String sourceUrl,
        OffsetDateTime importedAt,
        LocalDate serviceStart,
        LocalDate serviceEnd
    ) {}

    public record ScheduleImport(
        long id,
        String sourceName,
        String sourceUrl,
        OffsetDateTime importedAt,
        LocalDate serviceStart,
        LocalDate serviceEnd
    ) {}
    public record ScheduleCoverage(int expectedStationLines, List<String> missingStationLines) {
        public int mappedStationLines() {
            return expectedStationLines - missingStationLines.size();
        }
    }
}
