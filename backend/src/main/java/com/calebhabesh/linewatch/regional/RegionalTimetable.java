package com.calebhabesh.linewatch.regional;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * The active GO and UP timetables as dated trips, for routing commutes over the trains that
 * actually run at the times a rider travels. Station ids are the reviewed catalog's.
 */
public final class RegionalTimetable {
    /** A trip's stops in order with their scheduled times (GTFS service-day seconds). */
    public record Trip(String tripId, String lineId, String serviceKey, List<String> stationIds, int[] times) {}

    /** calendar.txt: weekdays and date range a service runs (GO publishes none; UP does). */
    public record ServiceCalendar(String serviceKey, Set<DayOfWeek> days, LocalDate start, LocalDate end) {}

    /** calendar_dates.txt: 1 adds the service on that date, 2 removes it. */
    public record ServiceException(String serviceKey, LocalDate date, int type) {}

    private final Map<String, List<Trip>> tripsByService = new HashMap<>();
    private final List<ServiceCalendar> calendars;
    private final Map<LocalDate, Map<String, Integer>> exceptions = new HashMap<>();
    private final Map<LocalDate, List<Trip>> tripsByDate = new ConcurrentHashMap<>();
    private final LocalDate firstDate;
    private final LocalDate lastDate;

    private RegionalTimetable(Collection<Trip> trips, List<ServiceCalendar> calendars, List<ServiceException> exceptions) {
        for (Trip trip : trips) {
            tripsByService.computeIfAbsent(trip.serviceKey(), ignored -> new ArrayList<>()).add(trip);
        }
        this.calendars = List.copyOf(calendars);
        LocalDate first = null;
        LocalDate last = null;
        for (ServiceException exception : exceptions) {
            this.exceptions.computeIfAbsent(exception.date(), ignored -> new HashMap<>())
                .put(exception.serviceKey(), exception.type());
            if (exception.type() == 1) {
                first = first == null || exception.date().isBefore(first) ? exception.date() : first;
                last = last == null || exception.date().isAfter(last) ? exception.date() : last;
            }
        }
        for (ServiceCalendar calendar : calendars) {
            if (calendar.start() != null) first = first == null || calendar.start().isBefore(first) ? calendar.start() : first;
            if (calendar.end() != null) last = last == null || calendar.end().isAfter(last) ? calendar.end() : last;
        }
        this.firstDate = first;
        this.lastDate = last;
    }

    public static RegionalTimetable of(
        Collection<Trip> trips,
        List<ServiceCalendar> calendars,
        List<ServiceException> exceptions
    ) {
        return new RegionalTimetable(trips, calendars, exceptions);
    }

    public boolean isEmpty() {
        return tripsByService.isEmpty() || firstDate == null;
    }

    /** Every station any trip serves, in first-seen order. */
    public List<String> stationIds() {
        java.util.LinkedHashSet<String> ids = new java.util.LinkedHashSet<>();
        tripsByService.values().forEach(trips -> trips.forEach(trip -> ids.addAll(trip.stationIds())));
        return List.copyOf(ids);
    }

    public Optional<LocalDate> firstDate() {
        return Optional.ofNullable(firstDate);
    }

    public Optional<LocalDate> lastDate() {
        return Optional.ofNullable(lastDate);
    }

    /** The services that run on a date: by calendar, less the ones removed and plus the ones added that day. */
    private static Set<String> activeServices(
        LocalDate date,
        Collection<ServiceCalendar> calendars,
        Map<String, Integer> exceptionsThatDay
    ) {
        Set<String> active = new HashSet<>();
        for (ServiceCalendar calendar : calendars) {
            if (calendar.days().contains(date.getDayOfWeek())
                && (calendar.start() == null || !date.isBefore(calendar.start()))
                && (calendar.end() == null || !date.isAfter(calendar.end()))) {
                active.add(calendar.serviceKey());
            }
        }
        exceptionsThatDay.forEach((service, type) -> {
            if (type == 1) active.add(service);
            if (type == 2) active.remove(service);
        });
        return active;
    }

    /** The services that run on a date. */
    Set<String> servicesOn(LocalDate date) {
        return activeServices(date, calendars, exceptions.getOrDefault(date, Map.of()));
    }

    /** Trips scheduled on a service date. */
    public List<Trip> tripsOn(LocalDate date) {
        return tripsByDate.computeIfAbsent(date, ignored -> {
            Set<String> active = servicesOn(date);
            List<Trip> trips = new ArrayList<>();
            for (String service : active) {
                trips.addAll(tripsByService.getOrDefault(service, List.of()));
            }
            trips.sort(java.util.Comparator.comparing(Trip::tripId));
            return List.copyOf(trips);
        });
    }
}
