package com.calebhabesh.linewatch.push;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.account.AccountEntity;
import com.calebhabesh.linewatch.account.SavedCommuteEntity;
import com.calebhabesh.linewatch.commute.CommuteImpactService;
import com.calebhabesh.linewatch.commute.CommutePathService;
import com.calebhabesh.linewatch.commute.CommuteResponses;
import com.calebhabesh.linewatch.commute.CommuteRouteRequest;
import com.calebhabesh.linewatch.regional.RegionalCommuteImpactService;
import com.calebhabesh.linewatch.regional.RegionalCommutePathService;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Commute pushes for a cross-network commute: each part by its own network, at its own trip times. */
class CrossNetworkCommutePushPlannerTest {
    /** Friday 9:50 AM in Toronto: after the 6:30-9:30 outbound window, before the TTC part is ridden. */
    private final Clock clock = Clock.fixed(Instant.parse("2026-06-05T13:50:00Z"), ZoneOffset.UTC);
    private final CommutePathService ttcPaths = mock(CommutePathService.class);
    private final CommuteImpactService ttcImpacts = mock(CommuteImpactService.class);
    private final RegionalCommutePathService regionalPaths = mock(RegionalCommutePathService.class);
    private final RegionalCommuteImpactService regionalImpacts = mock(RegionalCommuteImpactService.class);
    private final SavedCommutePushPlanner planner = new SavedCommutePushPlanner(
        ttcPaths, ttcImpacts, regionalPaths, regionalImpacts, clock, new PushNotificationFormatter(clock));
    private final AccountEntity account = AccountEntity.create(
        "user_1", "rider@example.com", "Rider", "$2a$hash", false, Instant.parse("2026-06-05T12:00:00Z"));
    private SavedCommuteEntity commute;

    @BeforeEach
    void miltonToDundasThroughUnion() {
        commute = SavedCommuteEntity.create("commute_x", account, "Work", "cross", "milton", "dundas", false, clock.instant());
        commute.updateNetworks("regional", "ttc", clock.instant());
        commute.updateTransferPoint("union", false, clock.instant());
        CommuteResponses.PathResponse go = path("milton", "union", "regional-mi", 3600);
        CommuteResponses.PathResponse ttc = path("union", "dundas", "line-1", 420);
        when(regionalPaths.path(any(CommuteRouteRequest.class))).thenReturn(go);
        when(ttcPaths.path(any(CommuteRouteRequest.class))).thenReturn(ttc);
        when(regionalImpacts.impactFor(go)).thenReturn(impact(delay("go-delay", "regional-mi", "MI")));
        when(ttcImpacts.impactFor(ttc)).thenReturn(impact(delay("ttc-delay", "line-1", "1")));
    }

    @Test
    void eachPartPushesAboutItsOwnNetworkAndOpensThatNetworksMap() {
        List<PushNotificationCandidate> candidates = planner.candidatesFor(commute);

        assertThat(candidates).extracting(PushNotificationCandidate::lineId).containsExactly("regional-mi", "line-1");
        assertThat(candidates.get(0).url()).isEqualTo("/?network=regional&panel=commutes&commute=commute_x");
        assertThat(candidates.get(1).url()).isEqualTo("/?panel=commutes&commute=commute_x");
    }

    @Test
    void theTtcPartIsInItsTripTimesUntilTheRiderCouldStillBeOnIt() {
        List<PushNotificationCandidate> candidates = planner.candidatesFor(commute);

        // The GO part's window closed at 9:30; the TTC part's runs on by the GO ride and walk (67 min).
        assertThat(candidates.get(0).deliveryAllowed()).isFalse();
        assertThat(candidates.get(1).deliveryAllowed()).isTrue();
        assertThat(planner.inTripTimes(commute, "outbound", "line-1", clock.instant())).isTrue();
        assertThat(planner.inTripTimes(commute, "outbound", "regional-mi", clock.instant())).isFalse();
        assertThat(planner.inTripTimes(commute, "outbound", "line-1", Instant.parse("2026-06-05T14:40:00Z"))).isFalse();
    }

    private static CommuteResponses.PathResponse path(String from, String to, String lineId, int seconds) {
        return new CommuteResponses.PathResponse(
            "available", List.of(from, to), List.of(lineId + "-" + from + "-" + to), List.of(), List.of(lineId), List.of(),
            seconds, "test", "test route", null,
            new CommuteResponses.PathTimingResponse(seconds, 0, 0, "trip-times", true, null), List.of());
    }

    private static CommuteResponses.ImpactResponse impact(CommuteResponses.MatchedImpactResponse match) {
        return new CommuteResponses.ImpactResponse("affected", "minor", "Affected now", "1 current impact.", List.of(match));
    }

    private static CommuteResponses.MatchedImpactResponse delay(String id, String lineId, String lineNumber) {
        return new CommuteResponses.MatchedImpactResponse(
            id, "delay", "current", "minor", "Delay", lineId, lineNumber, "Somewhere", null, "Delays.", "Source",
            List.of(lineId + "-segment"), List.of(),
            OffsetDateTime.parse("2026-06-05T09:40:00-04:00"), OffsetDateTime.parse("2026-06-05T09:41:00-04:00"),
            null, "active-now", OffsetDateTime.parse("2026-06-05T09:40:00-04:00"));
    }
}
