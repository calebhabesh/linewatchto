package com.calebhabesh.linewatch.ingestion;

import com.calebhabesh.linewatch.surface.GtfsRtServiceAlertTextParser;
import com.calebhabesh.linewatch.surface.TtcAdvisoryIds;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.SocketTimeoutException;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

@Component
public class TtcAlertClient {
    private static final Logger log = LoggerFactory.getLogger(TtcAlertClient.class);
    // Every GTFS-RT feed message, even one with no alerts, starts with this header field.
    private static final String GTFS_RT_FEED_HEADER = "gtfs_realtime_version";

    private final RestClient restClient;
    private final ObjectMapper objectMapper;
    private final AlertIngestionProperties properties;
    private final GtfsRtServiceAlertTextParser gtfsRtServiceAlertTextParser;

    public TtcAlertClient(
        RestClient ttcAlertRestClient,
        ObjectMapper objectMapper,
        AlertIngestionProperties properties,
        GtfsRtServiceAlertTextParser gtfsRtServiceAlertTextParser
    ) {
        this.restClient = ttcAlertRestClient;
        this.objectMapper = objectMapper;
        this.properties = properties;
        this.gtfsRtServiceAlertTextParser = gtfsRtServiceAlertTextParser;
    }

    public TtcAlertFeed fetch() {
        try {
            String body = restClient.get()
                .uri(properties.getUrl())
                .retrieve()
                .body(String.class);
            TtcAlertFeed feed = parse(body);
            GtfsRtSupplement supplement = fetchGtfsRtSupplement();

            List<TtcFetchedRecord> routes = new ArrayList<>(feed.routes());
            routes.addAll(supplement.records());
            return new TtcAlertFeed(
                feed.lastUpdated(),
                List.copyOf(routes),
                feed.accessibility(),
                feed.siteWideAnnouncements(),
                feed.generalAnnouncements(),
                feed.unparsed(),
                supplement.complete()
            );
        } catch (TtcAlertClientException exception) {
            throw exception;
        } catch (RestClientResponseException exception) {
            throw new TtcAlertClientException(
                "TTC Live Alerts returned HTTP " + exception.getStatusCode().value(),
                exception,
                TtcSourceFetchStatus.HTTP_ERROR,
                exception.getStatusCode().value()
            );
        } catch (Exception exception) {
            throw new TtcAlertClientException(
                "Unable to fetch TTC Live Alerts",
                exception,
                containsSocketTimeout(exception)
                    ? TtcSourceFetchStatus.TIMEOUT
                    : TtcSourceFetchStatus.REQUEST_ERROR,
                null
            );
        }
    }

    TtcAlertFeed parse(String body) {
        try {
            JsonNode root = objectMapper.readTree(body);
            if (root == null || !root.isObject()) {
                throw TtcAlertClientException.invalidResponse("TTC Live Alerts payload must be an object");
            }
            List<TtcAlertFeed.UnparsedRecord> unparsed = new ArrayList<>();
            return new TtcAlertFeed(
                parseOptionalTimestamp(root.get("lastUpdated")),
                parseSection(root, "routes", TtcAlertFeed.ROUTES, unparsed),
                parseSection(root, "accessibility", TtcAlertFeed.ACCESSIBILITY, unparsed),
                combine(
                    parseOptionalSection(root, "siteWide", TtcAlertFeed.SITE_WIDE_ANNOUNCEMENTS, unparsed),
                    parseOptionalSection(root, "siteWideCustom", TtcAlertFeed.SITE_WIDE_ANNOUNCEMENTS, unparsed)
                ),
                parseOptionalSection(root, "generalCustom", TtcAlertFeed.GENERAL_ANNOUNCEMENTS, unparsed),
                unparsed
            );
        } catch (TtcAlertClientException exception) {
            throw exception;
        } catch (Exception exception) {
            throw TtcAlertClientException.invalidResponse("Unable to parse TTC Live Alerts payload", exception);
        }
    }

    private List<TtcFetchedRecord> parseSection(
        JsonNode root,
        String section,
        String stagingSection,
        List<TtcAlertFeed.UnparsedRecord> unparsed
    ) {
        JsonNode records = root.get(section);
        if (records == null || !records.isArray()) {
            throw TtcAlertClientException.invalidResponse("TTC Live Alerts payload requires array: " + section);
        }
        List<TtcFetchedRecord> parsed = new ArrayList<>();
        for (JsonNode node : records) {
            parseInto(node, stagingSection, parsed, unparsed);
        }
        return List.copyOf(parsed);
    }

