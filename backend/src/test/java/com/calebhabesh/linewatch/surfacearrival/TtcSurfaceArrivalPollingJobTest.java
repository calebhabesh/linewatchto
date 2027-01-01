package com.calebhabesh.linewatch.surfacearrival;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.same;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import java.net.URI;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;

class TtcSurfaceArrivalPollingJobTest {
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-08-14T14:00:00Z"), ZoneOffset.UTC);
    private static final URI COMBINED_FEED = URI.create("https://gtfsrt.ttc.ca/trips/update?format=text");

    private final SurfaceArrivalProperties properties = new SurfaceArrivalProperties();
    private final TtcSurfaceArrivalClient client = mock(TtcSurfaceArrivalClient.class);
    private final TtcSurfaceTripUpdateParser parser = mock(TtcSurfaceTripUpdateParser.class);
    private final TtcSurfaceArrivalIndexer indexer = mock(TtcSurfaceArrivalIndexer.class);
    private final TtcSurfaceArrivalCache cache = mock(TtcSurfaceArrivalCache.class);
    private final TtcSurfaceArrivalPollingJob job = new TtcSurfaceArrivalPollingJob(
        properties, client, parser, indexer, cache, CLOCK
    );

    @Test
    void disabledPollDoesNotFetchFeed() {
        job.refresh();

        verify(client, never()).fetch(COMBINED_FEED);
    }

    @Test
    void fetchesCombinedFeedOnceAndIndexesBothModes() {
        properties.setTtcEnabled(true);
        TtcSurfaceTripUpdateParser.Feed feed = new TtcSurfaceTripUpdateParser.Feed(null, List.of());
        OffsetDateTime indexedAt = OffsetDateTime.now(CLOCK);
        TtcSurfaceArrivalSnapshot bus = snapshot("bus", indexedAt);
        TtcSurfaceArrivalSnapshot streetcar = snapshot("streetcar", indexedAt);
        when(client.fetch(COMBINED_FEED)).thenReturn("combined-feed");
        when(parser.parse("combined-feed")).thenReturn(feed);
        when(indexer.index("bus", feed, indexedAt)).thenReturn(bus);
        when(indexer.index("streetcar", feed, indexedAt)).thenReturn(streetcar);

        job.refresh();

        verify(client, times(1)).fetch(COMBINED_FEED);
        verify(indexer).index("bus", feed, indexedAt);
        verify(indexer).index("streetcar", feed, indexedAt);
        verify(cache).replace(same(bus));
        verify(cache).replace(same(streetcar));
    }

    @Test
    void normalPollLogsIndexingAtDebugNotInfo() {
        properties.setTtcEnabled(true);
        TtcSurfaceTripUpdateParser.Feed feed = new TtcSurfaceTripUpdateParser.Feed(null, List.of());
        OffsetDateTime indexedAt = OffsetDateTime.now(CLOCK);
        when(client.fetch(COMBINED_FEED)).thenReturn("combined-feed");
        when(parser.parse("combined-feed")).thenReturn(feed);
        when(indexer.index("bus", feed, indexedAt)).thenReturn(snapshot("bus", indexedAt));
        when(indexer.index("streetcar", feed, indexedAt)).thenReturn(snapshot("streetcar", indexedAt));

        List<ILoggingEvent> infoEvents = captureLogs(Level.INFO, job::refresh);
        assertThat(infoEvents).isEmpty();

        List<ILoggingEvent> debugEvents = captureLogs(Level.DEBUG, job::refresh);
        assertThat(debugEvents)
            .extracting(ILoggingEvent::getLevel, ILoggingEvent::getFormattedMessage)
            .containsExactly(
                tuple(Level.DEBUG, "Indexed 0 TTC bus station-connection arrivals"),
                tuple(Level.DEBUG, "Indexed 0 TTC streetcar station-connection arrivals")
            );
    }

    @Test
    void refreshAndModeIndexingFailuresStillLogWarnings() {
        properties.setTtcEnabled(true);
        TtcSurfaceTripUpdateParser.Feed feed = new TtcSurfaceTripUpdateParser.Feed(null, List.of());
        OffsetDateTime indexedAt = OffsetDateTime.now(CLOCK);
        TtcSurfaceArrivalSnapshot streetcar = snapshot("streetcar", indexedAt);
        when(client.fetch(COMBINED_FEED)).thenReturn("combined-feed");
        when(parser.parse("combined-feed")).thenReturn(feed);
        when(indexer.index("bus", feed, indexedAt)).thenThrow(new IllegalStateException("index failed"));
        when(indexer.index("streetcar", feed, indexedAt)).thenReturn(streetcar);

        List<ILoggingEvent> indexFailureEvents = captureLogs(Level.INFO, job::refresh);
        assertThat(indexFailureEvents)
            .extracting(ILoggingEvent::getLevel, ILoggingEvent::getFormattedMessage)
            .containsExactly(tuple(Level.WARN, "Failed to index TTC bus trip updates"));
        verify(cache).replace(same(streetcar));

        when(client.fetch(COMBINED_FEED)).thenThrow(new IllegalStateException("fetch failed"));

        List<ILoggingEvent> fetchFailureEvents = captureLogs(Level.INFO, job::refresh);
        assertThat(fetchFailureEvents)
            .extracting(ILoggingEvent::getLevel, ILoggingEvent::getFormattedMessage)
            .containsExactly(tuple(
                Level.WARN, "Failed to refresh TTC bus and streetcar trip updates"
            ));
    }

    private List<ILoggingEvent> captureLogs(Level level, Runnable action) {
        Logger logger = (Logger) LoggerFactory.getLogger(TtcSurfaceArrivalPollingJob.class);
        Level previousLevel = logger.getLevel();
        boolean previousAdditive = logger.isAdditive();
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        logger.setAdditive(false);
        logger.setLevel(level);
        try {
            action.run();
            return List.copyOf(appender.list);
        } finally {
            logger.detachAppender(appender);
            appender.stop();
            logger.setAdditive(previousAdditive);
            logger.setLevel(previousLevel);
        }
    }

    private TtcSurfaceArrivalSnapshot snapshot(String mode, OffsetDateTime indexedAt) {
        return new TtcSurfaceArrivalSnapshot(mode, null, indexedAt, true, Set.of(), List.of());
    }
}
