package com.calebhabesh.linewatch.surface;

import static org.assertj.core.api.Assertions.assertThat;

import com.calebhabesh.linewatch.surface.SurfaceServiceNotice.StopDetail;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/** TTC's per-route posts of one incident, with the texts TTC published. */
class SurfaceRouteCopiesTest {
    private static final OffsetDateTime T0 = OffsetDateTime.parse("2026-12-01T20:21:33Z");
    private static final String BAY_7 =
        "Buses are not stopping near Wilson Station at Bus Bay 7 while we respond to a security incident.";
    private static final StopDetail NAMED = new StopDetail("Wilson Station at Bus Bay 7", "Wilson Station at Bus Bay 7");
    private static final StopDetail POLE = new StopDetail("14803", "Wilson Station");

    private final Map<String, Set<String>> absorbed = new HashMap<>();

    @Test
    void oneIncidentPostedPerRouteIsOneNoticeNamingEveryRoute() {
        var notices = new ArrayList<SurfaceServiceNotice>();
        notices.add(new Notice("gtfsrt-81516", "96", "96 Wilson: " + BAY_7).stops(NAMED).build());
        notices.add(new Notice("gtfsrt-81515", "29", "29 Dufferin: " + BAY_7).stops(NAMED).build());
        notices.add(new Notice("gtfsrt-81517", "101", "101 Downsview Park: " + BAY_7).stops(POLE).build());
        notices.add(new Notice("gtfsrt-81523", "165", "165 Weston Rd North: " + BAY_7).stops(NAMED).build());
        // Live Alerts leaves the route out of the title.
        notices.add(new Notice("81525", "929", BAY_7).stops(NAMED).advisory().build());

        assertThat(SurfaceRouteCopies.fold(notices, absorbed)).singleElement().satisfies(notice -> {
            assertThat(notice.id()).isEqualTo("ttc-surface-gtfsrt-81515");
            assertThat(notice.title()).isEqualTo(BAY_7);
            assertThat(notice.routeIds()).containsExactly("29", "96", "101", "165", "929");
            assertThat(notice.alertClass()).isEqualTo(SurfaceServiceNotice.SERVICE_ALERT);
            // The copy with the pole's number is the one the map can place.
            assertThat(notice.stops()).containsExactly(POLE);
        });
        assertThat(absorbed).containsOnlyKeys("ttc-surface-gtfsrt-81515");
        assertThat(absorbed.get("ttc-surface-gtfsrt-81515")).containsExactlyInAnyOrder("ttc-surface-gtfsrt-81516",
            "ttc-surface-gtfsrt-81517", "ttc-surface-gtfsrt-81523", "ttc-surface-81525");
    }

    @Test
    void oneRoutesNoticePostedTwiceKeepsItsTitle() {
        String title = "82 Rosedale: Detour northbound via Yonge St and Crescent Rd due to a collision.";
        assertThat(fold(new Notice("gtfsrt-81662", "82", title).build(), new Notice("gtfsrt-81663", "82", title).build()))
            .singleElement().satisfies(notice -> {
                assertThat(notice.id()).isEqualTo("ttc-surface-gtfsrt-81662");
                assertThat(notice.title()).isEqualTo(title);
                assertThat(notice.routeIds()).containsExactly("82");
            });
    }

    @Test
    void anExpressRouteOnTheSameDetourFoldsThoughItListsOtherStops() {
        String detour = "Detour eastbound via Mcnicoll Ave and Brimley Rd due to a collision.";
        var local = new Notice("gtfsrt-81603", "39", "39 Finch East: " + detour)
            .stops(new StopDetail("2510", "Finch Ave East at Midland Ave"), new StopDetail("2565", "Finch Ave East at Brimley Rd"),
                new StopDetail("2497", "Finch Ave East at Kennedy Rd")).build();
        var express = new Notice("gtfsrt-81604", "939", "939 Finch Express: " + detour)
            .stops(new StopDetail("2488", "Finch Ave East at Warden Ave")).build();

        assertThat(fold(express, local)).singleElement().satisfies(notice -> {
            assertThat(notice.routeIds()).containsExactly("39", "939");
            assertThat(notice.stops()).isEqualTo(local.stops());
        });
    }

    @Test
    void namesSeveralRoutesBeforeTheColon() {
        assertThat(SurfaceRouteCopies.withoutRoutePrefix("504 King, 304 King: will divert from King St West at Shaw St"))
            .isEqualTo("will divert from King St West at Shaw St");
        assertThat(SurfaceRouteCopies.withoutRoutePrefix("504A King: Detour via Queen St")).isEqualTo("Detour via Queen St");
        assertThat(SurfaceRouteCopies.withoutRoutePrefix("To Leslie Station Via Laird Station – Temporary route change"))
            .isEqualTo("To Leslie Station Via Laird Station – Temporary route change");
        assertThat(SurfaceRouteCopies.withoutRoutePrefix("29 Dufferin buses run from 9:30 a.m."))
            .isEqualTo("29 Dufferin buses run from 9:30 a.m.");
    }

