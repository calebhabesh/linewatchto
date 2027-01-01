package com.calebhabesh.linewatch.alert;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.verify;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;

import com.calebhabesh.linewatch.noticehistory.NoticeHistoryReadRepository;
import com.calebhabesh.linewatch.noticehistory.NoticeHistoryReadRepository.NoticeHistoryRow;
import com.calebhabesh.linewatch.noticehistory.NoticeHistorySnapshot;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.Test;

class AlertHistoryServiceTest {
    private final AlertHistoryRepository repository = mock(AlertHistoryRepository.class);
    private final Clock clock = Clock.fixed(
        Instant.parse("2026-06-23T16:30:00Z"),
        ZoneId.of("UTC")
    );
    private final NoticeHistoryReadRepository notices = mock(NoticeHistoryReadRepository.class);
    private final AlertHistoryService service = new AlertHistoryService(repository, notices, clock);
    private static final OffsetDateTime TODAY = OffsetDateTime.parse("2026-06-23T00:00:00-04:00");
    private static final OffsetDateTime NOW = OffsetDateTime.parse("2026-06-23T12:30:00-04:00");

    @Test
    void theSurfaceModeListsNoticesAsNotices() {
        when(notices.findOccurrenceRows("ttc", Set.of("surface"), TODAY, NOW, 300)).thenReturn(List.of(
            notice(12, 10, "ttc-surface-gtfsrt-80209", "cleared", "2026-06-23T11:00:00-04:00", "gtfsrt-80209", false),
            notice(11, 10, "ttc-surface-80209", "updated", "2026-06-23T10:00:00-04:00", "80209", false),
            notice(10, 10, "ttc-surface-80209", "opened", "2026-06-23T09:00:00-04:00", "80209", false)
        ));
        when(notices.findRecordingStartedAt("ttc")).thenReturn(Optional.of(OffsetDateTime.parse("2026-06-01T08:00:00Z")));

        var response = service.history("ttc", "today", "surface", 300);

        verify(repository, never()).findLifecycleRows(any(), any(), anyInt());
        assertThat(response.mode()).isEqualTo("surface");
        assertThat(response.noticeHistoryStartedAt()).isEqualTo(OffsetDateTime.parse("2026-06-01T08:00:00Z"));
        assertThat(response.incidents()).singleElement().satisfies(incident -> {
            assertThat(incident.incidentId()).isEqualTo("notice:ttc:10");
            // The panel's ID for the notice now, which the View opens.
            assertThat(incident.alertId()).isEqualTo("ttc-surface-gtfsrt-80209");
            assertThat(incident.kind()).isEqualTo("notice");
            assertThat(incident.mode()).isEqualTo("surface");
            assertThat(incident.eventType()).isEqualTo("notice-detour");
            assertThat(incident.lineId()).isNull();
            assertThat(incident.routeIds()).containsExactly("505");
            assertThat(incident.stops()).containsExactly(new AlertHistoryResponses.AlertHistoryStopDto("6086", "Dundas St West at Lansdowne Ave"));
            assertThat(incident.routeType()).isEqualTo("Streetcar");
            assertThat(incident.category()).isEqualTo("detour");
            assertThat(incident.timing()).isEqualTo("live");
            assertThat(incident.url()).isEqualTo("https://www.ttc.ca/service-advisories");
            assertThat(incident.beforeHistory()).isFalse();
            assertThat(incident.source()).isEqualTo("TTC GTFS-RT");
            assertThat(incident.displayDirection()).isEqualTo("Eastbound");
            assertThat(incident.status()).isEqualTo("cleared");
            assertThat(incident.latestState()).isEqualTo("cleared");
            assertThat(incident.firstSeenAt()).isEqualTo(OffsetDateTime.parse("2026-06-23T09:00:00-04:00"));
            assertThat(incident.lastUpdatedAt()).isEqualTo(OffsetDateTime.parse("2026-06-23T10:00:00-04:00"));
            assertThat(incident.clearedAt()).isEqualTo(OffsetDateTime.parse("2026-06-23T11:00:00-04:00"));
            assertThat(incident.durationMinutes()).isEqualTo(120L);
            assertThat(incident.stationIds()).isEmpty();
            assertThat(incident.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::label)
                .containsExactly("No Longer Listed", "Notice Updated", "Notice Posted");
        });
    }

    @Test
    void aNoticeListedBeforeHistoryBeganHasNoOpeningOrDuration() {
        when(notices.findOccurrenceRows("ttc", Set.of("surface"), TODAY, NOW, 300)).thenReturn(List.of(
            notice(21, 20, "ttc-surface-1", "cleared", "2026-06-23T11:00:00-04:00", "1", false),
            notice(20, 20, "ttc-surface-1", "opened", "2026-06-23T08:00:00-04:00", "1", true)
        ));

        var incident = service.history("ttc", "today", "surface", 300).incidents().getFirst();

        assertThat(incident.beforeHistory()).isTrue();
        assertThat(incident.firstSeenAt()).isNull();
        assertThat(incident.durationMinutes()).isNull();
        assertThat(incident.clearedAt()).isEqualTo(OffsetDateTime.parse("2026-06-23T11:00:00-04:00"));
        assertThat(incident.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::label)
            .containsExactly("No Longer Listed", "Listed Before History Began");
    }

