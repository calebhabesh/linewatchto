package com.calebhabesh.linewatch.regional;

import com.calebhabesh.linewatch.reliability.ReliabilityScheduleCapture;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class RegionalGtfsScheduleRepository {
    private final NamedParameterJdbcTemplate jdbc;
    private final ReliabilityScheduleCapture scheduleCapture;
    /** The services that run on {@code :serviceDate}, by calendar or added by an exception, in every import. */
    private static final String ACTIVE_SERVICES = """
            with active_services as (
                select service.import_id, service.service_id
                from regional_gtfs_services service
                where service.start_date <= :serviceDate
                  and service.end_date >= :serviceDate
                  and case extract(isodow from cast(:serviceDate as date))
                        when 1 then service.monday when 2 then service.tuesday
                        when 3 then service.wednesday when 4 then service.thursday
                        when 5 then service.friday when 6 then service.saturday
                        when 7 then service.sunday end = true
                  and not exists (
                      select 1 from regional_gtfs_service_exceptions service_exception
                      where service_exception.import_id = service.import_id
                        and service_exception.service_id = service.service_id
                        and service_exception.service_date = :serviceDate
                        and service_exception.exception_type = 2
                  )
                union
                select service_exception.import_id, service_exception.service_id
                from regional_gtfs_service_exceptions service_exception
                where service_exception.service_date = :serviceDate
                  and service_exception.exception_type = 1
            )
            """;

    public RegionalGtfsScheduleRepository(
        NamedParameterJdbcTemplate jdbc,
        ReliabilityScheduleCapture scheduleCapture
    ) {
        this.jdbc = jdbc;
        this.scheduleCapture = scheduleCapture;
    }

    public long beginReplacementImport(
        String sourceSystem,
        String sourceUrl,
        OffsetDateTime importedAt,
        LocalDate serviceStart,
        LocalDate serviceEnd
    ) {
        KeyHolder keys = new GeneratedKeyHolder();
        jdbc.update("""
            insert into regional_gtfs_schedule_imports (
                source_system, source_url, imported_at, service_start, service_end, active
            ) values (
                :sourceSystem, :sourceUrl, :importedAt, :serviceStart, :serviceEnd, false
            )
            """, new MapSqlParameterSource()
            .addValue("sourceSystem", sourceSystem)
            .addValue("sourceUrl", sourceUrl)
            .addValue("importedAt", importedAt)
            .addValue("serviceStart", serviceStart)
            .addValue("serviceEnd", serviceEnd), keys, new String[]{"id"});
        Number key = keys.getKey();
        if (key == null) throw new IllegalStateException("Failed to create regional GTFS import");
        return key.longValue();
    }

    public void insertServices(long importId, List<RegionalGtfsScheduleImport.Service> services) {
        batch("""
            insert into regional_gtfs_services (
                import_id, service_id, monday, tuesday, wednesday, thursday, friday,
                saturday, sunday, start_date, end_date
            ) values (
                :importId, :serviceId, :monday, :tuesday, :wednesday, :thursday, :friday,
                :saturday, :sunday, :startDate, :endDate
            )
            """, services.stream().map(row -> new MapSqlParameterSource()
            .addValue("importId", importId).addValue("serviceId", row.serviceId())
            .addValue("monday", row.monday()).addValue("tuesday", row.tuesday())
            .addValue("wednesday", row.wednesday()).addValue("thursday", row.thursday())
            .addValue("friday", row.friday()).addValue("saturday", row.saturday())
            .addValue("sunday", row.sunday()).addValue("startDate", row.startDate())
            .addValue("endDate", row.endDate())).toList());
    }

    public void insertServiceExceptions(long importId, List<RegionalGtfsScheduleImport.ServiceException> exceptions) {
        batch("""
            insert into regional_gtfs_service_exceptions (
                import_id, service_id, service_date, exception_type
            ) values (:importId, :serviceId, :serviceDate, :exceptionType)
            """, exceptions.stream().map(row -> new MapSqlParameterSource()
            .addValue("importId", importId).addValue("serviceId", row.serviceId())
            .addValue("serviceDate", row.serviceDate()).addValue("exceptionType", row.exceptionType())).toList());
    }

    public void insertDepartures(long importId, List<RegionalGtfsScheduleImport.Departure> departures) {
        batch("""
            insert into regional_gtfs_departures (
                import_id, station_id, line_id, service_id, trip_id, trip_short_name, direction,
                departure_seconds, platform, stop_sequence
            ) values (
                :importId, :stationId, :lineId, :serviceId, :tripId, :tripShortName, :direction,
                :departureSeconds, :platform, :stopSequence
            ) on conflict do nothing
            """, departures.stream().map(row -> new MapSqlParameterSource()
            .addValue("importId", importId).addValue("stationId", row.stationId())
            .addValue("lineId", row.lineId()).addValue("serviceId", row.serviceId())
            .addValue("tripId", row.tripId()).addValue("tripShortName", row.tripShortName())
            .addValue("direction", row.direction())
            .addValue("departureSeconds", row.departureSeconds())
            .addValue("platform", row.platform()).addValue("stopSequence", row.stopSequence())).toList());
    }

    public void activateImport(long importId, String sourceSystem) {
        jdbc.query(
            "SELECT pg_advisory_xact_lock(hashtext('regional_gtfs_activate_' || :sourceSystem))",
            Map.of("sourceSystem", sourceSystem),
            (rs, rowNum) -> null
        );
        jdbc.update("""
            update regional_gtfs_schedule_imports
            set active = false
            where source_system = :sourceSystem and active = true
            """, Map.of("sourceSystem", sourceSystem));
        jdbc.update("update regional_gtfs_schedule_imports set active = true where id = :id", Map.of("id", importId));
    }

    /**
     * Keeps the newest inactive import of {@code sourceSystem} and deletes the rest. Reliability
     * captures the source's schedule days first, in the caller's transaction, so the outgoing
     * import's dates (yesterday included) survive the delete.
     */
    public void pruneInactiveImports(String sourceSystem) {
        scheduleCapture.capture(ReliabilityScheduleCapture.ScheduleSource.regional(sourceSystem));
        jdbc.update("""
            delete from regional_gtfs_schedule_imports
            where source_system = :sourceSystem
              and active = false
              and id not in (
                  select id
                  from regional_gtfs_schedule_imports
                  where source_system = :sourceSystem and active = false
                  order by imported_at desc, id desc
                  limit 1
              )
            """, Map.of("sourceSystem", sourceSystem));
    }

    public void deleteInactiveImport(long importId) {
        jdbc.update(
            "delete from regional_gtfs_schedule_imports where id = :id and active = false",
            Map.of("id", importId)
        );
    }

    public ReliabilityScheduleCapture.CaptureResult captureArchiveForImport(
        String sourceSystem,
        long importId,
        String feedVersion
    ) {
        return scheduleCapture.captureArchiveForImport(
            ReliabilityScheduleCapture.ScheduleSource.regional(sourceSystem),
            importId,
            feedVersion
        );
    }

    public void analyzeTables() {
        jdbc.getJdbcTemplate().execute("""
            analyze regional_gtfs_schedule_imports, regional_gtfs_services,
                    regional_gtfs_service_exceptions, regional_gtfs_departures
            """);
    }

    @Transactional
    public long replace(RegionalGtfsScheduleImport schedule, OffsetDateTime importedAt) {
        long importId = beginReplacementImport(
            schedule.sourceSystem(), schedule.sourceUrl(), importedAt,
            schedule.serviceStart(), schedule.serviceEnd()
        );
        insertServices(importId, schedule.services());
        insertServiceExceptions(importId, schedule.exceptions());
        for (int start = 0; start < schedule.departures().size(); start += 1000) {
            insertDepartures(
                importId,
                schedule.departures().subList(start, Math.min(start + 1000, schedule.departures().size()))
            );
        }
        activateImport(importId, schedule.sourceSystem());
        pruneInactiveImports(schedule.sourceSystem());
        analyzeTables();
        return importId;
    }

    public List<ScheduledDeparture> upcoming(
        String stationId,
        List<String> lineIds,
        LocalDate serviceDate,
        int minimumSeconds,
        int maximumSeconds
    ) {
        if (lineIds.isEmpty()) return List.of();
        return jdbc.query("""
            with active_services as (
                select service.import_id, service.service_id
                from regional_gtfs_services service
                where service.start_date <= :serviceDate
                  and service.end_date >= :serviceDate
                  and case extract(isodow from cast(:serviceDate as date))
                        when 1 then service.monday when 2 then service.tuesday
                        when 3 then service.wednesday when 4 then service.thursday
                        when 5 then service.friday when 6 then service.saturday
                        when 7 then service.sunday end = true
                  and not exists (
                      select 1 from regional_gtfs_service_exceptions service_exception
                      where service_exception.import_id = service.import_id
                        and service_exception.service_id = service.service_id
                        and service_exception.service_date = :serviceDate
                        and service_exception.exception_type = 2
                  )
                union
                select service_exception.import_id, service_exception.service_id
                from regional_gtfs_service_exceptions service_exception
                where service_exception.service_date = :serviceDate
                  and service_exception.exception_type = 1
            )
            select departure.line_id, departure.direction, departure.departure_seconds,
                   departure.platform, departure.trip_id, import.imported_at
            from regional_gtfs_departures departure
            join regional_gtfs_schedule_imports import on import.id = departure.import_id
            where import.active = true
              and import.service_start <= :serviceDate
              and import.service_end >= :serviceDate
              and departure.station_id = :stationId
              and departure.line_id in (:lineIds)
              and exists (
                  select 1 from active_services active_service
                  where active_service.import_id = departure.import_id
                    and active_service.service_id = departure.service_id
              )
              and departure.departure_seconds between :minimumSeconds and :maximumSeconds
            order by departure.departure_seconds, departure.line_id, departure.trip_id
            """, new MapSqlParameterSource()
            .addValue("stationId", stationId).addValue("lineIds", lineIds)
            .addValue("serviceDate", serviceDate).addValue("minimumSeconds", minimumSeconds)
            .addValue("maximumSeconds", maximumSeconds),
            (rs, row) -> new ScheduledDeparture(
                rs.getString("line_id"), rs.getString("direction"),
                rs.getInt("departure_seconds"), rs.getString("platform"),
                rs.getString("trip_id"), serviceDate,
                rs.getObject("imported_at", OffsetDateTime.class)
            ));
    }

    public List<Coverage> activeCoverage() {
        return jdbc.query("""
            select departure.line_id, departure.station_id, count(*) as departure_count
            from regional_gtfs_departures departure
            join regional_gtfs_schedule_imports import on import.id = departure.import_id and import.active = true
            group by departure.line_id, departure.station_id
            order by departure.line_id, departure.station_id
            """, (rs, row) -> new Coverage(
                rs.getString("line_id"), rs.getString("station_id"), rs.getLong("departure_count")
            ));
    }

    public List<MatchedDeparture> findActiveTrip(String identity, LocalDate serviceDate) {
        if (identity == null || identity.isBlank() || serviceDate == null) return List.of();
        return findActiveTrips(List.of(identity), serviceDate).getOrDefault(identity, List.of());
    }

    /**
     * Matches each identity against trip_id, trip_short_name, or the trip number after the final
     * '-' or '_' of trip_id, in one indexed query. Rows are grouped by every identity they match.
     */
    public Map<String, List<MatchedDeparture>> findActiveTrips(Collection<String> identities, LocalDate serviceDate) {
        List<String> wanted = identities == null ? List.of() : identities.stream()
            .filter(identity -> identity != null && !identity.isBlank()).distinct().toList();
        if (wanted.isEmpty() || serviceDate == null) return Map.of();
        String[] values = wanted.toArray(String[]::new);
        Set<String> wantedSet = Set.copyOf(wanted);
        Map<String, List<MatchedDeparture>> result = new LinkedHashMap<>();
        jdbc.query(ACTIVE_SERVICES + """
            select departure.line_id, departure.direction, departure.trip_id,
                   departure.trip_short_name, departure.trip_number, departure.station_id,
                   departure.stop_sequence, departure.departure_seconds, departure.platform
            from regional_gtfs_departures departure
            join regional_gtfs_schedule_imports import
              on import.id = departure.import_id and import.active = true and import.source_system = 'go'
            where (departure.trip_id = any(:identities)
                   or departure.trip_short_name = any(:identities)
                   or departure.trip_number = any(:identities))
              and exists (
                  select 1 from active_services active_service
                  where active_service.import_id = departure.import_id
                    and active_service.service_id = departure.service_id
              )
            order by departure.trip_id, departure.stop_sequence nulls last, departure.departure_seconds
            """, new MapSqlParameterSource("identities", values).addValue("serviceDate", serviceDate),
            rs -> {
                MatchedDeparture departure = new MatchedDeparture(
                    rs.getString("line_id"), rs.getString("direction"), rs.getString("trip_id"),
                    rs.getString("trip_short_name"), rs.getString("station_id"),
                    rs.getObject("stop_sequence", Integer.class), rs.getInt("departure_seconds"),
                    rs.getString("platform"), serviceDate
                );
                String tripNumber = rs.getString("trip_number");
                new LinkedHashSet<>(List.of(
                    departure.tripId(), departure.tripShortName(), tripNumber == null ? "" : tripNumber
                )).stream().filter(wantedSet::contains)
                    .forEach(identity -> result.computeIfAbsent(identity, ignored -> new ArrayList<>()).add(departure));
            });
        return result;
    }

    /**
     * Every active GO trip on the service date that runs each leg: on its line, leaving the first station at
     * the departure time and later leaving (or ending at) the second at the arrival time. Rows are the whole
     * trip's, in stop order, grouped by every leg the trip runs.
     */
    public Map<TimedLeg, List<MatchedDeparture>> findActiveTripsRunning(Collection<TimedLeg> legs, LocalDate serviceDate) {
        List<TimedLeg> wanted = legs == null ? List.of() : legs.stream().distinct().toList();
        if (wanted.isEmpty() || serviceDate == null) return Map.of();
        Map<TimedLeg, List<MatchedDeparture>> result = new LinkedHashMap<>();
        jdbc.query(ACTIVE_SERVICES + """
            , wanted as (
                select *
                from unnest(:lineIds, :fromStations, :departures, :toStations, :arrivals, :legs)
                  as wanted(line_id, from_station_id, departure_seconds, to_station_id, arrival_seconds, leg)
            ), running as (
                select distinct wanted.leg, origin.import_id, origin.trip_id
                from wanted
                join regional_gtfs_departures origin
                  on origin.line_id = wanted.line_id
                 and origin.station_id = wanted.from_station_id
                 and origin.departure_seconds = wanted.departure_seconds
                join regional_gtfs_schedule_imports import
                  on import.id = origin.import_id and import.active = true and import.source_system = 'go'
                join regional_gtfs_departures destination
                  on destination.import_id = origin.import_id
                 and destination.trip_id = origin.trip_id
                 and destination.station_id = wanted.to_station_id
                 and destination.departure_seconds = wanted.arrival_seconds
                where exists (
                    select 1 from active_services active_service
                    where active_service.import_id = origin.import_id
                      and active_service.service_id = origin.service_id
                )
            )
            select running.leg, departure.line_id, departure.direction, departure.trip_id,
                   departure.trip_short_name, departure.station_id, departure.stop_sequence,
                   departure.departure_seconds, departure.platform
            from running
            join regional_gtfs_departures departure
              on departure.import_id = running.import_id and departure.trip_id = running.trip_id
            order by running.leg, departure.trip_id, departure.stop_sequence nulls last, departure.departure_seconds
            """, new MapSqlParameterSource("serviceDate", serviceDate)
                .addValue("lineIds", wanted.stream().map(TimedLeg::lineId).toArray(String[]::new))
                .addValue("fromStations", wanted.stream().map(TimedLeg::fromStationId).toArray(String[]::new))
                .addValue("departures", wanted.stream().map(TimedLeg::departureSeconds).toArray(Integer[]::new))
                .addValue("toStations", wanted.stream().map(TimedLeg::toStationId).toArray(String[]::new))
                .addValue("arrivals", wanted.stream().map(TimedLeg::arrivalSeconds).toArray(Integer[]::new))
                .addValue("legs", java.util.stream.IntStream.range(0, wanted.size()).boxed().toArray(Integer[]::new)),
            rs -> {
                result.computeIfAbsent(wanted.get(rs.getInt("leg")), ignored -> new ArrayList<>()).add(new MatchedDeparture(
                    rs.getString("line_id"), rs.getString("direction"), rs.getString("trip_id"),
                    rs.getString("trip_short_name"), rs.getString("station_id"),
                    rs.getObject("stop_sequence", Integer.class), rs.getInt("departure_seconds"),
                    rs.getString("platform"), serviceDate
                ));
            });
        return result;
    }

    /**
     * Typical timetabled time between consecutive stops of the active GO and UP imports: the
     * median departure-to-departure gap for each ordered station pair a trip serves in turn.
     */
    public List<LinkTime> scheduledLinkTimes() {
        return jdbc.query("""
            with ordered as (
                select departure.line_id, departure.station_id, departure.departure_seconds,
                       lag(departure.station_id) over trip_stops as previous_station_id,
                       lag(departure.departure_seconds) over trip_stops as previous_departure_seconds
                from regional_gtfs_departures departure
                join regional_gtfs_schedule_imports import
                  on import.id = departure.import_id and import.active = true
                window trip_stops as (
                    partition by departure.import_id, departure.trip_id
                    order by departure.stop_sequence nulls last, departure.departure_seconds
                )
            )
            select line_id, previous_station_id, station_id,
                   percentile_disc(0.5) within group (
                       order by departure_seconds - previous_departure_seconds
                   ) as link_seconds
            from ordered
            where previous_station_id is not null
              and previous_station_id <> station_id
              and departure_seconds > previous_departure_seconds
              and departure_seconds - previous_departure_seconds <= 3600
            group by line_id, previous_station_id, station_id
            """, Map.of(), (rs, row) -> new LinkTime(
            rs.getString("line_id"), rs.getString("previous_station_id"), rs.getString("station_id"),
            rs.getInt("link_seconds")
        ));
    }

    /** Identifies the active GO and UP imports, so callers can cache timetable-derived values per import. */
    public String activeImportSignature() {
        List<String> signatures = jdbc.query("""
            select coalesce(string_agg(
                source_system || ':' || id || ':' || extract(epoch from imported_at)::bigint,
                ',' order by source_system
            ), '') as signature
            from regional_gtfs_schedule_imports
            where active = true
            """, Map.of(), (rs, row) -> rs.getString("signature"));
        return signatures.isEmpty() || signatures.getFirst() == null ? "" : signatures.getFirst();
    }

    /**
     * Median scheduled ride time between every ordered pair of stations a trip serves on one line,
     * over the active GO and UP imports. A pair of neighbouring stations gives that link's run time;
     * a longer pair counts only trips that stop at both, so express trips time their own stops.
     */
    public List<StationPairTime> scheduledStationPairTimes() {
        return jdbc.query("""
            with active_departures as (
                select departure.import_id, departure.trip_id, departure.line_id, departure.station_id,
                       departure.stop_sequence, departure.departure_seconds
                from regional_gtfs_departures departure
                join regional_gtfs_schedule_imports import
                  on import.id = departure.import_id and import.active = true
                where departure.stop_sequence is not null
            )
            select origin.line_id,
                   origin.station_id as from_station_id,
                   destination.station_id as to_station_id,
                   percentile_disc(0.5) within group (
                       order by destination.departure_seconds - origin.departure_seconds
                   ) as ride_seconds,
                   count(*) as trip_count
            from active_departures origin
            join active_departures destination
              on destination.import_id = origin.import_id
             and destination.trip_id = origin.trip_id
             and destination.line_id = origin.line_id
             and destination.stop_sequence > origin.stop_sequence
            where destination.station_id <> origin.station_id
              and destination.departure_seconds - origin.departure_seconds between 30 and 14400
            group by origin.line_id, origin.station_id, destination.station_id
            """, Map.of(), (rs, row) -> new StationPairTime(
            rs.getString("line_id"), rs.getString("from_station_id"), rs.getString("to_station_id"),
            rs.getInt("ride_seconds"), rs.getInt("trip_count")
        ));
    }

    /** calendar.txt of the active GO and UP imports. */
    public List<RegionalTimetable.ServiceCalendar> activeCalendars() {
        return jdbc.query("""
            select service.import_id, service.service_id, service.monday, service.tuesday, service.wednesday,
                   service.thursday, service.friday, service.saturday, service.sunday,
                   service.start_date, service.end_date
            from regional_gtfs_services service
            join regional_gtfs_schedule_imports import
              on import.id = service.import_id and import.active = true
            """, Map.of(), (rs, row) -> {
                java.util.EnumSet<java.time.DayOfWeek> days = java.util.EnumSet.noneOf(java.time.DayOfWeek.class);
                if (rs.getBoolean("monday")) days.add(java.time.DayOfWeek.MONDAY);
                if (rs.getBoolean("tuesday")) days.add(java.time.DayOfWeek.TUESDAY);
                if (rs.getBoolean("wednesday")) days.add(java.time.DayOfWeek.WEDNESDAY);
                if (rs.getBoolean("thursday")) days.add(java.time.DayOfWeek.THURSDAY);
                if (rs.getBoolean("friday")) days.add(java.time.DayOfWeek.FRIDAY);
                if (rs.getBoolean("saturday")) days.add(java.time.DayOfWeek.SATURDAY);
                if (rs.getBoolean("sunday")) days.add(java.time.DayOfWeek.SUNDAY);
                return new RegionalTimetable.ServiceCalendar(
                    rs.getLong("import_id") + ":" + rs.getString("service_id"), days,
                    rs.getObject("start_date", LocalDate.class), rs.getObject("end_date", LocalDate.class));
            });
    }

    /** calendar_dates.txt of the active GO and UP imports. */
    public List<RegionalTimetable.ServiceException> activeExceptions() {
        return jdbc.query("""
            select service_exception.import_id, service_exception.service_id,
                   service_exception.service_date, service_exception.exception_type
            from regional_gtfs_service_exceptions service_exception
            join regional_gtfs_schedule_imports import
              on import.id = service_exception.import_id and import.active = true
            """, Map.of(), (rs, row) -> new RegionalTimetable.ServiceException(
                rs.getLong("import_id") + ":" + rs.getString("service_id"),
                rs.getObject("service_date", LocalDate.class),
                rs.getInt("exception_type")));
    }

    /**
     * One service's trains at one station of a line, by whether they run toward Union Station:
     * the first and last departure (GTFS service-day seconds) and how many trains. The service key starts with
     * its import's id.
     */
    public record StationService(
        String lineId, String stationId, String serviceKey, boolean towardUnion, int firstSeconds, int lastSeconds,
        boolean midday, int trains
    ) {}

    /**
     * Which services call at which stations over the active imports: enough to say which days a line or
     * station has trains, in a few thousand rows where the whole timetable is about 250,000.
     * {@code midday} marks a departure between the two given times.
     */
    public List<StationService> stationServices(int middayFromSeconds, int middayToSeconds) {
        return jdbc.query("""
            select departure.line_id, departure.station_id, departure.import_id, departure.service_id,
                   departure.direction like '%Union Station%' as toward_union,
                   min(departure.departure_seconds) as first_seconds,
                   max(departure.departure_seconds) as last_seconds,
                   bool_or(departure.departure_seconds between :middayFrom and :middayTo) as midday,
                   count(distinct departure.trip_id) as trains
            from regional_gtfs_departures departure
            join regional_gtfs_schedule_imports import
              on import.id = departure.import_id and import.active = true
            group by departure.line_id, departure.station_id, departure.import_id, departure.service_id, toward_union
            """, Map.of("middayFrom", middayFromSeconds, "middayTo", middayToSeconds), (rs, row) -> new StationService(
            rs.getString("line_id"), rs.getString("station_id"),
            rs.getLong("import_id") + ":" + rs.getString("service_id"), rs.getBoolean("toward_union"),
            rs.getInt("first_seconds"), rs.getInt("last_seconds"), rs.getBoolean("midday"),
            rs.getInt("trains")
        ));
    }

    /**
     * The active GO and UP imports as dated trips (stops in order, catalog station ids) with their
     * service calendars, for timetable routing of commutes. Read once per import pair; about
     * 250,000 departures.
     */
    public RegionalTimetable loadActiveTimetable() {
        List<RegionalTimetable.Trip> trips = new java.util.ArrayList<>();
        String[] current = {null, null, null};
        List<String> stations = new java.util.ArrayList<>();
        List<Integer> times = new java.util.ArrayList<>();
        Runnable flush = () -> {
            if (current[0] != null && stations.size() > 1) {
                trips.add(new RegionalTimetable.Trip(current[0], current[1], current[2], List.copyOf(stations),
                    times.stream().mapToInt(Integer::intValue).toArray()));
            }
            stations.clear();
            times.clear();
        };
        jdbc.query("""
            select departure.import_id, departure.trip_id, departure.line_id, departure.service_id,
                   departure.station_id, departure.departure_seconds
            from regional_gtfs_departures departure
            join regional_gtfs_schedule_imports import
              on import.id = departure.import_id and import.active = true
            where departure.stop_sequence is not null
            order by departure.import_id, departure.trip_id, departure.stop_sequence
            """, Map.of(), (org.springframework.jdbc.core.RowCallbackHandler) rs -> {
                String tripKey = rs.getLong("import_id") + ":" + rs.getString("trip_id");
                if (!tripKey.equals(current[0])) {
                    flush.run();
                    current[0] = tripKey;
                    current[1] = rs.getString("line_id");
                    current[2] = rs.getLong("import_id") + ":" + rs.getString("service_id");
                }
                String station = rs.getString("station_id");
                int time = rs.getInt("departure_seconds");
                // A stop listed twice in a row (arrival and departure rows) keeps its later time.
                if (!stations.isEmpty() && stations.getLast().equals(station)) {
                    times.set(times.size() - 1, time);
                } else {
                    stations.add(station);
                    times.add(time);
                }
            });
        flush.run();
        return RegionalTimetable.of(trips, activeCalendars(), activeExceptions());
    }

    public Optional<ActiveImport> activeImport(String sourceSystem) {
        return jdbc.query("""
            select id, source_system, source_url, imported_at, service_start, service_end
            from regional_gtfs_schedule_imports
            where source_system = :sourceSystem and active = true
            order by imported_at desc limit 1
            """, Map.of("sourceSystem", sourceSystem), (rs, row) -> new ActiveImport(
            rs.getLong("id"), rs.getString("source_system"), rs.getString("source_url"),
            rs.getObject("imported_at", OffsetDateTime.class),
            rs.getObject("service_start", LocalDate.class), rs.getObject("service_end", LocalDate.class)
        )).stream().findFirst();
    }

    private void batch(String sql, List<MapSqlParameterSource> rows) {
        if (!rows.isEmpty()) jdbc.batchUpdate(sql, rows.toArray(SqlParameterSource[]::new));
    }

    public record ScheduledDeparture(
        String lineId, String direction, int departureSeconds, String platform,
        String tripId, LocalDate serviceDate, OffsetDateTime importedAt
    ) {}
    public record Coverage(String lineId, String stationId, long departureCount) {}
    public record MatchedDeparture(
        String lineId, String direction, String tripId, String tripShortName,
        String stationId, Integer stopSequence, int departureSeconds, String platform,
        LocalDate serviceDate
    ) {}
    /** Leaving one station and reaching a later one of a line, in seconds of the service day (past 24:00 after midnight). */
    public record TimedLeg(String lineId, String fromStationId, int departureSeconds, String toStationId, int arrivalSeconds) {}
    public record LinkTime(String lineId, String fromStationId, String toStationId, int seconds) {}
    public record StationPairTime(
        String lineId, String fromStationId, String toStationId, int seconds, int tripCount
    ) {}
    public record ActiveImport(
        long id, String sourceSystem, String sourceUrl, OffsetDateTime importedAt,
        LocalDate serviceStart, LocalDate serviceEnd
    ) {}
}
