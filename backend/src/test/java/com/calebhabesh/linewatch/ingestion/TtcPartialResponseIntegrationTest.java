package com.calebhabesh.linewatch.ingestion;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.alert.AlertHistoryRepository;
import com.calebhabesh.linewatch.alert.AlertHistoryResponses.AlertHistoryEventDto;
import com.calebhabesh.linewatch.alert.AlertHistoryResponses.AlertHistoryIncidentDto;
import com.calebhabesh.linewatch.alert.AlertHistoryService;
import com.calebhabesh.linewatch.announcement.TtcAnnouncementNormalizer;
import com.calebhabesh.linewatch.announcement.TtcAnnouncementStore;
import com.calebhabesh.linewatch.noticehistory.NoticeHistoryReadRepository;
import com.calebhabesh.linewatch.noticehistory.TtcNoticeHistory;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeNormalizer;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeStore;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Stream;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * TTC Live Alerts sometimes answers without its subway alerts for up to about 90 seconds (Dec 3, 2026,
 * 3:03 and 6:15 a.m.). Each time every alert was cleared and opened again, and the TTC.ca copy of a
 * planned advisory was listed for half a minute: four Alert History cards for one advisory.
 */
class TtcPartialResponseIntegrationTest {
    private static final OffsetDateTime START = OffsetDateTime.parse("2031-12-03T06:15:00-05:00");
    private static final int POLL_SECONDS = 16;
    private static final NormalizedRouteAlert ADVISORY = planned("81224", "Planned",
        new NormalizedAlertPeriod("81228", START.plusHours(18), START.plusHours(21), 0));
    private static final NormalizedRouteAlert COPY = planned("ttc-ca-closure-4c798bc5", TtcSubwayClosureParser.SOURCE_ALERT_TYPE,
        new NormalizedAlertPeriod("4c798bc5-window-3", START.plusHours(18), START.plusHours(23), 0));
    private static final NormalizedRouteAlert NIGHT = planned("81228", "Planned",
        new NormalizedAlertPeriod("parent", START.plusHours(18), START.plusHours(21), 0, true));
    private static final NormalizedRouteAlert SLOW_ZONE = TestAlertRecords.normalizedRoute("slow-zone-1");
    private static final NormalizedRouteAlert OTHER_SLOW_ZONE = TestAlertRecords.normalizedRoute("slow-zone-2");

    private DataSource dataSource;
    private NamedParameterJdbcTemplate jdbc;
    private final Clock clock = mock(Clock.class);
    private OffsetDateTime now = START;
    private TtcAlertFeedApplicationService ingestion;
    private AlertHistoryService history;

