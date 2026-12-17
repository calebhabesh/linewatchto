package com.calebhabesh.linewatch.regional;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;

/**
 * Checks that every place a model reading gives is stated in the notice. Each running section,
 * closed or delayed section, and listed station carries {@code quote}: the notice's own words that
 * state it. A quote must appear in the notice (ignoring case, spacing and punctuation style) and
 * name the stations it supports, so a reading cannot place an event where the notice says nothing:
 * Nov. 14-15 Kitchener was read as closed between Georgetown and Kitchener, a station the notice
 * never named. A running section's words must say trains run there and not mention buses ("select
 * GO buses running between Stratford or Kitchener GO and Hwy 407" names bus stops, not where trains
 * run); a closed section's or closed station's words must say there is no service, that buses
 * replace trains, or that trains cannot serve it, so the running section itself is never closed
 * (Dec. 12-13 Stouffville was read as closed between Old Elm and Kennedy, where trains ran).
 * Listed stations Metrolinx tagged on the notice need no quote naming them ("No GO train service at
 * this station"), but the quote must still say the station is closed and not name another instead.
 */
final class RegionalReadingEvidence {
    private static final int MAX_QUOTE = 400;
    private static final Pattern RUNNING = Pattern.compile("\\b(?:run|runs|running|operate|operates|operating|travel|travels)\\b");
    private static final Pattern BUS = Pattern.compile("\\bbus(?:es)?\\b");
    private static final Pattern SENTENCE = Pattern.compile("(?<!\\bSt)\\.(?=\\s*[A-Z])|[;!?\\n]");
    private static final Pattern CLOSED = Pattern.compile("\\b(?:no|not|replace|replaces|replaced|replacing|closed|closure"
        + "|suspended|cancelled|canceled|unable|bypass|bypasses|bypassing|without)\\b");
    /** "between X and Y": the words naming each end, so a station named elsewhere in the sentence bounds nothing. */
    private static final Pattern BETWEEN = Pattern.compile("\\bbetween ((?:[\\p{L}\\p{N}']+ ){1,6}?)and ((?:[\\p{L}\\p{N}']+(?: |$)){1,6})");
    private static final Pattern THIS_STATION = Pattern.compile("\\b(?:this|your) station\\b");
    /** Names riders and Metrolinx use besides the catalog name. */
    private static final Map<String, List<String>> ALIASES = Map.of(
        "guelph-central", List.of("guelph"),
        "durham-college-oshawa", List.of("oshawa"),
        "pearson-airport", List.of("pearson"),
        "allandale-waterfront", List.of("allandale"),
        "brampton-innovation-district", List.of("brampton"));

    private RegionalReadingEvidence() {}

    /** A short rejection code, or null when every place in the reply is backed by the notice. */
    static String check(JsonNode reply, RegionalAlertExtraction reading, RegionalAlertExtractionInput input) {
        String notice = squash(input.title() + " " + input.description());
        List<String> sentences = sentences(input);
        // Running sections matter only when they close the rest of the line.
        if (reading.closedFromRunningSections()) {
            for (JsonNode section : reply.path("runningSections")) {
                String quote = quote(section);
                if (!inNotice(quote, notice)) return "running-quote-not-in-notice";
                String words = words(quote);
                if (BUS.matcher(words).find() || !states(RUNNING, CLOSED, words, sentence(quote, sentences))) {
                    return "running-quote-not-running";
                }
                if (!names(words, station(section, "from"), input.lineIds())
                    || !names(words, station(section, "to"), input.lineIds())) {
                    return "running-quote-missing-station";
                }
            }
        }
        boolean closure = "no-service".equals(reading.effect());
        if ("segment-span".equals(reading.scope()) && !reading.closedFromRunningSections()) {
            if (!reply.path("spans").isArray() || reply.path("spans").isEmpty()) return "span-quote-missing";
            for (JsonNode section : reply.path("spans")) {
                String quote = quote(section);
                if (!inNotice(quote, notice)) return "span-quote-not-in-notice";
                String words = words(quote);
                String sentence = sentence(quote, sentences);
                if (closure && !states(CLOSED, RUNNING, words, sentence)) return "span-quote-not-closed";
                String from = station(section, "from");
                String to = station(section, "to");
                boolean named = names(words, from, input.lineIds()) && names(words, to, input.lineIds())
                    || wholeLine(from, to, input) && namesLine(sentence, input.lineIds());
                if (!named) return "span-quote-missing-station";
            }
        }
        if ("listed-stations".equals(reading.scope())) {
            for (JsonNode listed : reply.path("listedStations")) {
                String station = listed.isObject() ? station(listed, "station") : listed.asText("").strip().toLowerCase(Locale.ROOT);
                boolean tagged = input.structuredStationIds().contains(station);
                // Metrolinx's tag says which station a delay is at; it never says the station is closed.
                if (tagged && !closure) continue;
                String quote = listed.isObject() ? quote(listed) : null;
                if (!inNotice(quote, notice)) return "listed-quote-not-in-notice";
                String words = words(quote);
                if (closure && !states(CLOSED, RUNNING, words, sentence(quote, sentences))) return "listed-quote-not-closed";
                if (!names(words, station, input.lineIds()) && !(tagged && namesNoStation(words, input))) {
                    return "listed-quote-missing-station";
                }
            }
        }
        return null;
    }