    @Test
    void noticeTypesNeverCollideWithRailAlertKinds() {
        assertThat(AlertHistoryService.noticeEventType("detour")).isEqualTo("notice-detour");
        assertThat(AlertHistoryService.noticeEventType("no-service")).isEqualTo("notice-no-service");
        assertThat(AlertHistoryService.noticeEventType("notice")).isEqualTo("notice");
        assertThat(AlertHistoryService.noticeEventType(null)).isEqualTo("notice");
        assertThat(List.of("delay", "suspension", "planned-closure", "reduced-speed-zone", "limited-service",
            "advisory", "service-alert"))
            .noneMatch(kind -> kind.startsWith("notice"));
    }

    @Test
    void allMergesAlertsAndNoticesByLatestEventThenAppliesTheLimit() {
        when(repository.findLifecycleRows(TODAY, NOW, 2)).thenReturn(List.of(
            row(2L, "ttc-route-2", true, "opened", "2026-06-23T12:00:00-04:00"),
            row(1L, "ttc-route-1", true, "opened", "2026-06-23T09:00:00-04:00")
        ));
        when(notices.findOccurrenceRows("ttc", Set.of("rail", "surface"), TODAY, NOW, 2)).thenReturn(List.of(
            notice(31, 31, "ttc-surface-31", "opened", "2026-06-23T11:00:00-04:00", "31", false),
            notice(30, 30, "ttc-surface-30", "opened", "2026-06-23T08:00:00-04:00", "30", false)
        ));

        var response = service.history("ttc", "today", "all", 2);

        assertThat(response.mode()).isEqualTo("all");
        assertThat(response.incidents()).extracting(AlertHistoryResponses.AlertHistoryIncidentDto::alertId)
            .containsExactly("ttc-route-2", "ttc-surface-31");
    }

    @Test
    void theRailModeAddsGoUpTrainNoticesAndAMissingModeListsAlertsOnly() {
        when(repository.findRegionalLifecycleRows(TODAY, NOW, 300)).thenReturn(List.of(
            regionalRow(1L, "regional-go-1-lw", "M0000000001", "delay", "opened", "2026-06-23T09:00:00-04:00")
        ));
        when(notices.findOccurrenceRows("regional", Set.of("rail"), TODAY, NOW, 300)).thenReturn(List.of(
            regionalNotice(40, 40, "opened", "2026-06-23T10:00:00-04:00", "M0000000040")
        ));

        assertThat(service.history("regional", "today", "rail", 300).incidents())
            .extracting(AlertHistoryResponses.AlertHistoryIncidentDto::kind)
            .containsExactly("notice", "alert");
        verify(notices).findOccurrenceRows(eq("regional"), eq(Set.of("rail")), eq(TODAY), eq(NOW), eq(300));

        // A client that sends no mode would show the notice as an alert, so it gets none.
        for (String mode : java.util.Arrays.asList(null, "unknown")) {
            var legacy = service.history("regional", "today", mode, 300);
            assertThat(legacy.mode()).isEqualTo("alerts");
            assertThat(legacy.incidents()).extracting(AlertHistoryResponses.AlertHistoryIncidentDto::kind)
                .containsExactly("alert");
        }
        verify(notices, org.mockito.Mockito.times(1)).findOccurrenceRows(any(), any(), any(), any(), anyInt());
    }

    @Test
    void aGoUpNoticeOfARailAlertsMetrolinxNoticeFoldsWhenTheyOverlapOrFollowWithinTenMinutes() {
        when(repository.findRegionalLifecycleRows(TODAY, NOW, 300)).thenReturn(List.of(
            regionalRow(1L, "regional-go-534503-lw", "M0000534503", "delay", "opened", "2026-06-23T10:00:00-04:00")
        ));
        when(notices.findOccurrenceRows("regional", Set.of("rail", "surface"), TODAY, NOW, 300)).thenReturn(List.of(
            // GTFS-RT post of the same notice, still listed: overlaps.
            regionalNotice(50, 50, "opened", "2026-06-23T09:00:00-04:00", "534503"),
            // Ended 9 minutes before the alert opened: a late reading took it over.
            regionalNotice(61, 60, "cleared", "2026-06-23T09:51:00-04:00", "M0000534503"),
            regionalNotice(60, 60, "opened", "2026-06-23T08:00:00-04:00", "M0000534503"),
            // Ended 11 minutes before: a separate posting.
            regionalNotice(71, 70, "cleared", "2026-06-23T09:49:00-04:00", "M0000534503"),
            regionalNotice(70, 70, "opened", "2026-06-23T07:00:00-04:00", "M0000534503"),
            // Another Metrolinx notice.
            regionalNotice(80, 80, "opened", "2026-06-23T09:30:00-04:00", "M0000534504")
        ));
        when(notices.findOccurrenceRows("regional", Set.of("surface"), TODAY, NOW, 300)).thenReturn(List.of(
            regionalNotice(50, 50, "opened", "2026-06-23T09:00:00-04:00", "534503")
        ));

        assertThat(service.history("regional", "today", "all", 300).incidents())
            .extracting(AlertHistoryResponses.AlertHistoryIncidentDto::incidentId)
            .containsExactly("regional-go-534503-lw:occurrence:1", "notice:regional:70", "notice:regional:80");
        // Without the alert listed, nothing folds.
        assertThat(service.history("regional", "today", "surface", 300).incidents()).hasSize(1);
    }

