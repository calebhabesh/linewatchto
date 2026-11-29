package com.calebhabesh.linewatch.regional;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Where a GO/UP notice says trains still run, and the rest of the line that leaves closed.
 *
 * <p>"GO trains will run between Mount Pleasant and Mount Dennis GO" runs one section and closes
 * the line beyond each end. Each end may name alternatives: "Old Elm/Mount Joy GO to Unionville GO"
 * runs from Unionville to Old Elm, because some trips end at Mount Joy and others continue, so the
 * section reaches the farther one (Nov. 30-Dec. 1: Union to Unionville closed, not Union to Mount
 * Joy). "Between A and B, and between C and D" runs two sections. An end may be a station other
 * lines' trains turn back at ({@link RegionalNetworkCatalog#passingStations}).
 *
 * <p>A reading is {@code CLEAN} only when every section has exactly two ends of stations on the
 * notice's one line; anything else is {@code AMBIGUOUS}, so the classifier claims no section and a
 * model reading decides.
 */
final class RegionalRunningSections {
    enum Status { NONE, AMBIGUOUS, CLEAN }

    /**
     * @param running each section where trains run, as [from, to] in route order
     * @param closed the rest of the line, as span pairs ({@link RegionalSpans#outside}); empty when
     *     the running sections cover the whole line
     * @param only the clause says trains run there "only"
     */
    record Reading(Status status, List<List<String>> running, List<String> closed, boolean only) {
        static final Reading NONE = new Reading(Status.NONE, List.of(), List.of(), false);
        static final Reading AMBIGUOUS = new Reading(Status.AMBIGUOUS, List.of(), List.of(), false);

        boolean clean() {
            return status == Status.CLEAN;
        }

        boolean present() {
            return status != Status.NONE;
        }

        /** Whether the running sections leave Union, where every GO/UP line ends, without trains. */
        boolean closesUnion(RegionalNetworkCatalog.Route route) {
            int union = route.stationIds().indexOf("union");
            return union >= 0 && running.stream().noneMatch(section -> {
                int[] interval = interval(route, section);
                return interval[0] <= union && union <= interval[1];
            });
        }
    }

    /**
     * "GO trains will run between", "trains are running between", "trains will operate only between",
     * "GO trains will run as scheduled between".
     */
    private static final Pattern RUNNING_CLAUSE = Pattern.compile(
        "\\b(?:trains?|service)\\s+(?:will\\s+|are\\s+|is\\s+)?(?:only\\s+)?"
            + "(?:run|runs|running|operate|operates|operating|continue to run)\\s+(?:only\\s+)?"
            + "(?:as\\s+(?:regularly\\s+)?scheduled\\s+)?between\\b");
    /** "Extra GO trains will run between" adds trains; it does not say where the others stop. */
    private static final Pattern ADDED_TRAINS = Pattern.compile(
        "\\b(?:extra|additional|special|express|more|some|select)\\s+(?:go\\s+|up express\\s+)?$");
    /** A sentence ends at a full stop before a capital ("GO.There"), but not "Dec. 1" or "St. Catharines". */
    private static final Pattern SENTENCE = Pattern.compile("(?<!\\bSt)\\.(?=\\s*[A-Z])|[;\\n]");
    private static final Pattern NEXT_SECTION = Pattern.compile(",?\\s+and\\s+between\\s+|,\\s*between\\s+");
    /** Words between two station names that carry no meaning for the section. */
    private static final Pattern FILLER = Pattern.compile("\\b(?:go|up|station|stations|the)\\b");

    private RegionalRunningSections() {}

    static Reading read(String description, List<String> lineIds) {
        if (description == null || description.isBlank()) return Reading.NONE;
        for (String sentence : SENTENCE.split(description)) {
            String clause = sentence.toLowerCase(Locale.CANADA);
            Matcher matcher = RUNNING_CLAUSE.matcher(clause);
            if (!matcher.find()) continue;
            String lead = clause.substring(0, matcher.start());
            // "GO bus service will run between" names where buses run, not trains.
            if (lead.contains("bus") || ADDED_TRAINS.matcher(lead).find()) continue;
            if (lineIds.size() != 1) return Reading.AMBIGUOUS;
            RegionalNetworkCatalog.Route route = RegionalNetworkCatalog.route(lineIds.getFirst()).orElse(null);
            if (route == null) return Reading.AMBIGUOUS;
            List<List<String>> running = new ArrayList<>();
            for (String part : NEXT_SECTION.split(clause.substring(matcher.end()))) {
                List<String> section = section(part, route);
                if (section.isEmpty()) return Reading.AMBIGUOUS;
                running.add(section);
            }
            return new Reading(Status.CLEAN, List.copyOf(running), RegionalSpans.outside(route, running),
                clause.matches("(?s).*\\bonly\\b.*"));
        }
        return Reading.NONE;
    }