    /**
     * Whether the notice says every one of its lines is closed from end to end: a sentence that stops trains
     * names the line and no station ("no GO train service on the Barrie line", but not "no Barrie line service
     * at Union Station"), or both its ends and none between. "GO buses replace trains", posted for Unionville to Old Elm, was read as the whole Stouffville line.
     */
    static boolean closesWholeLine(String title, String description, List<String> lineIds) {
        List<String> closing = RegionalRailImpact.closingSentences(title, description);
        return !lineIds.isEmpty() && lineIds.stream().allMatch(lineId ->
            RegionalNetworkCatalog.route(lineId).map(route -> {
                List<String> line = List.of(lineId);
                List<String> ends = List.of(route.stationIds().getFirst(), route.stationIds().getLast());
                return closing.stream().anyMatch(sentence -> {
                    List<String> named = route.stationIds().stream().filter(station -> names(sentence, station, line)).toList();
                    return named.isEmpty() ? namesLine(sentence, line) : named.equals(ends);
                });
            }).orElse(false));
    }

    /**
     * Whether the notice bounds each section itself: a sentence that states the effect names its ends as "between X
     * and Y" ("No GO train service between Aldershot GO and Hamilton GO Centre", "delays between
     * Bramalea and Brampton"). A closing sentence must also say trains do not run, so "trains will run between
     * Union and Aurora only" bounds where they run, not a closure.
     */
    static boolean boundsSections(String title, String description, List<String> lineIds, String effect, List<String> span) {
        List<List<String>> pairs = RegionalSpans.pairs(span);
        List<String> stating = "no-service".equals(effect)
            ? RegionalRailImpact.closingSentences(title, description).stream().filter(CLOSED.asPredicate()).toList()
            : "delay".equals(effect) ? RegionalRailImpact.delaySentences(title, description) : List.of();
        return !pairs.isEmpty() && pairs.stream().allMatch(pair -> stating.stream().anyMatch(sentence ->
            BETWEEN.matcher(sentence).results().anyMatch(between -> {
                String from = between.group(1);
                String to = between.group(2);
                return names(from, pair.getFirst(), lineIds) && names(to, pair.getLast(), lineIds)
                    || names(from, pair.getLast(), lineIds) && names(to, pair.getFirst(), lineIds);
            })));
    }

    /**
     * The stations the notice says trains pass without stopping ("GO trains will be unable to service Langstaff
     * GO"), in line order; {@code tagged} when it means the station it is posted at ("will not stop at this station").
     */
    static List<String> stationsNotServed(String title, String description, List<String> lineIds, List<String> tagged) {
        List<String> places = RegionalRailImpact.skippedPlaces(title, description);
        List<String> named = lineIds.stream().map(RegionalNetworkCatalog::route).flatMap(java.util.Optional::stream)
            .flatMap(route -> route.stationIds().stream()).distinct()
            .filter(station -> places.stream().anyMatch(place -> names(place, station, lineIds))).toList();
        return !named.isEmpty() || places.stream().noneMatch(THIS_STATION.asPredicate()) ? named : tagged;
    }

