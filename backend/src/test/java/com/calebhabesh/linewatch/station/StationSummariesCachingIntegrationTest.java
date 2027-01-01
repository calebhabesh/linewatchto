package com.calebhabesh.linewatch.station;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;

import com.calebhabesh.linewatch.LinewatchApplication;
import com.calebhabesh.linewatch.account.AccountEntity;
import com.calebhabesh.linewatch.account.AccountRepository;
import com.calebhabesh.linewatch.account.SavedStationResponses;
import com.calebhabesh.linewatch.account.SavedStationService;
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
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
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

class StationSummariesCachingIntegrationTest {
    @Test
    void stationsEndpointCachesUnfilteredSummariesAndSavedStationListSkipsUnneededLoads() throws Exception {
        String url = setting("spring.datasource.url", "SPRING_DATASOURCE_URL",
            "jdbc:postgresql://127.0.0.1:5434/linewatch_test");
        String username = setting("spring.datasource.username", "SPRING_DATASOURCE_USERNAME", "linewatch");
        String password = setting("spring.datasource.password", "SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password");
        try (var connection = DriverManager.getConnection(url, username, password)) {
            assertThat(connection.isValid(1)).isTrue();
        } catch (java.sql.SQLException exception) {
            Assumptions.abort("PostgreSQL test database is unavailable");
        }

        String schema = "station_sum_cache_" + UUID.randomUUID().toString().replace("-", "");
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
                AccountRepository accountRepository = context.getBean(AccountRepository.class);
                SavedStationService savedStationService = context.getBean(SavedStationService.class);
                ObjectMapper mapper = context.getBean(ObjectMapper.class);

                seedLiveStateAndAccounts(jdbc, accountRepository);

                AccountEntity emptyAccount = accountRepository.findById("acct_empty").orElseThrow();
                AccountEntity regionalAccount = accountRepository.findById("acct_regional").orElseThrow();
                AccountEntity ttcAccount = accountRepository.findById("acct_ttc").orElseThrow();
                AccountEntity mixedAccount = accountRepository.findById("acct_mixed").orElseThrow();

                // 1. SavedStationService.list with 0 saved stations runs only 1 SQL query and skips stations cache
                recorder.clear();
                SavedStationResponses.SavedStationListResponse emptyList = savedStationService.list(emptyAccount);
                assertThat(emptyList.stations()).isEmpty();
                assertThat(recorder.snapshot()).hasSize(1);
                assertThat(redisStore.keys()).isEmpty();

                // 2. SavedStationService.list with regional-only saved stations runs only 1 SQL query and skips TTC summaries
                recorder.clear();
                SavedStationResponses.SavedStationListResponse regionalList = savedStationService.list(regionalAccount);
                assertThat(regionalList.stations()).hasSize(2);
                assertThat(regionalList.stations()).allSatisfy(item -> assertThat(item.networkId()).isEqualTo("regional"));
                assertThat(recorder.snapshot()).hasSize(1);
                assertThat(redisStore.keys()).isEmpty();

                // 3. Cold GET /api/stations executes 5 SQL queries and populates stations:ttc:all
                recorder.clear();
                HttpResponse<String> coldStations = get(client, base + "/api/stations");
                assertThat(coldStations.statusCode()).isEqualTo(200);
                assertThat(recorder.snapshot()).hasSize(5);
                assertThat(redisStore.keys()).containsExactly(
                    "linewatch:dashboard:v1:" + StationService.STATION_SUMMARIES_CACHE_KEY
                );

                // 4. Warm GET /api/stations executes 0 SQL queries and returns byte-for-byte identical JSON
                recorder.clear();
                HttpResponse<String> warmStations = get(client, base + "/api/stations");
                assertThat(warmStations.statusCode()).isEqualTo(200);
                assertThat(recorder.snapshot()).isEmpty();
                assertThat(warmStations.body()).isEqualTo(coldStations.body());

                // 5. Filtered GET /api/stations reuses cached unfiltered stations with 0 SQL queries
                recorder.clear();
                HttpResponse<String> filteredUnion = get(
                    client,
                    base + "/api/stations?wheelchair=true&lineId=line-1&query=union"
                );
                assertThat(filteredUnion.statusCode()).isEqualTo(200);
                assertThat(recorder.snapshot()).isEmpty();
                JsonNode unionArray = mapper.readTree(filteredUnion.body()).path("stations");
                assertThat(unionArray).hasSize(1);
                assertThat(unionArray.get(0).path("id").asText()).isEqualTo("union");
                assertThat(unionArray.get(0).path("hasActiveImpact").asBoolean()).isTrue();
                assertThat(unionArray.get(0).path("accessStatus").asText()).isEqualTo("outage");
                assertThat(unionArray.get(0).path("accessOutageCounts").path("elevator").asInt()).isEqualTo(1);
                assertThat(unionArray.get(0).path("accessOutageCounts").path("escalator").asInt()).isEqualTo(1);

                // 6. SavedStationService.list with TTC or mixed stations executes 1 SQL query on warm cache
                recorder.clear();
                SavedStationResponses.SavedStationListResponse ttcList = savedStationService.list(ttcAccount);
                assertThat(ttcList.stations()).hasSize(2);
                assertThat(recorder.snapshot()).hasSize(1);

                recorder.clear();
                SavedStationResponses.SavedStationListResponse mixedList = savedStationService.list(mixedAccount);
                assertThat(mixedList.stations()).hasSize(2);
                assertThat(recorder.snapshot()).hasSize(1);

                // 7. Eviction causes next GET /api/stations to re-query DB and reflect live alert changes
                jdbc.update("update alerts set active = false where id = 'ttc-route-sum-1'", Map.of());
                cache.evictDashboard();
                assertThat(redisStore.keys()).isEmpty();

                recorder.clear();
                HttpResponse<String> refreshedUnion = get(
                    client,
                    base + "/api/stations?wheelchair=true&lineId=line-1&query=union"
                );
                assertThat(refreshedUnion.statusCode()).isEqualTo(200);
                assertThat(recorder.snapshot()).hasSize(5);
                assertThat(mapper.readTree(refreshedUnion.body()).path("stations").get(0).path("hasActiveImpact").asBoolean())
                    .isFalse();
            } finally {
                statement.execute("DROP SCHEMA " + schema + " CASCADE");
            }
        }
    }

    private static void seedLiveStateAndAccounts(
        NamedParameterJdbcTemplate jdbc,
        AccountRepository accountRepository
    ) {
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        jdbc.update("""
            insert into ingestion_runs (
                run_type, status, started_at, completed_at,
                records_processed, records_fetched, records_staged, records_normalized, records_unmatched,
                source_feed_updated_at
            ) values (
                'alerts', 'success', :startedAt, :completedAt,
                2, 2, 2, 2, 0, :sourceUpdatedAt
            )
            """, new MapSqlParameterSource()
                .addValue("startedAt", now.minusMinutes(2))
                .addValue("completedAt", now.minusMinutes(1))
                .addValue("sourceUpdatedAt", now.minusMinutes(1)));

        jdbc.update("""
            insert into alerts (
                id, source_id, line_id, type, severity, title, full_title, description, active,
                source_alert_type, effect, direction, impact_kind,
                start_station_id, end_station_id, active_period_start, active_period_end,
                source_updated_at, raw_payload, normalized_fingerprint, updated_at
            ) values (
                'ttc-route-sum-1', 'src-sum-1', 'line-1', 'active-alert', 'delay',
                'Station summary delay', 'Station summary delay', 'Station summary delay description', true,
                'Live Alerts', 'SIGNIFICANT_DELAYS', 'Northbound', 'delay',
                'union', 'bloor-yonge', :start, null,
                :updatedAt, '{}', 'ttc-route-sum-1', :updatedAt
            )
            """, new MapSqlParameterSource()
                .addValue("start", now.minusMinutes(10))
                .addValue("updatedAt", now.minusMinutes(1)));
        jdbc.update("""
            insert into alert_stations (alert_id, station_id, sort_order) values
            ('ttc-route-sum-1', 'union', 0),
            ('ttc-route-sum-1', 'bloor-yonge', 1)
            """, Map.of());

        jdbc.update("""
            insert into accessibility_outages (
                id, source_id, asset_type, title, description, effect, effect_description,
                active_period_start, active_period_end, source_updated_at, active, raw_payload,
                created_at, updated_at, cause
            ) values
            ('outage-sum-1', 'src-sum-out-1', 'elevator', 'Union elevator', 'Out of service', 'ACCESSIBILITY_ISSUE',
             'Elevator out', :start, null, :updatedAt, true, '{}', :updatedAt, :updatedAt, 'Maintenance'),
            ('outage-sum-2', 'src-sum-out-2', 'escalator', 'Union escalator', 'Out of service', 'ACCESSIBILITY_ISSUE',
             'Escalator out', :start, null, :updatedAt, true, '{}', :updatedAt, :updatedAt, 'Maintenance')
            """, new MapSqlParameterSource()
                .addValue("start", now.minusHours(1))
                .addValue("updatedAt", now.minusMinutes(2)));
        jdbc.update("""
            insert into accessibility_outage_stations (outage_id, station_id) values
            ('outage-sum-1', 'union'),
            ('outage-sum-2', 'union')
            """, Map.of());

        Instant created = Instant.parse("2026-07-23T14:00:00Z");
        accountRepository.save(AccountEntity.create("acct_empty", "empty@test.local", "Empty", "$2a$x", false, created));
        accountRepository.save(AccountEntity.create("acct_regional", "reg@test.local", "Regional", "$2a$x", false, created));
        accountRepository.save(AccountEntity.create("acct_ttc", "ttc@test.local", "TTC", "$2a$x", false, created));
        accountRepository.save(AccountEntity.create("acct_mixed", "mix@test.local", "Mixed", "$2a$x", false, created));

        jdbc.update("""
            insert into saved_stations (account_id, network_id, station_id, created_at) values
            ('acct_regional', 'regional', 'union', :t1),
            ('acct_regional', 'regional', 'oakville', :t2),
            ('acct_ttc', 'ttc', 'union', :t1),
            ('acct_ttc', 'ttc', 'finch', :t2),
            ('acct_mixed', 'ttc', 'bloor-yonge', :t1),
            ('acct_mixed', 'regional', 'union', :t2)
            """, new MapSqlParameterSource()
                .addValue("t1", OffsetDateTime.ofInstant(created.plusSeconds(10), ZoneOffset.UTC))
                .addValue("t2", OffsetDateTime.ofInstant(created.plusSeconds(20), ZoneOffset.UTC)));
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
        static BeanPostProcessor sqlCountingDataSourcePostProcessor(SqlRecorder recorder) {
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