    @Test
    void everyNoticeOfARailAlertsMetrolinxNoticeFoldsItsClausesIncluded() {
        when(repository.findRegionalLifecycleRows(TODAY, NOW, 300)).thenReturn(List.of(
            regionalRow(1L, "regional-go-533640-lw", "M0000533640", "planned-closure", "opened", "2026-06-23T09:00:00-04:00"),
            regionalRow(2L, "regional-go-534503-lw", "M0000534503", "advisory", "opened", "2026-06-23T09:00:00-04:00",
                "Exhibition GO – Elevator work", "regional-lw")
        ));
        when(notices.findOccurrenceRows("regional", Set.of("rail"), TODAY, NOW, 300)).thenReturn(List.of(
            regionalNotice(90, 90, "regional-notice-533640-timetable-1", "opened", "2026-06-23T09:10:00-04:00", "M0000533640"),
            regionalNotice(91, 91, "regional-notice-534503-unresolved-0", "opened", "2026-06-23T09:10:00-04:00", "M0000534503"),
            regionalNotice(92, 92, "regional-notice-M0000534503", "opened", "2026-06-23T09:10:00-04:00", "M0000534503")
        ));

        // The planned advisory shows the Dec. 4 timetable clause in its text: it is not news of its own.
        assertThat(service.history("regional", "today", "rail", 300).incidents())
            .extracting(AlertHistoryResponses.AlertHistoryIncidentDto::alertId)
            .containsExactly("regional-go-533640-lw", "regional-go-534503-lw");
    }

    @Test
    void aGoBusPostOfARailAlertsTextFoldsBesideTheAlertButStaysAmongGoBusNotices() {
        when(repository.findRegionalLifecycleRows(TODAY, NOW, 300)).thenReturn(List.of(
            regionalRow(1L, "regional-go-533640-lw", "M0000533640", "planned-closure", "opened", "2026-06-23T09:00:00-04:00")
        ));
        // Recorded under its own number, 533641, with the alert's title and text (spacing aside).
        NoticeHistoryRow busPost = regionalNotice(95, 95, "regional-notice-533641", "opened", "2026-06-23T09:05:00-04:00",
            "533641", "surface", "GO Bus", "Lakeshore  West", "Body Sign up for On the GO alerts.");
        NoticeHistoryRow otherBusNotice = regionalNotice(96, 96, "regional-notice-533700", "opened", "2026-06-23T09:05:00-04:00",
            "533700", "surface", "GO Bus", "Route 12 detour", "Body");
        when(notices.findOccurrenceRows("regional", Set.of("rail", "surface"), TODAY, NOW, 300))
            .thenReturn(List.of(busPost, otherBusNotice));
        when(notices.findOccurrenceRows("regional", Set.of("surface"), TODAY, NOW, 300))
            .thenReturn(List.of(busPost, otherBusNotice));

        assertThat(service.history("regional", "today", "all", 300).incidents())
            .extracting(AlertHistoryResponses.AlertHistoryIncidentDto::alertId)
            .containsExactly("regional-notice-533700", "regional-go-533640-lw");
        // GO bus panels list the post, as no rail alert shows there; so does the GO Bus history.
        assertThat(service.history("regional", "today", "surface", 300).incidents())
            .extracting(AlertHistoryResponses.AlertHistoryIncidentDto::alertId)
            .containsExactly("regional-notice-533641", "regional-notice-533700");
    }

    @Test
    void aGoUpAdvisoryEndsAsNoLongerListedAndKeepsItsOpeningsIncidentId() {
        when(repository.findRegionalLifecycleRows(TODAY, NOW, 300)).thenReturn(List.of(
            regionalRow(-5L, "regional-go-5-lw", "M0000000005", "advisory", "cleared", "2026-06-23T11:00:00-04:00"),
            regionalRow(5L, "regional-go-5-lw", "M0000000005", "advisory", "opened", "2026-06-23T09:00:00-04:00")
        ));

        var incident = service.history("regional", "today", "rail", 300).incidents().getFirst();

        assertThat(incident.incidentId()).isEqualTo("regional-go-5-lw:occurrence:5");
        assertThat(incident.status()).isEqualTo("cleared");
        assertThat(incident.firstSeenAt()).isEqualTo(OffsetDateTime.parse("2026-06-23T09:00:00-04:00"));
        assertThat(incident.durationMinutes()).isEqualTo(120L);
        assertThat(incident.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::label)
            .containsExactly("No Longer Listed", "Alert opened");
    }

