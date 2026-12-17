package com.calebhabesh.linewatch.regional;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;

/**
 * Closed sections of a GO/UP line.
 *
 * <p>A classification's span list holds consecutive station pairs, one pair per closed section:
 * {@code [a, b]} is one section and {@code [a, b, c, d]} two. A single pair keeps the order the
 * notice names it; several pairs are sorted along the route with overlapping or touching sections
 * merged, so equal closures always compare equal.
 */
final class RegionalSpans {
    private RegionalSpans() {}

    /** The station pairs of a span list; empty unless it holds whole pairs of distinct stations. */
    static List<List<String>> pairs(List<String> span) {
        if (span == null || span.isEmpty() || span.size() % 2 != 0) return List.of();
        List<List<String>> pairs = new ArrayList<>();
        for (int index = 0; index < span.size(); index += 2) {
            String from = span.get(index);
            String to = span.get(index + 1);
            if (from == null || to == null || from.equals(to)) return List.of();
            pairs.add(List.of(from, to));
        }
        return List.copyOf(pairs);
    }

    static boolean valid(List<String> span) {
        return !pairs(span).isEmpty();
    }

    static boolean multiple(List<String> span) {
        return pairs(span).size() > 1;
    }

    static List<String> flatten(List<List<String>> pairs) {
        return pairs.stream().flatMap(List::stream).toList();
    }

    /** The first of the lines whose route holds every station of the span. */
    static Optional<RegionalNetworkCatalog.Route> route(List<String> lineIds, List<String> span) {
        return lineIds.stream().map(RegionalNetworkCatalog::route).flatMap(Optional::stream)
            .filter(route -> route.stationIds().containsAll(span))
            .findFirst();
    }

    /**
     * Orders sections along their route and merges overlapping or touching ones. One section keeps
     * its stated order; sections that share no route are returned unchanged.
     */
    static List<String> normalize(List<String> lineIds, List<List<String>> pairs) {
        if (pairs.isEmpty()) return List.of();
        if (pairs.size() == 1) return pairs.getFirst();
        RegionalNetworkCatalog.Route route = route(lineIds, flatten(pairs)).orElse(null);
        if (route == null) return flatten(pairs);
        List<int[]> intervals = pairs.stream().map(pair -> interval(route, pair))
            .sorted(Comparator.comparingInt(interval -> interval[0])).toList();
        List<int[]> merged = new ArrayList<>();
        for (int[] interval : intervals) {
            int[] last = merged.isEmpty() ? null : merged.getLast();
            if (last != null && interval[0] <= last[1]) {
                last[1] = Math.max(last[1], interval[1]);
            } else {
                merged.add(new int[] {interval[0], interval[1]});
            }
        }
        return merged.stream()
            .flatMap(interval -> java.util.stream.Stream.of(
                route.stationIds().get(interval[0]), route.stationIds().get(interval[1])))
            .toList();
    }

    /**
     * The parts of a line no running section covers, as span pairs in route order: the line closed
     * around where a notice says trains still run. Empty when the sections cover the whole line.
     */
    static List<String> outside(RegionalNetworkCatalog.Route route, List<List<String>> running) {
        List<int[]> intervals = running.stream().map(section -> interval(route, section))
            .sorted(Comparator.comparingInt(interval -> interval[0])).toList();
        List<String> stations = route.stationIds();
        List<String> closed = new ArrayList<>();
        int covered = -1;
        for (int[] interval : intervals) {
            if (covered < 0 && interval[0] > 0) {
                closed.add(stations.getFirst());
                closed.add(stations.get(interval[0]));
            } else if (covered >= 0 && interval[0] > covered) {
                closed.add(stations.get(covered));
                closed.add(stations.get(interval[0]));
            }
            covered = Math.max(covered, interval[1]);
        }
        if (covered >= 0 && covered < stations.size() - 1) {
            closed.add(stations.get(covered));
            closed.add(stations.getLast());
        }
        return List.copyOf(closed);
    }

    /**
     * Closed stations at an end of the line as the end sections they make, as span pairs: trains cannot pass
     * their terminus, so "no service at Union" means the line ends short of Union, at the first station still
     * served. A run of closed stations from the end closes the track to the first station not listed. Empty
     * unless every listed station lies in such a run, so stations elsewhere on the line stay closures at those
     * stations.
     */
    static List<String> endSections(RegionalNetworkCatalog.Route route, List<String> listed) {
        if (listed.isEmpty()) return List.of();
        java.util.Map<String, List<String>> neighbours = new java.util.LinkedHashMap<>();
        for (RegionalNetworkCatalog.Segment segment : RegionalNetworkCatalog.segments()) {
            if (!route.id().equals(segment.lineId())) continue;
            neighbours.computeIfAbsent(segment.stationAId(), ignored -> new ArrayList<>()).add(segment.stationBId());
            neighbours.computeIfAbsent(segment.stationBId(), ignored -> new ArrayList<>()).add(segment.stationAId());
        }
        java.util.Set<String> covered = new java.util.HashSet<>();
        List<List<String>> sections = new ArrayList<>();
        for (String end : route.stationIds()) {
            if (neighbours.getOrDefault(end, List.of()).size() != 1 || !listed.contains(end) || covered.contains(end)) continue;
            String previous = null;
            String current = end;
            covered.add(end);
            while (true) {
                String from = previous;
                List<String> next = neighbours.get(current).stream().filter(station -> !station.equals(from)).toList();
                if (next.size() != 1) break;
                previous = current;
                current = next.getFirst();
                if (!listed.contains(current) || neighbours.get(current).size() > 2) break;
                covered.add(current);
            }
            if (!current.equals(end)) sections.add(List.of(end, current));
        }
        if (sections.isEmpty() || !covered.containsAll(listed)) return List.of();
        return normalize(List.of(route.id()), sections);
    }

