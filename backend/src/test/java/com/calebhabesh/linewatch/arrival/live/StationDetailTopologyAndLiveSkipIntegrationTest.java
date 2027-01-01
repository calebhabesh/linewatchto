package com.calebhabesh.linewatch.arrival.live;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;

import com.calebhabesh.linewatch.LinewatchApplication;
import com.calebhabesh.linewatch.stationnotice.TtcStationNoticeService;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.Statement;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicReference;
import javax.sql.DataSource;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.springframework.beans.BeansException;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.server.servlet.context.ServletWebServerApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class StationDetailTopologyAndLiveSkipIntegrationTest {
    // 2026-07-22 10:00 EDT (weekday morning, subway open)
    private static final Instant INITIAL_NOW = Instant.parse("2026-07-22T14:00:00Z");

    @Test
    void stationDetailCachesStaticTopologyAndNoticesInMemoryAndSkipsScheduleWhenLiveCoversAllDirections()
        throws Exception {
        String url = setting("spring.datasource.url", "SPRING_DATASOURCE_URL",
            "jdbc:postgresql://127.0.0.1:5434/linewatch_test");
        String username = setting("spring.datasource.username", "SPRING_DATASOURCE_USERNAME", "linewatch");
        String password = setting("spring.datasource.password", "SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password");
        try (var connection = DriverManager.getConnection(url, username, password)) {
            assertThat(connection.isValid(1)).isTrue();
        } catch (java.sql.SQLException exception) {
            Assumptions.abort("PostgreSQL test database is unavailable");
        }

        String schema = "station_detail_perf_" + UUID.randomUUID().toString().replace("-", "");
        try (var connection = DriverManager.getConnection(url, username, password);
             var statement = connection.createStatement()) {
            statement.execute("CREATE SCHEMA " + schema);
            try (var context = new SpringApplicationBuilder(LinewatchApplication.class, TestConfig.class).run(
                "--server.port=0", "--management.server.port=0",
                "--spring.datasource.url=" + url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema + ",public",
                "--spring.datasource.username=" + username, "--spring.datasource.password=" + password,
                "--spring.flyway.default-schema=" + schema,
                "--spring.jpa.properties.hibernate.default_schema=" + schema,
                "--linewatch.cache.dashboard.enabled=true",
                "--linewatch.arrivals.provider=LIVE",
                "--linewatch.arrivals.live-gtfs-rt-initial-delay=PT24H",
                "--linewatch.arrivals.train-marker-warmup-initial-delay=PT24H",
                "--linewatch.reliability.observation-rollup.enabled=false",
                "--linewatch.reliability.derivation.enabled=false",
                "--linewatch.ingestion.alerts.enabled=false", "--linewatch.ingestion.metrolinx.enabled=false",
                "--linewatch.arrivals.enabled=false", "--linewatch.arrivals.gtfs-import-enabled=false",
                "--linewatch.arrivals.gtfs-refresh-enabled=false", "--linewatch.regional.arrivals.enabled=false",
                "--linewatch.regional.arrivals.schedule-enabled=false", "--linewatch.regional.train-markers.enabled=false",
                "--linewatch.surface-arrivals.ttc-enabled=false", "--linewatch.surface-arrivals.regional-enabled=false",
                "--linewatch.station-notices.monitor.enabled=false", "--linewatch.performance.ttc.enabled=false",
                "--linewatch.push.enabled=false", "--linewatch.maintenance.cleanup.enabled=false",
                "--linewatch.auth.rate-limit.enabled=false"
            ); var client = HttpClient.newHttpClient()) {
                int port = ((ServletWebServerApplicationContext) context).getWebServer().getPort();
                String base = "http://127.0.0.1:" + port;
                NamedParameterJdbcTemplate jdbc = context.getBean(NamedParameterJdbcTemplate.class);
                SqlRecorder recorder = context.getBean(SqlRecorder.class);
                InMemoryRedisStore redisStore = context.getBean(InMemoryRedisStore.class);
                MutableClock clock = context.getBean(MutableClock.class);
                GtfsRtSubwayArrivalCache arrivalCache = context.getBean(GtfsRtSubwayArrivalCache.class);
                TtcStationNoticeService noticeService = context.getBean(TtcStationNoticeService.class);
                ObjectMapper mapper = context.getBean(ObjectMapper.class);

                seedRealisticData(jdbc, arrivalCache);

                // 1. Non-terminal station (st-clair) with both live directions covered:
                //    Cold skips GTFS schedule completely (0 gtfs_ queries), warm also skips topology (3) + notice (1).
                recorder.clear();
                HttpResponse<String> stClairCold = get(client, base + "/api/stations/st-clair");
                List<String> stClairColdSql = recorder.snapshot();
                assertThat(stClairCold.statusCode()).isEqualTo(200);
                JsonNode stClairJson = mapper.readTree(stClairCold.body());
                assertThat(stClairJson.path("arrivals")).hasSize(4);
                assertThat(stClairJson.path("arrivals").get(0).path("status").asText()).isEqualTo("live");
                assertThat(stClairJson.path("notices")).hasSize(1);
                assertThat(countTopologyQueries(stClairColdSql)).isEqualTo(3);
                assertThat(countNoticeQueries(stClairColdSql)).isEqualTo(1);
                assertThat(countGtfsScheduleQueries(stClairColdSql)).isZero();
                assertThat(redisStore.keys()).isEmpty();

                recorder.clear();
                HttpResponse<String> stClairWarm = get(client, base + "/api/stations/st-clair");
                List<String> stClairWarmSql = recorder.snapshot();
                assertThat(stClairWarm.statusCode()).isEqualTo(200);
                assertThat(stClairWarm.body()).isEqualTo(stClairCold.body());
                assertThat(countTopologyQueries(stClairWarmSql)).isZero();
                assertThat(countNoticeQueries(stClairWarmSql)).isZero();
                assertThat(countGtfsScheduleQueries(stClairWarmSql)).isZero();
                assertThat(redisStore.keys()).isEmpty();

                // 2. Interchange station (st-george): Line 1 covered live, Line 2 partial (missing Westbound)
                recorder.clear();
                HttpResponse<String> stGeorgeCold = get(client, base + "/api/stations/st-george");
                List<String> stGeorgeColdSql = recorder.snapshot();
                assertThat(stGeorgeCold.statusCode()).isEqualTo(200);
                JsonNode stGeorgeArrivals = mapper.readTree(stGeorgeCold.body()).path("arrivals");
                assertThat(stGeorgeArrivals.toString()).contains("\"lineId\":\"line-1\",\"direction\":\"Northbound\"");
                assertThat(stGeorgeArrivals.toString()).contains("\"lineId\":\"line-1\",\"direction\":\"Southbound\"");
                assertThat(stGeorgeArrivals.toString()).contains("\"lineId\":\"line-2\",\"direction\":\"Eastbound\"");
                assertThat(stGeorgeArrivals.toString()).contains("\"direction\":\"Line 2 towards Kipling Station\"");
                assertThat(countTopologyQueries(stGeorgeColdSql)).isEqualTo(3);
                assertThat(countNoticeQueries(stGeorgeColdSql)).isEqualTo(1);
                assertThat(countGtfsScheduleQueries(stGeorgeColdSql)).isGreaterThan(0);

                recorder.clear();
                HttpResponse<String> stGeorgeWarm = get(client, base + "/api/stations/st-george");
                List<String> stGeorgeWarmSql = recorder.snapshot();
                assertThat(stGeorgeWarm.statusCode()).isEqualTo(200);
                assertThat(stGeorgeWarm.body()).isEqualTo(stGeorgeCold.body());
                assertThat(countTopologyQueries(stGeorgeWarmSql)).isZero();
                assertThat(countNoticeQueries(stGeorgeWarmSql)).isZero();

                // 3. Terminal station (finch) with only 1 live direction: still falls back to schedule for Southbound
                recorder.clear();
                HttpResponse<String> finchCold = get(client, base + "/api/stations/finch");
                List<String> finchColdSql = recorder.snapshot();
                assertThat(finchCold.statusCode()).isEqualTo(200);
                JsonNode finchArrivals = mapper.readTree(finchCold.body()).path("arrivals");
                assertThat(finchArrivals.toString()).contains("\"direction\":\"Northbound\"");
                assertThat(finchArrivals.toString()).contains("\"direction\":\"Line 1 towards Vaughan Metropolitan Centre Station\"");
                assertThat(countTopologyQueries(finchColdSql)).isEqualTo(3);
                assertThat(countNoticeQueries(finchColdSql)).isEqualTo(1);
                assertThat(countGtfsScheduleQueries(finchColdSql)).isGreaterThan(0);

                recorder.clear();
                HttpResponse<String> finchWarm = get(client, base + "/api/stations/finch");
                List<String> finchWarmSql = recorder.snapshot();
                assertThat(finchWarm.statusCode()).isEqualTo(200);
                assertThat(finchWarm.body()).isEqualTo(finchCold.body());
                assertThat(countTopologyQueries(finchWarmSql)).isZero();
                assertThat(countNoticeQueries(finchWarmSql)).isZero();

                // 4. Unknown station 404 is never cached
                recorder.clear();
                assertThat(get(client, base + "/api/stations/does-not-exist").statusCode()).isEqualTo(404);
                assertThat(countTopologyQueries(recorder.snapshot())).isEqualTo(1);
                recorder.clear();
                assertThat(get(client, base + "/api/stations/does-not-exist").statusCode()).isEqualTo(404);
                assertThat(countTopologyQueries(recorder.snapshot())).isEqualTo(1);

                // 5. Notice cache invalidation picks up DB edits immediately, and 60s TTL refreshes automatically
                jdbc.update("""
                    update ttc_station_notices
                    set summary = 'Updated notice after monitor publish.'
                    where id = 'notice-st-clair'
                    """, Map.of());

                // Still warm within 60s -> serves cached notice with 0 notice queries
                recorder.clear();
                HttpResponse<String> stillCached = get(client, base + "/api/stations/st-clair");
                assertThat(countNoticeQueries(recorder.snapshot())).isZero();
                assertThat(mapper.readTree(stillCached.body()).path("notices").get(0).path("summary").asText())
                    .isEqualTo("Temporary pedestrian detour near main entrance.");

                // Invalidate st-clair -> immediately queries DB and serves updated summary
                noticeService.invalidate("st-clair");
                recorder.clear();
                HttpResponse<String> afterInvalidate = get(client, base + "/api/stations/st-clair");
                assertThat(countNoticeQueries(recorder.snapshot())).isEqualTo(1);
                assertThat(mapper.readTree(afterInvalidate.body()).path("notices").get(0).path("summary").asText())
                    .isEqualTo("Updated notice after monitor publish.");

                // Update again and advance clock past 60s TTL -> refreshes automatically
                jdbc.update("""
                    update ttc_station_notices
                    set summary = 'Refreshed notice after TTL.'
                    where id = 'notice-st-clair'
                    """, Map.of());
                clock.setInstant(INITIAL_NOW.plusSeconds(60));
                recorder.clear();
                HttpResponse<String> afterTtl = get(client, base + "/api/stations/st-clair");
                assertThat(countNoticeQueries(recorder.snapshot())).isEqualTo(1);
                assertThat(mapper.readTree(afterTtl.body()).path("notices").get(0).path("summary").asText())
                    .isEqualTo("Refreshed notice after TTL.");
                assertThat(redisStore.keys()).isEmpty();
            } finally {
                statement.execute("DROP SCHEMA " + schema + " CASCADE");
            }
        }
    }

    private static int countTopologyQueries(List<String> statements) {
        int count = 0;
        for (String sql : statements) {
            String lower = sql.toLowerCase();
            if (lower.contains(".stations ") || lower.contains("from stations")
                || lower.contains(".station_lines ") || lower.contains("from station_lines")
                || lower.contains(".transit_lines ") || lower.contains("from transit_lines")) {
                count++;
            }
        }
        return count;
    }

    private static int countNoticeQueries(List<String> statements) {
        int count = 0;
        for (String sql : statements) {
            if (sql.toLowerCase().contains("ttc_station_notices")) {
                count++;
            }
        }
        return count;
    }

    private static int countGtfsScheduleQueries(List<String> statements) {
        int count = 0;
        for (String sql : statements) {
            if (sql.toLowerCase().contains("gtfs_")) {
                count++;
            }
        }
        return count;
    }

    private static void seedRealisticData(NamedParameterJdbcTemplate jdbc, GtfsRtSubwayArrivalCache arrivalCache) {
        OffsetDateTime now = OffsetDateTime.ofInstant(INITIAL_NOW, ZoneOffset.UTC);

        jdbc.update("""
            insert into ingestion_runs (
                run_type, status, started_at, completed_at,
                records_processed, records_fetched, records_staged, records_normalized, records_unmatched,
                source_feed_updated_at
            ) values (
                'alerts', 'success', :startedAt, :completedAt,
                0, 0, 0, 0, 0, :sourceUpdatedAt
            )
            """, new MapSqlParameterSource()
                .addValue("startedAt", now.minusMinutes(2))
                .addValue("completedAt", now.minusMinutes(1))
                .addValue("sourceUpdatedAt", now.minusMinutes(1)));

        for (String stationId : List.of("st-clair", "st-george", "finch")) {
            jdbc.update("""
                insert into ttc_station_notices (
                    id, station_id, category, title, summary, source_url,
                    effective_start, effective_end, last_verified_at, source, active, sort_order, created_at, updated_at
                ) values (
                    :id, :stationId, 'construction', 'Station entrance notice',
                    'Temporary pedestrian detour near main entrance.',
                    'https://www.ttc.ca/subway-stations/' || :stationId || '-station',
                    :start, :end, :verifiedAt, 'TTC station page', true, 0, :verifiedAt, :verifiedAt
                )
                """, new MapSqlParameterSource()
                    .addValue("id", "notice-" + stationId)
                    .addValue("stationId", stationId)
                    .addValue("start", LocalDate.of(2026, 7, 1))
                    .addValue("end", LocalDate.of(2026, 9, 30))
                    .addValue("verifiedAt", now.minusHours(1)));
        }

        Long importId = jdbc.queryForObject("""
            insert into gtfs_schedule_imports (source_name, source_url, imported_at, service_start, service_end, active)
            values ('TTC GTFS', 'https://example.test/gtfs.zip', :importedAt, :start, :end, true)
            returning id
            """, new MapSqlParameterSource()
                .addValue("importedAt", now.minusDays(2))
                .addValue("start", LocalDate.of(2026, 7, 1))
                .addValue("end", LocalDate.of(2026, 8, 31)),
            Long.class);

        jdbc.update("""
            insert into gtfs_routes (import_id, route_id, line_id, route_short_name, route_long_name) values
            (:importId, 'route-1', 'line-1', '1', 'Yonge-University'),
            (:importId, 'route-2', 'line-2', '2', 'Bloor-Danforth')
            """, Map.of("importId", importId));

        jdbc.update("""
            insert into gtfs_services (
                import_id, service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday, start_date, end_date
            ) values
            (:importId, 'svc-weekday', true, true, true, true, true, false, false, '2026-07-01', '2026-08-31')
            """, Map.of("importId", importId));

        jdbc.update("""
            insert into gtfs_stops (import_id, stop_id, stop_name) values
            (:importId, 'stop-st-clair-1-nb', 'St Clair Station Northbound Platform'),
            (:importId, 'stop-st-clair-1-sb', 'St Clair Station Southbound Platform'),
            (:importId, 'stop-st-george-1-nb', 'St George Station Northbound Platform'),
            (:importId, 'stop-st-george-1-sb', 'St George Station Southbound Platform'),
            (:importId, 'stop-st-george-2-eb', 'St George Station Eastbound Platform'),
            (:importId, 'stop-st-george-2-wb', 'St George Station Westbound Platform'),
            (:importId, 'stop-finch-1-nb', 'Finch Station Northbound Platform'),
            (:importId, 'stop-finch-1-sb', 'Finch Station Southbound Platform')
            """, Map.of("importId", importId));

        jdbc.update("""
            insert into gtfs_station_stops (import_id, station_id, line_id, stop_id) values
            (:importId, 'st-clair', 'line-1', 'stop-st-clair-1-nb'),
            (:importId, 'st-clair', 'line-1', 'stop-st-clair-1-sb'),
            (:importId, 'st-george', 'line-1', 'stop-st-george-1-nb'),
            (:importId, 'st-george', 'line-1', 'stop-st-george-1-sb'),
            (:importId, 'st-george', 'line-2', 'stop-st-george-2-eb'),
            (:importId, 'st-george', 'line-2', 'stop-st-george-2-wb'),
            (:importId, 'finch', 'line-1', 'stop-finch-1-nb'),
            (:importId, 'finch', 'line-1', 'stop-finch-1-sb')
            """, Map.of("importId", importId));

        // 10:00 EDT = 36000s; seed 4 departures per direction starting at 10:02
        List<MapSqlParameterSource> tripBatch = new ArrayList<>();
        List<MapSqlParameterSource> stopTimeBatch = new ArrayList<>();
        for (int t = 0; t < 4; t++) {
            int baseSec = 36120 + t * 240;
            String l1Nb = "l1-nb-" + t;
            String l1Sb = "l1-sb-" + t;
            String l2Eb = "l2-eb-" + t;
            String l2Wb = "l2-wb-" + t;

            tripBatch.add(tripParam(importId, l1Nb, "route-1", "Line 1 towards Finch Station", 0));
            tripBatch.add(tripParam(importId, l1Sb, "route-1", "Line 1 towards Vaughan Metropolitan Centre Station", 1));
            tripBatch.add(tripParam(importId, l2Eb, "route-2", "Line 2 towards Kennedy Station", 0));
            tripBatch.add(tripParam(importId, l2Wb, "route-2", "Line 2 towards Kipling Station", 1));

            stopTimeBatch.add(stopTimeParam(importId, l1Nb, "stop-st-clair-1-nb", baseSec, 1));
            stopTimeBatch.add(stopTimeParam(importId, l1Nb, "stop-finch-1-nb", baseSec + 60, 2));
            stopTimeBatch.add(stopTimeParam(importId, l1Nb, "stop-st-george-1-sb", baseSec + 30, 3));

            stopTimeBatch.add(stopTimeParam(importId, l1Sb, "stop-st-clair-1-sb", baseSec + 30, 1));
            stopTimeBatch.add(stopTimeParam(importId, l1Sb, "stop-finch-1-sb", baseSec + 60, 2));
            stopTimeBatch.add(stopTimeParam(importId, l1Sb, "stop-st-george-1-nb", baseSec + 90, 3));

            stopTimeBatch.add(stopTimeParam(importId, l2Eb, "stop-st-george-2-eb", baseSec + 40, 1));
            stopTimeBatch.add(stopTimeParam(importId, l2Wb, "stop-st-george-2-wb", baseSec + 80, 1));
        }
        jdbc.batchUpdate("""
            insert into gtfs_trips (import_id, trip_id, route_id, service_id, trip_headsign, direction_id)
            values (:importId, :tripId, :routeId, 'svc-weekday', :headsign, :dir)
            """, tripBatch.toArray(MapSqlParameterSource[]::new));
        jdbc.batchUpdate("""
            insert into gtfs_stop_times (import_id, trip_id, stop_id, arrival_seconds, departure_seconds, stop_sequence)
            values (:importId, :tripId, :stopId, :sec, :sec, :seq)
            """, stopTimeBatch.toArray(MapSqlParameterSource[]::new));

        arrivalCache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(10), now.minusSeconds(10), List.of(
            new GtfsRtSubwayStationArrival("st-clair", "line-1", "Northbound", now.plusMinutes(2), "v1", "t1", "stop-st-clair-1-nb"),
            new GtfsRtSubwayStationArrival("st-clair", "line-1", "Northbound", now.plusMinutes(6), "v2", "t2", "stop-st-clair-1-nb"),
            new GtfsRtSubwayStationArrival("st-clair", "line-1", "Southbound", now.plusMinutes(3), "v3", "t3", "stop-st-clair-1-sb"),
            new GtfsRtSubwayStationArrival("st-clair", "line-1", "Southbound", now.plusMinutes(7), "v4", "t4", "stop-st-clair-1-sb"),

            new GtfsRtSubwayStationArrival("st-george", "line-1", "Northbound", now.plusMinutes(2), "v5", "t5", "stop-st-george-1-nb"),
            new GtfsRtSubwayStationArrival("st-george", "line-1", "Southbound", now.plusMinutes(4), "v6", "t6", "stop-st-george-1-sb"),
            new GtfsRtSubwayStationArrival("st-george", "line-2", "Eastbound", now.plusMinutes(3), "v7", "t7", "stop-st-george-2-eb"),

            new GtfsRtSubwayStationArrival("finch", "line-1", "Northbound", now.plusMinutes(2), "v8", "t8", "stop-finch-1-nb")
        )));
    }

    private static MapSqlParameterSource tripParam(
        Long importId, String tripId, String routeId, String headsign, int dir
    ) {
        return new MapSqlParameterSource()
            .addValue("importId", importId)
            .addValue("tripId", tripId)
            .addValue("routeId", routeId)
            .addValue("headsign", headsign)
            .addValue("dir", dir);
    }

    private static MapSqlParameterSource stopTimeParam(
        Long importId, String tripId, String stopId, int sec, int seq
    ) {
        return new MapSqlParameterSource()
            .addValue("importId", importId)
            .addValue("tripId", tripId)
            .addValue("stopId", stopId)
            .addValue("sec", sec)
            .addValue("seq", seq);
    }

    private static HttpResponse<String> get(HttpClient client, String url) throws Exception {
        return client.send(
            HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(10)).GET().build(),
            HttpResponse.BodyHandlers.ofString()
        );
    }

    private static String setting(String property, String environment, String fallback) {
        return System.getProperty(property, System.getenv().getOrDefault(environment, fallback));
    }

    static final class MutableClock extends Clock {
        private final AtomicReference<Instant> current;
        private final ZoneId zone;

        MutableClock(Instant initial, ZoneId zone) {
            this.current = new AtomicReference<>(initial);
            this.zone = zone;
        }

        void setInstant(Instant instant) {
            current.set(instant);
        }

        @Override
        public ZoneId getZone() {
            return zone;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return new MutableClock(current.get(), zone);
        }

        @Override
        public Instant instant() {
            return current.get();
        }
    }

    static final class InMemoryRedisStore {
        private final Map<String, String> values = new ConcurrentHashMap<>();

        String get(String key) {
            return values.get(key);
        }

        void set(String key, String value) {
            values.put(key, value);
        }

        Set<String> keysMatching(String pattern) {
            String prefix = pattern.endsWith("*") ? pattern.substring(0, pattern.length() - 1) : pattern;
            Set<String> matched = new LinkedHashSet<>();
            for (String key : values.keySet()) {
                if (key.startsWith(prefix)) {
                    matched.add(key);
                }
            }
            return matched;
        }

        long delete(Collection<String> keys) {
            long removed = 0;
            for (String key : keys) {
                if (values.remove(key) != null) {
                    removed++;
                }
            }
            return removed;
        }

        Set<String> keys() {
            return Set.copyOf(values.keySet());
        }
    }

    static final class SqlRecorder {
        private final List<String> statements = new CopyOnWriteArrayList<>();

        void record(String sql) {
            if (sql != null) {
                statements.add(sql);
            }
        }

        void clear() {
            statements.clear();
        }

        List<String> snapshot() {
            return new ArrayList<>(statements);
        }
    }

    @Configuration
    static class TestConfig {
        @Bean
        @Primary
        MutableClock testClock() {
            return new MutableClock(INITIAL_NOW, ZoneOffset.UTC);
        }

        @Bean
        InMemoryRedisStore inMemoryRedisStore() {
            return new InMemoryRedisStore();
        }

        @Bean
        @Primary
        @SuppressWarnings("unchecked")
        StringRedisTemplate inMemoryStringRedisTemplate(InMemoryRedisStore store) {
            StringRedisTemplate redis = mock(StringRedisTemplate.class);
            ValueOperations<String, String> ops = mock(ValueOperations.class);
            lenient().when(redis.opsForValue()).thenReturn(ops);
            lenient().when(ops.get(anyString())).thenAnswer(inv -> store.get(inv.getArgument(0)));
            lenient().doAnswer(inv -> {
                store.set(inv.getArgument(0), inv.getArgument(1));
                return null;
            }).when(ops).set(anyString(), anyString(), any(Duration.class));
            lenient().when(redis.keys(anyString())).thenAnswer(inv -> store.keysMatching(inv.getArgument(0)));
            lenient().when(redis.delete(anyCollection())).thenAnswer(inv -> store.delete(inv.getArgument(0)));
            return redis;
        }

        @Bean
        SqlRecorder sqlRecorder() {
            return new SqlRecorder();
        }

        @Bean
        BeanPostProcessor sqlCountingDataSourcePostProcessor(SqlRecorder recorder) {
            return new BeanPostProcessor() {
                @Override
                public Object postProcessAfterInitialization(Object bean, String beanName) throws BeansException {
                    if (bean instanceof DataSource ds) {
                        return wrapDataSource(ds, recorder);
                    }
                    return bean;
                }
            };
        }

        private static Object invokeUnwrapping(Method method, Object target, Object[] args) throws Throwable {
            try {
                return method.invoke(target, args);
            } catch (InvocationTargetException ite) {
                throw ite.getTargetException();
            }
        }

        private static DataSource wrapDataSource(DataSource delegate, SqlRecorder recorder) {
            return (DataSource) Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (proxy, method, args) -> {
                    Object result = invokeUnwrapping(method, delegate, args);
                    if ("getConnection".equals(method.getName()) && result instanceof Connection conn) {
                        return wrapConnection(conn, recorder);
                    }
                    return result;
                }
            );
        }

        private static Connection wrapConnection(Connection delegate, SqlRecorder recorder) {
            return (Connection) Proxy.newProxyInstance(
                Connection.class.getClassLoader(),
                new Class<?>[]{Connection.class},
                (proxy, method, args) -> {
                    Object result = invokeUnwrapping(method, delegate, args);
                    String name = method.getName();
                    if ("prepareStatement".equals(name) && result instanceof PreparedStatement ps) {
                        String sql = args != null && args.length > 0 && args[0] instanceof String s ? s : null;
                        return wrapPreparedStatement(ps, sql, recorder);
                    }
                    if ("createStatement".equals(name) && result instanceof Statement st) {
                        return wrapStatement(st, recorder);
                    }
                    return result;
                }
            );
        }

        private static PreparedStatement wrapPreparedStatement(
            PreparedStatement delegate,
            String sql,
            SqlRecorder recorder
        ) {
            return (PreparedStatement) Proxy.newProxyInstance(
                PreparedStatement.class.getClassLoader(),
                new Class<?>[]{PreparedStatement.class},
                (proxy, method, args) -> {
                    if (method.getName().startsWith("execute")) {
                        recorder.record(sql);
                    }
                    return invokeUnwrapping(method, delegate, args);
                }
            );
        }

        private static Statement wrapStatement(Statement delegate, SqlRecorder recorder) {
            return (Statement) Proxy.newProxyInstance(
                Statement.class.getClassLoader(),
                new Class<?>[]{Statement.class},
                (proxy, method, args) -> {
                    if (method.getName().startsWith("execute")) {
                        String sql = args != null && args.length > 0 && args[0] instanceof String s ? s : "<batch>";
                        recorder.record(sql);
                    }
                    return invokeUnwrapping(method, delegate, args);
                }
            );
        }
    }
}
