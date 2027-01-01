package com.calebhabesh.linewatch.push;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.LinewatchApplication;
import com.calebhabesh.linewatch.account.AccountEntity;
import com.calebhabesh.linewatch.account.AccountRepository;
import com.calebhabesh.linewatch.account.SavedCommuteEntity;
import com.calebhabesh.linewatch.account.SavedCommuteRepository;
import com.calebhabesh.linewatch.alert.AlertHistoryRepository;
import com.calebhabesh.linewatch.alert.TtcDashboardReadModel;
import com.calebhabesh.linewatch.commute.CommuteImpactService;
import com.calebhabesh.linewatch.commute.CommutePathService;
import com.calebhabesh.linewatch.commute.CommuteResponses;
import com.calebhabesh.linewatch.ingestion.IngestionFreshness;
import com.calebhabesh.linewatch.regional.RegionalCommuteImpactService;
import com.calebhabesh.linewatch.regional.RegionalCommutePathService;
import com.calebhabesh.linewatch.regional.RegionalIngestionFreshness;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Commute pushes against the real varchar(512) columns, with production-length ids and the real
 * station graphs. Alerts are stubbed per path and sends are recorded: nothing leaves the machine.
 */
class PushKeyLengthIntegrationTest {
    private static final int LIMIT = 512;
    /** Friday 8:30 AM in Toronto, inside a new commute's default outbound notification window. */
    private static final Instant START = Instant.parse("2026-06-05T12:30:00Z");

    private static String url;
    private static String username;
    private static String password;
    private static String schema;
    private static ConfigurableApplicationContext context;

    private final List<String> sentTopics = new ArrayList<>();
    private final Map<String, List<CommuteResponses.MatchedImpactResponse>> impactsByOrigin = new HashMap<>();
    private Instant now = START;
    private AccountEntity account;
    private SavedCommutePushPlanner planner;
    private PushNotificationDispatchService service;
    private JdbcTemplate jdbc;

    @BeforeAll
    static void startAgainstItsOwnSchema() throws Exception {
        url = setting("spring.datasource.url", "SPRING_DATASOURCE_URL", "jdbc:postgresql://127.0.0.1:5434/linewatch_test");
        username = setting("spring.datasource.username", "SPRING_DATASOURCE_USERNAME", "linewatch");
        password = setting("spring.datasource.password", "SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password");
        try (var connection = DriverManager.getConnection(url, username, password)) {
            assertThat(connection.isValid(1)).isTrue();
        } catch (SQLException exception) {
            Assumptions.abort("PostgreSQL test database is unavailable");
        }
        schema = "push_keys_" + UUID.randomUUID().toString().replace("-", "");
        execute("CREATE SCHEMA " + schema);
        context = new SpringApplicationBuilder(LinewatchApplication.class).run(
            "--server.port=0", "--management.server.port=0",
            "--spring.datasource.url=" + url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema + ",public",
            "--spring.datasource.username=" + username, "--spring.datasource.password=" + password,
            "--spring.flyway.default-schema=" + schema,
            "--spring.jpa.properties.hibernate.default_schema=" + schema,
            "--linewatch.ingestion.alerts.enabled=false", "--linewatch.ingestion.metrolinx.enabled=false",
            "--linewatch.arrivals.enabled=false", "--linewatch.arrivals.gtfs-import-enabled=false",
            "--linewatch.arrivals.gtfs-refresh-enabled=false", "--linewatch.regional.arrivals.enabled=false",
            "--linewatch.regional.arrivals.schedule-enabled=false", "--linewatch.regional.train-markers.enabled=false",
            "--linewatch.surface-arrivals.ttc-enabled=false", "--linewatch.surface-arrivals.regional-enabled=false",
            "--linewatch.station-notices.monitor.enabled=false", "--linewatch.performance.ttc.enabled=false",
            "--linewatch.push.enabled=false", "--linewatch.maintenance.cleanup.enabled=false",
            "--linewatch.cache.dashboard.enabled=false", "--linewatch.auth.rate-limit.enabled=false"
        );
    }

