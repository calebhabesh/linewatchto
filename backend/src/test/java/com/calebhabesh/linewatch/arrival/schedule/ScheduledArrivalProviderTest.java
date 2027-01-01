package com.calebhabesh.linewatch.arrival.schedule;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.arrival.ArrivalPrediction;
import com.calebhabesh.linewatch.arrival.ArrivalProperties;
import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleReadRepository.ServicePeriod;
import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleReadRepository.StationDepartures;
import com.calebhabesh.linewatch.station.StationResponses;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class ScheduledArrivalProviderTest {
    private static final String FINCH = "Northbound to Finch";
    private static final String VAUGHAN = "Southbound to Vaughan Metropolitan Centre";

    private GtfsScheduleReadRepository repository;
    private ArrivalProperties properties;

    private final StationResponses.StationLineResponse line1 =
        new StationResponses.StationLineResponse("line-1", "1", "Yonge-University", "#F8C300", "Northbound / Southbound", true, true);

    @BeforeEach
    void setUp() {
        repository = mock(GtfsScheduleReadRepository.class);
        properties = new ArrivalProperties();
    }

    @Test
    void returnsScheduledRowsFromImportCoveringToday() {
        imports(period(7, "2026-06-04", "2026-06-04"));
        service(7, "2026-06-04", "WKD");
        departures(7, "union", row("WKD", FINCH, 32700));

        List<ArrivalPrediction> arrivals = arrivalsAt("2026-06-04T09:00:00-04:00");

        assertThat(arrivals).singleElement().satisfies(arrival -> {
            assertThat(arrival.lineId()).isEqualTo("line-1");
            assertThat(arrival.direction()).isEqualTo(FINCH);
            assertThat(arrival.minutes()).isEqualTo(5);
            assertThat(arrival.source()).isEqualTo("TTC scheduled service");
            assertThat(arrival.status()).isEqualTo("scheduled");
            assertThat(arrival.predictedAt()).isEqualTo(OffsetDateTime.parse("2026-06-04T09:05:00-04:00"));
        });
    }

    @Test
    void fillsArrivalQueueForEachDirectionFromTheNextTrainOn() {
        properties.setMaxArrivalsPerLine(3);
        imports(period(7, "2026-06-04", "2026-06-04"));
        service(7, "2026-06-04", "WKD");
        departures(7, "union",
            row("WKD", FINCH, 32100, 32399, 32400, 32700, 33000, 33300),
            row("WKD", VAUGHAN, 32820, 33120, 33420, 33720));

        List<ArrivalPrediction> arrivals = arrivalsAt("2026-06-04T09:00:00-04:00");

        assertThat(arrivals).hasSize(6);
        assertThat(arrivals).filteredOn(arrival -> arrival.direction().equals(FINCH))
            .extracting(ArrivalPrediction::label).containsExactly("Due", "5 min", "10 min");
        assertThat(arrivals).filteredOn(arrival -> arrival.direction().equals(VAUGHAN))
            .extracting(ArrivalPrediction::label).containsExactly("7 min", "12 min", "17 min");
    }

    @Test
    void mergesServicesRunningOnTheSameDayInTimeOrderAndSkipsTheOthers() {
        properties.setMaxArrivalsPerLine(3);
        imports(period(7, "2026-06-04", "2026-06-04"));
        service(7, "2026-06-04", "WKD", "EXTRA");
        departures(7, "union",
            row("WKD", FINCH, 32700, 33300, 33900),
            row("EXTRA", FINCH, 32700, 33000, 36000),
            row("SAT", FINCH, 32460));

        assertThat(arrivalsAt("2026-06-04T09:00:00-04:00"))
            .extracting(ArrivalPrediction::label).containsExactly("5 min", "5 min", "10 min");
    }

    @Test
    void leavesOutLinesNotAskedFor() {
        imports(period(7, "2026-06-04", "2026-06-04"));
        service(7, "2026-06-04", "WKD");
        departures(7, "union",
            row("WKD", FINCH, 32700),
            new StationDepartures("WKD", "line-2", "Eastbound to Kennedy", new int[] {32460}));

        assertThat(arrivalsAt("2026-06-04T09:00:00-04:00"))
            .extracting(ArrivalPrediction::lineId).containsExactly("line-1");
    }

    @Test
    void keepsEveningDeparturesOnTheAutumnDaylightSavingChangeDay() {
        // The evening after clocks fell back. Anchoring GTFS times at midnight EDT shifted every
        // departure an hour early, so the next trains were dropped as already departed and Monday
        // morning service was shown instead.
        imports(period(7, "2026-11-01", "2026-11-01"));
        service(7, "2026-11-01", "SUN");
        departures(7, "union", row("SUN", FINCH, 19 * 3600 + 30 * 60, 20 * 3600 + 30 * 60, 20 * 3600 + 38 * 60));

        List<ArrivalPrediction> arrivals = arrivalsAt("2026-11-01T20:25:00-05:00");

        assertThat(arrivals).extracting(ArrivalPrediction::predictedAt).containsExactly(
            OffsetDateTime.parse("2026-11-01T20:30:00-05:00"),
            OffsetDateTime.parse("2026-11-01T20:38:00-05:00")
        );
        assertThat(arrivals).extracting(ArrivalPrediction::minutes).containsExactly(5, 13);
    }

    @Test
    void keepsMorningDeparturesOnTheSpringDaylightSavingChangeDay() {
        imports(period(7, "2027-03-14", "2027-03-14"));
        service(7, "2027-03-14", "SUN");
        departures(7, "union", row("SUN", FINCH, 9 * 3600 - 60, 9 * 3600 + 5 * 60));

        assertThat(arrivalsAt("2027-03-14T09:00:00-04:00")).extracting(ArrivalPrediction::predictedAt)
            .containsExactly(OffsetDateTime.parse("2027-03-14T09:05:00-04:00"));
    }

    @Test
    void returnsUnavailableRowsWhenNoImportCoversCurrentServiceDates() {
        imports(period(7, "2026-05-01", "2026-06-02"));

        assertUnavailable(arrivalsAt("2026-06-04T09:00:00-04:00"));
    }

    @Test
    void returnsUnavailableRowsWhenCoveringImportsHaveNoActiveServiceIds() {
        imports(period(7, "2026-06-04", "2026-06-20"), period(6, "2026-05-01", "2026-06-03"));

        assertUnavailable(arrivalsAt("2026-06-04T09:00:00-04:00"));
    }

    @Test
    void returnsNoScheduledServiceRowWhenStationHasNoTrips() {
        imports(period(7, "2026-06-04", "2026-06-20"));
        service(7, "2026-06-04", "WKD");

        assertThat(arrivalsAt("2026-06-04T09:00:00-04:00")).singleElement().satisfies(arrival -> {
            assertThat(arrival.status()).isEqualTo("scheduled");
            assertThat(arrival.source()).isEqualTo("TTC scheduled service");
            assertThat(arrival.label()).isEqualTo("No scheduled service");
        });
    }

    @Test
    void returnsMorningScheduledDeparturesWhenSubwayIsClosedOvernight() {
        imports(period(7, "2026-06-04", "2026-06-04"));
        service(7, "2026-06-04", "WKD");
        departures(7, "union", row("WKD", FINCH, 21600), row("WKD", VAUGHAN, 21720));

        List<ArrivalPrediction> arrivals = arrivalsAt("2026-06-04T03:15:00-04:00");

        assertThat(arrivals).extracting(ArrivalPrediction::direction).containsExactly(FINCH, VAUGHAN);
        assertThat(arrivals.getFirst().predictedAt()).isEqualTo(OffsetDateTime.parse("2026-06-04T06:00:00-04:00"));
        assertThat(arrivals.getFirst().minutes()).isEqualTo(165);
    }

    @Test
    void usesSeparateImportsForTodayAndYesterdayAcrossScheduleBoundary() {
        imports(period(22, "2026-06-21", "2026-06-21"), period(21, "2026-06-01", "2026-06-20"));
        service(22, "2026-06-21", "SUN");
        service(21, "2026-06-20", "SAT");
        departures(22, "union", row("SUN", FINCH, 2100));
        departures(21, "union", row("SAT", VAUGHAN, 88140, 88260));

        List<ArrivalPrediction> arrivals = arrivalsAt("2026-06-21T00:30:00-04:00");

        assertThat(arrivals).extracting(ArrivalPrediction::direction).containsExactly(VAUGHAN, FINCH);
        assertThat(arrivals).extracting(ArrivalPrediction::label).containsExactly("1 min", "5 min");
    }

    @Test
    void addsDirectionsAndTripsThatOnlyRunOnTheDaysAhead() {
        properties.setMaxArrivalsPerLine(2);
        imports(period(7, "2026-06-04", "2026-06-20"));
        service(7, "2026-06-04", "THU");
        service(7, "2026-06-05", "FRI");
        departures(7, "union", row("THU", FINCH, 32700), row("FRI", FINCH, 21600), row("FRI", VAUGHAN, 21660));

        assertThat(arrivalsAt("2026-06-04T09:00:00-04:00")).extracting(ArrivalPrediction::predictedAt).containsExactly(
            OffsetDateTime.parse("2026-06-04T09:05:00-04:00"),
            OffsetDateTime.parse("2026-06-05T06:00:00-04:00"),
            OffsetDateTime.parse("2026-06-05T06:01:00-04:00")
        );
    }

    private List<ArrivalPrediction> arrivalsAt(String now) {
        Instant instant = OffsetDateTime.parse(now).toInstant();
        return new ScheduledArrivalProvider(
            new StationTimetables(repository), properties, Clock.fixed(instant, ZoneOffset.UTC)
        ).arrivalsFor("union", List.of(line1));
    }

    private void assertUnavailable(List<ArrivalPrediction> arrivals) {
        assertThat(arrivals).singleElement().satisfies(arrival -> {
            assertThat(arrival.status()).isEqualTo("unavailable");
            assertThat(arrival.source()).isEqualTo("TTC scheduled service unavailable");
            assertThat(arrival.label()).isEqualTo("Unavailable");
        });
    }

    private void imports(ServicePeriod... periods) {
        when(repository.findServicePeriods()).thenReturn(List.of(periods));
    }

    private void service(long importId, String date, String... serviceIds) {
        when(repository.findActiveServiceIds(importId, LocalDate.parse(date))).thenReturn(List.of(serviceIds));
    }

    private void departures(long importId, String stationId, StationDepartures... rows) {
        when(repository.findStationDepartures(importId, stationId)).thenReturn(List.of(rows));
    }

    private static ServicePeriod period(long importId, String start, String end) {
        return new ServicePeriod(
            importId, OffsetDateTime.parse("2026-05-01T00:00:00Z"), LocalDate.parse(start), LocalDate.parse(end));
    }

    private static StationDepartures row(String serviceId, String direction, int... seconds) {
        return new StationDepartures(serviceId, "line-1", direction, seconds);
    }
}