    @Test
    void textWithoutAPlaceFoldsOnlyByLinkOrStop() {
        String vague = "Detour via due to construction.";
        String king = "https://files.ttc.ca/public-images/king.gif";
        String bathurst = "https://files.ttc.ca/public-images/bathurst.gif";
        assertThat(fold(
            new Notice("gtfsrt-78198", "504", "504 King: " + vague).streetcar().url(king).build(),
            new Notice("gtfsrt-78199", "304", "304 King: " + vague).streetcar().url(king).build(),
            new Notice("gtfsrt-78201", "511", "511 Bathurst: " + vague).streetcar().url(bathurst).build()
        )).extracting(SurfaceServiceNotice::routeIds).containsExactly(List.of("304", "504"), List.of("511"));

        assertThat(fold(new Notice("1", "7", "7 Bathurst: " + vague).build(), new Notice("2", "29", "29 Dufferin: " + vague).build()))
            .hasSize(2);
        assertThat(fold(new Notice("1", "7", "7 Bathurst: " + vague).stops(POLE).build(),
            new Notice("2", "29", "29 Dufferin: " + vague).stops(POLE).build())).hasSize(1);
    }

    @Test
    void plannedChangesOnDifferentPagesStaySeparate() {
        String title = "– Temporary route change due to road closure at Finch Station";
        assertThat(fold(
            new Notice("gtfsrt-advisory-a", "39", title).url("https://www.ttc.ca/service-advisories/Service-Changes/39-a").build(),
            new Notice("gtfsrt-advisory-b", "53", title).url("https://www.ttc.ca/service-advisories/Service-Changes/53-b").build()
        )).hasSize(2);
    }

    @Test
    void otherDirectionsServicesTimesOrDetailsStaySeparate() {
        var base = new Notice("1", "29", "29 Dufferin: " + BAY_7).direction("Northbound").build();
        assertThat(fold(base, new Notice("2", "96", "96 Wilson: " + BAY_7).direction("Southbound").build())).hasSize(2);
        assertThat(fold(base, new Notice("2", "504", "504 King: " + BAY_7).streetcar().build())).hasSize(2);
        assertThat(fold(base, new Notice("2", "96", "96 Wilson: " + BAY_7).category("detour").build())).hasSize(2);
        assertThat(fold(new Notice("1", "29", "29 Dufferin: " + BAY_7).description("Use Bay 5.").build(),
            new Notice("2", "96", "96 Wilson: " + BAY_7).description("Use Bay 9.").build())).hasSize(2);
    }

    @Test
    void aNoticePostedAgainForEachDayItNamesIsOneNotice() {
        String cne = "510 Spadina: No service between Queens Quay Loop at Lower Spadina Ave and Union Station Streetcar "
            + "Platform daily from 9:30 a.m. to 11:59 p.m., Aug. 21 to Sept. 7, due to the CNE.";
        assertThat(fold(new Notice("gtfsrt-74846", "510", cne).streetcar().window(T0, T0.plusHours(14)).build(),
            new Notice("gtfsrt-74848", "510", cne).streetcar().window(T0.plusDays(1), T0.plusDays(1).plusHours(14)).build()))
            .singleElement().satisfies(notice -> {
                assertThat(notice.title()).isEqualTo(cne);
                assertThat(notice.activePeriodStart()).isEqualTo(T0);
                assertThat(notice.activePeriodEnd()).isEqualTo(T0.plusDays(1).plusHours(14));
            });
    }

    @Test
    void theMergedNoticeEndsWithTheLastCopyOrStatesNoEnd() {
        // Each route's copy ends with its last trip.
        assertThat(fold(new Notice("1", "20", "20 Cliffside: " + BAY_7).window(T0, T0.plusHours(6)).build(),
            new Notice("2", "113", "113 Danforth: " + BAY_7).window(T0, T0.plusHours(7)).build()))
            .singleElement().satisfies(notice -> assertThat(notice.activePeriodEnd()).isEqualTo(T0.plusHours(7)));
        assertThat(fold(new Notice("1", "29", "29 Dufferin: " + BAY_7).window(T0.plusSeconds(6), T0.plusHours(2)).build(),
            new Notice("2", "96", "96 Wilson: " + BAY_7).window(T0, null).build()))
            .singleElement().satisfies(notice -> {
                assertThat(notice.activePeriodStart()).isEqualTo(T0);
                assertThat(notice.activePeriodEnd()).isNull();
            });
    }

    private List<SurfaceServiceNotice> fold(SurfaceServiceNotice... notices) {
        return SurfaceRouteCopies.fold(List.of(notices), absorbed);
    }

    private static final class Notice {
        private final String sourceId;
        private final String route;
        private final String title;
        private String category = "bypass";
        private String routeType = "Bus";
        private String description = "";
        private String url = "";
        private String direction;
        private String alertClass = SurfaceServiceNotice.SERVICE_ALERT;
        private OffsetDateTime start = T0;
        private OffsetDateTime end;
        private List<StopDetail> stops = List.of();

        Notice(String sourceId, String route, String title) {
            this.sourceId = sourceId;
            this.route = route;
            this.title = title;
        }

        Notice category(String value) { category = value; return this; }
        Notice streetcar() { routeType = "Streetcar"; return this; }
        Notice description(String value) { description = value; return this; }
        Notice url(String value) { url = value; return this; }
        Notice direction(String value) { direction = value; return this; }
        Notice advisory() { alertClass = SurfaceServiceNotice.SERVICE_ADVISORY; return this; }
        Notice window(OffsetDateTime from, OffsetDateTime until) { start = from; end = until; return this; }
        Notice stops(StopDetail... values) { stops = List.of(values); return this; }

        SurfaceServiceNotice build() {
            return new SurfaceServiceNotice("ttc-surface-" + sourceId, sourceId, category, routeType, title, description,
                title, url, "NO_SERVICE", "No Service", direction, "POLICE_ACTIVITY", "Security incident", start, end,
                T0.plusMinutes(1), true, "{}", List.of(route), stops, alertClass);
        }
    }
}