    @BeforeEach
    void setUp() {
        String url = System.getProperty("spring.datasource.url", System.getenv().getOrDefault(
            "SPRING_DATASOURCE_URL", "jdbc:postgresql://127.0.0.1:5434/linewatch_test"));
        var address = java.net.URI.create(url.substring("jdbc:".length()));
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(address.getHost(), address.getPort()), 1000);
        } catch (Exception exception) {
            Assumptions.abort("PostgreSQL test database is unavailable");
        }
        dataSource = new DriverManagerDataSource(
            url,
            System.getProperty("spring.datasource.username", System.getenv().getOrDefault("SPRING_DATASOURCE_USERNAME", "linewatch")),
            System.getProperty("spring.datasource.password", System.getenv().getOrDefault("SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password"))
        );
        Flyway.configure().dataSource(dataSource).load().migrate();
        jdbc = new NamedParameterJdbcTemplate(dataSource);

        when(clock.instant()).thenAnswer(ignored -> now.toInstant());
        when(clock.getZone()).thenReturn(ZoneId.of("America/Toronto"));
        TtcAlertNormalizer normalizer = mock(TtcAlertNormalizer.class);
        Map<String, NormalizedRouteAlert> alerts = Stream.of(ADVISORY, COPY, NIGHT, SLOW_ZONE, OTHER_SLOW_ZONE)
            .collect(java.util.stream.Collectors.toMap(NormalizedRouteAlert::sourceId, alert -> alert));
        when(normalizer.normalizeRoute(any())).thenAnswer(call -> NormalizationResult.matched(
            alerts.get(call.<TtcFetchedRecord>getArgument(0).record().id())));
        SurfaceServiceNoticeNormalizer surface = mock(SurfaceServiceNoticeNormalizer.class);
        when(surface.normalize(any())).thenReturn(Optional.empty());
        ingestion = new TtcAlertFeedApplicationService(
            new TtcAlertStore(jdbc), normalizer, mock(RapidTransitAlertDuplicateMatcher.class), surface,
            mock(SurfaceServiceNoticeStore.class), mock(TtcAnnouncementNormalizer.class),
            mock(TtcAnnouncementStore.class), clock, IngestionSavepoints.NONE, mock(TtcNoticeHistory.class));
        NoticeHistoryReadRepository notices = mock(NoticeHistoryReadRepository.class);
        when(notices.findRecordingStartedAt(anyString())).thenReturn(Optional.empty());
        history = new AlertHistoryService(new AlertHistoryRepository(jdbc), notices, clock);
    }

    @Test
    void aResponseWithoutItsSubwayAlertsEndsNothingAndListsNoCopy() {
        inRolledBackTransaction(() -> {
            poll(ADVISORY, SLOW_ZONE, OTHER_SLOW_ZONE);
            for (int partial = 0; partial < 7; partial++) {
                poll();
                assertThat(active()).containsExactlyInAnyOrder("81224", "slow-zone-1", "slow-zone-2");
            }
            poll(ADVISORY, SLOW_ZONE, OTHER_SLOW_ZONE);

            assertThat(incidents()).hasSize(3).allSatisfy(incident -> {
                assertThat(incident.status()).isEqualTo("active");
                assertThat(incident.events()).hasSize(1);
            });
            assertThat(jdbc.queryForObject("select count(*) from alerts where missing_since is not null", Map.of(), Integer.class))
                .isZero();
        });
    }

    @Test
    void alertsThatReallyLeaveTogetherClearAfterTheWaitDatedWhenTheyLeft() {
        inRolledBackTransaction(() -> {
            pollWithoutCopy(SLOW_ZONE, OTHER_SLOW_ZONE);
            OffsetDateTime left = now;
            while (active().size() == 2) pollWithoutCopy();

            assertThat(java.time.Duration.between(left, now)).isBetween(
                TtcAlertStore.SEVERAL_MISSING_GRACE, TtcAlertStore.SEVERAL_MISSING_GRACE.plusSeconds(2 * POLL_SECONDS));
            assertThat(active()).isEmpty();
            assertThat(incidents()).hasSize(2).allSatisfy(incident -> {
                assertThat(incident.status()).isEqualTo("cleared");
                assertThat(incident.clearedAt()).isEqualTo(left);
            });
        });
    }

    @Test
    void aLoneMissingAlertStillClearsOnItsSecondMissedPollAndItsCopyTakesOver() {
        inRolledBackTransaction(() -> {
            poll(ADVISORY, SLOW_ZONE);
            poll(SLOW_ZONE);
            assertThat(active()).containsExactlyInAnyOrder("81224", "slow-zone-1");
            poll(SLOW_ZONE);
            assertThat(active()).containsExactly("slow-zone-1");
            poll(SLOW_ZONE);
            assertThat(active()).containsExactlyInAnyOrder("ttc-ca-closure-4c798bc5", "slow-zone-1");

            // One advisory throughout: no second card, and no end while TTC.ca still lists it.
            assertThat(advisory().events()).extracting(AlertHistoryEventDto::label).containsExactly("Advisory Posted");
            assertThat(advisory().status()).isEqualTo("active");
            assertThat(advisory().alertIds()).containsExactly("ttc-route-ttc-ca-closure-4c798bc5", "ttc-route-81224");
        });
    }

    @Test
    void aNightKeepsItsAdvisoryOnceTheAdvisoryDropsIt() {
        inRolledBackTransaction(() -> {
            poll(ADVISORY, SLOW_ZONE);
            now = NIGHT.periods().getFirst().startsAt();
            // TTC removes an advisory as its last night begins.
            poll(NIGHT, SLOW_ZONE);
            poll(NIGHT, SLOW_ZONE);

            AlertHistoryIncidentDto during = advisory();
            assertThat(during.status()).isEqualTo("active");
            assertThat(during.events()).extracting(AlertHistoryEventDto::label)
                .containsExactly("Closure Started", "Advisory Posted");
            assertThat(during.alsoEventTypes()).containsExactly("suspension");
            assertThat(during.alertIds().getFirst()).isEqualTo("ttc-route-81228");
            assertThat(during.closures()).singleElement().satisfies(closure -> {
                assertThat(closure.endedAt()).isNull();
                assertThat(closure.durationMinutes()).isNull();
            });

            now = NIGHT.periods().getFirst().endsAt();
            for (int after = 0; after < 3; after++) pollWithoutCopy(SLOW_ZONE);

            AlertHistoryIncidentDto ended = advisory();
            assertThat(ended.status()).isEqualTo("cleared");
            assertThat(ended.events()).extracting(AlertHistoryEventDto::label)
                .containsExactly("Closure Ended", "Closure Started", "Advisory Posted");
            assertThat(ended.durationMinutes()).isNull();
            assertThat(ended.closures()).singleElement()
                .satisfies(closure -> assertThat(closure.durationMinutes()).isEqualTo(180L));
        });
    }

    /** One poll: these feed alerts, with TTC.ca always listing its copy of the advisory. */
    private void poll(NormalizedRouteAlert... listed) {
        apply(new TtcSubwayClosureSnapshot(true, List.of(fetched(COPY))), listed);
    }

    private void pollWithoutCopy(NormalizedRouteAlert... listed) {
        apply(new TtcSubwayClosureSnapshot(true, List.of()), listed);
    }

    private void apply(TtcSubwayClosureSnapshot website, NormalizedRouteAlert... listed) {
        ingestion.apply(new TtcAlertFeed(now, Stream.of(listed).map(TtcPartialResponseIntegrationTest::fetched).toList(), List.of()), website);
        now = now.plusSeconds(POLL_SECONDS);
    }

    private List<String> active() {
        return jdbc.queryForList("select source_id from alerts where active order by source_id", Map.of(), String.class);
    }

    private List<AlertHistoryIncidentDto> incidents() {
        return history.history("ttc", "today", "rail", 5_000).incidents();
    }

    private AlertHistoryIncidentDto advisory() {
        List<AlertHistoryIncidentDto> advisories = incidents().stream()
            .filter(incident -> Boolean.TRUE.equals(incident.plannedAdvisory())).toList();
        assertThat(advisories).hasSize(1);
        return advisories.getFirst();
    }

    private static TtcFetchedRecord fetched(NormalizedRouteAlert alert) {
        return new TtcFetchedRecord(TestAlertRecords.route(alert.sourceId()), "{\"id\":\"" + alert.sourceId() + "\"}");
    }

    private static NormalizedRouteAlert planned(String sourceId, String sourceAlertType, NormalizedAlertPeriod period) {
        return new NormalizedRouteAlert(
            "ttc-route-" + sourceId, sourceId, "line-1", "planned-closure", "planned",
            "Closure " + sourceId, "Closure " + sourceId, sourceAlertType, "NO_SERVICE", null,
            AlertDirection.BIDIRECTIONAL, "MAINTENANCE", "Planned Track Work", null, AlertImpactKind.PLANNED_CLOSURE,
            null, null, null, null, null, "bloor-yonge", "osgoode", period.startsAt(), period.endsAt(), START,
            null, null, null, "{\"id\":\"" + sourceId + "\"}", List.of("bloor-yonge", "osgoode"), List.of(period),
            "fingerprint-" + sourceId
        );
    }

    private void inRolledBackTransaction(Runnable work) {
        new TransactionTemplate(new DataSourceTransactionManager(dataSource)).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            jdbc.getJdbcTemplate().execute("delete from snapshots; update alerts set active = false, missing_since = null");
            work.run();
        });
    }
}