    /**
     * Whether the quote says what {@code wording} describes: in its own words, or, for a clause with no
     * verb of its own ("and between Oakville GO and Union Station"), in its sentence, provided the
     * quote itself does not say the {@code opposite} ("GO trains will run between ..." never closes).
     */
    private static boolean states(Pattern wording, Pattern opposite, String quote, String sentence) {
        if (wording.matcher(quote).find()) return true;
        return !opposite.matcher(quote).find() && sentence != null && wording.matcher(sentence).find();
    }

    /** The notice's sentences, as words; a full stop before a capital ends one ("GO.There"), "St." does not. */
    private static List<String> sentences(RegionalAlertExtractionInput input) {
        List<String> sentences = new ArrayList<>();
        for (String part : SENTENCE.split(input.title() + "\n" + input.description())) {
            String words = words(part);
            if (!words.isEmpty()) sentences.add(words);
        }
        return sentences;
    }

    /** The sentence that holds the quote, as words, or null when the quote runs across sentences. */
    private static String sentence(String quote, List<String> sentences) {
        String squashed = squash(quote);
        return sentences.stream().filter(sentence -> sentence.replace(" ", "").contains(squashed)).findFirst().orElse(null);
    }

    private static boolean wholeLine(String from, String to, RegionalAlertExtractionInput input) {
        return input.lineIds().stream().map(RegionalNetworkCatalog::route).flatMap(java.util.Optional::stream)
            .anyMatch(route -> java.util.Set.of(from, to).equals(
                java.util.Set.of(route.stationIds().getFirst(), route.stationIds().getLast())));
    }

    /** Whether the sentence names one of the notice's lines ("on the Stouffville line"). */
    private static boolean namesLine(String sentence, List<String> lineIds) {
        if (sentence == null) return false;
        return lineIds.stream().map(RegionalNetworkCatalog::route).flatMap(java.util.Optional::stream)
            .map(route -> words(route.displayName()).replaceFirst(" line$", ""))
            .anyMatch(name -> Pattern.compile("(?<![a-z0-9])" + Pattern.quote(name) + "(?![a-z0-9])").matcher(sentence).find());
    }

    private static boolean inNotice(String quote, String notice) {
        String squashed = quote == null ? "" : squash(quote);
        return squashed.length() >= 8 && notice.contains(squashed);
    }

    private static String quote(JsonNode item) {
        JsonNode quote = item.path("quote");
        if (!quote.isString()) return null;
        String text = quote.asString().strip();
        return text.isEmpty() || text.length() > MAX_QUOTE ? null : text;
    }

    private static String station(JsonNode item, String field) {
        return item.path(field).asText("").strip().toLowerCase(Locale.ROOT);
    }

    /** Whether the quote names the station, by name, alias, or a station of another line standing for it. */
    private static boolean names(String words, String stationId, List<String> lineIds) {
        List<String> phrases = new ArrayList<>();
        phrases.add(stationId.replace('-', ' '));
        RegionalNetworkCatalog.station(stationId).ifPresent(station -> phrases.add(words(station.name())));
        phrases.addAll(ALIASES.getOrDefault(stationId, List.of()));
        for (String lineId : lineIds) {
            for (RegionalNetworkCatalog.PassingStation passing : RegionalNetworkCatalog.passingStations(lineId)) {
                if (passing.routeStationA().equals(stationId) || passing.routeStationB().equals(stationId)) {
                    phrases.add(passing.stationId().replace('-', ' '));
                    RegionalNetworkCatalog.station(passing.stationId()).ifPresent(station -> phrases.add(words(station.name())));
                }
            }
        }
        return phrases.stream().anyMatch(phrase -> Pattern.compile("(?<![a-z0-9])" + Pattern.quote(phrase) + "(?![a-z0-9])")
            .matcher(words).find());
    }

    private static boolean namesNoStation(String words, RegionalAlertExtractionInput input) {
        return input.candidateStationIds().stream().noneMatch(station -> names(words, station, input.lineIds()));
    }

    /** Lower case words separated by single spaces, for matching names and wording. */
    static String words(String text) {
        String plain = Normalizer.normalize(text, Normalizer.Form.NFKC).toLowerCase(Locale.CANADA)
            .replace('’', '\'').replace('‘', '\'');
        return plain.replaceAll("[^\\p{L}\\p{N}']+", " ").strip();
    }

    /** Letters and digits only, so a quote matches the notice whatever its spacing or punctuation. */
    static String squash(String text) {
        return words(text).replace(" ", "");
    }
}
