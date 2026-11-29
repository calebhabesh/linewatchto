package com.calebhabesh.linewatch.commute;

import com.calebhabesh.linewatch.arrival.schedule.GtfsCsvReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import org.springframework.stereotype.Component;

/**
 * Reviewed transfer rules (`commute/transfer-rules.csv`): the walk between two lines at a station
 * where the published feeds give none, or give a wrong one, and any route-choice penalty.
 *
 * <p>Resolution for a transfer walk, most authoritative first: the most specific rule marked
 * {@code replaces_feed}; the walk the feed's own data gives (TTC pathways); the most specific
 * matching rule; the network default (station {@code *}). A penalty only steers which route is
 * chosen; it is never part of a time shown to a rider.
 */
@Component
public class CommuteTransferRules {
    static final String RESOURCE = "/commute/transfer-rules.csv";
    static final Set<String> SOURCES = Set.of("reviewed-estimate", "metrolinx-gtfs-transfers");
    static final Set<String> NETWORKS = Set.of("ttc", "regional");
    static final Set<String> DIRECTIONS = Set.of("*", "northbound", "southbound", "eastbound", "westbound");

    private final List<Rule> rules;

    public CommuteTransferRules() {
        this(load());
    }

    CommuteTransferRules(List<Rule> rules) {
        this.rules = List.copyOf(rules);
    }

    public List<Rule> rules() {
        return rules;
    }

    /** The most specific rule for this transfer; {@code replacingFeedOnly} limits it to feed corrections. */
    public Optional<Rule> match(Transfer transfer, boolean replacingFeedOnly) {
        return rules.stream()
            .filter(rule -> !replacingFeedOnly || rule.replacesFeed())
            .filter(rule -> rule.matches(transfer))
            .max(Comparator.comparingInt(Rule::specificity));
    }

    /** Route-choice penalty of the most specific matching rule (0 when none). */
    public int penaltySeconds(Transfer transfer) {
        return match(transfer, false).map(Rule::routePenaltySeconds).orElse(0);
    }

    /** A change of train at a station: the line (and compass direction) arrived on and departed on. */
    public record Transfer(
        String networkId,
        String stationId,
        String fromLineId,
        String fromDirection,
        String toLineId,
        String toDirection
    ) {}

    public record Rule(
        String networkId,
        String stationId,
        String fromLineId,
        String fromDirection,
        String toLineId,
        String toDirection,
        int walkSeconds,
        int routePenaltySeconds,
        boolean replacesFeed,
        String source,
        String note
    ) {
        boolean matches(Transfer transfer) {
            return networkId.equals(transfer.networkId())
                && field(stationId, transfer.stationId())
                && field(fromLineId, transfer.fromLineId())
                && field(fromDirection, transfer.fromDirection())
                && field(toLineId, transfer.toLineId())
                && field(toDirection, transfer.toDirection());
        }

        /** A named station outranks any number of named lines or directions. */
        int specificity() {
            return ("*".equals(stationId) ? 0 : 16)
                + ("*".equals(fromLineId) ? 0 : 4)
                + ("*".equals(toLineId) ? 0 : 4)
                + ("*".equals(fromDirection) ? 0 : 1)
                + ("*".equals(toDirection) ? 0 : 1);
        }

        private static boolean field(String rule, String value) {
            return "*".equals(rule) || rule.equals(value);
        }
    }

    static List<Rule> load() {
        try (InputStream input = CommuteTransferRules.class.getResourceAsStream(RESOURCE)) {
            if (input == null) {
                throw new IllegalStateException("Missing transfer rules resource " + RESOURCE);
            }
            return parse(new InputStreamReader(input, StandardCharsets.UTF_8));
        } catch (IOException failure) {
            throw new UncheckedIOException(failure);
        }
    }

    static List<Rule> parse(java.io.Reader reader) throws IOException {
        List<Rule> parsed = new ArrayList<>();
        for (GtfsCsvReader.Row row : GtfsCsvReader.read(reader)) {
            Rule rule = new Rule(
                required(row, "network_id"),
                required(row, "station_id"),
                required(row, "from_line_id"),
                required(row, "from_direction").toLowerCase(Locale.ROOT),
                required(row, "to_line_id"),
                required(row, "to_direction").toLowerCase(Locale.ROOT),
                seconds(row, "walk_seconds"),
                seconds(row, "route_penalty_seconds"),
                Boolean.parseBoolean(required(row, "replaces_feed")),
                required(row, "source"),
                required(row, "note")
            );
            if (!NETWORKS.contains(rule.networkId())) {
                throw new IllegalStateException("Transfer rule has an unknown network: " + rule);
            }
            if (!SOURCES.contains(rule.source())) {
                throw new IllegalStateException("Transfer rule has an unknown source: " + rule);
            }
            if (!DIRECTIONS.contains(rule.fromDirection()) || !DIRECTIONS.contains(rule.toDirection())) {
                throw new IllegalStateException("Transfer rule has an unknown direction: " + rule);
            }
            parsed.add(rule);
        }
        for (String network : NETWORKS) {
            boolean hasDefault = parsed.stream().anyMatch(rule -> rule.networkId().equals(network)
                && rule.specificity() == 0);
            if (!hasDefault) {
                throw new IllegalStateException("Transfer rules need a default (all-*) row for " + network);
            }
        }
        return parsed;
    }

    private static String required(GtfsCsvReader.Row row, String column) {
        String value = row.value(column);
        if (value.isEmpty()) {
            throw new IllegalStateException("Transfer rule is missing " + column + ": " + row.values());
        }
        return value;
    }

    private static int seconds(GtfsCsvReader.Row row, String column) {
        int value = Integer.parseInt(required(row, column));
        if (value < 0 || value > 1800) {
            throw new IllegalStateException("Transfer rule " + column + " must be 0-1800 s: " + row.values());
        }
        return value;
    }
}
