package com.calebhabesh.linewatch.noticehistory;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mockingDetails;
import static org.mockito.Mockito.spy;

import com.calebhabesh.linewatch.ingestion.JdbcIngestionSavepoints;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.IntStream;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

/** Plan 18 N2 recorder rules, against the local PostGIS test database (skips when unreachable). */
class NoticeHistoryRecorderIntegrationTest {
    private static final OffsetDateTime T0 = OffsetDateTime.parse("2026-11-30T15:00:00Z");
    private static final String LIVE = "ttc-live-alerts";
    private static final String GTFS_RT = "ttc-gtfs-rt";
    private static final Set<String> ALL_COMPLETE = Set.of(LIVE, GTFS_RT);

    private DataSource dataSource;
    private NamedParameterJdbcTemplate jdbc;
    private NoticeHistoryRecorder recorder;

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
        recorder = new NoticeHistoryRecorder(
            new NoticeHistoryStore(jdbc, JsonMapper.builder().findAndAddModules().build()),
            new JdbcIngestionSavepoints(dataSource)
        );
    }

    @Test
    void opensUpdatesAndClearsAfterTwoCompleteMissesDatedToTheFirst() {
        inRolledBackTransaction(() -> {
            poll(0);
            poll(1, notice("ttc-surface-1", LIVE, "Detour via Lansdowne"));
            poll(2, notice("ttc-surface-1", LIVE, "Detour via Lansdowne and College"));
            poll(3);
            poll(4);

            assertThat(events()).containsExactly(
                "opened ttc-surface-1 t1 Detour via Lansdowne",
                "updated ttc-surface-1 t2 Detour via Lansdowne and College",
                "cleared ttc-surface-1 t3 Detour via Lansdowne and College"
            );
            assertThat(openCount()).isZero();
        });
    }

    @Test
    void aSingleMissFollowedByAReturnRecordsNothing() {
        inRolledBackTransaction(() -> {
            poll(0);
            poll(1, notice("ttc-surface-1", LIVE, "Detour"));
            poll(2);
            poll(3, notice("ttc-surface-1", LIVE, "Detour"));

            assertThat(events()).containsExactly("opened ttc-surface-1 t1 Detour");
            assertThat(jdbc.queryForMap("select missed_polls, first_missed_at from notice_history_open", Map.of()))
                .containsEntry("missed_polls", 0)
                .containsEntry("first_missed_at", null);

            // The count restarted: two new misses clear it, dated to the first of them.
            poll(4);
            poll(5);
            assertThat(events()).last().isEqualTo("cleared ttc-surface-1 t4 Detour");
        });
    }

    @Test
    void anIncompleteSourceNeverCountsAsAMiss() {
        inRolledBackTransaction(() -> {
            poll(0);
            poll(1, notice("ttc-surface-gtfsrt-1", GTFS_RT, "Detour"));
            for (int minute = 2; minute <= 4; minute++) {
                recorder.record("ttc", List.of(), Set.of(LIVE), at(minute));
            }
            assertThat(events()).containsExactly("opened ttc-surface-gtfsrt-1 t1 Detour");

            poll(5);
            poll(6);
            assertThat(events()).last().isEqualTo("cleared ttc-surface-gtfsrt-1 t5 Detour");
        });
    }

    @Test
    void aReusedKeyAfterAClearOpensANewOccurrence() {
        inRolledBackTransaction(() -> {
            poll(0);
            poll(1, notice("ttc-surface-1", LIVE, "Detour"));
            poll(2);
            poll(3);
            poll(4, notice("ttc-surface-1", LIVE, "Detour"));

            assertThat(events()).containsExactly(
                "opened ttc-surface-1 t1 Detour",
                "cleared ttc-surface-1 t2 Detour",
                "opened ttc-surface-1 t4 Detour"
            );
            assertThat(jdbc.queryForObject(
                "select count(distinct occurrence_id) from notice_history_events", Map.of(), Integer.class))
                .isEqualTo(2);
        });
    }

    @Test
    void routesLeavingAnIncidentAreNotUpdatesAndItsEntryKeepsThemAll() {
        inRolledBackTransaction(() -> {
            String words = "Buses are not stopping near Wilson Station.";
            poll(0);
            poll(1, incident("ttc-surface-1", "29 Dufferin: " + words, "29"));
            poll(2, incident("ttc-surface-1", words, "29", "96", "101"));
            // TTC ends the copies one by one, the first posted among them, and one briefly returns.
            poll(3, incident("ttc-surface-2", words, "96", "101"));
            poll(4, incident("ttc-surface-3", "101 Downsview Park: " + words, "101"));
            poll(5, incident("ttc-surface-2", words, "96", "101"));
            poll(6);
            poll(7);

            assertThat(events()).containsExactly(
                "opened ttc-surface-1 t1 29 Dufferin: " + words,
                "updated ttc-surface-1 t2 " + words,
                "cleared ttc-surface-2 t6 " + words
            );
            assertThat(jdbc.queryForObject("select route_ids::text from notice_history_events where state = 'cleared'",
                Map.of(), String.class)).isEqualTo("[\"29\", \"96\", \"101\"]");
        });
    }

    @Test
    void changedWordsAreStillAnUpdateWhenARouteLeavesToo() {
        inRolledBackTransaction(() -> {
            poll(0);
            poll(1, incident("ttc-surface-1", "Detour via Keele St.", "29", "96"));
            poll(2, incident("ttc-surface-1", "Detour via Jane St.", "29"));

            assertThat(events()).last().isEqualTo("updated ttc-surface-1 t2 Detour via Jane St.");
        });
    }

    /** Open entries from before planned changes had IDs of their own carry on under the new ones. */
    @Test
    void aPlannedChangeContinuesUnderItsNewIdByItsPage() {
        inRolledBackTransaction(() -> {
            String rosedale = "https://www.ttc.ca/service-advisories/Service-Changes/82-Temporary-route-change";
            String kipling = "https://www.ttc.ca/service-advisories/Service-Changes/44-Temporary-route-change";
            poll(0);
            poll(1, linked("ttc-surface-gtfsrt-105", "Kipling", kipling), linked("ttc-surface-gtfsrt-107", "Rosedale", rosedale));
            poll(2, linked("ttc-surface-gtfsrt-advisory-b", "Rosedale", rosedale), linked("ttc-surface-gtfsrt-advisory-a", "Kipling", kipling));
            poll(3, linked("ttc-surface-gtfsrt-advisory-b", "Rosedale", rosedale), linked("ttc-surface-gtfsrt-advisory-a", "Kipling", kipling));
            assertThat(events()).hasSize(2).allMatch(event -> event.startsWith("opened "));

            // Any other shared link is not an identity: one map image can serve two detours.
            String image = "https://files.ttc.ca/public-images/king.gif";
            poll(4, linked("ttc-surface-1", "King", image));
            poll(5, linked("ttc-surface-2", "King", image));
            assertThat(events()).filteredOn(event -> event.startsWith("opened ttc-surface-")).hasSize(4);
        });
    }

    @Test
    void reportsTextThePanelListsMoreThanOnce() {
        inRolledBackTransaction(() -> {
            String words = "Buses are not stopping near Wilson Station.";
            assertThat(recorder.repeatedNotices("ttc")).isEmpty();
            recorder.recordWithinRun("ttc", () -> List.of(
                incident("ttc-surface-1", "29 Dufferin: " + words, "29"),
                incident("ttc-surface-2", "96 Wilson: " + words, "96"),
                incident("ttc-surface-3", "Detour via Keele St.", "29")), Set.of(LIVE, GTFS_RT), at(1));
            assertThat(recorder.repeatedNotices("ttc")).containsExactly(new RepeatedNotice(
                List.of("ttc-surface-1", "ttc-surface-2"), List.of("29", "96"), "29 Dufferin: " + words));
            assertThat(recorder.repeatedNotices("regional")).isEmpty();

            recorder.recordWithinRun("ttc", () -> List.of(incident("ttc-surface-1", words, "29", "96")), Set.of(LIVE), at(2));
            assertThat(recorder.repeatedNotices("ttc")).isEmpty();
        });
    }

    private static NoticeHistorySnapshot incident(String key, String title, String... routes) {
        return new NoticeHistorySnapshot(key, Set.of("ttc-surface-1", "ttc-surface-2", "ttc-surface-3"), LIVE, key, "surface",
            "Bus", "bypass", "live", title, "", "Wilson Station", "NO_SERVICE", "Security incident", "Both ways",
            List.of(routes), List.of(), T0, null, T0, null);
    }

    private static NoticeHistorySnapshot linked(String key, String title, String url) {
        return new NoticeHistorySnapshot(key, Set.of(key), LIVE, key, "surface", "Bus", "service-change", "planned",
            title, "", "", null, null, null, List.of("82"), List.of(), T0, null, T0, url);
    }

    @Test
    void theFirstPollMarksItsNoticesAsListedBeforeHistoryBegan() {
        inRolledBackTransaction(() -> {
            poll(1, notice("ttc-surface-1", LIVE, "Detour"), notice("ttc-surface-2", LIVE, "Bypass"));
            poll(2, notice("ttc-surface-1", LIVE, "Detour"), notice("ttc-surface-2", LIVE, "Bypass"),
                notice("ttc-surface-3", LIVE, "No service"));

            assertThat(jdbc.queryForList(
                "select notice_key from notice_history_events where before_history order by notice_key",
                Map.of(), String.class)).containsExactly("ttc-surface-1", "ttc-surface-2");
            assertThat(jdbc.queryForObject(
                "select recording_started_at from notice_history_networks where network = 'ttc'",
                Map.of(), OffsetDateTime.class)).isEqualTo(at(1));
        });
    }

    @Test
    void anUnchangedPollWritesNothing() {
        inRolledBackTransaction(() -> {
            poll(0);
            poll(1, notice("ttc-surface-1", LIVE, "Detour"));
            Map<String, Object> openBefore = jdbc.queryForMap("select * from notice_history_open", Map.of());

            // Only the provider's update time changed, which is not part of the notice.
            NoticeHistorySnapshot restamped = notice("ttc-surface-1", LIVE, "Detour");
            restamped = new NoticeHistorySnapshot(restamped.key(), restamped.memberKeys(), restamped.sourceSystem(),
                restamped.sourceId(), restamped.mode(), restamped.routeType(), restamped.category(), restamped.timing(),
                restamped.title(), restamped.description(), restamped.location(), restamped.effect(), restamped.cause(),
                restamped.direction(), restamped.routeIds(), restamped.stops(), restamped.activePeriodStart(),
                restamped.activePeriodEnd(), at(2), restamped.url());
            poll(2, restamped);

            assertThat(events()).hasSize(1);
            assertThat(jdbc.queryForMap("select * from notice_history_open", Map.of())).isEqualTo(openBefore);
        });
    }

    // TTC lists a merged Live/GTFS-RT pair under the GTFS-RT ID; when that copy goes, the Live ID.
    @Test
    void anOccurrenceContinuesWhenThePanelIdForItChanges() {
        inRolledBackTransaction(() -> {
            poll(0);
            poll(1, notice("ttc-surface-gtfsrt-1", GTFS_RT, "Detour", "ttc-surface-1"));
            poll(2, notice("ttc-surface-1", LIVE, "Detour", "ttc-surface-gtfsrt-1"));
            poll(3);
            poll(4);

            assertThat(events()).containsExactly(
                "opened ttc-surface-gtfsrt-1 t1 Detour",
                "cleared ttc-surface-1 t3 Detour"
            );
        });
    }

    // A stop-ID notice merged into its stop-name twin is no longer listed on its own.
    @Test
    void anOccurrenceMergedIntoAnotherNoticeEndsAsNoLongerListed() {
        inRolledBackTransaction(() -> {
            poll(0);
            poll(1, notice("ttc-surface-live-1063", LIVE, "1063"), notice("ttc-surface-gtfs-1063", LIVE, "Manitoba Dr"));
            poll(2, notice("ttc-surface-gtfs-1063", LIVE, "Manitoba Dr", "ttc-surface-live-1063"));
            poll(3, notice("ttc-surface-gtfs-1063", LIVE, "Manitoba Dr", "ttc-surface-live-1063"));

            assertThat(events()).containsExactly(
                "opened ttc-surface-live-1063 t1 1063",
                "opened ttc-surface-gtfs-1063 t1 Manitoba Dr",
                "cleared ttc-surface-live-1063 t2 1063"
            );
        });
    }

    @Test
    void aFailedRecordingIsUndoneAndCountedAndTheRunTransactionStaysUsable() {
        inRolledBackTransaction(() -> {
            jdbc.getJdbcTemplate().execute("insert into notice_history_networks (network, recording_started_at) "
                + "values ('regional', '2026-11-30T14:00:00Z')");
            NoticeHistorySnapshot untitled = new NoticeHistorySnapshot("ttc-surface-1", Set.of(), LIVE, "1",
                "surface", "Bus", "detour", "live", null, "", "", null, null, null, List.of(), List.of(),
                null, null, null, null);

            boolean recorded = recorder.recordWithinRun("ttc", () -> List.of(untitled), ALL_COMPLETE, at(1));

            assertThat(recorded).isFalse();
            assertThat(recorder.failureCount()).isEqualTo(1);
            // The failed poll's own writes are undone; the run's earlier writes and connection survive.
            assertThat(jdbc.queryForList("select network from notice_history_networks order by network",
                Map.of(), String.class)).containsExactly("regional");
        });
    }

    @Test
    void onePollsEventsKeepThePanelsOrderWithClearsLast() {
        inRolledBackTransaction(() -> {
            poll(0);
            poll(1, notice("ttc-surface-1", LIVE, "Detour"), notice("ttc-surface-2", LIVE, "Bypass"));
            poll(2, notice("ttc-surface-2", LIVE, "Bypass"));
            poll(3, notice("ttc-surface-3", LIVE, "No service"), notice("ttc-surface-2", LIVE, "Longer bypass"),
                notice("ttc-surface-4", LIVE, "Delays"));

            assertThat(jdbc.query("""
                select e.state, e.notice_key, e.id = e.occurrence_id as own, o.notice_key as opened_as
                from notice_history_events e join notice_history_events o on o.id = e.occurrence_id
                order by e.id
                """, Map.of(), (row, number) -> row.getString("state") + " " + row.getString("notice_key") + " "
                    + row.getBoolean("own") + " " + row.getString("opened_as"))).containsExactly(
                "opened ttc-surface-1 true ttc-surface-1",
                "opened ttc-surface-2 true ttc-surface-2",
                "opened ttc-surface-3 true ttc-surface-3",
                "updated ttc-surface-2 false ttc-surface-2",
                "opened ttc-surface-4 true ttc-surface-4",
                "cleared ttc-surface-1 false ttc-surface-1"
            );
            assertThat(openKeys()).containsExactly("ttc-surface-2", "ttc-surface-3", "ttc-surface-4");
        });
    }

    @Test
    void oneNoticeThatCannotBeRecordedUndoesItsWholePollAndTheNextPollRecordsIt() {
        inRolledBackTransaction(() -> {
            poll(0);
            poll(1, notice("ttc-surface-1", LIVE, "Detour"), notice("ttc-surface-2", LIVE, "Bypass"));
            poll(2, notice("ttc-surface-2", LIVE, "Bypass"));
            List<String> before = events();
            List<Map<String, Object>> openBefore = jdbc.queryForList(
                "select * from notice_history_open order by occurrence_id", Map.of());

            boolean recorded = recorder.recordWithinRun("ttc", () -> List.of(
                notice("ttc-surface-3", LIVE, "No service"), notice("ttc-surface-4", LIVE, null),
                notice("ttc-surface-2", LIVE, "Longer bypass")), ALL_COMPLETE, at(3));

            assertThat(recorded).isFalse();
            assertThat(events()).isEqualTo(before);
            assertThat(jdbc.queryForList("select * from notice_history_open order by occurrence_id", Map.of()))
                .isEqualTo(openBefore);

            poll(4, notice("ttc-surface-2", LIVE, "Longer bypass"));
            assertThat(events()).containsExactly(
                "opened ttc-surface-1 t1 Detour",
                "opened ttc-surface-2 t1 Bypass",
                "cleared ttc-surface-1 t2 Detour",
                "updated ttc-surface-2 t4 Longer bypass"
            );
        });
    }

    @Test
    void aPollWithManyChangesSendsNoMoreStatementsThanOneWithFew() {
        inRolledBackTransaction(() -> assertThat(databaseCallsToRecord(40)).isEqualTo(databaseCallsToRecord(1)));
    }

    /** Opens, updates, misses and clears this many notices, and counts the calls that took. */
    private int databaseCallsToRecord(int size) {
        NamedParameterJdbcTemplate counted = spy(new NamedParameterJdbcTemplate(dataSource));
        NoticeHistoryRecorder counting = new NoticeHistoryRecorder(
            new NoticeHistoryStore(counted, JsonMapper.builder().findAndAddModules().build()),
            new JdbcIngestionSavepoints(dataSource));
        int minute = 0;
        for (String title : new String[] {"Detour", "Longer detour", null, null}) {
            List<NoticeHistorySnapshot> notices = title == null ? List.of() : IntStream.range(0, size)
                .mapToObj(number -> notice("ttc-surface-" + number, LIVE, title)).toList();
            assertThat(counting.recordWithinRun("ttc", () -> notices, ALL_COMPLETE, at(minute++))).isTrue();
        }
        assertThat(openCount()).isZero();
        return mockingDetails(counted).getInvocations().size();
    }

    private List<String> openKeys() {
        return jdbc.queryForList("select notice_key from notice_history_open order by notice_key", Map.of(), String.class);
    }

    private void poll(int minute, NoticeHistorySnapshot... notices) {
        assertThat(recorder.recordWithinRun("ttc", () -> List.of(notices), ALL_COMPLETE, at(minute))).isTrue();
    }

    private static OffsetDateTime at(int minute) {
        return T0.plusMinutes(minute);
    }

    private static NoticeHistorySnapshot notice(String key, String sourceSystem, String title, String... members) {
        return new NoticeHistorySnapshot(key, Set.of(members), sourceSystem, key.replace("ttc-surface-", ""),
            "surface", "Bus", "detour", "live", title, "Allow extra travel time.", "Dufferin St", "DETOUR",
            null, null, List.of("29"), List.of(new NoticeHistorySnapshot.Stop("14363", "Dufferin St")),
            T0, null, T0, null);
    }

    private List<String> events() {
        return jdbc.query("""
            select state, notice_key, happened_at, title from notice_history_events
            where network = 'ttc' order by happened_at, id
            """, Map.of(), (resultSet, rowNumber) -> resultSet.getString("state") + " "
                + resultSet.getString("notice_key") + " t"
                + java.time.Duration.between(T0, resultSet.getObject("happened_at", OffsetDateTime.class)).toMinutes()
                + " " + resultSet.getString("title"));
    }

    private int openCount() {
        return jdbc.queryForObject("select count(*) from notice_history_open", Map.of(), Integer.class);
    }

    private void inRolledBackTransaction(Runnable work) {
        new TransactionTemplate(new DataSourceTransactionManager(dataSource)).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            jdbc.getJdbcTemplate().execute(
                "delete from notice_history_events; delete from notice_history_open; delete from notice_history_networks;");
            work.run();
        });
    }
}
