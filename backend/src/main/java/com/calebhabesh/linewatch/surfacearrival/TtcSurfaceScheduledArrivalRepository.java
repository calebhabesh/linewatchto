package com.calebhabesh.linewatch.surfacearrival;

import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleReadRepository;
import com.calebhabesh.linewatch.arrival.schedule.GtfsServiceTime;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.StringJoiner;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class TtcSurfaceScheduledArrivalRepository {
    static final String SOURCE = "TTC published GTFS schedule";
    private static final String STATION_ARRIVALS_SELECT = """
        select w.service_date, r.mode, r.route_short_name, r.route_long_name, t.trip_headsign,
               t.trip_id, s.stop_name, s.bay_platform, st.departure_seconds
        from active_windows w
        join ttc_surface_station_stops s
          on s.import_id = :importId
         and s.station_id = :stationId
        join ttc_surface_stop_times st
          on st.import_id = s.import_id
         and st.stop_id = s.stop_id
         and st.departure_seconds >= w.from_seconds
         and st.departure_seconds <= w.until_seconds
        join ttc_surface_trips t
          on t.import_id = st.import_id
         and t.trip_id = st.trip_id
         and t.service_id = any(w.service_ids)
        join ttc_surface_routes r
          on r.import_id = t.import_id
         and r.route_id = t.route_id
        order by w.service_date, st.departure_seconds, t.trip_id
        """;
    private static final String STOP_ARRIVALS_SELECT = """
        select w.service_date, r.route_id, r.mode, r.route_short_name, r.route_long_name,
               coalesce(t.trip_headsign, '') as trip_headsign, t.trip_id, st.departure_seconds
        from active_windows w
        join ttc_surface_stop_times st
          on st.import_id = :importId
         and st.stop_id = :stopId
         and st.departure_seconds >= w.from_seconds
         and st.departure_seconds <= w.until_seconds
        join ttc_surface_trips t
          on t.import_id = st.import_id
         and t.trip_id = st.trip_id
         and t.service_id = any(w.service_ids)
        join ttc_surface_routes r
          on r.import_id = t.import_id
         and r.route_id = t.route_id
        order by w.service_date, st.departure_seconds, t.trip_id
        """;

    private final NamedParameterJdbcTemplate jdbc;
    private final GtfsScheduleReadRepository schedules;

    public TtcSurfaceScheduledArrivalRepository(NamedParameterJdbcTemplate jdbc, GtfsScheduleReadRepository schedules) {
        this.jdbc = jdbc;
        this.schedules = schedules;
    }

    public List<SurfaceArrivalRecord> arrivals(String stationId, OffsetDateTime now, Duration horizon) {
        var active = schedules.findActiveImportId();
        if (active.isEmpty()) return List.of();
        return arrivals(active.get(), stationId, now, horizon);
    }

    public List<SurfaceArrivalRecord> arrivals(long importId, String stationId, OffsetDateTime now, Duration horizon) {
        List<ServiceWindow> windows = serviceWindows(now, horizon);
        if (windows.isEmpty()) return List.of();
        Map<String, Object> params = windowParams(importId, windows);
        params.put("stationId", stationId);
        List<SurfaceArrivalRecord> result = new ArrayList<>(jdbc.query(
            stationArrivalsSql(windows.size()),
            params,
            (rs, row) -> new SurfaceArrivalRecord(
                stationId, "TTC", rs.getString("mode"), rs.getString("route_short_name"),
                rs.getString("route_long_name"), rs.getString("trip_headsign"),
                GtfsServiceTime.at(rs.getObject("service_date", LocalDate.class), rs.getInt("departure_seconds")),
                null, rs.getString("bay_platform"), rs.getString("stop_name"), rs.getString("trip_id"),
                SOURCE, "scheduled")));
        result.sort(Comparator.comparing(SurfaceArrivalRecord::scheduledAt)
            .thenComparing(SurfaceArrivalRecord::tripId, Comparator.nullsLast(Comparator.naturalOrder())));
        return List.copyOf(result);
    }

    /** Scheduled boarding departures at one surface stop, any stop in the active import. */
    public List<TtcSurfaceStopArrival> stopArrivals(String stopId, OffsetDateTime now, Duration horizon) {
        var active = schedules.findActiveImportId();
        if (active.isEmpty()) return List.of();
        return stopArrivals(active.get(), stopId, now, horizon);
    }

    /** Scheduled boarding departures at one surface stop for a known schedule import. */
    public List<TtcSurfaceStopArrival> stopArrivals(long importId, String stopId, OffsetDateTime now, Duration horizon) {
        List<ServiceWindow> windows = serviceWindows(now, horizon);
        if (windows.isEmpty()) return List.of();
        Map<String, Object> params = windowParams(importId, windows);
        params.put("stopId", stopId);
        List<TtcSurfaceStopArrival> result = new ArrayList<>(jdbc.query(
            stopArrivalsSql(windows.size()),
            params,
            (rs, row) -> new TtcSurfaceStopArrival(
                stopId, rs.getString("route_id"), rs.getString("route_short_name"),
                rs.getString("route_long_name"), rs.getString("mode"), rs.getString("trip_headsign"),
                GtfsServiceTime.at(rs.getObject("service_date", LocalDate.class), rs.getInt("departure_seconds")),
                null, rs.getString("trip_id"), "scheduled")));
        result.sort(Comparator.comparing(TtcSurfaceStopArrival::scheduledAt)
            .thenComparing(TtcSurfaceStopArrival::tripId, Comparator.nullsLast(Comparator.naturalOrder())));
        return List.copyOf(result);
    }

    private static List<ServiceWindow> serviceWindows(OffsetDateTime now, Duration horizon) {
        Instant startInstant = now.toInstant();
        Instant endInstant = now.plus(horizon).toInstant();
        LocalDate today = now.atZoneSameInstant(GtfsServiceTime.TORONTO).toLocalDate();
        LocalDate end = now.plus(horizon).atZoneSameInstant(GtfsServiceTime.TORONTO).toLocalDate();
        List<ServiceWindow> windows = new ArrayList<>();
        // Include yesterday's service day for GTFS times after 24:00.
        for (LocalDate date = today.minusDays(1); !date.isAfter(end); date = date.plusDays(1)) {
            int from = GtfsServiceTime.secondsAt(date, startInstant);
            int until = GtfsServiceTime.secondsAt(date, endInstant);
            if (until >= 0 && from <= until) {
                windows.add(new ServiceWindow(date, Math.max(0, from), until));
            }
        }
        return windows;
    }

    private static Map<String, Object> windowParams(long importId, List<ServiceWindow> windows) {
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("importId", importId);
        for (int i = 0; i < windows.size(); i++) {
            ServiceWindow window = windows.get(i);
            params.put("date" + i, window.serviceDate());
            params.put("from" + i, window.fromSeconds());
            params.put("until" + i, window.untilSeconds());
        }
        return params;
    }

    static String stationArrivalsSql(int windowCount) {
        return activeWindowsCte(windowCount) + STATION_ARRIVALS_SELECT;
    }

    static String stopArrivalsSql(int windowCount) {
        return activeWindowsCte(windowCount) + STOP_ARRIVALS_SELECT;
    }

    private static String activeWindowsCte(int windowCount) {
        StringJoiner values = new StringJoiner(", ");
        for (int i = 0; i < windowCount; i++) {
            values.add("(cast(:date" + i + " as date), cast(:from" + i + " as integer), cast(:until" + i + " as integer))");
        }
        return """
            with windows(service_date, from_seconds, until_seconds) as (
                values %s
            ),
            active_windows as (
                select w.service_date, w.from_seconds, w.until_seconds, svc.service_ids
                from windows w
                join lateral (
                    select array_agg(s.service_id) as service_ids
                    from (
                        select gs.service_id
                        from gtfs_services gs
                        where gs.import_id = :importId
                          and gs.start_date <= w.service_date
                          and gs.end_date >= w.service_date
                          and case extract(isodow from w.service_date)
                                when 1 then gs.monday
                                when 2 then gs.tuesday
                                when 3 then gs.wednesday
                                when 4 then gs.thursday
                                when 5 then gs.friday
                                when 6 then gs.saturday
                                when 7 then gs.sunday
                              end = true
                          and not exists (
                              select 1
                              from gtfs_service_exceptions gse
                              where gse.import_id = :importId
                                and gse.service_id = gs.service_id
                                and gse.service_date = w.service_date
                                and gse.exception_type = 2
                          )
                        union
                        select gse.service_id
                        from gtfs_service_exceptions gse
                        where gse.import_id = :importId
                          and gse.service_date = w.service_date
                          and gse.exception_type = 1
                    ) s
                ) svc on svc.service_ids is not null
            )
            """.formatted(values);
    }

    private record ServiceWindow(LocalDate serviceDate, int fromSeconds, int untilSeconds) {
    }
}