    @AfterAll
    static void dropItsSchema() throws SQLException {
        if (context != null) context.close();
        if (schema != null) execute("DROP SCHEMA " + schema + " CASCADE");
    }

    @BeforeEach
    void accountWithOneDevice() {
        jdbc = context.getBean(JdbcTemplate.class);
        account = context.getBean(AccountRepository.class).save(AccountEntity.create(
            id("user"), id("rider") + "@example.test", "Rider", "$2a$hash", false, START.minus(Duration.ofDays(2))));
        context.getBean(PushSubscriptionRepository.class).save(PushSubscriptionEntity.create(
            id("push_subscription"), account, "https://push.invalid/device", UUID.randomUUID().toString(),
            "p256dh", "auth", "Test", START.minus(Duration.ofDays(1))));

        Clock clock = new Clock() {
            @Override public java.time.ZoneId getZone() { return ZoneOffset.UTC; }
            @Override public Clock withZone(java.time.ZoneId zone) { return this; }
            @Override public Instant instant() { return now; }
        };
        CommuteImpactService ttcImpacts = mock(CommuteImpactService.class);
        RegionalCommuteImpactService regionalImpacts = mock(RegionalCommuteImpactService.class);
        when(ttcImpacts.impactFor(any())).thenAnswer(call -> impactOn(call.getArgument(0)));
        when(regionalImpacts.impactFor(any())).thenAnswer(call -> impactOn(call.getArgument(0)));
        when(ttcImpacts.impactForAlerts(any(), any())).thenAnswer(call -> impactOn(call.getArgument(0)));
        when(regionalImpacts.impactForAlerts(any(), any())).thenAnswer(call -> impactOn(call.getArgument(0)));
        PushNotificationFormatter formatter = new PushNotificationFormatter(clock);
        planner = new SavedCommutePushPlanner(
            context.getBean(CommutePathService.class), ttcImpacts,
            context.getBean(RegionalCommutePathService.class), regionalImpacts, clock, formatter);
        IngestionFreshness ttcFresh = mock(IngestionFreshness.class);
        RegionalIngestionFreshness regionalFresh = mock(RegionalIngestionFreshness.class);
        when(ttcFresh.isDashboardFresh()).thenReturn(true);
        when(regionalFresh.isFresh()).thenReturn(true);
        PushProperties properties = new PushProperties();
        properties.setReceiptSigningSecret("test-receipt-secret");
        LineSubscriptionPushPlanner linePlanner = mock(LineSubscriptionPushPlanner.class);
        RegionalLineSubscriptionPushPlanner regionalPlanner = mock(RegionalLineSubscriptionPushPlanner.class);
        TtcDashboardReadModel freshAlerts = mock(TtcDashboardReadModel.class);
        when(freshAlerts.dashboardLive()).thenReturn(true);
        when(linePlanner.readAlerts()).thenReturn(freshAlerts);
        when(regionalPlanner.readFreshAlerts()).thenReturn(Optional.of(List.of()));
        service = new PushNotificationDispatchService(
            context.getBean(SavedCommuteRepository.class),
            new PushCandidateResolver(planner, linePlanner, regionalPlanner),
            context.getBean(PushNotificationEventRepository.class),
            context.getBean(PushSubscriptionRepository.class),
            context.getBean(PushNotificationDeliveryRepository.class),
            context.getBean(PushNotificationClientEventRepository.class),
            (subscription, topic, payload) -> {
                sentTopics.add(topic);
                return PushDeliveryResult.accepted(201);
            },
            context.getBean(PushNotificationPreferenceService.class),
            context.getBean(PushLineEventObservationService.class),
            context.getBean(PushSavedCommuteEventObservationService.class),
            formatter, new PushReceiptTokenService(properties), ttcFresh, regionalFresh,
            context.getBean(AlertHistoryRepository.class), properties, clock,
            context.getBean(PushSubscriptionLifecycleService.class));
        // Preferences are created on first read; alerts count as new only when they start after that.
        context.getBean(PushNotificationPreferenceService.class).preferenceEntityForAccountId(account.getId());
        jdbc.update("update push_notification_preferences set created_at = ?, updated_at = ? where account_id = ?",
            java.sql.Timestamp.from(START.minus(Duration.ofDays(1))), java.sql.Timestamp.from(START.minus(Duration.ofDays(1))),
            account.getId());
    }

