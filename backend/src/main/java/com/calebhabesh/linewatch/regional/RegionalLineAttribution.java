package com.calebhabesh.linewatch.regional;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Decides which GO/UP lines a Metrolinx notice is about.
 *
 * <p>Metrolinx's line tags (Service Update {@code Lines}, GTFS-RT {@code informed_entity}) say whose
 * riders should see a notice, not which lines it describes. A weekend closure of Lakeshore East and
 * Stouffville was also posted for Barrie, Kitchener and Lakeshore West riders, tagged with only those
 * three lines ("Nov. 28-29: Lakeshore East and Stouffville line service adjustments"); read as the
 * affected lines, the tags closed three running lines end to end. A notice's own words name its
 * subject, so a tag the words do not support is an audience, not an affected line:
 *
 * <ul>
 *   <li>A title that names lines states the subject. Tagged lines it names stay; a tagged line it does
 *   not name stays only when the notice still names that line or a station only that line serves.
 *   When no tagged line stays, the notice is a cross-post and its lines are the ones its title names.
 *   <li>Without lines in the title, a body addressed to riders of other lines ("If you are looking to
 *   connect to the Stouffville line") is a cross-post about the lines it names, under the same rule.
 *   <li>Otherwise the tags are the lines.
 * </ul>
 *
 * <p>{@link #unconfirmed} is the projection-time check that backs this up: a closure or delay is drawn
 * on a line only if the notice does not describe other lines instead.
 */
final class RegionalLineAttribution {
    /** Riders of other lines addressed about the named line: "looking to connect to", "travelling on a different line". */
    private static final Pattern AUDIENCE_WORDING = Pattern.compile(
        "\\blooking to (?:connect|transfer|travel)\\b"
            + "|\\btravel(?:l?ing)? on (?:a different|another) line\\b"
            + "|\\b(?:connect|connecting|transfer|transferring) to the\\b[^.]{0,40}?\\blines?\\b",
        Pattern.CASE_INSENSITIVE);
    /** Line names that are also station names ("Kitchener GO") count only before "line" or "corridor". */
    private static final Pattern LISTED_LINES;
    private static final List<NamedRoute> NAMED_ROUTES;

    private record NamedRoute(String lineId, List<String> names, boolean bare) {}

    static {
        List<NamedRoute> named = new ArrayList<>();
        for (RegionalNetworkCatalog.Route route : RegionalNetworkCatalog.routes()) {
            List<String> names = new ArrayList<>(List.of(route.name()));
            if ("UP".equals(route.number())) names.add("Union Pearson Express");
            // "Lakeshore West" or "UP Express" alone names the line; "Barrie" alone may be Barrie South GO.
            boolean bare = names.stream().noneMatch(RegionalLineAttribution::partOfStationName);
            named.add(new NamedRoute(route.id(), List.copyOf(names), bare));
        }
        NAMED_ROUTES = List.copyOf(named);
        String alternatives = NAMED_ROUTES.stream().flatMap(route -> route.names().stream())
            .sorted(Comparator.comparingInt(String::length).reversed())
            .map(name -> Pattern.quote(name).replace(" ", "\\E\\s+\\Q"))
            .collect(Collectors.joining("|"));
        String name = "(?:" + alternatives + ")";
        // "Kitchener and Barrie lines", "Lakeshore East and the Kitchener, Barrie and Stouffville lines".
        LISTED_LINES = Pattern.compile("(?<![\\p{L}\\p{N}])" + name
            + "(?:\\s*(?:,|/|&|\\band\\b|\\bor\\b)\\s*(?:\\band\\b\\s*|\\bor\\b\\s*)?(?:the\\s+)?" + name + ")*"
            + "\\s+(?:go\\s+)?(?:lines?|corridors?)\\b", Pattern.CASE_INSENSITIVE);
    }

    private RegionalLineAttribution() {}

    /** The event's lines and how they were chosen. */
    record Attributed(List<String> lineIds, RegionalAlertClassification.LineAttribution attribution) {}

    static Attributed attribute(List<String> taggedLineIds, String title, String description) {
        List<String> tags = List.copyOf(new LinkedHashSet<>(taggedLineIds));
        String safeTitle = title == null ? "" : title;
        String safeDescription = description == null ? "" : description;
        Attributed asTagged = new Attributed(tags, RegionalAlertClassification.LineAttribution.sourceTags(tags));
        if (tags.isEmpty()) return asTagged;

        List<String> subject = namedLines(safeTitle);
        String basis = RegionalAlertClassification.LineAttribution.TITLE_LINES;
        if (subject.isEmpty()) {
            if (!AUDIENCE_WORDING.matcher(safeDescription).find()) return asTagged;
            subject = namedLines(safeDescription);
            basis = RegionalAlertClassification.LineAttribution.AUDIENCE_WORDING;
            // Audience wording that names a tagged line ("connect to the Kitchener line" on a Kitchener
            // notice) is about the tagged line; only a notice naming other lines alone is a cross-post.
            if (subject.isEmpty() || subject.stream().anyMatch(tags::contains)) return asTagged;
        }
        String text = safeTitle + " " + safeDescription;
        List<String> named = subject;
        List<String> kept = tags.stream().filter(tag -> named.contains(tag) || describes(text, tag, named)).toList();
        if (kept.equals(tags)) return asTagged;
        List<String> audience = tags.stream().filter(tag -> !kept.contains(tag)).toList();
        return new Attributed(kept.isEmpty() ? subject : kept,
            new RegionalAlertClassification.LineAttribution(tags, audience, basis));
    }

    /**
     * Why a closure or delay should not be drawn on {@code lineId}, or null when it may be: the notice
     * names other GO/UP lines, but neither this line nor a station on it other than the ones every line
     * shares. A notice naming no line is not contradicted; its tags stand.
     */
    static String unconfirmed(String title, String description, String lineId) {
        String text = (title == null ? "" : title) + " " + (description == null ? "" : description);
        List<String> named = namedLines(text);
        if (named.isEmpty() || named.contains(lineId)) return null;
        if (!ownStations(text, lineId, List.of()).isEmpty()) return null;
        return "Posted for this line, but describes the " + lineNames(named);
    }

    /** GO/UP lines the text names as lines, in catalog order. */
    static List<String> namedLines(String text) {
        if (text == null || text.isBlank()) return List.of();
        Set<String> listed = new LinkedHashSet<>();
        Matcher list = LISTED_LINES.matcher(text);
        while (list.find()) {
            String phrase = list.group();
            for (NamedRoute route : NAMED_ROUTES) {
                if (route.names().stream().anyMatch(name -> phraseIndex(phrase, name) >= 0)) listed.add(route.lineId());
            }
        }
        List<String> lines = new ArrayList<>();
        for (NamedRoute route : NAMED_ROUTES) {
            boolean named = listed.contains(route.lineId())
                || route.bare() && route.names().stream().anyMatch(name -> phraseIndex(text, name) >= 0);
            if (named) lines.add(route.lineId());
        }
        return List.copyOf(lines);
    }

    /** The text still describes the tagged line: it names the line, or a station only that line serves of these. */
    private static boolean describes(String text, String lineId, List<String> otherLineIds) {
        return namedLines(text).contains(lineId) || !ownStations(text, lineId, otherLineIds).isEmpty();
    }

    /**
     * Stations of {@code lineId} the text names that none of {@code otherLineIds} serve. Stations every
     * line serves (Union) say nothing about which line a notice is about.
     */
    private static List<String> ownStations(String text, String lineId, List<String> otherLineIds) {
        Set<String> elsewhere = new LinkedHashSet<>();
        for (String other : otherLineIds) {
            RegionalNetworkCatalog.route(other).ifPresent(route -> elsewhere.addAll(route.stationIds()));
        }
        return MetrolinxAlertNormalizer.mentionedStations(text, List.of(lineId)).stream()
            .filter(stationId -> !elsewhere.contains(stationId))
            .filter(stationId -> !servedByEveryLine(stationId))
            .toList();
    }

    private static boolean servedByEveryLine(String stationId) {
        return RegionalNetworkCatalog.routes().stream().allMatch(route -> route.stationIds().contains(stationId));
    }

    private static boolean partOfStationName(String lineName) {
        return RegionalNetworkCatalog.stations().stream()
            .anyMatch(station -> phraseIndex(station.name(), lineName) >= 0
                || phraseIndex(station.id().replace('-', ' '), lineName) >= 0);
    }

    private static String lineNames(List<String> lineIds) {
        List<String> names = lineIds.stream()
            .map(lineId -> RegionalNetworkCatalog.route(lineId).map(RegionalNetworkCatalog.Route::displayName).orElse(lineId))
            .toList();
        if (names.size() == 1) return names.getFirst();
        return String.join(", ", names.subList(0, names.size() - 1)) + " and " + names.getLast();
    }

    private static int phraseIndex(String text, String phrase) {
        Matcher matcher = Pattern.compile(
            "(?<![\\p{L}\\p{N}])" + Pattern.quote(phrase.trim()).replace(" ", "\\E\\s+\\Q") + "(?![\\p{L}\\p{N}])",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE
        ).matcher(text);
        return matcher.find() ? matcher.start() : -1;
    }
}
