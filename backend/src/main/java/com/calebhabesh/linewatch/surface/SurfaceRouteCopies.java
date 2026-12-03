package com.calebhabesh.linewatch.surface;

import com.calebhabesh.linewatch.surface.SurfaceServiceNotice.StopDetail;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Folds the copies TTC posts of one incident into one notice naming every route. TTC publishes an
 * incident once per route, seconds apart, with the same words after the route's name: on Dec. 1 one
 * security incident at Wilson Station was 13 notices ("29 Dufferin: Buses are not stopping near Wilson
 * Station at Bus Bay 7 while we respond to a security incident.", "96 Wilson: Buses are ...").
 * Sometimes it posts one route's notice twice.
 *
 * <p>Copies have the same category, words and direction, and are all about buses or all about
 * streetcars, which the panel filters by. The words must also say where: a place in the text, a shared
 * stop, or the same link. "Detour via due to construction." names no place, and two routes' detours can
 * both read that way. The words decide, not the stop lists or times: each route lists its own stops and
 * its own last trip, TTC's two feeds give a stop as a name or as a number, and one notice can be posted
 * again for each day it names. The merged notice runs from the first start to the last end.
 */
public final class SurfaceRouteCopies {
    /** "71 Runnymede: ", "504A King: ", "504 King, 304 King: " at the start of a TTC title. */
    private static final Pattern ROUTE_PREFIX = Pattern.compile("^\\s*\\d{1,3}[A-Z]?\\s+[^:]{1,80}:\\s+");
    /** Why, rather than where; also where a place-less text ends ("Detour via due to construction."). */
    private static final Pattern CAUSE = Pattern.compile("\\b(?:due to|while we)\\b.*$",
        Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Pattern PLACE = Pattern.compile(
        "\\b(?:via|at|near|between|from|to|into|on|along|and)\\s+(?:the\\s+)?\\p{Lu}");
    private static final Pattern NUMBER = Pattern.compile("(\\d+)");

    private SurfaceRouteCopies() {}

    /** {@code absorbedIds} gains each folded notice's ID, and those it had absorbed, under the one that stays. */
    static List<SurfaceServiceNotice> fold(List<SurfaceServiceNotice> notices, Map<String, Set<String>> absorbedIds) {
        Map<String, List<List<SurfaceServiceNotice>>> groupsByText = new LinkedHashMap<>();
        List<List<SurfaceServiceNotice>> groups = new ArrayList<>();
        for (SurfaceServiceNotice notice : notices) {
            List<List<SurfaceServiceNotice>> sameText = groupsByText.computeIfAbsent(
                comparable(notice.category()) + '\n' + comparableTitle(notice.title()), ignored -> new ArrayList<>());
            sameText.stream()
                .filter(group -> group.stream().allMatch(member -> copies(member, notice)))
                .findFirst()
                .ifPresentOrElse(group -> group.add(notice), () -> {
                    List<SurfaceServiceNotice> group = new ArrayList<>(List.of(notice));
                    sameText.add(group);
                    groups.add(group);
                });
        }
        return groups.stream().map(group -> group.size() == 1 ? group.getFirst() : merged(group, absorbedIds)).toList();
    }

    /** A title's words without its route names, case, spacing or punctuation. */
    public static String comparableTitle(String title) {
        return comparable(withoutRoutePrefix(title));
    }

    static String withoutRoutePrefix(String title) {
        if (title == null) return "";
        String text = ROUTE_PREFIX.matcher(title).replaceFirst("").strip();
        return text.isEmpty() ? title.strip() : text;
    }

    private static boolean copies(SurfaceServiceNotice first, SurfaceServiceNotice second) {
        boolean sameLink = !blank(first.url()) && first.url().strip().equals(nullToEmpty(second.url()).strip());
        return compatible(comparable(first.description()), comparable(second.description()))
            && compatible(comparable(first.direction()), comparable(second.direction()))
            && (sameLink || blank(first.url()) || blank(second.url()))
            && (sameLink || Objects.equals(first.routeType(), second.routeType()))
            && (sameLink || namesPlace(first.title()) || shareStop(first, second));
    }

    private static boolean namesPlace(String title) {
        return PLACE.matcher(CAUSE.matcher(withoutRoutePrefix(title)).replaceFirst("")).find();
    }

    private static boolean shareStop(SurfaceServiceNotice first, SurfaceServiceNotice second) {
        if (first.stops() == null || second.stops() == null) return false;
        return first.stops().stream().anyMatch(stop -> second.stops().stream().anyMatch(other ->
            !blank(stop.stopId()) && stop.stopId().equals(other.stopId())
                || !blank(stop.stopName()) && comparable(stop.stopName()).equals(comparable(other.stopName()))));
    }

    /**
     * The lowest-numbered (first posted) copy gives the notice its ID, so the ID only changes when that
     * copy ends. The stops come from the copy that lists the most with both a number and a name, which
     * the map can place: an express route lists fewer of the stops on the same stretch, and Live
     * Alerts gives names only.
     */
    private static SurfaceServiceNotice merged(List<SurfaceServiceNotice> group, Map<String, Set<String>> absorbedIds) {
        List<SurfaceServiceNotice> copies = group.stream()
            .sorted(Comparator.comparingLong((SurfaceServiceNotice notice) -> number(notice.sourceId()))
                .thenComparing(SurfaceServiceNotice::id))
            .toList();
        SurfaceServiceNotice lead = copies.getFirst();
        Set<String> absorbed = absorbedIds.computeIfAbsent(lead.id(), ignored -> new LinkedHashSet<>());
        for (SurfaceServiceNotice copy : copies.subList(1, copies.size())) {
            absorbed.add(copy.id());
            absorbed.addAll(absorbedIds.getOrDefault(copy.id(), Set.of()));
        }
        boolean oneTitle = copies.stream().map(copy -> comparable(copy.title())).distinct().count() == 1;
        boolean open = copies.stream().anyMatch(copy -> copy.activePeriodEnd() == null);
        return new SurfaceServiceNotice(
            lead.id(), lead.sourceId(), lead.category(),
            copies.stream().map(SurfaceServiceNotice::routeType).distinct().count() == 1 ? lead.routeType() : "Surface",
            // Route names belong to one copy each; the notice's routes name them all.
            oneTitle ? lead.title() : withoutRoutePrefix(lead.title()),
            firstNonBlank(copies.stream().map(SurfaceServiceNotice::description).toList(), ""),
            oneTitle ? lead.headerText() : withoutRoutePrefix(lead.headerText()),
            firstNonBlank(copies.stream().map(SurfaceServiceNotice::url).toList(), lead.url()),
            lead.effect(), lead.effectDescription(),
            firstNonBlank(copies.stream().map(SurfaceServiceNotice::direction).toList(), lead.direction()),
            lead.cause(), lead.causeDescription(),
            copies.stream().map(SurfaceServiceNotice::activePeriodStart).filter(Objects::nonNull)
                .min(OffsetDateTime::compareTo).orElse(null),
            open ? null : copies.stream().map(SurfaceServiceNotice::activePeriodEnd).max(OffsetDateTime::compareTo).orElseThrow(),
            copies.stream().map(SurfaceServiceNotice::sourceUpdatedAt).filter(Objects::nonNull)
                .max(OffsetDateTime::compareTo).orElse(null),
            lead.active(), lead.rawPayload(),
            copies.stream().map(SurfaceServiceNotice::routeIds).filter(Objects::nonNull).flatMap(Collection::stream)
                .distinct().sorted(Comparator.comparingLong(SurfaceRouteCopies::number).thenComparing(Comparator.naturalOrder()))
                .toList(),
            copies.stream().map(SurfaceServiceNotice::stops).filter(Objects::nonNull)
                .max(Comparator.comparingLong(SurfaceRouteCopies::numberedStops).thenComparingInt(List::size))
                .orElse(List.of()),
            copies.stream().anyMatch(copy -> SurfaceServiceNotice.SERVICE_ALERT.equals(copy.alertClass()))
                ? SurfaceServiceNotice.SERVICE_ALERT : lead.alertClass()
        );
    }

    private static long numberedStops(List<StopDetail> stops) {
        return stops.stream().filter(stop -> !blank(stop.stopId()) && stop.stopId().matches("\\d+")
            && !blank(stop.stopName()) && !stop.stopName().matches("\\d+")).count();
    }

    /** The first number in a route ID or a source ID ("gtfsrt-81515", "929"); IDs without one sort last. */
    private static long number(String id) {
        Matcher digits = NUMBER.matcher(nullToEmpty(id));
        return digits.find() && digits.group(1).length() < 18 ? Long.parseLong(digits.group(1)) : Long.MAX_VALUE;
    }

    private static boolean compatible(String first, String second) {
        return first.isEmpty() || second.isEmpty() || first.equals(second);
    }

    private static String comparable(String value) {
        return nullToEmpty(value).toLowerCase(Locale.CANADA).replaceAll("[^\\p{L}\\p{N}]+", " ").strip();
    }

    private static String firstNonBlank(List<String> values, String fallback) {
        return values.stream().filter(value -> !blank(value)).findFirst().orElse(fallback);
    }

    private static boolean blank(String value) {
        return value == null || value.isBlank();
    }

    private static String nullToEmpty(String value) {
        return value == null ? "" : value;
    }
}