    @Test
    void aGoUpNoticeReadAsSeveralRecordsOnALineIsOneCard() {
        String title = "Ride into the new year with FREE service";
        when(repository.findRegionalLifecycleRows(TODAY, NOW, 300)).thenReturn(List.of(
            // New reading rules renamed the record at 11:00: one advisory for the notice's unclear clauses.
            regionalRow(4L, "regional-go-535473-lw-advisory", "M0000535473", "advisory", "opened", "2026-06-23T11:00:00-04:00", title, "regional-lw"),
            regionalRow(-1L, "regional-go-535473-lw-timing-unknown", "M0000535473", "advisory", "cleared", "2026-06-23T11:00:00-04:00", title, "regional-lw"),
            regionalRow(1L, "regional-go-535473-lw-timing-unknown", "M0000535473", "advisory", "opened", "2026-06-23T09:00:00-04:00", title, "regional-lw"),
            regionalRow(-2L, "regional-go-535473-lw-unresolved-0", "M0000535473", "advisory", "cleared", "2026-06-23T11:00:00-04:00", title, "regional-lw"),
            regionalRow(2L, "regional-go-535473-lw-unresolved-0", "M0000535473", "advisory", "opened", "2026-06-23T09:00:00-04:00", title, "regional-lw"),
            regionalRow(-3L, "regional-go-535473-lw-unresolved-1", "M0000535473", "advisory", "cleared", "2026-06-23T11:00:00-04:00", title, "regional-lw"),
            regionalRow(3L, "regional-go-535473-lw-unresolved-1", "M0000535473", "advisory", "opened", "2026-06-23T09:00:00-04:00", title, "regional-lw"),
            // The same notice on another line is that line's card.
            regionalRow(5L, "regional-go-535473-le-advisory", "M0000535473", "advisory", "opened", "2026-06-23T09:00:00-04:00", title, "regional-le")
        ));

        var incidents = service.history("regional", "today", "rail", 300).incidents();

        assertThat(incidents).extracting(AlertHistoryResponses.AlertHistoryIncidentDto::alertId)
            .containsExactly("regional-go-535473-lw-advisory", "regional-go-535473-le-advisory");
        var card = incidents.getFirst();
        assertThat(card.incidentId()).isEqualTo("regional-go-535473-lw-advisory:occurrence:4");
        assertThat(card.status()).isEqualTo("active");
        assertThat(card.firstSeenAt()).isEqualTo(OffsetDateTime.parse("2026-06-23T09:00:00-04:00"));
        assertThat(card.clearedAt()).isNull();
        // One opening for the three clause records' poll; the rename is an update, not an ending.
        assertThat(card.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::label)
            .containsExactly("Alert updated", "Alert opened");
    }

    @Test
    void aLateReadingAndRePostsUnderNewNumbersAreOneCardThatNeverRestoresServiceBetweenThem() {
        String title = "Lakeshore West – Railway crossing issue";
        when(repository.findRegionalLifecycleRows(TODAY, NOW, 300)).thenReturn(List.of(
            // Re-posted as 534050 when 534001 left the feed, with the dash typed differently.
            regionalRow(21L, "regional-go-534050-lw", "M0000534050", "delay", "cleared", "2026-06-23T11:00:00-04:00",
                "Lakeshore West - Railway Crossing Issue", "regional-lw"),
            regionalRow(20L, "regional-go-534050-lw", "M0000534050", "delay", "opened", "2026-06-23T10:05:00-04:00",
                "Lakeshore West - Railway Crossing Issue", "regional-lw"),
            regionalRow(11L, "regional-go-534001-lw", "M0000534001", "delay", "cleared", "2026-06-23T10:00:00-04:00", title, "regional-lw"),
            regionalRow(10L, "regional-go-534001-lw", "M0000534001", "delay", "opened", "2026-06-23T09:02:00-04:00", title, "regional-lw"),
            // Unread for one poll: an advisory until the reading made it a delay.
            regionalRow(-9L, "regional-go-534001-lw-timing-unknown", "M0000534001", "advisory", "cleared", "2026-06-23T09:02:00-04:00", title, "regional-lw"),
            regionalRow(9L, "regional-go-534001-lw-timing-unknown", "M0000534001", "advisory", "opened", "2026-06-23T09:00:00-04:00", title, "regional-lw")
        ));

        var card = service.history("regional", "today", "rail", 300).incidents();

        assertThat(card).singleElement().satisfies(incident -> {
            assertThat(incident.alertId()).isEqualTo("regional-go-534050-lw");
            assertThat(incident.eventType()).isEqualTo("delay");
            assertThat(incident.status()).isEqualTo("cleared");
            assertThat(incident.firstSeenAt()).isEqualTo(OffsetDateTime.parse("2026-06-23T09:00:00-04:00"));
            assertThat(incident.lastUpdatedAt()).isEqualTo(OffsetDateTime.parse("2026-06-23T10:05:00-04:00"));
            assertThat(incident.durationMinutes()).isEqualTo(120L);
            assertThat(incident.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::label)
                .containsExactly("Service restored", "Alert updated", "Alert updated", "Alert opened");
            assertThat(incident.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::happenedAt)
                .extracting(OffsetDateTime::toString)
                .containsExactly("2026-06-23T11:00-04:00", "2026-06-23T10:05-04:00", "2026-06-23T09:02-04:00", "2026-06-23T09:00-04:00");
        });
    }

