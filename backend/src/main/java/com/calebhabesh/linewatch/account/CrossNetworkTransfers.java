package com.calebhabesh.linewatch.account;

import com.calebhabesh.linewatch.arrival.schedule.GtfsCsvReader;
import com.calebhabesh.linewatch.regional.RegionalNetworkCatalog;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.Reader;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;

/**
 * Reviewed places where a cross-network commute changes between GO/UP and the TTC
 * ({@code commute/cross-network-transfers.csv}): the GO/UP station, the TTC station, the walk
 * between their platforms, and whether that walk is outside both stations.
 *
 * <p>Station ids are never matched across networks: {@code eglinton} is two different places, and
 * Bloor GO connects to Dundas West, not Bloor-Yonge. A route-choice penalty only steers which point
 * a commute uses; it is never part of a time shown to a rider.
 */
public final class CrossNetworkTransfers {
    static final String RESOURCE = "/commute/cross-network-transfers.csv";
    static final Set<String> SOURCES = Set.of("reviewed-estimate");

    private static final List<Point> POINTS = load();

    private CrossNetworkTransfers() {}

    public record Point(
        String id,
        String name,
        String regionalStationId,
        String ttcStationId,
        int walkSeconds,
        boolean outdoor,
        int routePenaltySeconds,
        String source,
        String note
    ) {
        /** This point's station on {@code networkId} ({@code ttc} or {@code regional}). */
        public String stationId(String networkId) {
            return RegionalNetworkCatalog.NETWORK_ID.equals(networkId) ? regionalStationId : ttcStationId;
        }
    }

    public static List<Point> points() {
        return POINTS;
    }

    public static Optional<Point> point(String id) {
        if (id == null || id.isBlank()) return Optional.empty();
        String wanted = id.trim();
        return POINTS.stream().filter(point -> point.id().equals(wanted)).findFirst();
    }

    static List<Point> load() {
        try (InputStream input = CrossNetworkTransfers.class.getResourceAsStream(RESOURCE)) {
            if (input == null) {
                throw new IllegalStateException("Missing cross-network transfers resource " + RESOURCE);
            }
            return parse(new InputStreamReader(input, StandardCharsets.UTF_8));
        } catch (IOException failure) {
            throw new UncheckedIOException(failure);
        }
    }

    static List<Point> parse(Reader reader) throws IOException {
        List<Point> parsed = new ArrayList<>();
        Set<String> ids = new HashSet<>();
        for (GtfsCsvReader.Row row : GtfsCsvReader.read(reader)) {
            Point point = new Point(
                required(row, "id"),
                required(row, "name"),
                required(row, "regional_station_id"),
                required(row, "ttc_station_id"),
                seconds(row, "walk_seconds"),
                Boolean.parseBoolean(required(row, "outdoor")),
                seconds(row, "route_penalty_seconds"),
                required(row, "source"),
                required(row, "note")
            );
            if (!ids.add(point.id())) {
                throw new IllegalStateException("Duplicate cross-network transfer id: " + point.id());
            }
            if (RegionalNetworkCatalog.station(point.regionalStationId()).isEmpty()) {
                throw new IllegalStateException("Cross-network transfer names an unknown GO/UP station: " + point);
            }
            if (!SOURCES.contains(point.source())) {
                throw new IllegalStateException("Cross-network transfer has an unknown source: " + point);
            }
            parsed.add(point);
        }
        return List.copyOf(parsed);
    }

    private static String required(GtfsCsvReader.Row row, String column) {
        String value = row.value(column);
        if (value.isEmpty()) {
            throw new IllegalStateException("Cross-network transfer is missing " + column + ": " + row.values());
        }
        return value;
    }

    private static int seconds(GtfsCsvReader.Row row, String column) {
        int value = Integer.parseInt(required(row, column));
        if (value < 0 || value > 1800) {
            throw new IllegalStateException("Cross-network transfer " + column + " must be 0-1800 s: " + row.values());
        }
        return value;
    }
}
