package com.calebhabesh.linewatch.alert;

import static org.assertj.core.api.Assertions.assertThat;

import com.calebhabesh.linewatch.noticehistory.NoticeHistoryReadRepository;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.function.Consumer;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Plan 18 N4 Alert History reads against the local PostGIS test database (skips when unreachable):
 * the rail contract against the last release's output, GO/UP advisories, and notice modes.
 */
class AlertHistoryIntegrationTest {
    static final Instant NOW = Instant.parse("2031-06-20T16:30:00Z");
    private static final JsonMapper JSON = JsonMapper.builder().findAndAddModules().build();
    /** Fields N4 added; everything else in a rail response must read as the last release wrote it. */
    private static final List<String> ADDED_RESPONSE_FIELDS = List.of("mode", "noticeHistoryStartedAt");
    private static final List<String> ADDED_INCIDENT_FIELDS = List.of(
        "mode", "kind", "routeIds", "stops", "routeType", "category", "timing", "url", "beforeHistory",
        "plannedAdvisory", "alsoEventTypes", "closures", "alertIds", "plannedSchedule");

    private static final String TTC_CA = "TTC.ca Subway Service Advisories";

    private DataSource dataSource;
    private NamedParameterJdbcTemplate jdbc;
    private AlertHistoryService service;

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
        service = new AlertHistoryService(
            new AlertHistoryRepository(jdbc),
            new NoticeHistoryReadRepository(jdbc, JSON),
            Clock.fixed(NOW, ZoneOffset.UTC)
        );
    }

    @Test
    void aRailResponseReadsAsTheLastReleaseWroteItOnAnUnchangedDataset() {
        // The fixtures are 1.5.0's (HEAD 24beaa5c) responses to this dataset. A request without a
        // mode gets no notice, not even the GO/UP train notice that the rail mode lists.
        inRolledBackTransaction(database -> {
            database.seedRailContract();
            for (String network : List.of("ttc", "regional")) {
                var response = service.history(network, "30d", null, 5_000);
                assertThat(response.mode()).isEqualTo("alerts");
                assertThat(response.noticeHistoryStartedAt()).isEqualTo(OffsetDateTime.parse("2031-06-01T12:00:00Z"));
                assertThat(response.incidents()).isNotEmpty().allSatisfy(incident -> {
                    assertThat(incident.mode()).isEqualTo("rail");
                    assertThat(incident.kind()).isEqualTo("alert");
                });
                assertThat(withoutAddedFields(JSON.readTree(JSON.writeValueAsString(response))))
                    .isEqualTo(fixture("alert-history/rail-contract-" + network + ".json"));
            }
            assertThat(service.history("regional", "30d", "rail", 5_000).incidents())
                .extracting(AlertHistoryResponses.AlertHistoryIncidentDto::kind)
                .containsExactly("alert", "notice", "alert");
        });
    }

    @Test
    void aGoUpAdvisoryOpensWhenFirstSeenAndEndsAsNoLongerListed() {
        inRolledBackTransaction(database -> {
            database.regionalAlert("regional-go-1-lw", "M0000000001", "advisory", false, "2031-06-20T14:00:00Z");
            database.regionalSnapshot(970_001, "regional-go-1-lw", "advisory", "Train trip modified", false, "2031-06-20T13:00:00Z");
            database.regionalAlert("regional-go-2-lw", "M0000000002", "advisory", true, "2031-06-20T16:28:00Z");
            database.regionalSnapshot(970_002, "regional-go-2-lw", "advisory", "Dec. 11-12: Service adjustments", false, "2031-06-20T12:00:00Z");
            // A planned closure read once as an advisory stays one occurrence, and its end is a
            // restoration.
            database.regionalAlert("regional-go-3-ki", "M0000000003", "planned-closure", false, "2031-06-20T15:00:00Z");
            database.regionalSnapshot(970_003, "regional-go-3-ki", "planned-closure", "Weekend closure", true, "2031-06-20T08:00:00Z");
            database.regionalSnapshot(970_004, "regional-go-3-ki", "advisory", "Weekend closure", false, "2031-06-20T09:00:00Z");
            database.regionalSnapshot(970_005, "regional-go-3-ki", "planned-closure", "Weekend closure", true, "2031-06-20T10:00:00Z");
            database.regionalSnapshot(970_006, "regional-go-3-ki", "planned-closure", "Weekend closure", false, "2031-06-20T15:00:00Z");

            var incidents = service.history("regional", "today", "rail", 5_000).incidents();

            assertThat(incidents).extracting(AlertHistoryResponses.AlertHistoryIncidentDto::alertId)
                .containsExactly("regional-go-3-ki", "regional-go-1-lw", "regional-go-2-lw");
            var ended = incidents.get(1);
            assertThat(ended.incidentId()).isEqualTo("regional-go-1-lw:occurrence:970001");
            assertThat(ended.status()).isEqualTo("cleared");
            assertThat(ended.firstSeenAt()).isEqualTo(OffsetDateTime.parse("2031-06-20T13:00:00Z"));
            assertThat(ended.clearedAt()).isEqualTo(OffsetDateTime.parse("2031-06-20T14:00:00Z"));
            assertThat(ended.durationMinutes()).isEqualTo(60L);
            assertThat(ended.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::label)
                .containsExactly("No Longer Listed", "Alert opened");
            assertThat(ended.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::id)
                .containsExactly(-970_001L, 970_001L);

            var listed = incidents.get(2);
            assertThat(listed.status()).isEqualTo("active");
            assertThat(listed.latestState()).isEqualTo("opened");
            assertThat(listed.firstSeenAt()).isEqualTo(OffsetDateTime.parse("2031-06-20T12:00:00Z"));

            var closure = incidents.get(0);
            assertThat(closure.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::state)
                .containsExactly("cleared", "updated", "updated", "opened");
            assertThat(closure.events().getFirst().label()).isEqualTo("Service restored");
            assertThat(closure.durationMinutes()).isEqualTo(420L);
        });
    }

    @Test
    void noticeModesFollowEachOccurrencesLatestEventAndThePeriodRule() {
        inRolledBackTransaction(database -> {
            database.startRecording("regional", "2031-06-20T10:00:00Z");
            // GO Bus, opened in the period.
            database.notice(980_001, 980_001, "regional", "regional-notice-500637", "opened", "2031-06-20T11:00:00Z",
                "metrolinx-go-gtfs-alerts", "500637", "surface", false);
            // A rail notice listed when recording began, cleared later.
            database.notice(980_002, 980_002, "regional", "regional-notice-M0000534406", "opened", "2031-06-20T10:00:00Z",
                "metrolinx-go-service-alerts", "M0000534406", "rail", true);
            database.notice(980_003, 980_002, "regional", "regional-notice-M0000534406", "cleared", "2031-06-20T12:00:00Z",
                "metrolinx-go-service-alerts", "M0000534406", "rail", false);
            // A rail notice whose routes became bus-only belongs to the surface mode now.
            database.notice(980_004, 980_004, "regional", "regional-notice-M0000534500", "opened", "2031-06-20T10:30:00Z",
                "metrolinx-go-information-alerts", "M0000534500", "rail", false);
            database.notice(980_005, 980_004, "regional", "regional-notice-M0000534500", "updated", "2031-06-20T13:00:00Z",
                "metrolinx-go-information-alerts", "M0000534500", "surface", false);
            // Opened yesterday and unchanged: outside today, as for rail alerts.
            database.notice(980_006, 980_006, "regional", "regional-notice-500001", "opened", "2031-06-19T09:00:00Z",
                "metrolinx-go-gtfs-alerts", "500001", "surface", false);

            assertThat(keys(service.history("regional", "today", "surface", 5_000)))
                .containsExactly("regional-notice-M0000534500", "regional-notice-500637");
            assertThat(keys(service.history("regional", "today", "rail", 5_000)))
                .containsExactly("regional-notice-M0000534406");
            assertThat(keys(service.history("regional", "today", "all", 5_000)))
                .containsExactly("regional-notice-M0000534500", "regional-notice-M0000534406", "regional-notice-500637");
            assertThat(keys(service.history("regional", "7d", "surface", 5_000)))
                .containsExactly("regional-notice-M0000534500", "regional-notice-500637", "regional-notice-500001");
            assertThat(keys(service.history("regional", "today", "all", 2)))
                .containsExactly("regional-notice-M0000534500", "regional-notice-M0000534406");

            var beforeHistory = service.history("regional", "today", "rail", 5_000).incidents().getFirst();
            assertThat(beforeHistory.beforeHistory()).isTrue();
            assertThat(beforeHistory.firstSeenAt()).isNull();
            assertThat(beforeHistory.durationMinutes()).isNull();
            assertThat(beforeHistory.status()).isEqualTo("cleared");
            assertThat(beforeHistory.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::label)
                .containsExactly("No Longer Listed", "Listed Before History Began");
            assertThat(beforeHistory.stops()).containsExactly(new AlertHistoryResponses.AlertHistoryStopDto("1", "Union"));
            assertThat(beforeHistory.routeIds()).containsExactly("LW");
            assertThat(service.history("ttc", "today", "all", 5_000).noticeHistoryStartedAt()).isNull();
        });
    }

    @Test
    void aGoUpNoticeFromARailAlertsMetrolinxNoticeIsFoldedWhereBothAreListed() {
        inRolledBackTransaction(database -> {
            database.regionalAlert("regional-go-534503-lw", "M0000534503", "delay", true, "2031-06-20T16:28:00Z");
            database.regionalSnapshot(970_010, "regional-go-534503-lw", "delay", "Delays", true, "2031-06-20T12:05:00Z");
            // Its GTFS-RT post, listed as a notice until the reading made it a rail alert.
            database.notice(980_010, 980_010, "regional", "regional-notice-534503", "opened", "2031-06-20T11:00:00Z",
                "metrolinx-go-gtfs-alerts", "534503", "rail", false);
            database.notice(980_011, 980_010, "regional", "regional-notice-534503", "cleared", "2031-06-20T11:58:00Z",
                "metrolinx-go-gtfs-alerts", "534503", "rail", false);

            assertThat(service.history("regional", "today", "rail", 5_000).incidents())
                .extracting(AlertHistoryResponses.AlertHistoryIncidentDto::kind)
                .containsExactly("alert");
        });
    }

    @Test
    void anAlertTheFeedLeftOutForAMomentIsOneIncidentAndARealEndStaysOne() {
        inRolledBackTransaction(database -> {
            database.ttcAlert("ttc-flap", "line-1");
            database.ttcSnapshot(960_101, "ttc-flap", "line-1", true, "delay", "union", "union", null, "2031-06-20T07:00:00Z", "Delay");
            // Recorded before ingestion waited out partial responses: gone and back, unchanged.
            database.ttcSnapshot(960_102, "ttc-flap", "line-1", false, "delay", "union", "union", null, "2031-06-20T07:10:00Z", "Delay");
            database.ttcSnapshot(960_103, "ttc-flap", "line-1", true, "delay", "union", "union", null, "2031-06-20T07:10:16Z", "Delay");
            // Back with new wording: an update.
            database.ttcSnapshot(960_104, "ttc-flap", "line-1", false, "delay", "union", "union", null, "2031-06-20T07:20:00Z", "Delay");
            database.ttcSnapshot(960_105, "ttc-flap", "line-1", true, "delay", "union", "union", null, "2031-06-20T07:21:00Z", "Longer delay");
            database.ttcSnapshot(960_106, "ttc-flap", "line-1", false, "delay", "union", "union", null, "2031-06-20T08:00:00Z", "Longer delay");
            // Back after the gap: it happened again.
            database.ttcSnapshot(960_107, "ttc-flap", "line-1", true, "delay", "union", "union", null, "2031-06-20T08:05:01Z", "Longer delay");

            var incidents = service.history("ttc", "today", "rail", 5_000).incidents();

            assertThat(incidents).hasSize(2);
            assertThat(incidents.get(0).incidentId()).isEqualTo("ttc-flap:occurrence:960107");
            assertThat(incidents.get(0).status()).isEqualTo("active");
            assertThat(incidents.get(1).incidentId()).isEqualTo("ttc-flap:occurrence:960101");
            assertThat(incidents.get(1).status()).isEqualTo("cleared");
            assertThat(incidents.get(1).durationMinutes()).isEqualTo(60L);
            assertThat(incidents.get(1).events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::state)
                .containsExactly("cleared", "updated", "opened");
        });
    }

    @Test
    void aPlannedAdvisoryIsOneRecordWithItsNightsWhateverThePeriod() {
        inRolledBackTransaction(database -> {
            String title = "There will be no subway service, nightly";
            database.planned("ttc-route-80000", "Planned", null, "80002", "2031-06-21T03:59:00Z", "2031-06-21T07:30:00Z", false);
            database.planned("ttc-route-80001", "Planned", "ttc-route-80000", "parent", "2031-06-20T03:59:00Z", "2031-06-20T07:30:00Z", true);
            database.planned("ttc-route-ttc-ca-1", TTC_CA, null, "window-0", "2031-06-20T03:59:00Z", "2031-06-20T10:00:00Z", false);
            // Next week's advisory on the same stretch, only on TTC.ca so far.
            database.planned("ttc-route-ttc-ca-2", TTC_CA, null, "window-0", "2031-06-27T03:59:00Z", "2031-06-27T10:00:00Z", false);

            database.plannedSnapshot(961_001, "ttc-route-ttc-ca-1", TTC_CA, true, "2031-06-12T14:00:00Z", "On TTC.ca");
            database.plannedSnapshot(961_002, "ttc-route-80000", "Planned", true, "2031-06-16T08:00:00Z", title);
            database.plannedSnapshot(961_003, "ttc-route-ttc-ca-1", TTC_CA, false, "2031-06-16T08:00:00Z", "On TTC.ca");
            database.plannedSnapshot(961_004, "ttc-route-80001", "Planned", true, "2031-06-20T03:59:20Z", "There is no subway service");
            // TTC.ca stands in while the feed leaves the advisory out.
            database.plannedSnapshot(961_005, "ttc-route-ttc-ca-1", TTC_CA, true, "2031-06-20T07:03:50Z", "On TTC.ca");
            database.plannedSnapshot(961_006, "ttc-route-80000", "Planned", false, "2031-06-20T07:04:05Z", title);
            database.plannedSnapshot(961_007, "ttc-route-80001", "Planned", false, "2031-06-20T07:04:05Z", "There is no subway service");
            database.plannedSnapshot(961_008, "ttc-route-80000", "Planned", true, "2031-06-20T07:04:21Z", title);
            database.plannedSnapshot(961_009, "ttc-route-80001", "Planned", true, "2031-06-20T07:04:21Z", "There is no subway service");
            database.plannedSnapshot(961_010, "ttc-route-ttc-ca-1", TTC_CA, false, "2031-06-20T07:04:21Z", "On TTC.ca");
            database.plannedSnapshot(961_011, "ttc-route-80001", "Planned", false, "2031-06-20T07:11:20Z", "There is no subway service");
            // TTC drops the night that passed from the advisory: no word of it changes.
            database.plannedSnapshot(961_013, "ttc-route-80000", "Planned", true, "2031-06-20T07:23:48Z", title);
            database.plannedSnapshot(961_012, "ttc-route-ttc-ca-2", TTC_CA, true, "2031-06-18T14:00:00Z", "Next week on TTC.ca");

            var today = service.history("ttc", "today", "rail", 5_000).incidents();
            assertThat(today).singleElement().satisfies(advisory -> {
                assertThat(advisory.alertId()).isEqualTo("ttc-route-80000");
                assertThat(advisory.plannedAdvisory()).isTrue();
                assertThat(advisory.title()).isEqualTo(title);
                assertThat(advisory.status()).isEqualTo("active");
                assertThat(advisory.durationMinutes()).isNull();
                assertThat(advisory.eventType()).isEqualTo("planned-closure");
                assertThat(advisory.alsoEventTypes()).containsExactly("suspension");
                assertThat(advisory.firstSeenAt()).isEqualTo(OffsetDateTime.parse("2031-06-12T14:00:00Z"));
                assertThat(advisory.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::label)
                    .containsExactly("Closure Ended", "Closure Started", "Advisory Updated", "Advisory Posted");
                assertThat(advisory.alertIds())
                    .containsExactly("ttc-route-80000", "ttc-route-80001", "ttc-route-ttc-ca-1");
                assertThat(advisory.closures()).singleElement().satisfies(night -> {
                    assertThat(night.alertId()).isEqualTo("ttc-route-80001");
                    assertThat(night.durationMinutes()).isEqualTo(192L);
                });
                assertThat(advisory.plannedSchedule()).isNotNull().satisfies(schedule -> {
                    assertThat(schedule.windowPrecision()).isEqualTo("exact");
                    assertThat(schedule.nightly()).isTrue();
                    assertThat(schedule.serviceEffect()).isEqualTo("suspension");
                    assertThat(schedule.windows()).hasSize(2);
                    assertThat(schedule.windows().getFirst().startsAt()).isEqualTo(OffsetDateTime.parse("2031-06-20T03:59:00Z"));
                    assertThat(schedule.windows().get(1).startsAt()).isEqualTo(OffsetDateTime.parse("2031-06-21T03:59:00Z"));
                });
            });

            var week = service.history("ttc", "7d", "rail", 5_000).incidents();
            assertThat(week).hasSize(2);
            assertThat(week.get(0)).isEqualTo(today.getFirst());
            assertThat(week.get(1).alertId()).isEqualTo("ttc-route-ttc-ca-2");
            assertThat(week.get(1).plannedAdvisory()).isTrue();
            assertThat(week.get(1).closures()).isEmpty();
            assertThat(week.get(1).alsoEventTypes()).isEmpty();
        });
    }

    @Test
    void supersededTtcCaCopyDoesNotExtendLiveAlertsNightlySchedule() {
        inRolledBackTransaction(database -> {
            // June 16-19, 2031 is Mon-Thu in Toronto; the earlier TTC.ca copy listed Mon-Fri (through Jun 20).
            String liveTitle = "There will be no subway service between Bloor-Yonge and Osgoode stations, "
                + "starting 11:59 p.m., nightly Monday, June 16 to Thursday, June 19, due to planned track work.";
            database.planned("ttc-route-80100", "Planned", null, "80103", "2031-06-19T03:59:00Z", "2031-06-19T07:30:00Z", false);
            database.plannedPeriod("ttc-route-80100", "80104", "2031-06-20T03:59:00Z", "2031-06-20T07:30:00Z", 1, false);
            database.planned("ttc-route-80101", "Planned", "ttc-route-80100", "parent", "2031-06-17T03:59:00Z", "2031-06-17T07:30:00Z", true);
            database.planned("ttc-route-ttc-ca-5", TTC_CA, null, "w-0", "2031-06-17T03:59:00Z", "2031-06-17T10:00:00Z", false);
            database.plannedPeriod("ttc-route-ttc-ca-5", "w-1", "2031-06-18T03:59:00Z", "2031-06-18T10:00:00Z", 1, false);
            database.plannedPeriod("ttc-route-ttc-ca-5", "w-2", "2031-06-19T03:59:00Z", "2031-06-19T10:00:00Z", 2, false);
            database.plannedPeriod("ttc-route-ttc-ca-5", "w-3", "2031-06-20T03:59:00Z", "2031-06-20T10:00:00Z", 3, false);
            // Extra Friday night from the outdated TTC.ca copy must not be imported onto the Mon-Thu Live Alerts series.
            database.plannedPeriod("ttc-route-ttc-ca-5", "w-4", "2031-06-21T03:59:00Z", "2031-06-21T10:00:00Z", 4, false);

            database.plannedSnapshot(961_501, "ttc-route-ttc-ca-5", TTC_CA, true, "2031-06-13T14:00:00Z", "On TTC.ca Mon-Fri");
            database.plannedSnapshot(961_502, "ttc-route-80100", "Planned", true, "2031-06-15T14:00:00Z", liveTitle);
            database.plannedSnapshot(961_503, "ttc-route-ttc-ca-5", TTC_CA, false, "2031-06-15T14:00:00Z", "On TTC.ca Mon-Fri");
            database.plannedSnapshot(961_504, "ttc-route-80101", "Planned", true, "2031-06-17T03:59:20Z", "There is no subway service");
            database.plannedSnapshot(961_505, "ttc-route-80101", "Planned", false, "2031-06-17T06:46:00Z", "There is no subway service");
            database.plannedSnapshot(961_506, "ttc-route-80100", "Planned", false, "2031-06-20T07:35:00Z", liveTitle);

            var incidents = service.history("ttc", "7d", "rail", 5_000).incidents();
            assertThat(incidents).singleElement().satisfies(advisory -> {
                assertThat(advisory.plannedSchedule()).isNotNull().satisfies(schedule -> {
                    assertThat(schedule.nightly()).isTrue();
                    assertThat(schedule.windows()).hasSize(4);
                    assertThat(schedule.windows())
                        .extracting(AlertDashboardService.PlannedClosureDto.ScheduledWindow::startsAt)
                        .containsExactly(
                            OffsetDateTime.parse("2031-06-17T03:59:00Z"),
                            OffsetDateTime.parse("2031-06-18T03:59:00Z"),
                            OffsetDateTime.parse("2031-06-19T03:59:00Z"),
                            OffsetDateTime.parse("2031-06-20T03:59:00Z")
                        );
                });
            });
        });
    }

    @Test
    void aNightWithoutAnAdvisoryIsAClosureAndUnplannedLimitedServiceStaysAnAlert() {
        inRolledBackTransaction(database -> {
            database.planned("ttc-route-80010", "Planned", null, "parent", "2031-06-20T03:59:00Z", "2031-06-20T07:30:00Z", true);
            database.plannedSnapshot(961_101, "ttc-route-80010", "Planned", true, "2031-06-20T04:00:00Z", "There is no subway service");
            database.plannedSnapshot(961_102, "ttc-route-80010", "Planned", false, "2031-06-20T07:00:00Z", "There is no subway service");
            database.ttcAlert("ttc-limited", "line-1");
            database.ttcSnapshot(961_103, "ttc-limited", "line-1", true, "limited-service", "finch", "finch", null, "2031-06-20T09:00:00Z");
            database.ttcSnapshot(961_104, "ttc-limited", "line-1", false, "limited-service", "finch", "finch", null, "2031-06-20T10:00:00Z");

            var incidents = service.history("ttc", "today", "rail", 5_000).incidents();

            assertThat(incidents).hasSize(2);
            assertThat(incidents.get(0)).satisfies(limited -> {
                assertThat(limited.plannedAdvisory()).isNull();
                assertThat(limited.eventType()).isEqualTo("limited-service");
                assertThat(limited.durationMinutes()).isEqualTo(60L);
                assertThat(limited.events().getFirst().label()).isEqualTo("Service restored");
            });
            assertThat(incidents.get(1)).satisfies(night -> {
                assertThat(night.status()).isEqualTo("cleared");
                assertThat(night.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::label)
                    .containsExactly("Closure Ended", "Closure Started");
                assertThat(night.closures()).singleElement()
                    .satisfies(closure -> assertThat(closure.durationMinutes()).isEqualTo(180L));
            });
        });
    }

    @Test
    void goUpDatedPlannedClosureCarriesServiceDayScheduleWhileSourcePeriodDoesNot() {
        inRolledBackTransaction(database -> {
            OffsetDateTime start = OffsetDateTime.parse("2031-06-20T00:00:00-04:00");
            OffsetDateTime end = OffsetDateTime.parse("2031-06-22T00:00:00-04:00");
            database.regionalPlannedAlert("regional-go-900-lw", "M0000000900", "planned-closure",
                "June 20-21: Lakeshore West weekend track work", "text-date-range", start, end, true);
            database.regionalSnapshot(970_901, "regional-go-900-lw", "planned-closure",
                "June 20-21: Lakeshore West weekend track work", true, "2031-06-20T12:00:00Z");

            // A day-of copy with only a posted source-active-period must not expose a service-day schedule.
            database.regionalPlannedAlert("regional-go-901-le", "M0000000901", "planned-closure",
                "Today, planned construction adjusts service", "source-active-period",
                OffsetDateTime.parse("2031-06-20T08:00:00-04:00"), OffsetDateTime.parse("2031-06-20T23:59:00-04:00"), true);
            database.regionalSnapshot(970_902, "regional-go-901-le", "planned-closure",
                "Today, planned construction adjusts service", true, "2031-06-20T11:00:00Z");

            // An incident is stored as a suspension: never a planned card, whatever its row says ("Construction").
            database.regionalPlannedAlert("regional-go-902-ki", "M0000000902", "suspension",
                "Kitchener - Unplanned track repairs", "source-active-period",
                OffsetDateTime.parse("2031-06-20T06:00:00-04:00"), OffsetDateTime.parse("2031-06-20T23:59:00-04:00"), true);
            database.regionalSnapshot(970_903, "regional-go-902-ki", "suspension",
                "Kitchener - Unplanned track repairs", true, "2031-06-20T10:00:00Z");

            var incidents = service.history("regional", "today", "rail", 5_000).incidents();
            assertThat(incidents).hasSize(3);
            assertThat(incidents).filteredOn(incident -> "regional-go-902-ki".equals(incident.alertId())).singleElement()
                .satisfies(incident -> {
                    assertThat(incident.eventType()).isEqualTo("suspension");
                    assertThat(incident.plannedAdvisory()).isNull();
                    assertThat(incident.plannedSchedule()).isNull();
                });
            incidents = incidents.stream().filter(incident -> !"regional-go-902-ki".equals(incident.alertId())).toList();
            assertThat(incidents.get(0)).satisfies(dated -> {
                assertThat(dated.alertId()).isEqualTo("regional-go-900-lw");
                assertThat(dated.plannedAdvisory()).isTrue();
                assertThat(dated.plannedSchedule()).isNotNull().satisfies(schedule -> {
                    assertThat(schedule.windowPrecision()).isEqualTo("service-days");
                    assertThat(schedule.nightly()).isFalse();
                    assertThat(schedule.windowDates()).isEqualTo("Fri, Jun 20 – Sat, Jun 21");
                    assertThat(schedule.windowHours()).isEqualTo("All Day");
                    assertThat(schedule.lastWindowEnd()).isEqualTo(end);
                    assertThat(schedule.windows()).singleElement().satisfies(window -> {
                        assertThat(window.startsAt()).isEqualTo(start);
                        assertThat(window.endsAt()).isEqualTo(end);
                    });
                });
            });
            assertThat(incidents.get(1)).satisfies(sourcePeriod -> {
                assertThat(sourcePeriod.alertId()).isEqualTo("regional-go-901-le");
                assertThat(sourcePeriod.plannedSchedule()).isNull();
            });
        });
    }

    @Test
    void anAlertSeenInThePeriodKeepsItsWholeStoryAndOneOnlySeenBeforeItIsLeftOut() {
        inRolledBackTransaction(database -> {
            database.ttcAlert("ttc-long", "line-1");
            database.ttcSnapshot(960_201, "ttc-long", "line-1", true, "delay", "union", "union", null, "2031-05-01T10:00:00Z");
            database.ttcSnapshot(960_202, "ttc-long", "line-1", false, "delay", "union", "union", null, "2031-05-01T11:00:00Z");
            database.ttcSnapshot(960_203, "ttc-long", "line-1", true, "delay", "union", "union", null, "2031-05-02T10:00:00Z");
            database.ttcSnapshot(960_204, "ttc-long", "line-1", false, "delay", "union", "union", null, "2031-06-20T10:00:00Z");
            database.ttcAlert("ttc-old", "line-1");
            database.ttcSnapshot(960_205, "ttc-old", "line-1", true, "delay", "union", "union", null, "2031-05-02T10:00:00Z");
            // Today starts at 04:00Z: the first instant is in the period, the one before it is not.
            database.ttcAlert("ttc-edge", "line-1");
            database.ttcSnapshot(960_206, "ttc-edge", "line-1", true, "delay", "union", "union", null, "2031-06-20T04:00:00Z");
            database.ttcAlert("ttc-before-edge", "line-1");
            database.ttcSnapshot(960_207, "ttc-before-edge", "line-1", true, "delay", "union", "union", null, "2031-06-20T03:59:59Z");

            for (String period : List.of("today", "7d", "30d")) {
                var incidents = service.history("ttc", period, "rail", 5_000).incidents();
                assertThat(incidents).extracting(AlertHistoryResponses.AlertHistoryIncidentDto::alertId)
                    .containsExactlyElementsOf("today".equals(period)
                        ? List.of("ttc-long", "ttc-edge") : List.of("ttc-long", "ttc-edge", "ttc-before-edge"));
                assertThat(incidents.getFirst().incidentId()).isEqualTo("ttc-long:occurrence:960203");
                assertThat(incidents.getFirst().firstSeenAt()).isEqualTo(OffsetDateTime.parse("2031-05-02T10:00:00Z"));
                assertThat(incidents.getFirst().events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::state)
                    .containsExactly("cleared", "opened");
            }
        });
    }

    @Test
    void aGoUpAdvisoryThatOnlyEndedInThePeriodIsListedWithItsPosting() {
        inRolledBackTransaction(database -> {
            database.regionalAlert("regional-go-10-lw", "M0000000010", "advisory", false, "2031-06-20T04:00:00Z");
            database.regionalSnapshot(970_201, "regional-go-10-lw", "advisory", "Service adjustments", false, "2031-05-01T12:00:00Z");
            // Ended just before today, still listed, and an alert (its own snapshot dates its end).
            database.regionalAlert("regional-go-11-lw", "M0000000011", "advisory", false, "2031-06-20T03:59:59Z");
            database.regionalSnapshot(970_202, "regional-go-11-lw", "advisory", "Ended yesterday", false, "2031-05-01T12:00:00Z");
            database.regionalAlert("regional-go-12-lw", "M0000000012", "advisory", true, "2031-06-20T12:00:00Z");
            database.regionalSnapshot(970_203, "regional-go-12-lw", "advisory", "Still listed", false, "2031-05-01T12:00:00Z");
            database.regionalAlert("regional-go-13-lw", "M0000000013", "delay", false, "2031-06-20T12:00:00Z");
            database.regionalSnapshot(970_204, "regional-go-13-lw", "delay", "Delay", true, "2031-05-01T12:00:00Z");
            database.regionalSnapshot(970_205, "regional-go-13-lw", "delay", "Delay", false, "2031-05-01T13:00:00Z");

            var today = service.history("regional", "today", "rail", 5_000).incidents();

            assertThat(today).singleElement().satisfies(advisory -> {
                assertThat(advisory.alertId()).isEqualTo("regional-go-10-lw");
                assertThat(advisory.firstSeenAt()).isEqualTo(OffsetDateTime.parse("2031-05-01T12:00:00Z"));
                assertThat(advisory.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::id)
                    .containsExactly(-970_201L, 970_201L);
                assertThat(advisory.events().getFirst().label()).isEqualTo("No Longer Listed");
            });
            assertThat(keys(service.history("regional", "7d", "rail", 5_000)))
                .containsExactly("regional-go-10-lw", "regional-go-11-lw");
        });
    }

    private static List<String> keys(AlertHistoryResponses.AlertHistoryResponse response) {
        return response.incidents().stream().map(AlertHistoryResponses.AlertHistoryIncidentDto::alertId).toList();
    }

    static JsonNode withoutAddedFields(JsonNode response) {
        ObjectNode copy = (ObjectNode) response.deepCopy();
        ADDED_RESPONSE_FIELDS.forEach(copy::remove);
        copy.get("incidents").forEach(incident -> ADDED_INCIDENT_FIELDS.forEach(((ObjectNode) incident)::remove));
        return copy;
    }

    private JsonNode fixture(String path) {
        try (InputStream input = getClass().getClassLoader().getResourceAsStream(path)) {
            return JSON.readTree(input);
        } catch (java.io.IOException exception) {
            throw new IllegalStateException(exception);
        }
    }

    private void inRolledBackTransaction(Consumer<Database> work) {
        new TransactionTemplate(new DataSourceTransactionManager(dataSource)).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            jdbc.getJdbcTemplate().execute("""
                delete from notice_history_events; delete from notice_history_open; delete from notice_history_networks;
                delete from snapshots; delete from regional_alert_snapshots;
                """);
            work.accept(new Database(jdbc));
        });
    }

    /** Seeds rows with fixed IDs, so responses (incident and event IDs) are reproducible. */
    record Database(NamedParameterJdbcTemplate jdbc) {
        /** TTC and GO/UP rail alerts, plus surface notices the rail mode must leave out. */
        void seedRailContract() {
            ttcAlert("ttc-contract-1", "line-2");
            ttcSnapshot(960_001, "ttc-contract-1", "line-2", true, "delay", "kipling", "kipling", "westbound", "2031-06-18T08:00:00Z");
            ttcSnapshot(960_002, "ttc-contract-1", "line-2", true, "suspension", "kipling", "st-george", "eastbound", "2031-06-18T08:20:00Z");
            ttcSnapshot(960_003, "ttc-contract-1", "line-2", false, "suspension", "kipling", "st-george", "eastbound", "2031-06-18T09:05:00Z");
            ttcSnapshot(960_004, "ttc-contract-1", "line-2", true, "delay", "kipling", "kipling", "bidirectional", "2031-06-20T15:00:00Z");
            ttcAlert("ttc-contract-2", "line-1");
            ttcSnapshot(960_005, "ttc-contract-2", "line-1", true, "reduced-speed-zone", "union", "st-george", null, "2031-06-10T10:00:00Z");
            ttcSnapshot(960_006, "ttc-contract-2", "line-1", true, "reduced-speed-zone", "union", "st-george", null, "2031-06-19T10:00:00Z");

            regionalAlert("regional-go-100-le", "M0000000100", "delay", false, "2031-06-19T13:00:00Z");
            regionalSnapshot(970_101, "regional-go-100-le", "delay", "Lakeshore East delays", true, "2031-06-19T12:00:00Z");
            regionalSnapshot(970_102, "regional-go-100-le", "delay", "Lakeshore East delays", false, "2031-06-19T13:00:00Z");
            regionalAlert("regional-up-200-up-main", "200", "suspension", true, "2031-06-20T16:28:00Z");
            regionalSnapshot(970_103, "regional-up-200-up-main", "suspension", "UP Express suspended", true, "2031-06-20T16:00:00Z");

            startRecording("ttc", "2031-06-01T12:00:00Z");
            startRecording("regional", "2031-06-01T12:00:00Z");
            notice(980_101, 980_101, "ttc", "ttc-surface-gtfsrt-1", "opened", "2031-06-20T09:00:00Z",
                "ttc-gtfs-rt", "gtfsrt-1", "surface", false);
            notice(980_102, 980_102, "regional", "regional-notice-500637", "opened", "2031-06-20T09:00:00Z",
                "metrolinx-go-gtfs-alerts", "500637", "surface", false);
            notice(980_103, 980_103, "regional", "regional-notice-M0000000300", "opened", "2031-06-20T09:00:00Z",
                "metrolinx-go-information-alerts", "M0000000300", "rail", false);
        }

        void ttcAlert(String id, String lineId) {
            jdbc.update("""
                insert into alerts (id, source_id, type, severity, title, description, impact_kind, line_id, active)
                values (:id, :id, 'active-alert', 'delay', 'Contract alert', 'Contract alert', 'delay', :lineId, false)
                """, new MapSqlParameterSource().addValue("id", id).addValue("lineId", lineId));
        }

        /** An advisory, its TTC.ca copy, or a closure night linked to {@code advisoryId}, with one window. */
        void planned(String id, String sourceType, String advisoryId, String periodId, String startsAt, String endsAt,
                     boolean current) {
            var params = new MapSqlParameterSource()
                .addValue("id", id).addValue("sourceId", id.substring("ttc-route-".length()))
                .addValue("sourceType", sourceType).addValue("advisoryId", advisoryId).addValue("periodId", periodId)
                .addValue("startsAt", OffsetDateTime.parse(startsAt)).addValue("endsAt", OffsetDateTime.parse(endsAt))
                .addValue("current", current);
            jdbc.update("""
                insert into alerts (id, source_id, type, severity, title, description, impact_kind, line_id, active,
                    source_alert_type, start_station_id, end_station_id, planned_parent_alert_id)
                values (:id, :sourceId, 'planned-closure', 'planned', :id, '', 'planned-closure', 'line-1', false,
                    :sourceType, 'bloor-yonge', 'osgoode', :advisoryId)
                """, params);
            jdbc.update("""
                insert into alert_active_periods (alert_id, source_period_id, starts_at, ends_at, sort_order,
                    source_current_continuous)
                values (:id, :periodId, :startsAt, :endsAt, 0, :current)
                """, params);
        }

        void plannedPeriod(String id, String periodId, String startsAt, String endsAt, int sortOrder, boolean current) {
            jdbc.update("""
                insert into alert_active_periods (alert_id, source_period_id, starts_at, ends_at, sort_order,
                    source_current_continuous)
                values (:id, :periodId, :startsAt, :endsAt, :sortOrder, :current)
                """, new MapSqlParameterSource()
                    .addValue("id", id).addValue("periodId", periodId)
                    .addValue("startsAt", OffsetDateTime.parse(startsAt)).addValue("endsAt", OffsetDateTime.parse(endsAt))
                    .addValue("sortOrder", sortOrder).addValue("current", current));
        }

        void plannedSnapshot(long id, String alertId, String sourceType, boolean active, String at, String title) {
            jdbc.update("""
                insert into snapshots (id, alert_id, severity, description, snapshot_time, active, source_id, line_id,
                    title, event_type, source_alert_type, impact_kind, start_station_id, end_station_id)
                values (:id, :alertId, 'planned', '', :at, :active, :alertId, 'line-1', :title, 'planned-closure',
                    :sourceType, 'planned-closure', 'bloor-yonge', 'osgoode')
                """, new MapSqlParameterSource()
                    .addValue("id", id).addValue("alertId", alertId).addValue("sourceType", sourceType)
                    .addValue("active", active).addValue("at", OffsetDateTime.parse(at)).addValue("title", title));
        }

        void ttcSnapshot(long id, String alertId, String lineId, boolean active, String eventType, String start,
                         String end, String direction, String at) {
            ttcSnapshot(id, alertId, lineId, active, eventType, start, end, direction, at, "Snapshot " + id);
        }

        void ttcSnapshot(long id, String alertId, String lineId, boolean active, String eventType, String start,
                         String end, String direction, String at, String title) {
            jdbc.update("""
                insert into snapshots (id, alert_id, severity, description, snapshot_time, active, source_updated_at,
                    source_id, line_id, title, event_type, source_alert_type, impact_kind, start_station_id,
                    end_station_id, direction, cause, cause_description)
                values (:id, :alertId, 'delay', :description, :at, :active, :at, :alertId, :lineId, :title,
                    :eventType, 'Live', :eventType, :start, :end, :direction, 'MECHANICAL_PROBLEM', 'mechanical problem')
                """, new MapSqlParameterSource()
                    .addValue("id", id).addValue("alertId", alertId).addValue("lineId", lineId)
                    .addValue("active", active).addValue("eventType", eventType).addValue("start", start)
                    .addValue("end", end).addValue("direction", direction)
                    .addValue("at", OffsetDateTime.parse(at))
                    .addValue("title", title)
                    .addValue("description", title.replace("Snapshot", "Description")));
        }

        void regionalAlert(String id, String sourceId, String impactKind, boolean active, String updatedAt) {
            String sourceSystem = id.startsWith("regional-up-") ? "metrolinx-up-gtfs-alerts" : "metrolinx-go-service-alerts";
            jdbc.update("""
                insert into regional_alerts (id, source_system, source_id, line_id, impact_kind, title, description,
                    cause, station_ids, active, created_at, updated_at)
                values (:id, :sourceSystem, :sourceId, :lineId, :impactKind, :id, 'Regional description', 'Signal issue',
                    '["union","pickering"]'::jsonb, :active, :updatedAt, :updatedAt)
                """, new MapSqlParameterSource()
                    .addValue("id", id).addValue("sourceSystem", sourceSystem).addValue("sourceId", sourceId)
                    .addValue("lineId", lineId(id)).addValue("impactKind", impactKind).addValue("active", active)
                    .addValue("updatedAt", OffsetDateTime.parse(updatedAt)));
        }

        void regionalPlannedAlert(
            String id, String sourceId, String impactKind, String title, String basis,
            OffsetDateTime start, OffsetDateTime end, boolean active
        ) {
            jdbc.update("""
                insert into regional_alerts (id, source_system, source_id, line_id, impact_kind, title, description,
                    cause, active_period_start, active_period_end, active_period_basis, station_ids, active, created_at, updated_at)
                values (:id, 'metrolinx-go-service-alerts', :sourceId, :lineId, :impactKind, :title, :title,
                    'Construction', :start, :end, :basis, '["union","oakville"]'::jsonb, :active, :start, :start)
                """, new MapSqlParameterSource()
                    .addValue("id", id).addValue("sourceId", sourceId).addValue("lineId", lineId(id))
                    .addValue("impactKind", impactKind).addValue("title", title).addValue("start", start)
                    .addValue("end", end).addValue("basis", basis).addValue("active", active));
        }

        void regionalSnapshot(long id, String alertId, String impactKind, String title, boolean active, String at) {
            jdbc.update("""
                insert into regional_alert_snapshots (id, alert_id, line_id, impact_kind, title, station_ids, active, snapshot_time)
                values (:id, :alertId, :lineId, :impactKind, :title, '["union","pickering"]'::jsonb, :active, :at)
                """, new MapSqlParameterSource()
                    .addValue("id", id).addValue("alertId", alertId).addValue("lineId", lineId(alertId))
                    .addValue("impactKind", impactKind).addValue("title", title).addValue("active", active)
                    .addValue("at", OffsetDateTime.parse(at)));
        }

        void startRecording(String network, String at) {
            jdbc.update("insert into notice_history_networks (network, recording_started_at) values (:network, :at)",
                new MapSqlParameterSource().addValue("network", network).addValue("at", OffsetDateTime.parse(at)));
        }

        void notice(long id, long occurrenceId, String network, String key, String state, String at,
                    String sourceSystem, String sourceId, String mode, boolean beforeHistory) {
            jdbc.update("""
                insert into notice_history_events (id, network, notice_key, occurrence_id, state, happened_at,
                    source_system, source_id, mode, route_type, category, timing, title, description, location,
                    route_ids, stops, fingerprint, before_history)
                values (:id, :network, :key, :occurrenceId, :state, :at, :sourceSystem, :sourceId, :mode,
                    :routeType, 'detour', null, 'Notice ' || :key, 'Body', '', cast(:routeIds as jsonb),
                    '[{"stopId":"1","stopName":"Union"}]'::jsonb, 'f', :beforeHistory)
                """, new MapSqlParameterSource()
                    .addValue("id", id).addValue("occurrenceId", occurrenceId).addValue("network", network)
                    .addValue("key", key).addValue("state", state).addValue("at", OffsetDateTime.parse(at))
                    .addValue("sourceSystem", sourceSystem).addValue("sourceId", sourceId).addValue("mode", mode)
                    .addValue("routeType", "surface".equals(mode) ? "GO Bus" : "GO / UP")
                    .addValue("routeIds", "surface".equals(mode) ? "[\"88\"]" : "[\"LW\"]")
                    .addValue("beforeHistory", beforeHistory));
        }

        private static String lineId(String alertId) {
            if (alertId.startsWith("regional-up-")) return "regional-up";
            String[] parts = alertId.split("-");
            return "regional-" + parts[parts.length - 1];
        }
    }
}