    // One record of an unexpected shape must not fail the whole feed (a missing or malformed
    // section still does). Its ID, when readable, lets the run keep that record's last-good rows.
    private void parseInto(
        JsonNode node,
        String stagingSection,
        List<TtcFetchedRecord> parsed,
        List<TtcAlertFeed.UnparsedRecord> unparsed
    ) {
        try {
            parsed.add(parseRecord(node));
        } catch (Exception exception) {
            JsonNode id = node == null ? null : node.get("id");
            String sourceId = id == null || id.isNull() || id.isContainer() ? null : id.asText();
            String message = exception instanceof tools.jackson.core.JacksonException jackson
                ? jackson.getOriginalMessage()
                : exception.getMessage();
            unparsed.add(new TtcAlertFeed.UnparsedRecord(stagingSection, sourceId,
                message == null ? exception.getClass().getSimpleName() : message));
        }
    }

    private List<TtcFetchedRecord> parseOptionalSection(
        JsonNode root,
        String section,
        String stagingSection,
        List<TtcAlertFeed.UnparsedRecord> unparsed
    ) {
        JsonNode records = root.get(section);
        if (records == null || records.isNull()) {
            return List.of();
        }
        if (records.isObject()) {
            List<TtcFetchedRecord> single = new ArrayList<>();
            parseInto(records, stagingSection, single, unparsed);
            return List.copyOf(single);
        }
        if (!records.isArray()) {
            throw TtcAlertClientException.invalidResponse(
                "TTC Live Alerts optional section must be an object, array, or null: " + section
            );
        }
        List<TtcFetchedRecord> parsed = new ArrayList<>();
        for (JsonNode node : records) {
            parseInto(node, stagingSection, parsed, unparsed);
        }
        return List.copyOf(parsed);
    }

    private TtcFetchedRecord parseRecord(JsonNode node) throws Exception {
        return new TtcFetchedRecord(
            objectMapper.treeToValue(node, TtcAlertRecord.class),
            objectMapper.writeValueAsString(node)
        );
    }

    private List<TtcFetchedRecord> combine(
        List<TtcFetchedRecord> first,
        List<TtcFetchedRecord> second
    ) {
        List<TtcFetchedRecord> combined = new ArrayList<>(first);
        combined.addAll(second);
        return List.copyOf(combined);
    }

    private OffsetDateTime parseOptionalTimestamp(JsonNode node) {
        return node == null || node.isNull() ? null : TtcAlertTimes.parse(node.asText());
    }

    /**
     * The supplement is incomplete when any configured feed fails or answers with something that
     * is not a GTFS-RT feed message. Its records are still used, but the application keeps the
     * last-good notices it could not confirm instead of reading the outage as their end.
     */
    private GtfsRtSupplement fetchGtfsRtSupplement() {
        if (!properties.isSurfaceGtfsRtEnabled()) {
            return new GtfsRtSupplement(List.of(), true);
        }

        List<TtcFetchedRecord> records = new ArrayList<>();
        boolean complete = true;
        for (URI url : properties.getSurfaceGtfsRtUrls()) {
            List<TtcFetchedRecord> fetched = fetchGtfsRtServiceAlertRecords(url);
            if (fetched == null) {
                complete = false;
            } else {
                records.addAll(fetched);
            }
        }
        return new GtfsRtSupplement(TtcAdvisoryIds.stable(List.copyOf(records)), complete);
    }

    /** The feed's surface records, or null when it could not be read. */
    private List<TtcFetchedRecord> fetchGtfsRtServiceAlertRecords(URI url) {
        try {
            String body = restClient.get()
                .uri(url)
                .retrieve()
                .body(String.class);
            if (body == null || !body.contains(GTFS_RT_FEED_HEADER)) {
                log.warn("TTC GTFS-RT service-alert supplement from {} is not a GTFS-RT feed message", url);
                return null;
            }
            return gtfsRtServiceAlertTextParser.parse(body).stream()
                .filter(this::isSurfaceServiceAlertRecord)
                .toList();
        } catch (Exception exception) {
            log.warn("Unable to fetch TTC GTFS-RT service-alert supplement from {}", url, exception);
            return null;
        }
    }

    private record GtfsRtSupplement(List<TtcFetchedRecord> records, boolean complete) {}

    private boolean isSurfaceServiceAlertRecord(TtcFetchedRecord fetched) {
        if (fetched == null || fetched.record() == null || fetched.record().routeType() == null) {
            return false;
        }
        String routeType = fetched.record().routeType().toLowerCase(Locale.ROOT);
        return routeType.contains("bus")
            || routeType.contains("streetcar")
            || routeType.equals("surface");
    }

    private boolean containsSocketTimeout(Throwable failure) {
        Throwable current = failure;
        while (current != null) {
            if (current instanceof SocketTimeoutException) {
                return true;
            }
            current = current.getCause();
        }
        return false;
    }
}