    /** Segments of every section on the line, in route order. */
    static List<String> segmentIds(String lineId, List<String> span) {
        List<String> ids = new ArrayList<>();
        for (List<String> pair : pairs(span)) {
            for (String segmentId : RegionalNetworkCatalog.segmentIds(lineId, pair)) {
                if (!ids.contains(segmentId)) ids.add(segmentId);
            }
        }
        return List.copyOf(ids);
    }

    /** True when every station lies within one of the sections on the route. */
    static boolean containsAll(RegionalNetworkCatalog.Route route, List<String> span, List<String> stationIds) {
        List<String> within = stationsWithin(route, span);
        return !within.isEmpty() && within.containsAll(stationIds);
    }

    /**
     * Every station within the sections on the route, in route order: the stations along each
     * section's segments, so a branch off the line is not inside a section that passes it.
     */
    static List<String> stationsWithin(RegionalNetworkCatalog.Route route, List<String> span) {
        java.util.Set<String> segmentIds = new java.util.HashSet<>();
        for (List<String> pair : pairs(span)) {
            if (route.stationIds().containsAll(pair)) segmentIds.addAll(RegionalNetworkCatalog.segmentIds(route.id(), pair));
        }
        java.util.Set<String> within = new java.util.HashSet<>();
        RegionalNetworkCatalog.segments().stream()
            .filter(segment -> route.id().equals(segment.lineId()) && segmentIds.contains(segment.id()))
            .forEach(segment -> {
                within.add(segment.stationAId());
                within.add(segment.stationBId());
            });
        return route.stationIds().stream().filter(within::contains).toList();
    }

    /**
     * The connected stretches an alert's segments cover, as [first, last] station pairs in route
     * order. Two or more stretches mean the alert closes separate sections of its line. Stretches
     * follow how segments connect, not station-list order, because a line can branch (Lakeshore
     * West's Hamilton GO Centre spur leaves the main line at Aldershot).
     */
    static List<List<String>> sections(String lineId, List<String> segmentIds) {
        RegionalNetworkCatalog.Route route = RegionalNetworkCatalog.route(lineId).orElse(null);
        if (route == null || segmentIds == null || segmentIds.isEmpty()) return List.of();
        java.util.Map<String, List<String>> neighbours = new java.util.LinkedHashMap<>();
        for (RegionalNetworkCatalog.Segment segment : RegionalNetworkCatalog.segments()) {
            if (!lineId.equals(segment.lineId()) || !segmentIds.contains(segment.id())) continue;
            neighbours.computeIfAbsent(segment.stationAId(), ignored -> new ArrayList<>()).add(segment.stationBId());
            neighbours.computeIfAbsent(segment.stationBId(), ignored -> new ArrayList<>()).add(segment.stationAId());
        }
        java.util.Set<String> seen = new java.util.HashSet<>();
        List<List<String>> sections = new ArrayList<>();
        for (String start : neighbours.keySet()) {
            if (!seen.add(start)) continue;
            List<String> stretch = new ArrayList<>(List.of(start));
            for (int cursor = 0; cursor < stretch.size(); cursor++) {
                for (String next : neighbours.get(stretch.get(cursor))) {
                    if (seen.add(next)) stretch.add(next);
                }
            }
            // A stretch's ends are its stations with one neighbour; a branch adds a third end.
            List<String> ends = stretch.stream().filter(route.stationIds()::contains)
                .filter(station -> neighbours.get(station).size() == 1)
                .sorted(Comparator.comparingInt(route.stationIds()::indexOf)).toList();
            if (ends.size() < 2) {
                ends = stretch.stream().filter(route.stationIds()::contains)
                    .sorted(Comparator.comparingInt(route.stationIds()::indexOf)).toList();
            }
            if (ends.size() >= 2) sections.add(List.of(ends.getFirst(), ends.getLast()));
        }
        sections.sort(Comparator.comparingInt(section -> route.stationIds().indexOf(section.getFirst())));
        return List.copyOf(sections);
    }

    private static int[] interval(RegionalNetworkCatalog.Route route, List<String> pair) {
        int first = route.stationIds().indexOf(pair.getFirst());
        int second = route.stationIds().indexOf(pair.getLast());
        return new int[] {Math.min(first, second), Math.max(first, second)};
    }
}
