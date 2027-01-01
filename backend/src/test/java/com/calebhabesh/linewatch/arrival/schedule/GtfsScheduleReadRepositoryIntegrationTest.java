package com.calebhabesh.linewatch.arrival.schedule;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

class GtfsScheduleReadRepositoryIntegrationTest {
    @Test
    void readsServicePeriodsNewestFirstAndEveryDepartureAtAStation() {
        String url = System.getProperty("spring.datasource.url", System.getenv().getOrDefault(
            "SPRING_DATASOURCE_URL", "jdbc:postgresql://127.0.0.1:5434/linewatch_test"));
        var address = java.net.URI.create(url.substring("jdbc:".length()));
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(address.getHost(), address.getPort()), 1000);
        } catch (Exception exception) {
            Assumptions.abort("PostgreSQL test database is unavailable");
        }
        var ds = new DriverManagerDataSource(
            url,
            System.getProperty("spring.datasource.username", System.getenv().getOrDefault("SPRING_DATASOURCE_USERNAME", "linewatch")),
            System.getProperty("spring.datasource.password", System.getenv().getOrDefault("SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password"))
        );
        Flyway.configure().dataSource(ds).load().migrate();
        var jdbc = new NamedParameterJdbcTemplate(ds);
        var writes = new GtfsScheduleImportRepository(jdbc);
        var reads = new GtfsScheduleReadRepository(jdbc);

        new TransactionTemplate(new DataSourceTransactionManager(ds)).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            long undated = importRow(jdbc, null, null, "2098-01-05T00:00:00Z");
            long earlier = importRow(jdbc, "2098-01-01", "2098-02-28", "2098-01-04T00:00:00Z");
            long replaced = importRow(jdbc, "2098-02-01", "2098-03-31", "2098-01-02T00:00:00Z");
            long newest = importRow(jdbc, "2098-02-01", "2098-03-31", "2098-01-03T00:00:00Z");

            var periods = reads.findServicePeriods();
            assertThat(periods).extracting(GtfsScheduleReadRepository.ServicePeriod::importId)
                .startsWith(newest, replaced, earlier).doesNotContain(undated);
            assertThat(periods.getFirst().covers(LocalDate.parse("2098-02-01"))).isTrue();
            assertThat(periods.getFirst().covers(LocalDate.parse("2098-03-31"))).isTrue();
            assertThat(periods.getFirst().covers(LocalDate.parse("2098-04-01"))).isFalse();

            writes.insertRoutes(newest, List.of(
                new GtfsImportModels.RouteRow("1", "line-1", "1", "Yonge-University Line"),
                new GtfsImportModels.RouteRow("2", "line-2", "2", "Bloor-Danforth Line")));
            writes.insertStops(newest, List.of(
                new GtfsImportModels.StopRow("BY1", "Bloor-Yonge Line 1", ""),
                new GtfsImportModels.StopRow("BY2", "Bloor-Yonge Line 2", "")));
            writes.insertStationStops(newest, List.of(
                new GtfsImportModels.StationStopRow("bloor-yonge", "line-1", "BY1"),
                new GtfsImportModels.StationStopRow("bloor-yonge", "line-2", "BY2")));
            LocalDate start = LocalDate.parse("2098-02-01");
            LocalDate end = LocalDate.parse("2098-03-31");
            writes.insertServices(newest, List.of(
                new GtfsImportModels.ServiceRow("WKD", true, true, true, true, true, false, false, start, end),
                new GtfsImportModels.ServiceRow("SAT", false, false, false, false, false, true, false, start, end)));
            writes.insertTrips(newest, List.of(
                new GtfsImportModels.TripRow("late", "1", "WKD", "To Finch", 0),
                new GtfsImportModels.TripRow("early", "1", "WKD", "To Finch", 0),
                new GtfsImportModels.TripRow("weekend", "1", "SAT", "To Finch", 0),
                new GtfsImportModels.TripRow("unnamed", "2", "WKD", "", 0),
                new GtfsImportModels.TripRow("elsewhere", "1", "WKD", "To Finch", 0)));
            writes.insertStopTimes(newest, List.of(
                new GtfsImportModels.StopTimeRow("late", "BY1", 90000, 90000, 1),
                new GtfsImportModels.StopTimeRow("late", "BY1", 172800, 172800, 2),
                new GtfsImportModels.StopTimeRow("early", "BY1", 30000, 30000, 1),
                new GtfsImportModels.StopTimeRow("weekend", "BY1", 40000, 40000, 1),
                new GtfsImportModels.StopTimeRow("unnamed", "BY2", 50000, 50000, 1),
                // A Line 1 trip at a stop mapped to Line 2 is not a departure of either line there.
                new GtfsImportModels.StopTimeRow("elsewhere", "BY2", 60000, 60000, 1)));

            assertThat(reads.findStationDepartures(newest, "bloor-yonge"))
                .extracting(row -> row.serviceId() + " " + row.lineId() + " " + row.direction() + " "
                    + java.util.Arrays.toString(row.departureSeconds()))
                .containsExactly(
                    "SAT line-1 To Finch [40000]",
                    "WKD line-1 To Finch [30000, 90000]",
                    "WKD line-2 Bloor-Danforth Line [50000]");
            assertThat(reads.findStationDepartures(newest, "union")).isEmpty();
            assertThat(reads.findStationDepartures(earlier, "bloor-yonge")).isEmpty();
        });
    }

    private static long importRow(NamedParameterJdbcTemplate jdbc, String start, String end, String importedAt) {
        var values = new java.util.HashMap<String, Object>(Map.of("importedAt", importedAt));
        values.put("start", start);
        values.put("end", end);
        return jdbc.queryForObject("""
            insert into gtfs_schedule_imports (source_name, source_url, imported_at, service_start, service_end, active)
            values ('test', 'https://example.test/gtfs.zip', cast(:importedAt as timestamptz),
                    cast(:start as date), cast(:end as date), false)
            returning id
            """, values, Long.class);
    }
}