    @Test
    void theSameTitleAfterALongerGapAndAFinalFollowUpStayTheirOwnCards() {
        String title = "Barrie – Railway crossing issue";
        when(repository.findRegionalLifecycleRows(TODAY, NOW, 300)).thenReturn(List.of(
            regionalRow(32L, "regional-go-532966-br", "M0000532966", "delay", "opened", "2026-06-23T11:00:00-04:00",
                "Final - Barrie – Railway crossing issue", "regional-br"),
            regionalRow(31L, "regional-go-532900-br", "M0000532900", "delay", "cleared", "2026-06-23T11:00:00-04:00", title, "regional-br"),
            regionalRow(30L, "regional-go-532900-br", "M0000532900", "delay", "opened", "2026-06-23T10:00:00-04:00", title, "regional-br"),
            // Over ten minutes before the next one: another incident with the same title.
            regionalRow(29L, "regional-go-532875-br", "M0000532875", "delay", "cleared", "2026-06-23T09:49:00-04:00", title, "regional-br"),
            regionalRow(28L, "regional-go-532875-br", "M0000532875", "delay", "opened", "2026-06-23T09:00:00-04:00", title, "regional-br")
        ));

        assertThat(service.history("regional", "today", "rail", 300).incidents())
            .extracting(AlertHistoryResponses.AlertHistoryIncidentDto::alertId)
            .containsExactlyInAnyOrder("regional-go-532966-br", "regional-go-532900-br", "regional-go-532875-br");
    }

    @Test
    void aGoUpAdvisoryThatReportsADelayIsADelayAndAGeneralOneStaysAnAdvisory() {
        String strike = "Milton line – Vehicle strike";
        when(repository.findRegionalLifecycleRows(TODAY, NOW, 300)).thenReturn(List.of(
            regionalRow(-41L, "regional-go-1-mi", "M0000000001", "advisory", "cleared", "2026-06-23T11:00:00-04:00",
                strike, "regional-mi", "Trains will not be able to move through the area until given permission."),
            regionalRow(41L, "regional-go-1-mi", "M0000000001", "advisory", "opened", "2026-06-23T09:00:00-04:00",
                strike, "regional-mi", "Trains will not be able to move through the area until given permission."),
            regionalRow(42L, "regional-go-2-mi", "M0000000002", "advisory", "opened", "2026-06-23T08:00:00-04:00",
                "Ride into the new year with FREE service", "regional-mi", "We've added special late-night train service.")
        ));

        var incidents = service.history("regional", "today", "rail", 300).incidents();

        assertThat(incidents).extracting(AlertHistoryResponses.AlertHistoryIncidentDto::eventType)
            .containsExactly("delay", "advisory");
        // No one said service was restored: it left the feed.
        assertThat(incidents.getFirst().events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::label)
            .containsExactly("No Longer Listed", "Alert opened");
    }

    @Test
    void aDelayWhoseLastWordIsAnAdvisoryStaysADelay() {
        String title = "Barrie - Signal issue";
        when(repository.findRegionalLifecycleRows(TODAY, NOW, 300)).thenReturn(List.of(
            // One record, then its copy: the advisory is still listed after the delay left.
            regionalRow(53L, "regional-go-3-br-advisory", "M0000000003", "advisory", "opened", "2026-06-23T10:00:00-04:00", title, "regional-br"),
            regionalRow(52L, "regional-go-3-br", "M0000000003", "delay", "cleared", "2026-06-23T10:00:00-04:00", title, "regional-br"),
            regionalRow(51L, "regional-go-3-br", "M0000000003", "delay", "opened", "2026-06-23T09:00:00-04:00", title, "regional-br"),
            // One record read as both.
            regionalRow(55L, "regional-go-4-ki", "M0000000004", "advisory", "updated", "2026-06-23T09:30:00-04:00", "Kitchener work", "regional-ki"),
            regionalRow(54L, "regional-go-4-ki", "M0000000004", "planned-closure", "opened", "2026-06-23T09:00:00-04:00", "Kitchener work", "regional-ki")
        ));

        var incidents = service.history("regional", "today", "rail", 300).incidents();

        assertThat(incidents).extracting(AlertHistoryResponses.AlertHistoryIncidentDto::alertId)
            .containsExactly("regional-go-3-br-advisory", "regional-go-4-ki");
        assertThat(incidents).extracting(AlertHistoryResponses.AlertHistoryIncidentDto::eventType)
            .containsExactly("delay", "planned-closure");
        assertThat(incidents).allSatisfy(incident -> assertThat(incident.status()).isEqualTo("active"));
    }

    private static NoticeHistoryRow notice(
        long id, long occurrenceId, String key, String state, String at, String sourceId, boolean beforeHistory
    ) {
        return new NoticeHistoryRow(id, "ttc", key, occurrenceId, state, OffsetDateTime.parse(at),
            sourceId.startsWith("gtfsrt-") ? "ttc-gtfs-rt" : "ttc-live-alerts", sourceId, "surface", "Streetcar",
            "detour", "live", "505 Dundas: Detour", "Detour via Lansdowne.", "Dundas St West at Lansdowne Ave",
            "DETOUR", "Construction", "Eastbound", List.of("505"),
            List.of(new NoticeHistorySnapshot.Stop("6086", "Dundas St West at Lansdowne Ave")),
            null, null, null, "https://www.ttc.ca/service-advisories", beforeHistory);
    }

    private static NoticeHistoryRow regionalNotice(long id, long occurrenceId, String state, String at, String sourceId) {
        return regionalNotice(id, occurrenceId, "regional-notice-" + sourceId, state, at, sourceId);
    }

    private static NoticeHistoryRow regionalNotice(
        long id, long occurrenceId, String key, String state, String at, String sourceId
    ) {
        return regionalNotice(id, occurrenceId, key, state, at, sourceId, "rail", "GO / UP", "Notice", "Body");
    }

