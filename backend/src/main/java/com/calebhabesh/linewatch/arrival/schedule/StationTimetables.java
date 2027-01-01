package com.calebhabesh.linewatch.arrival.schedule;

import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleReadRepository.ScheduledDeparture;
import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleReadRepository.ServicePeriod;
import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleReadRepository.StationDepartures;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.function.Supplier;
import org.springframework.stereotype.Component;

/**
 * TTC rail departures by station, read from the database once per station and schedule import.
 *
 * <p>An import is written in one transaction and its rows never change afterwards, so what is held
 * for it cannot go stale. Which import speaks for a date does change (a new import, a pruned one),
 * so that is read on every call, once for all of the call's dates. Imports no longer speaking for
 * any date asked about are dropped.
 */
@Component
public class StationTimetables {
    private final GtfsScheduleReadRepository repository;
    private final ConcurrentMap<ServicePeriod, ImportTimetable> held = new ConcurrentHashMap<>();

    public StationTimetables(GtfsScheduleReadRepository repository) {
        this.repository = repository;
    }

    /** The given dates that an import covers, in the given order. */
    public List<ServiceDay> serviceDays(List<LocalDate> dates) {
        List<ServicePeriod> periods = repository.findServicePeriods();
        List<ServiceDay> days = new ArrayList<>();
        Set<ServicePeriod> used = new HashSet<>();
        for (LocalDate date : dates) {
            periods.stream().filter(period -> period.covers(date)).findFirst().ifPresent(period -> {
                used.add(period);
                ImportTimetable timetable = held.computeIfAbsent(period, ImportTimetable::new);
                days.add(new ServiceDay(date, timetable, timetable.activeServiceIds(date)));
            });
        }
        held.keySet().retainAll(used);
        return days;
    }

    Set<ServicePeriod> heldImports() {
        return Set.copyOf(held.keySet());
    }

    /** One date's timetable. It keeps reading the import it was resolved to. */
    public static final class ServiceDay {
        private final LocalDate date;
        private final ImportTimetable timetable;
        private final List<String> activeServiceIds;

        private ServiceDay(LocalDate date, ImportTimetable timetable, List<String> activeServiceIds) {
            this.date = date;
            this.timetable = timetable;
            this.activeServiceIds = activeServiceIds;
        }

        public LocalDate date() {
            return date;
        }

        public boolean hasService() {
            return !activeServiceIds.isEmpty();
        }

        /**
         * Departures at or after {@code fromSeconds}, by line and then time. At least the first
         * {@code limit} of each direction are included; services sharing one may add later ones.
         */
        public List<ScheduledDeparture> departures(
            String stationId,
            Collection<String> lineIds,
            int fromSeconds,
            int limit
        ) {
            List<ScheduledDeparture> departures = new ArrayList<>();
            for (StationDepartures row : timetable.departuresAt(stationId)) {
                if (!lineIds.contains(row.lineId()) || !activeServiceIds.contains(row.serviceId())) {
                    continue;
                }
                Arrays.stream(row.departureSeconds())
                    .dropWhile(seconds -> seconds < fromSeconds)
                    .limit(limit)
                    .forEach(seconds -> departures.add(
                        new ScheduledDeparture(row.lineId(), row.direction(), seconds, date)));
            }
            departures.sort(Comparator.comparing(ScheduledDeparture::lineId)
                .thenComparingInt(ScheduledDeparture::departureSeconds));
            return departures;
        }
    }

    private final class ImportTimetable {
        private final long importId;
        private final ConcurrentMap<String, CompletableFuture<List<StationDepartures>>> departuresByStation =
            new ConcurrentHashMap<>();
        private final ConcurrentMap<LocalDate, CompletableFuture<List<String>>> serviceIdsByDate =
            new ConcurrentHashMap<>();

        private ImportTimetable(ServicePeriod period) {
            this.importId = period.importId();
        }

        private List<StationDepartures> departuresAt(String stationId) {
            return readOnce(departuresByStation, stationId,
                () -> repository.findStationDepartures(importId, stationId));
        }

        private List<String> activeServiceIds(LocalDate date) {
            return readOnce(serviceIdsByDate, date, () -> repository.findActiveServiceIds(importId, date));
        }
    }

    /** Concurrent callers share one read and its failure; a failed read is not kept. */
    private static <K, V> V readOnce(ConcurrentMap<K, CompletableFuture<V>> held, K key, Supplier<V> read) {
        CompletableFuture<V> mine = new CompletableFuture<>();
        CompletableFuture<V> existing = held.putIfAbsent(key, mine);
        if (existing != null) {
            try {
                return existing.join();
            } catch (CompletionException exception) {
                if (exception.getCause() instanceof RuntimeException failure) {
                    throw failure;
                }
                throw exception;
            }
        }
        try {
            V value = read.get();
            mine.complete(value);
            return value;
        } catch (RuntimeException | Error failure) {
            held.remove(key, mine);
            mine.completeExceptionally(failure);
            throw failure;
        }
    }
}