    @AfterEach
    void deleteTheAccount() {
        jdbc.update("delete from accounts where id = ?", account.getId());
    }

    @Test
    void aSevenSegmentClosureIsSentOnceAndDoesNotStopTheAccountsOtherPushes() {
        commute("bloor-yonge", "vaughan-metropolitan-centre", 0);
        commute("finch", "union", 1);
        List<String> closed = ttcSegments("bloor-yonge", "vaughan-metropolitan-centre");
        closed = closed.subList(closed.size() - 7, closed.size());
        impactsByOrigin.put("bloor-yonge", List.of(closure(closed)));
        impactsByOrigin.put("finch", List.of(delay("ttc-delay-1", ttcSegments("finch", "union").subList(0, 1))));

        var first = service.evaluateAccount(account.getId());

        assertThat(first.candidatesFailed()).isZero();
        assertThat(events()).containsExactlyInAnyOrder("planned-closure ACTIVE", "delay ACTIVE");
        assertThat(sentTopics).hasSize(2).doesNotHaveDuplicates();

        now = now.plusSeconds(60);
        service.evaluateAccount(account.getId());
        assertThat(events()).hasSize(2);
        assertThat(sentTopics).hasSize(2);
        assertKeysFit();
    }

    @Test
    void theLongestCommuteOnEachNetworkIsSentOnce() {
        List<String> ttcEnds = List.of("vaughan-metropolitan-centre", "finch", "kipling", "kennedy", "don-mills",
            "finch-west", "humber-college", "mount-dennis");
        List<String> goEnds = List.of("niagara-falls", "stratford", "allandale-waterfront", "durham-college-oshawa",
            "milton", "lincolnville", "old-elm", "bloomington", "richmond-hill", "pearson-airport", "union");
        String[] ttc = longest(ttcEnds, false);
        String[] go = longest(goEnds, true);
        commute(ttc[0], ttc[1], 0);
        SavedCommuteEntity regional = commuteOn("regional", go[0], go[1], 1);
        SavedCommuteEntity cross = SavedCommuteEntity.create(
            id("commute"), account, "Cross", "cross", "niagara-falls", "vaughan-metropolitan-centre", false, START.minusSeconds(7200));
        cross.updateNetworks("regional", "ttc", START.minusSeconds(7200));
        cross.updateTransferPoint("union", false, START.minusSeconds(7200));
        context.getBean(SavedCommuteRepository.class).save(cross);
        // Every path is closed from end to end, on both parts of the cross-network commute.
        impactsByOrigin.put("*", List.of());

        var first = service.evaluateAccount(account.getId());

        assertThat(first.candidatesFailed()).isZero();
        assertThat(jdbc.queryForList(
            "select commute_id from push_notification_events where account_id = ?", String.class, account.getId()))
            .hasSize(4).contains(regional.getId(), cross.getId());
        assertThat(shortenedKeys()).isEqualTo(4);
        assertThat(sentTopics).hasSize(4).doesNotHaveDuplicates();

        now = now.plusSeconds(60);
        service.evaluateAccount(account.getId());
        assertThat(sentTopics).hasSize(4);
        assertKeysFit();
    }

    @Test
    void aShortenedKeyStillClearsReopensAndClearsAgain() {
        assertLifecycle(delay("ttc-delay-long", ttcSegments("bloor-yonge", "vaughan-metropolitan-centre")), true);
    }