    /** One running section's [from, to] in route order, or empty when its ends are not clear. */
    private static List<String> section(String part, RegionalNetworkCatalog.Route route) {
        List<Mention> mentions = mentions(part, route);
        if (mentions.size() < 2) return List.of();
        List<List<Mention>> ends = new ArrayList<>();
        ends.add(new ArrayList<>(List.of(mentions.getFirst())));
        for (int index = 1; index < mentions.size(); index++) {
            String gap = FILLER.matcher(part.substring(mentions.get(index - 1).end(), mentions.get(index).start()))
                .replaceAll("").strip();
            if (gap.equals("/") || gap.equals("or")) {
                ends.getLast().add(mentions.get(index));
            } else if (ends.size() == 1 && (gap.equals("and") || gap.equals("to") || gap.matches("[-–—]"))) {
                ends.add(new ArrayList<>(List.of(mentions.get(index))));
            } else if (ends.size() == 2 && gap.startsWith(",")) {
                // ", stopping at Maple GO": the section's ends are already named.
                break;
            } else {
                return List.of();
            }
        }
        if (ends.size() != 2) return List.of();
        List<Integer> first = indexes(ends.getFirst(), ends.getLast(), route);
        List<Integer> second = indexes(ends.getLast(), ends.getFirst(), route);
        if (first.isEmpty() || second.isEmpty()) return List.of();
        // One end lies wholly before the other along the route; alternatives reach the farther one.
        boolean ascending = first.stream().allMatch(index -> second.stream().allMatch(other -> index < other));
        boolean descending = first.stream().allMatch(index -> second.stream().allMatch(other -> index > other));
        if (!ascending && !descending) return List.of();
        int from = Math.min(first.stream().min(Integer::compare).orElseThrow(), second.stream().min(Integer::compare).orElseThrow());
        int to = Math.max(first.stream().max(Integer::compare).orElseThrow(), second.stream().max(Integer::compare).orElseThrow());
        return List.of(route.stationIds().get(from), route.stationIds().get(to));
    }

    /**
     * Route indexes of one end's stations. A passing station stands for the route station on the
     * other end's side of it; empty when that cannot be told.
     */
    private static List<Integer> indexes(List<Mention> end, List<Mention> other, RegionalNetworkCatalog.Route route) {
        List<Integer> otherIndexes = other.stream().map(mention -> route.stationIds().indexOf(mention.stationId()))
            .filter(index -> index >= 0).toList();
        List<Integer> indexes = new ArrayList<>();
        for (Mention mention : end) {
            int index = route.stationIds().indexOf(mention.stationId());
            if (index < 0) {
                RegionalNetworkCatalog.PassingStation passing = RegionalNetworkCatalog.passingStations(route.id()).stream()
                    .filter(station -> station.stationId().equals(mention.stationId())).findFirst().orElse(null);
                if (passing == null || otherIndexes.isEmpty()) return List.of();
                int a = route.stationIds().indexOf(passing.routeStationA());
                int b = route.stationIds().indexOf(passing.routeStationB());
                int low = Math.min(a, b);
                int high = Math.max(a, b);
                if (otherIndexes.stream().allMatch(value -> value >= high)) index = high;
                else if (otherIndexes.stream().allMatch(value -> value <= low)) index = low;
                else return List.of();
            }
            indexes.add(index);
        }
        return indexes;
    }

    private record Mention(String stationId, int start, int end) {}

    /** Stations of the route, and stations its trains turn back at, named in the text, in text order. */
    private static List<Mention> mentions(String text, RegionalNetworkCatalog.Route route) {
        List<String> candidates = new ArrayList<>(route.stationIds());
        RegionalNetworkCatalog.passingStations(route.id()).forEach(station -> candidates.add(station.stationId()));
        List<Mention> found = new ArrayList<>();
        for (String stationId : candidates) {
            String name = RegionalNetworkCatalog.station(stationId).map(station -> station.name()).orElse(stationId);
            for (String phrase : List.of(name.toLowerCase(Locale.CANADA), stationId.replace('-', ' '))) {
                Matcher matcher = Pattern.compile("(?<![\\p{L}\\p{N}])" + Pattern.quote(phrase) + "(?![\\p{L}\\p{N}])")
                    .matcher(text);
                while (matcher.find()) found.add(new Mention(stationId, matcher.start(), matcher.end()));
            }
        }
        // A name inside a longer one ("Oshawa" in "Durham College Oshawa") is not a mention of its own.
        List<Mention> mentions = found.stream()
            .filter(mention -> found.stream().noneMatch(other -> other != mention
                && other.start() <= mention.start() && mention.end() <= other.end()
                && other.end() - other.start() > mention.end() - mention.start()))
            .sorted(Comparator.comparingInt(Mention::start))
            .toList();
        List<Mention> distinct = new ArrayList<>();
        for (Mention mention : mentions) {
            if (distinct.isEmpty() || distinct.getLast().start() != mention.start()) distinct.add(mention);
        }
        return distinct;
    }

    private static int[] interval(RegionalNetworkCatalog.Route route, List<String> section) {
        int first = route.stationIds().indexOf(section.getFirst());
        int second = route.stationIds().indexOf(section.getLast());
        return new int[] {Math.min(first, second), Math.max(first, second)};
    }
}