    private static NoticeHistoryRow regionalNotice(
        long id, long occurrenceId, String key, String state, String at, String sourceId,
        String mode, String routeType, String title, String description
    ) {
        return new NoticeHistoryRow(id, "regional", key, occurrenceId, state,
            OffsetDateTime.parse(at), "metrolinx-go-service-alerts", sourceId, mode, routeType, "notice", null,
            title, description, "", null, "Timetable", null, List.of("LW"), List.of(), null, null, null, null, false);
    }

    private static AlertHistoryRepository.AlertHistoryRow regionalRow(
        long id, String alertId, String sourceId, String impactKind, String state, String at
    ) {
        return regionalRow(id, alertId, sourceId, impactKind, state, at, "Lakeshore West", "regional-lw");
    }

    private static AlertHistoryRepository.AlertHistoryRow regionalRow(
        long id, String alertId, String sourceId, String impactKind, String state, String at, String title, String lineId
    ) {
        return regionalRow(id, alertId, sourceId, impactKind, state, at, title, lineId, "Body");
    }

    private static AlertHistoryRepository.AlertHistoryRow regionalRow(
        long id, String alertId, String sourceId, String impactKind, String state, String at, String title, String lineId,
        String description
    ) {
        return new AlertHistoryRepository.AlertHistoryRow(
            id, alertId, sourceId, lineId, null, null, title, description,
            OffsetDateTime.parse(at), !"cleared".equals(state), OffsetDateTime.parse(at), impactKind,
            "metrolinx-go-service-alerts", impactKind, "union", "exhibition", null, null, null, state, 1L
        );
    }

    @Test
    void theLast24HoursReachBackPastMidnight() {
        OffsetDateTime since = OffsetDateTime.parse("2026-06-22T12:30:00-04:00");
        when(repository.findLifecycleRows(since, NOW, 300)).thenReturn(List.of(
            row(1L, "ttc-route-1", true, "opened", "2026-06-22T23:50:00-04:00")
        ));

        AlertHistoryResponses.AlertHistoryResponse response = service.history("24h", 300);

        assertThat(response.period()).isEqualTo("24h");
        assertThat(response.since()).isEqualTo(since);
        assertThat(response.incidents()).singleElement()
            .satisfies(incident -> assertThat(incident.alertId()).isEqualTo("ttc-route-1"));
    }

    @Test
    void todayStartsAtTorontoMidnightAndIncludesLifecycleDetailsFromBeforeToday() {
        when(repository.findLifecycleRows(
            OffsetDateTime.parse("2026-06-23T00:00:00-04:00"),
            OffsetDateTime.parse("2026-06-23T12:30:00-04:00"),
            300
        )).thenReturn(List.of(
            row(2L, "ttc-route-1", false, "cleared", "2026-06-23T12:20:00-04:00"),
            row(1L, "ttc-route-1", true, "opened", "2026-06-22T12:05:00-04:00")
        ));

        AlertHistoryResponses.AlertHistoryResponse response = service.history("today", 300);

        assertThat(response.period()).isEqualTo("today");
        assertThat(response.since()).isEqualTo(OffsetDateTime.parse("2026-06-23T00:00:00-04:00"));
        assertThat(response.until()).isEqualTo(OffsetDateTime.parse("2026-06-23T12:30:00-04:00"));
        assertThat(response.incidents()).singleElement().satisfies(incident -> {
            assertThat(incident.alertId()).isEqualTo("ttc-route-1");
            assertThat(incident.lineNumber()).isEqualTo("2");
            assertThat(incident.lineName()).isEqualTo("Bloor-Danforth");
            assertThat(incident.eventType()).isEqualTo("suspension");
            assertThat(incident.location()).isEqualTo("Warden");
            assertThat(incident.displayDirection()).isEqualTo("Westbound");
            assertThat(incident.cause()).isEqualTo("Mechanical Problem");
            assertThat(incident.source()).isEqualTo("TTC Live Alerts");
            assertThat(incident.status()).isEqualTo("cleared");
            assertThat(incident.latestState()).isEqualTo("cleared");
            assertThat(incident.latestEventAt()).isEqualTo(
                OffsetDateTime.parse("2026-06-23T12:20:00-04:00")
            );
            assertThat(incident.firstSeenAt()).isEqualTo(OffsetDateTime.parse("2026-06-22T12:05:00-04:00"));
            assertThat(incident.clearedAt()).isEqualTo(OffsetDateTime.parse("2026-06-23T12:20:00-04:00"));
            assertThat(incident.durationMinutes()).isEqualTo(1_455L);
            assertThat(incident.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::state)
                .containsExactly("cleared", "opened");
        });
    }

