package com.calebhabesh.linewatch.station;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;

import com.calebhabesh.linewatch.LinewatchApplication;
import com.calebhabesh.linewatch.cache.DashboardCacheService;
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

class StationDetailImpactCachingIntegrationTest {
    private static final Instant INITIAL_NOW = Instant.parse("2026-07-22T14:00:00Z");

    @Test
    void stationDetailSkipsUnneededProjectionsCachesNetworkProjectionsAndRespectsEvictionAndStaleness()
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

        String schema = "station_impact_cache_" + UUID.randomUUID().toString().replace("-", "");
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
                DashboardCacheService cache = context.getBean(DashboardCacheService.class);
                InMemoryRedisStore redisStore = context.getBean(InMemoryRedisStore.class);
                MutableClock clock = context.getBean(MutableClock.class);
                ObjectMapper mapper = context.getBean(ObjectMapper.class);

                seedRealisticAlerts(jdbc);

                // 1. Station with 0 alerts: skips AlertDashboardService completely (no line_segments or alert projection queries)
                recorder.clear();
                HttpResponse<String> zeroAlerts = get(client, base + "/api/stations/finch");
                List<String> zeroAlertsSql = recorder.snapshot();
                assertThat(zeroAlerts.statusCode()).isEqualTo(200);
                assertThat(mapper.readTree(zeroAlerts.body()).path("impacts")).isEmpty();
                assertThat(countProjectionQueries(zeroAlertsSql)).isZero();
                assertThat(redisStore.keys()).isEmpty();

                // 2. Station with planned-closure only: cold skips RSZ, warm eliminates all 11 planned-closure queries
                recorder.clear();
                HttpResponse<String> plannedCold = get(client, base + "/api/stations/sheppard-west");
                List<String> plannedColdSql = recorder.snapshot();
                assertThat(plannedCold.statusCode()).isEqualTo(200);
                JsonNode plannedColdJson = mapper.readTree(plannedCold.body());
                assertThat(plannedColdJson.path("impacts")).hasSize(1);
                assertThat(plannedColdJson.path("impacts").get(0).path("id").asText()).isEqualTo("ttc-route-planned-1");
                int plannedColdProjectionQueries = countProjectionQueries(plannedColdSql);
                assertThat(plannedColdProjectionQueries).isGreaterThanOrEqualTo(4);
                assertThat(redisStore.keys()).containsExactly(
                    "linewatch:dashboard:v1:" + StationService.PLANNED_CLOSURE_TITLES_CACHE_KEY
                );

                // Warm hit on same station returns byte-identical JSON with 0 projection queries
                recorder.clear();
                HttpResponse<String> plannedWarm = get(client, base + "/api/stations/sheppard-west");
                List<String> plannedWarmSql = recorder.snapshot();
                assertThat(plannedWarm.statusCode()).isEqualTo(200);
                assertThat(plannedWarm.body()).isEqualTo(plannedCold.body());
                assertThat(countProjectionQueries(plannedWarmSql)).isZero();
                assertThat(plannedWarmSql.size()).isLessThan(plannedColdSql.size());

                // Second station affected by same planned closure also hits warm cache with 0 projection queries
                recorder.clear();
                HttpResponse<String> otherPlannedStation = get(client, base + "/api/stations/st-george");
                List<String> otherPlannedSql = recorder.snapshot();
                assertThat(otherPlannedStation.statusCode()).isEqualTo(200);
                assertThat(mapper.readTree(otherPlannedStation.body()).path("impacts")).hasSize(1);
                assertThat(countProjectionQueries(otherPlannedSql)).isZero();

                // 3. Station with active RSZ + regular delay: cold groups RSZ alerts, warm eliminates all RSZ queries
                recorder.clear();
                HttpResponse<String> rszCold = get(client, base + "/api/stations/cedarvale");
                List<String> rszColdSql = recorder.snapshot();
                assertThat(rszCold.statusCode()).isEqualTo(200);
                JsonNode rszColdImpacts = mapper.readTree(rszCold.body()).path("impacts");
                assertThat(rszColdImpacts).hasSize(2);
                assertThat(List.of(
                    rszColdImpacts.get(0).path("id").asText(),
                    rszColdImpacts.get(1).path("id").asText()
                )).containsExactly("ttc-route-delay-cedarvale", "reduced-speed-zone-ttc-route-rsz-nb");
                assertThat(countProjectionQueries(rszColdSql)).isGreaterThanOrEqualTo(2);
                assertThat(redisStore.keys()).containsExactlyInAnyOrder(
                    "linewatch:dashboard:v1:" + StationService.PLANNED_CLOSURE_TITLES_CACHE_KEY,
                    "linewatch:dashboard:v1:" + StationService.REDUCED_SPEED_ZONES_CACHE_KEY
                );

