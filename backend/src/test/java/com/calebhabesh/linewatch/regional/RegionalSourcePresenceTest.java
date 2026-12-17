package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

/** Which missing copies stand in ({@link RegionalSourcePresence}); poll sequences are in the integration test. */
@ExtendWith(OutputCaptureExtension.class)
class RegionalSourcePresenceTest {
    private static final OffsetDateTime NOW = OffsetDateTime.parse("2026-12-15T19:00:00Z");
    private static final MetrolinxAlertNormalizer NORMALIZER = new MetrolinxAlertNormalizer(Clock.fixed(NOW.toInstant(), ZoneOffset.UTC));
    private static final MetrolinxFetchedRecord SIGNAL = notice("M0000536700", "Milton - Signal issue",
        "Due to a signal issue near Cooksville GO, there will be delays of up to 20 minutes across the entire corridor.", "MI");
    private static final MetrolinxFetchedRecord EARLIER = notice("M0000536690", "Milton - Signal issue",
        "Due to a signal issue near Cooksville GO, there will be delays of up to 20 minutes across the entire corridor.", "MI");
    private static final MetrolinxFetchedRecord SIGNAL_GTFS = new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_GTFS_ALERTS, "536700", """
        {"id":"536700","is_deleted":false,"alert":{"active_period":[{"start":1797360000,"end":1797381600}],
          "cause":"TECHNICAL_PROBLEM","effect":"SIGNIFICANT_DELAYS",
          "header_text":{"translation":[{"text":"Milton - Signal issue","language":"en"}]},
          "description_text":{"translation":[{"text":"Due to a signal issue near Cooksville GO, there will be delays of up to 20 minutes across the entire corridor.","language":"en"}]},
          "informed_entity":[{"route_id":"11260127-MI","agency_id":"GO","route_type":2}]}}
        """);

    @Test
    void aNoticeOneFeedDropsStandsInWhileAnotherFeedListsIt() {
        var assembled = RegionalSourcePresence.assemble(feed(SIGNAL), List.of(
            new RegionalSourcePresence.StoredCopy(SIGNAL, "go-536700", NOW.minusMinutes(2)),
            new RegionalSourcePresence.StoredCopy(SIGNAL_GTFS, "go-536700", NOW.minusHours(1))), NOW, NORMALIZER::classify);

        assertThat(assembled.feed().records()).containsExactly(SIGNAL, SIGNAL_GTFS);
        assertThat(assembled.held()).extracting(RegionalSourcePresence.HeldRecord::sourceId, RegionalSourcePresence.HeldRecord::reason)
            .containsExactly(org.assertj.core.groups.Tuple.tuple("536700", RegionalSourcePresence.COPY_LISTED));
        // The event keeps the window only the GTFS-RT copy states.
        assertThat(assembled.classifications()).singleElement().satisfies(event ->
            assertThat(event.activePeriodStart()).isEqualTo(OffsetDateTime.parse("2026-12-15T18:40:00Z")));
    }

    @Test
    void aWithdrawnRepublicationNeverStandsInForTheLaterNoticeFoldedWithIt() {
        // Both notices were one stored event (the later folded into the earlier); Metrolinx withdrew the earlier.
        var assembled = RegionalSourcePresence.assemble(feed(SIGNAL), List.of(
            new RegionalSourcePresence.StoredCopy(SIGNAL, "go-536690", NOW.minusMinutes(2)),
            new RegionalSourcePresence.StoredCopy(EARLIER, "go-536690", NOW.minusHours(1))), NOW, NORMALIZER::classify);

        assertThat(assembled.feed().records()).containsExactly(SIGNAL);
        assertThat(assembled.held()).isEmpty();
        assertThat(assembled.classifications()).extracting(RegionalAlertClassification::canonicalEventId).containsExactly("go-536700");
    }

    @Test
    void anEventWithEveryCopyMissingIsHeldForFiveMinutesFromItsNewestSighting() {
        List<RegionalSourcePresence.StoredCopy> known = List.of(new RegionalSourcePresence.StoredCopy(SIGNAL, "go-536700", NOW.minusMinutes(4)));

        assertThat(RegionalSourcePresence.assemble(feed(), known, NOW, NORMALIZER::classify).held())
            .extracting(RegionalSourcePresence.HeldRecord::reason).containsExactly(RegionalSourcePresence.HELD);
        assertThat(RegionalSourcePresence.assemble(feed(), known, NOW.plusMinutes(1), NORMALIZER::classify).feed().records())
            .isEmpty();
    }

    @Test
    void aStandInIsLoggedOnceWhileItLasts(CapturedOutput output) {
        RegionalAlertStore store = mock(RegionalAlertStore.class);
        when(store.findCurrentCopies(any())).thenReturn(List.of(
            new RegionalSourcePresence.StoredCopy(SIGNAL, "go-536700", NOW.minusMinutes(2)),
            new RegionalSourcePresence.StoredCopy(SIGNAL_GTFS, "go-536700", NOW.minusHours(1))));
        RegionalSourcePresence presence = new RegionalSourcePresence(store, Clock.fixed(NOW.toInstant(), ZoneOffset.UTC));
        String started = "metrolinx-go-gtfs-alerts:536700 is unlisted and stands in for event go-536700 (copy-listed)";

        presence.assemble(feed(SIGNAL), NORMALIZER::classify);
        presence.assemble(feed(SIGNAL), NORMALIZER::classify);
        assertThat(output.getOut()).containsOnlyOnce(started);

        presence.assemble(feed(SIGNAL, SIGNAL_GTFS), NORMALIZER::classify);
        presence.assemble(feed(SIGNAL), NORMALIZER::classify);
        assertThat(output.getOut().split(java.util.regex.Pattern.quote(started), -1)).hasSize(3);
    }

    private static MetrolinxFeed feed(MetrolinxFetchedRecord... listed) {
        return new MetrolinxFeed(NOW, List.of(listed), Map.of(MetrolinxSourceSystem.GO_SERVICE_ALERTS, true));
    }

    private static MetrolinxFetchedRecord notice(String code, String subject, String body, String line) {
        return new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_SERVICE_ALERTS, code, """
            {"Code":"%s","Status":"INIT","PostedDateTime":"2026-12-15 13:40:00","SubjectEnglish":"%s","BodyEnglish":"%s",
             "Category":"Service Disruption","SubCategory":"Train Delay","Lines":[{"Code":"%s"}],"Stops":[],"Trips":[]}
            """.formatted(code, subject, body, line));
    }
}