    @Test
    void namesTheStationsEachIncidentCoveredForDrawingItOnTheMap() {
        when(repository.findLifecycleRows(
            OffsetDateTime.parse("2026-06-23T00:00:00-04:00"),
            OffsetDateTime.parse("2026-06-23T12:30:00-04:00"),
            300
        )).thenReturn(List.of(
            row(1L, "ttc-route-1", true, "opened", "2026-06-23T12:05:00-04:00")
        ));
        when(repository.findRegionalLifecycleRows(
            OffsetDateTime.parse("2026-06-23T00:00:00-04:00"),
            OffsetDateTime.parse("2026-06-23T12:30:00-04:00"),
            300
        )).thenReturn(List.of(
            new AlertHistoryRepository.AlertHistoryRow(
                1L, "regional-alert-1", "source-1", "regional-st", null, null,
                "Stouffville station closures", "Stations are closed.",
                OffsetDateTime.parse("2026-06-23T12:05:00-04:00"), true,
                OffsetDateTime.parse("2026-06-23T12:05:00-04:00"), "suspension", "metrolinx-go-service-alerts",
                "suspension", "unionville", "old-elm", null, null, null, "opened", 1L,
                List.of("unionville", "centennial", "markham", "old-elm")
            )
        ));

        // A single-station TTC alert names the station once.
        assertThat(service.history("today", 300).incidents()).singleElement()
            .satisfies(incident -> assertThat(incident.stationIds()).containsExactly("warden"));
        // GO/UP keeps every station the snapshot listed, in order.
        assertThat(service.history("regional", "today", 300).incidents()).singleElement()
            .satisfies(incident -> assertThat(incident.stationIds())
                .containsExactly("unionville", "centennial", "markham", "old-elm"));
    }

    @Test
    void separatesRepeatedOccurrencesThatReuseTheSameAlertId() {
        when(repository.findLifecycleRows(
            OffsetDateTime.parse("2026-06-23T00:00:00-04:00"),
            OffsetDateTime.parse("2026-06-23T12:30:00-04:00"),
            300
        )).thenReturn(List.of(
            row(4L, "ttc-route-1", true, "updated", "2026-06-23T12:20:00-04:00", 2L),
            row(3L, "ttc-route-1", true, "opened", "2026-06-23T12:05:00-04:00", 2L),
            row(2L, "ttc-route-1", false, "cleared", "2026-06-23T11:30:00-04:00", 1L),
            row(1L, "ttc-route-1", true, "opened", "2026-06-23T11:00:00-04:00", 1L)
        ));

        AlertHistoryResponses.AlertHistoryResponse response = service.history("today", 300);

        assertThat(response.incidents()).hasSize(2);
        assertThat(response.incidents()).extracting(AlertHistoryResponses.AlertHistoryIncidentDto::incidentId)
            .containsExactly("ttc-route-1:occurrence:3", "ttc-route-1:occurrence:1");
        assertThat(response.incidents().get(0).status()).isEqualTo("active");
        assertThat(response.incidents().get(0).latestState()).isEqualTo("updated");
        assertThat(response.incidents().get(0).events())
            .extracting(AlertHistoryResponses.AlertHistoryEventDto::state)
            .containsExactly("updated", "opened");
        assertThat(response.incidents().get(1).status()).isEqualTo("cleared");
        assertThat(response.incidents().get(1).latestState()).isEqualTo("cleared");
        assertThat(response.incidents().get(1).events())
            .extracting(AlertHistoryResponses.AlertHistoryEventDto::state)
            .containsExactly("cleared", "opened");
    }

    @Test
    void supportsSevenAndThirtyDayPeriods() {
        when(repository.findLifecycleRows(
            OffsetDateTime.parse("2026-06-16T12:30:00-04:00"),
            OffsetDateTime.parse("2026-06-23T12:30:00-04:00"),
            300
        )).thenReturn(List.of());
        when(repository.findLifecycleRows(
            OffsetDateTime.parse("2026-05-24T12:30:00-04:00"),
            OffsetDateTime.parse("2026-06-23T12:30:00-04:00"),
            300
        )).thenReturn(List.of());

        assertThat(service.history("7d", 300).period()).isEqualTo("7d");
        assertThat(service.history("30d", 300).period()).isEqualTo("30d");
    }

    @Test
    void readsRegionalSnapshotsAndAddsGoCorridorIdentity() {
        when(repository.findRegionalLifecycleRows(
            OffsetDateTime.parse("2026-06-23T00:00:00-04:00"),
            OffsetDateTime.parse("2026-06-23T12:30:00-04:00"),
            300
        )).thenReturn(List.of(
            new AlertHistoryRepository.AlertHistoryRow(
                1L, "regional-alert-1", "source-1", "regional-le", null, null,
                "Lakeshore East service adjustment", "Trains are delayed between stations.",
                OffsetDateTime.parse("2026-06-23T12:05:00-04:00"), true,
                OffsetDateTime.parse("2026-06-23T12:05:00-04:00"), "delay", "metrolinx-go-service-alerts",
                "delay", "union", "pickering", null, "operational issue", null, "opened", 1L
            )
        ));

        AlertHistoryResponses.AlertHistoryResponse response = service.history("regional", "today", 300);

        assertThat(response.incidents()).singleElement().satisfies(incident -> {
            assertThat(incident.lineNumber()).isEqualTo("LE");
            assertThat(incident.lineName()).isEqualTo("Lakeshore East");
            assertThat(incident.location()).isEqualTo("Union to Pickering");
            assertThat(incident.stationIds()).containsExactly("union", "pickering");
            assertThat(incident.source()).isEqualTo("Metrolinx Open API");
        });
        verify(repository).findRegionalLifecycleRows(
            OffsetDateTime.parse("2026-06-23T00:00:00-04:00"),
            OffsetDateTime.parse("2026-06-23T12:30:00-04:00"),
            300
        );
    }