                // Warm hit returns byte-identical JSON with 0 projection queries
                recorder.clear();
                HttpResponse<String> rszWarm = get(client, base + "/api/stations/cedarvale");
                List<String> rszWarmSql = recorder.snapshot();
                assertThat(rszWarm.statusCode()).isEqualTo(200);
                assertThat(rszWarm.body()).isEqualTo(rszCold.body());
                assertThat(countProjectionQueries(rszWarmSql)).isZero();
                assertThat(rszWarmSql.size()).isLessThan(rszColdSql.size());

                // 4. Eviction picks up DB updates on next request
                jdbc.update("""
                    update alerts
                    set title = :newTitle, full_title = :newTitle
                    where id = 'ttc-route-planned-1'
                    """, new MapSqlParameterSource("newTitle", "Updated planned closure between St George and Sheppard West"));
                cache.evictDashboard();
                assertThat(redisStore.keys()).isEmpty();

                HttpResponse<String> plannedUpdated = get(client, base + "/api/stations/sheppard-west");
                assertThat(plannedUpdated.statusCode()).isEqualTo(200);
                assertThat(mapper.readTree(plannedUpdated.body()).path("impacts").get(0).path("title").asText())
                    .isEqualTo("Updated planned closure between St George and Sheppard West");

                // 5. Stale ingestion suppresses live impacts even while both cache keys are populated
                assertThat(get(client, base + "/api/stations/cedarvale").statusCode()).isEqualTo(200);
                assertThat(redisStore.keys()).containsExactlyInAnyOrder(
                    "linewatch:dashboard:v1:" + StationService.PLANNED_CLOSURE_TITLES_CACHE_KEY,
                    "linewatch:dashboard:v1:" + StationService.REDUCED_SPEED_ZONES_CACHE_KEY
                );
                clock.setInstant(INITIAL_NOW.plus(Duration.ofMinutes(20)));