    @Test
    void aKeyOfExactlyTheLimitIsStoredUnchangedAndStillClearsAndReopens() {
        SavedCommuteEntity commute = commute("bloor-yonge", "vaughan-metropolitan-centre", 0);
        List<String> segments = ttcSegments("bloor-yonge", "vaughan-metropolitan-centre").subList(0, 5);
        impactsByOrigin.put("bloor-yonge", List.of(delay("d", segments)));
        String shortKey = planner.candidatesFor(commute).getFirst().dedupeKey();
        context.getBean(SavedCommuteRepository.class).delete(commute);

        assertLifecycle(delay("d" + "x".repeat(LIMIT - shortKey.length()), segments), false);
        assertThat(jdbc.queryForObject(
            "select min(length(dedupe_key)) from push_notification_events where account_id = ? and dedupe_key like '%xxx|segments:%|update:%' and dedupe_key not like '%sha256%'",
            Integer.class, account.getId())).isEqualTo(LIMIT);
    }

    @Test
    void aPushThatCannotBeStoredIsReportedAndTheRestAreStillSent() {
        commute("bloor-yonge", "vaughan-metropolitan-centre", 0);
        commute("finch", "union", 1);
        CommuteResponses.MatchedImpactResponse unstorable = closure(List.of("segment"), "line-id-longer-than-its-column-of-32");
        impactsByOrigin.put("bloor-yonge", List.of(unstorable));
        impactsByOrigin.put("finch", List.of(delay("ttc-delay-1", List.of("segment"))));

        var result = service.evaluateSavedCommuteNotifications();

        assertThat(events()).containsExactly("delay ACTIVE");
        assertThat(sentTopics).hasSize(1);
        assertThat(result.accountsFailed()).isEqualTo(1);
        assertThat(result.lastError()).contains("planned-closure");
    }

    @Test
    void theLongestStoredAlertIdStillFitsTheTagUrlAndIncidentKey() {
        commuteOn("regional", "niagara-falls", "union", 0);
        impactsByOrigin.put("niagara-falls", List.of(match("r".repeat(255), "delay", "current",
            context.getBean(RegionalCommutePathService.class).path("niagara-falls", "union").segmentIds(),
            "regional-lw", START.atOffset(ZoneOffset.UTC))));

        assertThat(service.evaluateAccount(account.getId()).candidatesFailed()).isZero();

        // The device reports the notification key back as a tag ending "|cleared" or "|active", also at most 512.
        assertThat(jdbc.queryForObject("""
            select max(greatest(length(notification_key) + 8, length(source_incident_key), length(url)))
            from push_notification_events where account_id = ?
            """, Integer.class, account.getId())).isBetween(255, LIMIT);
        assertThat(shortenedKeys()).isEqualTo(1);
    }

    private void assertLifecycle(CommuteResponses.MatchedImpactResponse incident, boolean shortened) {
        commute("bloor-yonge", "vaughan-metropolitan-centre", 0);
        List<String> expected = new ArrayList<>();
        for (int occurrence = 0; occurrence < 2; occurrence++) {
            impactsByOrigin.put("bloor-yonge", List.of(incident));
            now = now.plusSeconds(60);
            assertThat(service.evaluateAccount(account.getId()).candidatesFailed()).isZero();
            expected.add("delay ACTIVE");
            assertThat(events()).containsExactlyElementsOf(expected);

            impactsByOrigin.put("bloor-yonge", List.of());
            now = now.plusSeconds(60);
            service.evaluateAccount(account.getId());
            expected.add("service-restored CLEARED");
            assertThat(events()).containsExactlyElementsOf(expected);

            now = now.plusSeconds(60);
            service.evaluateAccount(account.getId());
            assertThat(events()).containsExactlyElementsOf(expected);
        }
        assertThat(sentTopics).hasSize(4);
        if (shortened) assertThat(shortenedKeys()).isEqualTo(4);
        assertKeysFit();
    }

