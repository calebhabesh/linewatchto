package com.calebhabesh.linewatch.commute;

import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class CommuteTravelTimeRepository {
    public static final String GTFS_SOURCE = "gtfs-scheduled-median";
    public static final String SEEDED_FALLBACK_SOURCE = "seeded-fallback";
    /** A pathway with neither a traversal time nor a length (none in the 2026 feed). */
    static final int PATHWAY_FALLBACK_SECONDS = 10;

    private final NamedParameterJdbcTemplate jdbc;

    public CommuteTravelTimeRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public String activeScheduleSignature() {
        List<String> signatures = jdbc.query("""
            select coalesce(
                (
                    select id::text || ':' || extract(epoch from imported_at)::bigint::text
                    from gtfs_schedule_imports
                    where active = true
                    order by imported_at desc
                    limit 1
                ),
                'no-active-gtfs-import'
            ) as signature
            """, Map.of(), (rs, rowNum) -> rs.getString("signature"));

        return signatures.isEmpty() ? "no-active-gtfs-import" : signatures.getFirst();
    }

    /**
     * Median run time per segment over both directions and all hours (estimated train markers).
     * Each segment is listed in both directions so the join can hash: matching either way round with
     * an OR compared every segment with every pair of stops, about 8 s on the production server.
     */
    public Map<String, SegmentTravelTime> findActiveScheduledSegmentWeights() {
        List<SegmentTravelTime> rows = jdbc.query("""
            with active_import as (
                select id
                from gtfs_schedule_imports
                where active = true
                order by imported_at desc
                limit 1
            ),
            station_times as (
                select route.line_id,
                       station_stop.station_id,
                       stop_time.trip_id,
                       stop_time.stop_sequence,
                       stop_time.arrival_seconds,
                       stop_time.departure_seconds
                from active_import
                join gtfs_station_stops station_stop
                  on station_stop.import_id = active_import.id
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
            ),
            adjacent as (
                select curr_time.line_id,
                       curr_time.station_id as station_a_id,
                       next_time.station_id as station_b_id,
                       next_time.arrival_seconds - curr_time.departure_seconds as travel_seconds
                from station_times curr_time
                join station_times next_time
                  on next_time.line_id = curr_time.line_id
                 and next_time.trip_id = curr_time.trip_id
                 and next_time.stop_sequence = curr_time.stop_sequence + 1
                where curr_time.station_id <> next_time.station_id
                  and next_time.arrival_seconds - curr_time.departure_seconds between 30 and 900
            ),
            segment_directions as (
                select id, line_id, station_a_id as from_station_id, station_b_id as to_station_id
                from line_segments
                union all
                select id, line_id, station_b_id, station_a_id
                from line_segments
            ),
            matched as (
                select segment.id as segment_id,
                       adjacent.travel_seconds
                from adjacent
                join segment_directions segment
                  on segment.line_id = adjacent.line_id
                 and segment.from_station_id = adjacent.station_a_id
                 and segment.to_station_id = adjacent.station_b_id
            )
            select segment_id,
                   round(percentile_cont(0.5) within group (order by travel_seconds))::integer as travel_seconds,
                   count(*)::integer as sample_count
            from matched
            group by segment_id
            order by segment_id
            """, Map.of(), (rs, rowNum) -> new SegmentTravelTime(
                rs.getString("segment_id"),
                rs.getInt("travel_seconds"),
                rs.getInt("sample_count"),
                GTFS_SOURCE
            ));

        return rows.stream().collect(Collectors.toMap(
            SegmentTravelTime::segmentId,
            row -> row,
            (left, right) -> left,
            java.util.LinkedHashMap::new
        ));
    }

    /**
     * The active import's rapid-transit trips (each stop mapped to its station on the trip's line)
     * and its in-station pathways, for timing commutes by direction and time of day. Read once per
     * import; about 165,000 stop times.
     */
    public TtcTimetable loadActiveTimetable() {
        Map<String, Integer> serviceDays = new java.util.HashMap<>();
        jdbc.query("""
            select service.service_id, service.sunday, service.monday, service.tuesday, service.wednesday,
                   service.thursday, service.friday, service.saturday
            from gtfs_services service
            join gtfs_schedule_imports active_import
              on active_import.id = service.import_id and active_import.active = true
            """, Map.of(), (org.springframework.jdbc.core.RowCallbackHandler) rs -> {
                int mask = (rs.getBoolean("sunday") ? 1 : 0)
                    | (rs.getBoolean("monday") ? 2 : 0)
                    | (rs.getBoolean("tuesday") ? 4 : 0)
                    | (rs.getBoolean("wednesday") ? 8 : 0)
                    | (rs.getBoolean("thursday") ? 16 : 0)
                    | (rs.getBoolean("friday") ? 32 : 0)
                    | (rs.getBoolean("saturday") ? 64 : 0);
                serviceDays.put(rs.getString("service_id"), mask);
            });

        List<TtcTimetable.Trip> trips = new java.util.ArrayList<>();
        String[] currentTrip = {null, null, null};
        List<TtcTimetable.StopTime> currentStops = new java.util.ArrayList<>();
        Runnable flush = () -> {
            if (currentTrip[0] != null && currentStops.size() > 1) {
                int days = serviceDays.getOrDefault(currentTrip[2], 0);
                if (days != 0) {
                    trips.add(new TtcTimetable.Trip(currentTrip[0], currentTrip[1], days, List.copyOf(currentStops)));
                }
            }
            currentStops.clear();
        };
        jdbc.query("""
            select trip.trip_id, route.line_id, trip.service_id, station_stop.station_id, stop_time.stop_id,
                   stop_time.arrival_seconds, stop_time.departure_seconds
            from gtfs_schedule_imports active_import
            join gtfs_stop_times stop_time
              on stop_time.import_id = active_import.id
            join gtfs_trips trip
              on trip.import_id = stop_time.import_id
             and trip.trip_id = stop_time.trip_id
            join gtfs_routes route
              on route.import_id = trip.import_id
             and route.route_id = trip.route_id
            join gtfs_station_stops station_stop
              on station_stop.import_id = stop_time.import_id
             and station_stop.stop_id = stop_time.stop_id
             and station_stop.line_id = route.line_id
            where active_import.active = true
            order by trip.trip_id, stop_time.stop_sequence
            """, Map.of(), (org.springframework.jdbc.core.RowCallbackHandler) rs -> {
                String tripId = rs.getString("trip_id");
                if (!tripId.equals(currentTrip[0])) {
                    flush.run();
                    currentTrip[0] = tripId;
                    currentTrip[1] = rs.getString("line_id");
                    currentTrip[2] = rs.getString("service_id");
                }
                currentStops.add(new TtcTimetable.StopTime(
                    rs.getString("station_id"),
                    rs.getString("stop_id"),
                    rs.getInt("arrival_seconds"),
                    rs.getInt("departure_seconds")
                ));
            });
        flush.run();

        List<TtcTimetable.PathwayLink> pathways = jdbc.query("""
            select pathway.from_stop_id, pathway.to_stop_id, pathway.traversal_seconds,
                   pathway.length_meters, pathway.is_bidirectional
            from gtfs_pathways pathway
            join gtfs_schedule_imports active_import
              on active_import.id = pathway.import_id and active_import.active = true
            """, Map.of(), (rs, rowNum) -> {
                int seconds = rs.getObject("traversal_seconds") != null
                    ? rs.getInt("traversal_seconds")
                    : rs.getObject("length_meters") != null
                        ? (int) Math.ceil(rs.getDouble("length_meters") / TtcTimetable.WALKING_METERS_PER_SECOND)
                        : PATHWAY_FALLBACK_SECONDS;
                return new TtcTimetable.PathwayLink(
                    rs.getString("from_stop_id"), rs.getString("to_stop_id"), Math.max(0, seconds),
                    rs.getBoolean("is_bidirectional"));
            });
        return TtcTimetable.of(trips, pathways);
    }

    public Map<String, SegmentTravelTime> findSeededFallbackSegmentWeights() {
        List<SegmentTravelTime> rows = jdbc.query("""
            select segment_id,
                   travel_seconds,
                   source
            from line_segment_fallback_travel_times
            order by segment_id
            """, Map.of(), (rs, rowNum) -> {
                String source = rs.getString("source");
                return new SegmentTravelTime(
                    rs.getString("segment_id"),
                    rs.getInt("travel_seconds"),
                    0,
                    source == null || source.isBlank() ? SEEDED_FALLBACK_SOURCE : source
                );
            });

        return rows.stream().collect(Collectors.toMap(
            SegmentTravelTime::segmentId,
            row -> row,
            (left, right) -> left,
            java.util.LinkedHashMap::new
        ));
    }

    public record SegmentTravelTime(
        String segmentId,
        int travelSeconds,
        int sampleCount,
        String source
    ) {}
}