                HttpResponse<String> stalePlanned = get(client, base + "/api/stations/sheppard-west");
                HttpResponse<String> staleRsz = get(client, base + "/api/stations/cedarvale");
                assertThat(stalePlanned.statusCode()).isEqualTo(200);
                assertThat(staleRsz.statusCode()).isEqualTo(200);
                assertThat(mapper.readTree(stalePlanned.body()).path("impacts")).isEmpty();
                assertThat(mapper.readTree(staleRsz.body()).path("impacts")).isEmpty();
            } finally {
                statement.execute("DROP SCHEMA " + schema + " CASCADE");
            }
        }
    }

    private static int countProjectionQueries(List<String> statements) {
        int count = 0;
        for (String sql : statements) {
            String lower = sql.toLowerCase();
            if (lower.contains("line_segments")
                || lower.contains("alert_active_periods")
                || lower.contains("from ") && (lower.contains(".alerts ") || lower.contains(" alerts ")) && !lower.contains("join alert_stations")) {
                count++;
            }
        }
        return count;
    }

    private static void seedRealisticAlerts(NamedParameterJdbcTemplate jdbc) {
        OffsetDateTime now = OffsetDateTime.ofInstant(INITIAL_NOW, ZoneOffset.UTC);
        jdbc.update("""
            insert into ingestion_runs (
                run_type, status, started_at, completed_at,
                records_processed, records_fetched, records_staged, records_normalized, records_unmatched,
                source_feed_updated_at
            ) values (
                'alerts', 'success', :startedAt, :completedAt,
                4, 4, 4, 4, 0,
                :sourceUpdatedAt
            )
            """, new MapSqlParameterSource()
                .addValue("startedAt", now.minusMinutes(2))
                .addValue("completedAt", now.minusMinutes(1))
                .addValue("sourceUpdatedAt", now.minusMinutes(1)));

        insertAlert(jdbc,
            "ttc-route-planned-1", "src-planned-1", "line-1", "planned-closure", "planned", "planned-closure",
            "No subway service between St George and Sheppard West",
            "No subway service between St George and Sheppard West due to planned track work.",
            "Live Alerts", "NO_SERVICE", "Both Ways",
            "st-george", "sheppard-west", now.minusHours(1), now.plusHours(4), now.minusMinutes(10),
            null, null, null, null, null
        );
        jdbc.update("""
            insert into alert_stations (alert_id, station_id, sort_order) values
            ('ttc-route-planned-1', 'st-george', 0),
            ('ttc-route-planned-1', 'wilson', 1),
            ('ttc-route-planned-1', 'sheppard-west', 2)
            """, Map.of());
        jdbc.update("""
            insert into alert_active_periods (
                alert_id, source_period_id, starts_at, ends_at, sort_order, source_current_continuous
            ) values (
                'ttc-route-planned-1', 'src-child-999', :start, :end, 0, false
            )
            """, new MapSqlParameterSource()
                .addValue("start", now.minusHours(1))
                .addValue("end", now.plusHours(4)));

        insertAlert(jdbc,
            "ttc-route-rsz-nb", "src-rsz-nb", "line-1", "active-alert", "delay", "reduced-speed-zone",
            "Line 1 Yonge-University: Trains moving slower than usual northbound between St Clair West and Cedarvale.",
            "Trains are moving slower than usual northbound between St Clair West and Cedarvale.",
            "Live Alerts", "REDUCED_SPEED", "Northbound",
            "st-clair-west", "cedarvale", now.minusDays(2), null, now.minusMinutes(5),
            "800m", "1.2km", "2.1%", "15 km/h", "40 km/h"
        );
        insertAlert(jdbc,
            "ttc-route-rsz-sb", "src-rsz-sb", "line-1", "active-alert", "delay", "reduced-speed-zone",
            "Line 1 Yonge-University: Trains moving slower than usual southbound between Cedarvale and St Clair West.",
            "Trains are moving slower than usual southbound between Cedarvale and St Clair West.",
            "Live Alerts", "REDUCED_SPEED", "Southbound",
            "cedarvale", "st-clair-west", now.minusDays(2), null, now.minusMinutes(4),
            "800m", "1.2km", "2.1%", "15 km/h", "40 km/h"
        );
        insertAlert(jdbc,
            "ttc-route-delay-cedarvale", "src-delay-cedarvale", "line-1", "active-alert", "delay", "delay",
            "Line 1 Yonge-University: Minor delays at Cedarvale due to a signal issue.",
            "Minor delays at Cedarvale due to a signal issue.",
            "Live Alerts", "SIGNIFICANT_DELAYS", "Southbound",
            "cedarvale", "cedarvale", now.minusMinutes(15), null, now.minusMinutes(2),
            null, null, null, null, null
        );
        jdbc.update("""
            insert into alert_stations (alert_id, station_id, sort_order) values
            ('ttc-route-rsz-nb', 'st-clair-west', 0),
            ('ttc-route-rsz-nb', 'cedarvale', 1),
            ('ttc-route-rsz-sb', 'cedarvale', 0),
            ('ttc-route-rsz-sb', 'st-clair-west', 1),
            ('ttc-route-delay-cedarvale', 'cedarvale', 0)
            """, Map.of());
    }

    private static void insertAlert(
        NamedParameterJdbcTemplate jdbc,
        String id, String sourceId, String lineId, String type, String severity, String impactKind,
        String title, String description, String sourceAlertType, String effect, String direction,
        String startStationId, String endStationId, OffsetDateTime periodStart, OffsetDateTime periodEnd,
        OffsetDateTime updatedAt,
        String rszLength, String stationDistance, String trackPercent, String reducedSpeed, String averageSpeed
    ) {
        jdbc.update("""
            insert into alerts (
                id, source_id, line_id, type, severity, title, full_title, description, active,
                source_alert_type, effect, direction, impact_kind,
                rsz_length, station_distance, track_percent, reduced_speed, average_speed,
                start_station_id, end_station_id, active_period_start, active_period_end,
                source_updated_at, raw_payload, normalized_fingerprint, updated_at
            ) values (
                :id, :sourceId, :lineId, :type, :severity, :title, :title, :description, true,
                :sourceAlertType, :effect, :direction, :impactKind,
                :rszLength, :stationDistance, :trackPercent, :reducedSpeed, :averageSpeed,
                :startStationId, :endStationId, :periodStart, :periodEnd,
                :updatedAt, '{}', :id, :updatedAt
            )
            """, new MapSqlParameterSource()
                .addValue("id", id)
                .addValue("sourceId", sourceId)
                .addValue("lineId", lineId)
                .addValue("type", type)
                .addValue("severity", severity)
                .addValue("title", title)
                .addValue("description", description)
                .addValue("sourceAlertType", sourceAlertType)
                .addValue("effect", effect)
                .addValue("direction", direction)
                .addValue("impactKind", impactKind)
                .addValue("rszLength", rszLength)
                .addValue("stationDistance", stationDistance)
                .addValue("trackPercent", trackPercent)
                .addValue("reducedSpeed", reducedSpeed)
                .addValue("averageSpeed", averageSpeed)
                .addValue("startStationId", startStationId)
                .addValue("endStationId", endStationId)
                .addValue("periodStart", periodStart)
                .addValue("periodEnd", periodEnd)
                .addValue("updatedAt", updatedAt));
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