    private String[] longest(List<String> stations, boolean regional) {
        return stations.stream().flatMap(from -> stations.stream().map(to -> new String[] {from, to}))
            .filter(pair -> !pair[0].equals(pair[1]))
            .max(Comparator.comparingInt(pair -> {
                CommuteResponses.PathResponse path = regional
                    ? context.getBean(RegionalCommutePathService.class).path(pair[0], pair[1])
                    : context.getBean(CommutePathService.class).path(pair[0], pair[1]);
                return path.available() ? String.join(",", path.segmentIds()).length() : 0;
            })).orElseThrow();
    }

    private CommuteResponses.ImpactResponse impactOn(CommuteResponses.PathResponse path) {
        List<CommuteResponses.MatchedImpactResponse> matches = impactsByOrigin.containsKey("*")
            ? List.of(closure(path.segmentIds(), path.lineIds().getFirst()))
            : impactsByOrigin.getOrDefault(path.stationIds().getFirst(), List.of());
        return new CommuteResponses.ImpactResponse("affected", "minor", "Affected", "Affected.", matches);
    }

    private List<String> ttcSegments(String from, String to) {
        return context.getBean(CommutePathService.class).path(from, to).segmentIds();
    }

    private SavedCommuteEntity commute(String from, String to, int order) {
        return commuteOn("ttc", from, to, order);
    }

    private SavedCommuteEntity commuteOn(String network, String from, String to, int order) {
        return context.getBean(SavedCommuteRepository.class).save(SavedCommuteEntity.create(
            id("commute"), account, "Commute " + order, network, from, to, false,
            START.minus(Duration.ofDays(1)).plusSeconds(order)));
    }

    private static CommuteResponses.MatchedImpactResponse closure(List<String> segments) {
        return closure(segments, "line-1");
    }

    private static CommuteResponses.MatchedImpactResponse closure(List<String> segments, String lineId) {
        OffsetDateTime starts = START.plus(Duration.ofDays(5)).atOffset(ZoneOffset.UTC);
        return match("closure-1", "planned-closure", "planned", segments, lineId, starts);
    }

    private static CommuteResponses.MatchedImpactResponse delay(String id, List<String> segments) {
        return match(id, "delay", "current", segments, "line-1", START.atOffset(ZoneOffset.UTC));
    }

    private static CommuteResponses.MatchedImpactResponse match(
        String id, String kind, String status, List<String> segments, String lineId, OffsetDateTime startsAt
    ) {
        OffsetDateTime updatedAt = START.minusSeconds(60).atOffset(ZoneOffset.UTC);
        return new CommuteResponses.MatchedImpactResponse(
            id, kind, status, "minor", "Alert", lineId, "1", "Somewhere", null, "Alert.", "Source",
            segments, List.of(), startsAt, updatedAt, null, "active-now", startsAt);
    }

    private List<String> events() {
        return jdbc.queryForList(
            "select event_type || ' ' || notification_state from push_notification_events where account_id = ? order by created_at",
            String.class, account.getId());
    }

    private int shortenedKeys() {
        return jdbc.queryForObject(
            "select count(*) from push_notification_events where account_id = ? and dedupe_key like '%|sha256:%'",
            Integer.class, account.getId());
    }

    private void assertKeysFit() {
        assertThat(jdbc.queryForObject("select max(length(dedupe_key)) from push_notification_events", Integer.class))
            .isLessThanOrEqualTo(LIMIT);
    }

    /** The shape and length of a production id: a prefix and 32 hex digits. */
    private static String id(String prefix) {
        return prefix + "_" + UUID.randomUUID().toString().replace("-", "");
    }

    private static void execute(String sql) throws SQLException {
        try (var connection = DriverManager.getConnection(url, username, password);
             var statement = connection.createStatement()) {
            statement.execute(sql);
        }
    }

    private static String setting(String property, String environment, String fallback) {
        return System.getProperty(property, System.getenv().getOrDefault(environment, fallback));
    }
}
