package com.calebhabesh.linewatch.surfacearrival;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/** Reads the all-stops TTC surface catalog (V91) by stop code, the number on the stop pole. */
@Repository
public class TtcSurfaceStopRepository {
    private final NamedParameterJdbcTemplate jdbc;

    public TtcSurfaceStopRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * The active import, its stop with this code, and the stop's routes, read in one statement so all
     * three come from the same import. Empty without an active import; {@link StopLookup#stop()} is
     * null when that import has no stop catalog or does not know the code.
     */
    public Optional<StopLookup> lookupStop(String stopCode) {
        return jdbc.query("""
            with active_import as (
                select id, surface_stop_catalog_available, service_start, service_end
                from gtfs_schedule_imports where active = true order by imported_at desc limit 1
            ),
            matched_stop as (
                select s.stop_id, s.stop_code, s.stop_name, s.station_id, s.latitude, s.longitude
                from ttc_surface_stops s
                join active_import ai on ai.id = s.import_id and ai.surface_stop_catalog_available = true
                where s.stop_code = :stopCode
                order by s.stop_id limit 1
            )
            select ai.id as import_id, ai.surface_stop_catalog_available, ai.service_start, ai.service_end,
                   ms.stop_id, ms.stop_code, ms.stop_name, ms.station_id, ms.latitude, ms.longitude,
                   r.route_id, r.route_short_name, coalesce(r.route_long_name, '') as route_long_name, r.mode,
                   sr.destination
            from active_import ai
            left join matched_stop ms on true
            left join (
                ttc_surface_stop_routes sr
                join ttc_surface_routes r on r.import_id = sr.import_id and r.route_id = sr.route_id
            ) on sr.import_id = ai.id and sr.stop_id = ms.stop_id
            order by r.route_short_name, sr.destination
            """, Map.of("stopCode", stopCode), TtcSurfaceStopRepository::stopLookup);
    }

    private static Optional<StopLookup> stopLookup(ResultSet rs) throws SQLException {
        if (!rs.next()) return Optional.empty();
        ActiveCatalog catalog = new ActiveCatalog(
            rs.getLong("import_id"), rs.getBoolean("surface_stop_catalog_available"),
            rs.getObject("service_start", LocalDate.class), rs.getObject("service_end", LocalDate.class));
        Stop stop = rs.getString("stop_id") == null ? null : stop(rs);
        List<StopRoute> routes = new ArrayList<>();
        do {
            // A stop without routes still has its one left-joined row.
            if (rs.getString("route_id") != null) {
                routes.add(new StopRoute(
                    rs.getString("route_id"), rs.getString("route_short_name"), rs.getString("route_long_name"),
                    rs.getString("mode"), rs.getString("destination")));
            }
        } while (rs.next());
        return Optional.of(new StopLookup(catalog, stop, List.copyOf(routes)));
    }

    /** The newest other retained import that knew this stop code, for a stop the active schedule dropped. */
    public Optional<Stop> findStopInOtherImport(long activeImportId, String stopCode) {
        return jdbc.query("""
            select s.stop_id, s.stop_code, s.stop_name, s.station_id, s.latitude, s.longitude
            from ttc_surface_stops s
            join gtfs_schedule_imports i on i.id = s.import_id
            where s.stop_code = :stopCode and s.import_id <> :importId
            order by i.service_end desc nulls last, i.id desc limit 1
            """, Map.of("importId", activeImportId, "stopCode", stopCode), (rs, row) -> stop(rs))
            .stream().findFirst();
    }

    private static Stop stop(ResultSet rs) throws SQLException {
        return new Stop(
            rs.getString("stop_id"), rs.getString("stop_code"), rs.getString("stop_name"), rs.getString("station_id"),
            (Double) rs.getObject("latitude"), (Double) rs.getObject("longitude")
        );
    }

    /** {@code stop} is null when the active import has no stop catalog or no stop with the code. */
    public record StopLookup(ActiveCatalog catalog, Stop stop, List<StopRoute> routes) {
    }

    public record ActiveCatalog(long importId, boolean stopCatalogAvailable, LocalDate serviceStart, LocalDate serviceEnd) {
    }

    public record Stop(String stopId, String stopCode, String stopName, String stationId, Double latitude, Double longitude) {
    }

    public record StopRoute(String routeId, String route, String routeName, String mode, String destination) {
    }
}
