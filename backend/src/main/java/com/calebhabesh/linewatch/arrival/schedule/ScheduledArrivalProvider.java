package com.calebhabesh.linewatch.arrival.schedule;

import com.calebhabesh.linewatch.arrival.ArrivalPrediction;
import com.calebhabesh.linewatch.arrival.ArrivalProperties;
import com.calebhabesh.linewatch.arrival.ArrivalProvider;
import com.calebhabesh.linewatch.station.StationResponses;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

@Component
public class ScheduledArrivalProvider implements ArrivalProvider {
    private static final ZoneId TORONTO_ZONE = GtfsServiceTime.TORONTO;
    private final StationTimetables timetables;
    private final ArrivalProperties properties;
    private final Clock clock;

    public ScheduledArrivalProvider(
        StationTimetables timetables,
        ArrivalProperties properties,
        Clock clock
    ) {
        this.timetables = timetables;
        this.properties = properties;
        this.clock = clock;
    }

    @Override
    public List<ArrivalPrediction> arrivalsFor(String stationId, List<StationResponses.StationLineResponse> lines) {
        ZonedDateTime nowToronto = ZonedDateTime.now(clock).withZoneSameInstant(TORONTO_ZONE);
        LocalDate today = nowToronto.toLocalDate();
        List<LocalDate> serviceDates = new ArrayList<>(List.of(today, today.minusDays(1)));
        for (int dayOffset = 1; dayOffset <= properties.getScheduleLookaheadDays(); dayOffset++) {
            serviceDates.add(today.plusDays(dayOffset));
        }
        List<StationTimetables.ServiceDay> runningDays = timetables.serviceDays(serviceDates).stream()
            .filter(StationTimetables.ServiceDay::hasService)
            .toList();
        if (runningDays.isEmpty()) {
            return lines.stream()
                .map(line -> ArrivalPrediction.unavailable(line.id(), "Scheduled service"))
                .collect(Collectors.toList());
        }

        List<String> lineIds = lines.stream().map(StationResponses.StationLineResponse::id).toList();
        List<GtfsScheduleReadRepository.ScheduledDeparture> allDeps = new ArrayList<>();
        for (StationTimetables.ServiceDay day : runningDays) {
            // GTFS seconds of "now" on that service day; not the wall-clock second of day, which
            // drifts by an hour on daylight-saving change days. Days ahead count from their start.
            int fromSeconds = Math.max(0, GtfsServiceTime.secondsAt(day.date(), nowToronto.toInstant()));
            allDeps.addAll(day.departures(stationId, lineIds, fromSeconds, properties.getMaxArrivalsPerLine()));
        }

        OffsetDateTime cutoff = nowToronto.minusSeconds(30).toOffsetDateTime();
        OffsetDateTime nowOdt = nowToronto.toOffsetDateTime();

        List<ArrivalPrediction> predictions = new ArrayList<>();
        for (GtfsScheduleReadRepository.ScheduledDeparture dep : allDeps) {
            OffsetDateTime depOdt = GtfsServiceTime.at(dep.serviceDate(), dep.departureSeconds());
            if (depOdt.isBefore(cutoff)) {
                continue;
            }
            long diffSeconds = Duration.between(nowOdt, depOdt).toSeconds();
            int minutes = (int) Math.max(0, Math.round(diffSeconds / 60.0));
            predictions.add(ArrivalPrediction.scheduled(
                dep.lineId(),
                dep.direction(),
                minutes,
                depOdt,
                properties.getScheduledSourceName()
            ));
        }

        Map<ArrivalDirectionKey, List<ArrivalPrediction>> grouped = predictions.stream()
            .collect(Collectors.groupingBy(prediction -> new ArrivalDirectionKey(
                prediction.lineId(),
                prediction.direction()
            )));

        List<ArrivalPrediction> result = new ArrayList<>();
        for (StationResponses.StationLineResponse line : lines) {
            List<ArrivalPrediction> linePreds = grouped.entrySet().stream()
                .filter(entry -> entry.getKey().lineId().equals(line.id()))
                .flatMap(entry -> entry.getValue().stream()
                    .sorted(Comparator.comparing(ArrivalPrediction::predictedAt))
                    .limit(properties.getMaxArrivalsPerLine()))
                .collect(Collectors.toList());

            if (linePreds.isEmpty()) {
                result.add(ArrivalPrediction.scheduled(
                    line.id(),
                    "Scheduled service",
                    null,
                    null,
                    properties.getScheduledSourceName()
                ));
            } else {
                result.addAll(linePreds);
            }
        }

        result.sort(Comparator.comparing(ArrivalPrediction::lineId)
            .thenComparing(ArrivalPrediction::predictedAt, Comparator.nullsLast(Comparator.naturalOrder())));

        return result;
    }

    private record ArrivalDirectionKey(String lineId, String direction) {
    }
}
