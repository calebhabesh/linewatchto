package com.calebhabesh.linewatch.stationnotice;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.stationnotice.TtcStationNoticeMonitorStore.KnownStation;
import com.calebhabesh.linewatch.stationnotice.TtcStationNoticeMonitorStore.PageNotice;
import com.calebhabesh.linewatch.stationnotice.TtcStationNoticeMonitorStore.PageObservation;
import com.calebhabesh.linewatch.stationnotice.TtcStationNoticeMonitorStore.RunCompletion;
import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Captor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class TtcStationNoticeMonitorServiceTest {
    private static final URI ROOT = URI.create("https://www.ttc.ca/sitemap.xml");
    private static final URI CHILD = URI.create("https://www.ttc.ca/sitemap-1.xml");
    private static final URI WARDEN = URI.create("https://www.ttc.ca/subway-stations/warden-station");
    private static final OffsetDateTime NOW = OffsetDateTime.parse("2026-08-31T17:00:00Z");
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-08-31T17:00:00Z"), ZoneOffset.UTC);

    @Mock private TtcStationNoticeClient client;
    @Mock private TtcStationNoticeMonitorStore store;
    @Mock private TtcStationNoticeService noticeService;
    @Captor private ArgumentCaptor<List<PageNotice>> published;
    private TtcStationNoticeMonitorProperties properties;
    private TtcStationNoticeMonitorService service;

    @BeforeEach
    void setUp() {
        properties = new TtcStationNoticeMonitorProperties();
        properties.setRequestDelay(Duration.ZERO);
        service = new TtcStationNoticeMonitorService(
            client,
            new TtcStationSitemapParser(),
            new TtcStationPageNoticeParser(),
            store,
            properties,
            CLOCK,
            noticeService
        );
        when(store.startRun(any())).thenReturn(41L);
        when(store.findKnownStations()).thenReturn(List.of(new KnownStation("warden", "Warden")));
        when(client.fetch(ROOT)).thenReturn("""
            <sitemapindex><sitemap><loc>https://www.ttc.ca/sitemap-1.xml</loc></sitemap></sitemapindex>
            """);
        when(client.fetch(CHILD)).thenReturn("""
            <urlset><url><loc>https://www.ttc.ca/subway-stations/warden-station</loc><lastmod>2026-07-30</lastmod></url></urlset>
            """);
    }

    @Test
    void publishesWhatThePageSaysWithoutReview() {
        when(client.fetch(WARDEN)).thenReturn(page("""
            <p>The bus terminal is closed for construction until October 4, 2026.</p>
            <a href="/riding-the-ttc/Updates/Warden">Details</a>
            """));

        service.monitorNow();

        verify(store).publish(eq("warden"), published.capture(), eq(NOW));
        PageNotice notice = published.getValue().getFirst();
        assertThat(notice.id()).startsWith("ttc-page-warden-");
        assertThat(notice.category()).isEqualTo("construction");
        assertThat(notice.text()).startsWith("The bus terminal is closed for construction");
        assertThat(notice.sourceUrl()).isEqualTo("https://www.ttc.ca/riding-the-ttc/Updates/Warden");
        assertThat(notice.effectiveEnd()).isEqualTo(LocalDate.parse("2026-10-04"));
        verify(store).saveObservation(any(PageObservation.class));
        assertThat(completion().status()).isEqualTo("succeeded");
        assertThat(completion().pagesFetched()).isEqualTo(1);
        assertThat(completion().noticeChanges()).isEqualTo(1);
    }

    @Test
    void readsAPageAgainThoughTheSitemapDateHasNotMoved() {
        when(store.findObservation("warden")).thenReturn(Optional.of(observedAt(NOW.minusHours(23))));
        when(client.fetch(WARDEN)).thenReturn(page("<p>The east entrance is closed.</p>"));

        service.monitorNow();

        verify(store).publish(eq("warden"), published.capture(), eq(NOW));
        assertThat(published.getValue()).extracting(PageNotice::text).containsExactly("The east entrance is closed.");
    }

    @Test
    void aRestartSoonAfterARunDoesNotReadThePagesAgain() {
        when(store.findObservation("warden")).thenReturn(Optional.of(observedAt(NOW.minusHours(1))));

        service.monitorNow();

        verify(client, never()).fetch(WARDEN);
        verify(store, never()).publish(anyString(), any(), any());
        assertThat(completion().pagesUnchanged()).isEqualTo(1);
    }

    @Test
    void takesDownANoticeThePageNoLongerHasAndNeverListsAGreeting() {
        when(store.findActiveNotices("warden")).thenReturn(Map.of("ttc-page-warden-old", NOW.minusDays(9)));
        when(client.fetch(WARDEN)).thenReturn(page("<p><strong>Welcome to Warden Station</strong></p><p>It is open.</p>"));

        service.monitorNow();

        verify(store).publish("warden", List.of(), NOW);
        assertThat(completion().noticeChanges()).isEqualTo(1);
    }

    @Test
    void anUnreadablePageTakesNothingDown() {
        when(client.fetch(WARDEN)).thenReturn("<main><h1>Temporarily unavailable</h1></main>");

        service.monitorNow();

        verify(store, never()).publish(anyString(), any(), any());
        verify(store, never()).saveObservation(any());
        assertThat(completion().status()).isEqualTo("partial");
        assertThat(completion().pageFailures()).isEqualTo(1);
    }

    @Test
    void aDateWithoutAYearStaysAnchoredToWhenTheNoticeWasFirstSeen() {
        String html = page("<p>Work will take place on February 2.</p>");
        when(client.fetch(WARDEN)).thenReturn(html);
        service.monitorNow();
        verify(store).publish(eq("warden"), published.capture(), eq(NOW));
        String id = published.getValue().getFirst().id();
        assertThat(published.getValue().getFirst().effectiveEnd()).isEqualTo(LocalDate.parse("2027-02-02"));

        when(store.findActiveNotices("warden")).thenReturn(Map.of(id, OffsetDateTime.parse("2026-02-01T12:00:00Z")));
        service.monitorNow();
        verify(store, org.mockito.Mockito.times(2)).publish(eq("warden"), published.capture(), eq(NOW));
        assertThat(published.getValue().getFirst().effectiveEnd()).isEqualTo(LocalDate.parse("2026-02-02"));
    }

    @Test
    void readsOnePageForAStationTheSitemapListsTwice() {
        when(client.fetch(CHILD)).thenReturn("""
            <urlset>
              <url><loc>https://www.ttc.ca/subway-stations/warden</loc></url>
              <url><loc>https://www.ttc.ca/subway-stations/warden-station</loc></url>
            </urlset>
            """);
        when(client.fetch(WARDEN)).thenReturn(page("<p>The east entrance is closed.</p>"));

        service.monitorNow();

        verify(client, never()).fetch(URI.create("https://www.ttc.ca/subway-stations/warden"));
        assertThat(completion().mappedStationPages()).isEqualTo(1);
    }

    @Test
    void invalidatesStationNoticeCacheWhenPublishingAndSkipsInvalidationOnFailureOrSkip() {
        when(client.fetch(WARDEN)).thenReturn(page("<p>The east entrance is closed.</p>"));

        service.monitorNow();

        verify(noticeService).invalidate("warden");
    }

    @Test
    void doesNotInvalidateStationNoticeCacheWhenPageIsUnreadable() {
        when(client.fetch(WARDEN)).thenReturn("<main><h1>Temporarily unavailable</h1></main>");

        service.monitorNow();

        verify(noticeService, never()).invalidate(anyString());
    }

    @Test
    void sixArgumentConstructorWorksWithoutNoticeService() {
        TtcStationNoticeMonitorService standalone = new TtcStationNoticeMonitorService(
            client,
            new TtcStationSitemapParser(),
            new TtcStationPageNoticeParser(),
            store,
            properties,
            CLOCK
        );
        when(client.fetch(WARDEN)).thenReturn(page("<p>The east entrance is closed.</p>"));

        standalone.monitorNow();

        verify(store).publish(eq("warden"), published.capture(), eq(NOW));
    }

    private RunCompletion completion() {
        ArgumentCaptor<RunCompletion> completion = ArgumentCaptor.forClass(RunCompletion.class);
        verify(store, org.mockito.Mockito.atLeastOnce()).finishRun(eq(41L), completion.capture());
        return completion.getValue();
    }

    private PageObservation observedAt(OffsetDateTime checkedAt) {
        return new PageObservation(
            "warden", WARDEN.toString(), LocalDate.parse("2026-07-30"), "page-hash", checkedAt, checkedAt
        );
    }

    private String page(String notice) {
        return "<main><div class='component rich-text u-bt--red'><div class='component-content'>" + notice
            + "</div></div><h2 class='subway-station-heading'>Station features</h2></main>";
    }
}