    @Test
    void defaultsToFiveThousandRowsForNoisyThirtyDayHistory() {
        when(repository.findLifecycleRows(
            OffsetDateTime.parse("2026-05-24T12:30:00-04:00"),
            OffsetDateTime.parse("2026-06-23T12:30:00-04:00"),
            5_000
        )).thenReturn(List.of());

        AlertHistoryResponses.AlertHistoryResponse response = service.history("30d", null);

        assertThat(response.period()).isEqualTo("30d");
    }

    @Test
    void capsRequestedLimitAtFiveThousandRows() {
        when(repository.findLifecycleRows(
            OffsetDateTime.parse("2026-05-24T12:30:00-04:00"),
            OffsetDateTime.parse("2026-06-23T12:30:00-04:00"),
            5_000
        )).thenReturn(List.of());

        AlertHistoryResponses.AlertHistoryResponse response = service.history("30d", 10_000);

        assertThat(response.period()).isEqualTo("30d");
    }

    @Test
    void mapsBidirectionalToBothWays() {
        when(repository.findLifecycleRows(
            OffsetDateTime.parse("2026-06-23T00:00:00-04:00"),
            OffsetDateTime.parse("2026-06-23T12:30:00-04:00"),
            300
        )).thenReturn(List.of(
            rowWithDirection(1L, "ttc-route-1", true, "opened", "2026-06-23T12:05:00-04:00", "bidirectional")
        ));

        AlertHistoryResponses.AlertHistoryResponse response = service.history("today", 300);

        assertThat(response.incidents()).singleElement().satisfies(incident -> {
            assertThat(incident.displayDirection()).isEqualTo("Both Ways");
        });
    }

    private AlertHistoryRepository.AlertHistoryRow rowWithDirection(
        long id,
        String alertId,
        boolean active,
        String lifecycleState,
        String snapshotTime,
        String direction
    ) {
        return new AlertHistoryRepository.AlertHistoryRow(
            id,
            alertId,
            "source-1",
            "line-2",
            "2",
            "Bloor-Danforth",
            "Line 2 Bloor-Danforth: Delays westbound at Warden station while we fix a mechanical problem.",
            "Delays westbound at Warden station while we fix a mechanical problem.",
            OffsetDateTime.parse(snapshotTime),
            active,
            OffsetDateTime.parse(snapshotTime),
            "suspension",
            "Live",
            "suspension",
            "warden",
            "warden",
            direction,
            "MECHANICAL_PROBLEM",
            "Mechanical Problem",
            lifecycleState,
            1L
        );
    }

    @Test
    void historyCasingHandlesTmuCorrectly() {
        when(repository.findLifecycleRows(
            OffsetDateTime.parse("2026-06-23T00:00:00-04:00"),
            OffsetDateTime.parse("2026-06-23T12:30:00-04:00"),
            300
        )).thenReturn(List.of(
            rowWithStation(1L, "ttc-route-1", true, "opened", "2026-06-23T12:05:00-04:00", "tmu")
        ));

        AlertHistoryResponses.AlertHistoryResponse response = service.history("today", 300);

        assertThat(response.incidents()).singleElement().satisfies(incident -> {
            assertThat(incident.location()).isEqualTo("TMU");
        });
    }

    private AlertHistoryRepository.AlertHistoryRow rowWithStation(
        long id,
        String alertId,
        boolean active,
        String lifecycleState,
        String snapshotTime,
        String stationId
    ) {
        return new AlertHistoryRepository.AlertHistoryRow(
            id,
            alertId,
            "source-1",
            "line-1",
            "1",
            "Yonge-University",
            "Line 1 Yonge-University: Delays at TMU.",
            "Delays at TMU.",
            OffsetDateTime.parse(snapshotTime),
            active,
            OffsetDateTime.parse(snapshotTime),
            "suspension",
            "Live",
            "suspension",
            stationId,
            stationId,
            "northbound",
            "MECHANICAL_PROBLEM",
            "Mechanical Problem",
            lifecycleState,
            1L
        );
    }

    private AlertHistoryRepository.AlertHistoryRow row(
        long id,
        String alertId,
        boolean active,
        String lifecycleState,
        String snapshotTime
    ) {
        return row(id, alertId, active, lifecycleState, snapshotTime, 1L);
    }

    private AlertHistoryRepository.AlertHistoryRow row(
        long id,
        String alertId,
        boolean active,
        String lifecycleState,
        String snapshotTime,
        long occurrenceNumber
    ) {
        return new AlertHistoryRepository.AlertHistoryRow(
            id,
            alertId,
            "source-1",
            "line-2",
            "2",
            "Bloor-Danforth",
            "Line 2 Bloor-Danforth: Delays westbound at Warden station while we fix a mechanical problem.",
            "Delays westbound at Warden station while we fix a mechanical problem.",
            OffsetDateTime.parse(snapshotTime),
            active,
            OffsetDateTime.parse(snapshotTime),
            "suspension",
            "Live",
            "suspension",
            "warden",
            "warden",
            "westbound",
            "MECHANICAL_PROBLEM",
            "Mechanical Problem",
            lifecycleState,
            occurrenceNumber
        );
    }
}
