package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

class RegionalAlertExtractionPolicyTest {
    private static final ObjectMapper JSON = JsonMapper.builder().findAndAddModules().build();
    private static final OffsetDateTime START = OffsetDateTime.parse("2026-10-31T04:00:00Z");
    private static final OffsetDateTime END = OffsetDateTime.parse("2026-11-02T05:00:00Z");
    private static final RegionalAlertExtractionInput UP_INPUT = new RegionalAlertExtractionInput(
        "up-1", List.of("regional-up"), "Weekend service adjustments", "GO buses replace UP Express trains.", List.of());

    @Test
    void validatesARepliesStationsAgainstTheNoticesLines() {
        var valid = RegionalAlertExtraction.validate(reply("""
            {"effect":"no-service","scope":"segment-span","spanFrom":"union","spanTo":"pearson-airport",
             "listedStations":["bloor"],"replacement":"go-bus","skippedStations":["bloor","union","weston"],
             "statedWindow":"This weekend","confidence":"high"}
            """), UP_INPUT);
        assertThat(valid.valid()).isTrue();
        assertThat(valid.extraction().span()).containsExactly("union", "pearson-airport");
        // A span ignores listed stations, and an endpoint is never also a skipped stop.
        assertThat(valid.extraction().listedStations()).isEmpty();
        assertThat(valid.extraction().skippedStations()).containsExactly("bloor", "weston");

        assertThat(RegionalAlertExtraction.validate(reply("""
            {"effect":"no-service","scope":"segment-span","spanFrom":"union","spanTo":"kipling",
             "replacement":"none","skippedStations":[],"confidence":"high"}
            """), UP_INPUT).rejection()).isEqualTo("unknown-station");
        assertThat(RegionalAlertExtraction.validate(reply("""
            {"effect":"no-service","scope":"segment-span","spanFrom":"union","spanTo":null,
             "replacement":"none","skippedStations":[],"confidence":"high"}
            """), UP_INPUT).rejection()).isEqualTo("span-missing");
        assertThat(RegionalAlertExtraction.validate(reply("""
            {"effect":"closed","scope":"corridor","replacement":"none","confidence":"high"}
            """), UP_INPUT).rejection()).isEqualTo("effect");
        assertThat(RegionalAlertExtraction.validate(reply("""
            {"effect":"delay","scope":"listed-stations","listedStations":[],"replacement":"none","confidence":"low"}
            """), UP_INPUT).rejection()).isEqualTo("listed-missing");
        assertThat(RegionalAlertExtraction.validate(reply("[]"), UP_INPUT).rejection()).isEqualTo("not-an-object");
    }

    @Test
    void validatesEverySectionOfAMultiSectionReplyAndOrdersThemAlongTheLine() {
        var valid = RegionalAlertExtraction.validate(reply("""
            {"effect":"no-service","scope":"segment-span",
             "spans":[{"from":"weston","to":"pearson-airport"},{"from":"bloor","to":"union"}],
             "listedStations":[],"replacement":"none","skippedStations":["union","mount-dennis"],
             "statedWindow":null,"confidence":"high"}
            """), UP_INPUT);
        assertThat(valid.valid()).isTrue();
        assertThat(valid.extraction().span()).containsExactly("union", "bloor", "weston", "pearson-airport");
        assertThat(valid.extraction().skippedStations()).containsExactly("mount-dennis");

        assertThat(RegionalAlertExtraction.validate(reply("""
            {"effect":"no-service","scope":"segment-span","spans":[{"from":"union","to":"bloor"},
             {"from":"weston","to":"kipling"}],"replacement":"none","confidence":"high"}
            """), UP_INPUT).rejection()).isEqualTo("unknown-station");
        assertThat(RegionalAlertExtraction.validate(reply("""
            {"effect":"no-service","scope":"segment-span","spans":[{"from":"weston","to":"weston"}],
             "replacement":"none","confidence":"high"}
            """), UP_INPUT).rejection()).isEqualTo("span-single-station");
        assertThat(RegionalAlertExtraction.validate(reply("""
            {"effect":"no-service","scope":"segment-span","spans":[],"replacement":"none","confidence":"high"}
            """), UP_INPUT).rejection()).isEqualTo("span-missing");
        assertThat(RegionalAlertExtraction.validate(reply("""
            {"effect":"no-service","scope":"segment-span","spans":[{"from":"union"}],
             "replacement":"none","confidence":"high"}
            """), UP_INPUT).rejection()).isEqualTo("span-missing");
        // Sections only matter for a segment span; an incomplete one does not reject a corridor reading.
        var corridor = RegionalAlertExtraction.validate(reply("""
            {"effect":"no-service","scope":"corridor","spans":[{"from":"union"}],
             "replacement":"go-bus","confidence":"high"}
            """), UP_INPUT);
        assertThat(corridor.valid()).isTrue();
        assertThat(corridor.extraction().span()).isEmpty();
    }

    @Test
    void appliesSeveralSectionsAndKeepsTheClassifiersWhenTheReadingCannotSayWhere() {
        List<String> sections = List.of("union", "bloor", "weston", "pearson-airport");
        RegionalAlertClassification refined = RegionalAlertExtractionPolicy.refine(
            classification("no-service", "unknown", List.of(), List.of(), null),
            new RegionalAlertExtraction("no-service", "segment-span", sections, List.of(), "none", List.of(),
                null, "high"), "m");
        assertThat(refined.scope()).isEqualTo("segment-span");
        assertThat(refined.spanStationIds()).containsExactlyElementsOf(sections);
        assertThat(refined.impacts()).singleElement()
            .satisfies(impact -> assertThat(impact.stationIds()).containsExactlyElementsOf(sections));

        RegionalAlertClassification deterministic = classification("no-service", "segment-span", sections, List.of(), null);
        RegionalAlertClassification kept = RegionalAlertExtractionPolicy.refine(deterministic,
            new RegionalAlertExtraction("no-service", "unknown", List.of(), List.of(), "go-bus", List.of(),
                null, "high"), "m");
        assertThat(kept.scope()).isEqualTo("segment-span");
        assertThat(kept.spanStationIds()).containsExactlyElementsOf(sections);
        assertThat(kept.replacementService()).isEqualTo("go-bus");

        // Section order and each section's direction do not make a difference.
        assertThat(RegionalAlertExtractionPolicy.differences(RegionalAlertExtractionPolicy.Reading.of(deterministic),
            new RegionalAlertExtraction("no-service", "segment-span",
                List.of("pearson-airport", "weston", "bloor", "union"), List.of(), "none", List.of(), null, "high")))
            .isEmpty();
    }

    @Test
    void keepsSectionsDerivedFromTheRunningSectionWhileTheReadingSuppliesTheRest() {
        List<String> sections = List.of("union", "bloor", "weston", "pearson-airport");
        RegionalAlertClassification fromRunning = fromRunningSection(
            classification("no-service", "segment-span", sections, List.of(), null));

        RegionalAlertExtractionPolicy.Refinement refinement = RegionalAlertExtractionPolicy.decide(fromRunning,
            new RegionalAlertExtraction("no-service", "segment-span", List.of("union", "bloor", "weston", "mount-dennis"),
                List.of(), "go-bus", List.of(), null, "high"), "m");
        RegionalAlertClassification refined = refinement.classification();

        assertThat(refined.spanStationIds()).containsExactlyElementsOf(sections);
        assertThat(refined.replacementService()).isEqualTo("go-bus");
        assertThat(refined.fieldSources()).containsKey("modelReading");
        // The disagreement is reported for review.
        assertThat(refinement.overruled()).isEqualTo(new RegionalAlertExtractionPolicy.Overruled(
            "running-section", "union-bloor-weston-pearson-airport", "union-bloor-weston-mount-dennis"));
        // A reading that agrees, in any order, is not.
        assertThat(RegionalAlertExtractionPolicy.decide(fromRunning,
            new RegionalAlertExtraction("no-service", "segment-span", List.of("pearson-airport", "weston", "bloor", "union"),
                List.of(), "go-bus", List.of(), null, "high"), "m").overruled()).isNull();
        // Nor one that cannot say where.
        assertThat(RegionalAlertExtractionPolicy.decide(fromRunning,
            new RegionalAlertExtraction("no-service", "unknown", List.of(), List.of(), "go-bus", List.of(), null, "high"),
            "m").overruled()).isNull();
    }

    @Test
    void closesTheRestOfTheLineFromWhereAReadingSaysTrainsStillRun() {
        // Dec. 12-13 Kitchener: "GO trains will run between Guelph Central GO and Union Station" was read
        // with high confidence as closing only Kitchener to Stratford, leaving Guelph Central to Kitchener.
        var input = new RegionalAlertExtractionInput("go-534522", List.of("regional-ki"),
            "Dec. 12-13: Service adjustments", "GO trains will run between Guelph Central GO and Union Station.", List.of());
        var valid = RegionalAlertExtraction.validate(reply("""
            {"effect":"no-service","scope":"segment-span",
             "runningSections":[{"from":"guelph-central","to":"union"}],
             "spans":[{"from":"kitchener","to":"stratford"}],
             "listedStations":[],"replacement":"go-bus","skippedStations":[],"statedWindow":null,"confidence":"high"}
            """), input);
        assertThat(valid.valid()).isTrue();
        assertThat(valid.extraction().scope()).isEqualTo("segment-span");
        assertThat(valid.extraction().span()).containsExactly("guelph-central", "stratford");
        assertThat(valid.extraction().runningSections()).containsExactly("union", "guelph-central");
        assertThat(valid.extraction().closedFromRunningSections()).isTrue();

        // Without a clean running section from the classifier, that reading decides the place.
        RegionalAlertClassification refined = RegionalAlertExtractionPolicy.refine(new RegionalAlertClassification(
            "go-534522", List.of(new RegionalAlertClassification.SourceReference("go-service-alerts", "M1")),
            List.of("regional-ki"), List.of(), "planned", "no-service", null, "unknown", "construction", null, null,
            input.title(), input.description(), START, END, "text-date-range", START, END, START.minusDays(1),
            List.of(), List.of(), Map.of(), Map.of(), "{}", List.of(new RegionalAlertClassification.Impact("window-0",
                "no-service", "unknown", List.of(), START, END, "text-date-range", "explicit service window", null))),
            valid.extraction(), "m");
        assertThat(refined.scope()).isEqualTo("segment-span");
        assertThat(refined.spanStationIds()).containsExactly("guelph-central", "stratford");

        // An end naming alternatives reaches the farther one, as the quoted words read: trains ran to
        // Allandale Waterfront, so Aurora to Allandale Waterfront stays open.
        RegionalAlertExtractionInput barrie = new RegionalAlertExtractionInput("go-524721", List.of("regional-br"),
            "Barrie line service adjusted Sept. 12- 13 and 19- 20", "This weekend, there will be no GO Transit service "
                + "between Downsview Park GO and Union Station due to planned construction. GO trains will run between "
                + "Allandale Waterfront/Aurora and Downsview Park GO.", List.of());
        var alternatives = RegionalAlertExtraction.validate(reply("""
            {"effect":"no-service","scope":"segment-span","runningSections":[{"from":"aurora","to":"downsview-park",
             "quote":"GO trains will run between Allandale Waterfront/Aurora and Downsview Park GO"}],
             "replacement":"none","confidence":"high"}
            """), barrie).extraction();
        assertThat(alternatives.span()).containsExactly("union", "downsview-park");
        assertThat(alternatives.runningSections()).containsExactly("downsview-park", "allandale-waterfront");

        // Running sections that close nothing say where trains run, not where they do not.
        assertThat(RegionalAlertExtraction.validate(reply("""
            {"effect":"service-adjustment","scope":"segment-span","runningSections":[{"from":"union","to":"stratford"}],
             "spans":[],"replacement":"none","confidence":"high"}
            """), input).extraction().scope()).isEqualTo("unknown");
        assertThat(RegionalAlertExtraction.validate(reply("""
            {"effect":"no-service","scope":"segment-span","runningSections":[{"from":"union","to":"union"}],
             "replacement":"none","confidence":"high"}
            """), input).rejection()).isEqualTo("running-single-station");
        assertThat(RegionalAlertExtraction.validate(reply("""
            {"effect":"no-service","scope":"segment-span","runningSections":[{"from":"union"}],
             "replacement":"none","confidence":"high"}
            """), input).rejection()).isEqualTo("running-missing-end");
    }

    @Test
    void reportsEveryHighConfidenceReadingARuleSetsAside() {
        RegionalAlertClassification closure = classification("no-service", "segment-span",
            List.of("union", "mount-dennis"), List.of("bloor"), "go-bus");
        assertThat(RegionalAlertExtractionPolicy.decide(closure,
            new RegionalAlertExtraction("service-adjustment", "listed-stations", List.of(), List.of("bloor"),
                "unknown", List.of(), null, "high"), "m").overruled())
            .isEqualTo(new RegionalAlertExtractionPolicy.Overruled("closure-kept", "no-service", "service-adjustment"));
        // An unsure reading is not a disagreement anyone acted on.
        assertThat(RegionalAlertExtractionPolicy.decide(closure,
            new RegionalAlertExtraction("service-adjustment", "listed-stations", List.of(), List.of("bloor"),
                "unknown", List.of(), null, "medium"), "m").overruled()).isNull();
    }

    private static RegionalAlertClassification fromRunningSection(RegionalAlertClassification base) {
        Map<String, List<String>> sources = new java.util.HashMap<>(base.fieldSources());
        sources.put(MetrolinxAlertNormalizer.RUNNING_SECTION_FIELD, List.of("go-service-alerts:M1"));
        return new RegionalAlertClassification(base.canonicalEventId(), base.sources(),
            base.lineIds(), base.tripNumbers(), base.timing(), base.serviceEffect(), base.operatingChange(), base.scope(),
            base.cause(), base.replacementService(), base.maximumDelayMinutes(), base.title(), base.description(),
            base.activePeriodStart(), base.activePeriodEnd(), base.activePeriodBasis(), base.sourceActivePeriodStart(),
            base.sourceActivePeriodEnd(), base.publishedAt(), base.stationIds(), base.spanStationIds(), base.stationRoles(),
            Map.copyOf(sources), base.primaryRawPayload(), base.impacts());
    }

    @Test
    void correctsAWrongDeterministicSpanAndMarksSkippedStops() {
        RegionalAlertClassification deterministic = classification("no-service", "segment-span",
            List.of("union", "weston"), List.of(), null);

        RegionalAlertClassification refined = RegionalAlertExtractionPolicy.refine(deterministic,
            extraction("no-service", "segment-span", "union", "pearson-airport", "go-bus", "high",
                List.of("bloor", "mount-dennis", "weston")), "gemini@v1");

        assertThat(refined.scope()).isEqualTo("corridor");
        assertThat(refined.spanStationIds()).containsExactly("union", "pearson-airport");
        assertThat(refined.replacementService()).isEqualTo("go-bus");
        assertThat(refined.stationRoles()).containsEntry("weston", "replacement-excluded")
            .containsEntry("bloor", "replacement-excluded").containsEntry("mount-dennis", "replacement-excluded");
        assertThat(refined.fieldSources()).containsEntry("modelReading", List.of("gemini@v1"));
        assertThat(refined.impacts()).singleElement().satisfies(impact -> {
            assertThat(impact.scope()).isEqualTo("corridor");
            assertThat(impact.start()).isEqualTo(START);
            assertThat(impact.endExclusive()).isEqualTo(END);
        });
        // Dates, timing and text stay deterministic.
        assertThat(refined.activePeriodStart()).isEqualTo(START);
        assertThat(refined.timing()).isEqualTo(deterministic.timing());
        assertThat(refined.description()).isEqualTo(deterministic.description());

        assertThat(new MetrolinxAlertNormalizer(java.time.Clock.fixed(START.toInstant(), java.time.ZoneOffset.UTC))
            .normalize(new MetrolinxFeed(START, List.of(), Map.of()), List.of(refined)))
            .singleElement().satisfies(alert -> assertThat(alert.affectedSegmentIds())
                .contains("segment-up-union-bloor", "segment-up-weston-pearson-airport"));
    }

    @Test
    void aConfidentReadingDecidesTheEffectAndScopeOverTheDeterministicGuess() {
        // "There will be no UP Express train service" once read as a timetable adjustment.
        RegionalAlertClassification deterministic = classification("service-adjustment", "corridor",
            List.of(), List.of(), null);

        RegionalAlertClassification refined = RegionalAlertExtractionPolicy.refine(deterministic,
            extraction("no-service", "corridor", null, null, "go-bus", "high",
                List.of("bloor", "mount-dennis", "weston")), "m");

        assertThat(refined.serviceEffect()).isEqualTo("no-service");
        assertThat(refined.replacementService()).isEqualTo("go-bus");
        assertThat(refined.spanStationIds()).containsExactly("union", "pearson-airport");
        assertThat(refined.impacts()).singleElement().satisfies(impact -> {
            assertThat(impact.serviceEffect()).isEqualTo("no-service");
            assertThat(impact.start()).isEqualTo(START);
        });

        // Listed stations the words name as passed replace a wrong deterministic span.
        RegionalAlertClassification listed = RegionalAlertExtractionPolicy.refine(
            classification("no-service", "segment-span", List.of("union", "weston"), List.of(), null,
                "UP Express trains will not stop at Bloor GO."),
            new RegionalAlertExtraction("no-service", "listed-stations", List.of(), List.of("bloor"), "none",
                List.of(), null, "high"), "m");
        assertThat(listed.scope()).isEqualTo("listed-stations");
        assertThat(listed.spanStationIds()).isEmpty();
        assertThat(listed.impacts()).singleElement()
            .satisfies(impact -> assertThat(impact.stationIds()).containsExactly("bloor"));
    }

    /**
     * A smaller place lowers the effect for every rider outside it, so a reading narrows the classifier's only where
     * the words bound it. Dec. 15: "UP Express service is not running to or from Union Station" was read as Union only.
     */
    @Test
    void aReadingNarrowsAPlaceOnlyWhereTheWordsBoundIt() {
        String unbounded = "UP Express service is not running to or from Union Station due to unplanned track work.";
        RegionalAlertClassification wholeLine = classification("no-service", "corridor", List.of("union", "pearson-airport"),
            List.of(), "go-bus", unbounded);
        RegionalAlertExtractionPolicy.Refinement union = RegionalAlertExtractionPolicy.decide(wholeLine,
            new RegionalAlertExtraction("no-service", "listed-stations", List.of(), List.of("union"), "go-bus",
                List.of(), null, "high"), "m");
        assertThat(union.classification()).isSameAs(wholeLine);
        assertThat(union.overruled()).isEqualTo(new RegionalAlertExtractionPolicy.Overruled(
            RegionalAlertExtractionPolicy.Overruled.PLACE_UNBOUNDED, "whole line", "listed union"));

        // A section is no narrower bound: "not running to or from Union" does not say trains reach Bloor.
        RegionalAlertExtractionPolicy.Refinement section = RegionalAlertExtractionPolicy.decide(wholeLine,
            extraction("no-service", "segment-span", "union", "bloor", "go-bus", "high", List.of()), "m");
        assertThat(section.classification()).isSameAs(wholeLine);
        assertThat(section.overruled().rule()).isEqualTo(RegionalAlertExtractionPolicy.Overruled.PLACE_UNBOUNDED);

        // Nor are stations the track between them: a ring at Weston and Pearson leaves their section open.
        RegionalAlertClassification between = classification("no-service", "segment-span", List.of("weston", "pearson-airport"),
            List.of(), null, "No UP Express service between Weston GO and Pearson Airport.");
        assertThat(RegionalAlertExtractionPolicy.decide(between, new RegionalAlertExtraction("no-service", "listed-stations",
            List.of(), List.of("weston", "pearson-airport"), "none", List.of(), null, "high"), "m").overruled().rule())
            .isEqualTo(RegionalAlertExtractionPolicy.Overruled.PLACE_UNBOUNDED);

        // "Between X and Y" in the words bounds the section the reading gives.
        RegionalAlertClassification stated = classification("no-service", "corridor", List.of("union", "pearson-airport"),
            List.of(), "go-bus", "No UP Express service between Union Station and Bloor GO. GO buses replace trains.");
        RegionalAlertExtractionPolicy.Refinement bounded = RegionalAlertExtractionPolicy.decide(stated,
            extraction("no-service", "segment-span", "union", "bloor", "go-bus", "high", List.of()), "m");
        assertThat(bounded.overruled()).isNull();
        assertThat(bounded.classification().scope()).isEqualTo("segment-span");
        assertThat(bounded.classification().spanStationIds()).containsExactly("union", "bloor");

        // So do the sections a closure says trains still run beside: the reading closed the rest of the line.
        RegionalAlertExtractionPolicy.Refinement running = RegionalAlertExtractionPolicy.decide(wholeLine,
            new RegionalAlertExtraction("no-service", "segment-span", List.of("union", "bloor"), List.of(), "go-bus",
                List.of(), null, "high", List.of("bloor", "pearson-airport")), "m");
        assertThat(running.overruled()).isNull();
        assertThat(running.classification().spanStationIds()).containsExactly("union", "bloor");

        // A closure the reading found where the classifier saw a delay is not spread over the delay's place.
        RegionalAlertClassification delay = classification("delay", "corridor", List.of("union", "pearson-airport"),
            List.of(), null, "Expect delays. UP Express trains may proceed as far as Weston GO.");
        RegionalAlertExtractionPolicy.Refinement raised = RegionalAlertExtractionPolicy.decide(delay,
            extraction("no-service", "segment-span", "weston", "pearson-airport", "none", "high", List.of()), "m");
        assertThat(raised.overruled()).isNull();
        assertThat(raised.classification().spanStationIds()).containsExactly("weston", "pearson-airport");

        // One late train is not late everywhere its trip runs (go-532043), so a reading may place it.
        RegionalAlertClassification oneTrain = classification("delay", "segment-span", List.of("union", "pearson-airport"),
            List.of(), null, "The train is delayed 12 minutes.", List.of("9231"));
        assertThat(RegionalAlertExtractionPolicy.decide(oneTrain,
            extraction("delay", "segment-span", "union", "weston", "none", "high", List.of()), "m")
            .classification().spanStationIds()).containsExactly("union", "weston");

        // With no place of the classifier's to narrow, the reading decides.
        RegionalAlertClassification unplaced = classification("no-service", "unknown", List.of(), List.of(), null, unbounded);
        assertThat(RegionalAlertExtractionPolicy.decide(unplaced, new RegionalAlertExtraction("no-service", "listed-stations",
            List.of(), List.of("union"), "none", List.of(), null, "high"), "m").overruled()).isNull();
    }

    @Test
    void fallsBackToTheDeterministicClassificationWhenTheReadingCannotDecide() {
        RegionalAlertClassification deterministic = classification("delay", "segment-span",
            List.of("union", "weston"), List.of(), null);

        assertThat(RegionalAlertExtractionPolicy.refine(deterministic,
            extraction("no-service", "corridor", null, null, "none", "medium", List.of()), "m")).isSameAs(deterministic);
        assertThat(RegionalAlertExtractionPolicy.refine(deterministic,
            extraction("unknown", "corridor", null, null, "none", "high", List.of()), "m")).isSameAs(deterministic);
        assertThat(RegionalAlertExtractionPolicy.refine(deterministic,
            extraction("service-resumed", "corridor", null, null, "none", "high", List.of()), "m")).isSameAs(deterministic);
        assertThat(RegionalAlertExtractionPolicy.refine(deterministic, null, "m")).isSameAs(deterministic);
    }

    @Test
    void aReadingNeverTurnsAClosureIntoAServiceAdjustment() {
        // Nov. 14-15 Kitchener: "GO trains will run between Mount Pleasant and Mount Dennis GO ... There
        // will be no GO Transit service at Bloor GO" was read, with high confidence, as a service
        // adjustment at Bloor; applied, the closure left the map.
        RegionalAlertClassification closure = classification("no-service", "segment-span",
            List.of("union", "mount-dennis"), List.of("bloor"), "go-bus");

        assertThat(RegionalAlertExtractionPolicy.refine(closure,
            new RegionalAlertExtraction("service-adjustment", "listed-stations", List.of(), List.of("bloor"),
                "unknown", List.of(), "Nov. 14-15", "high"), "m")).isSameAs(closure);
        // Nor into a delay: the classifier calls a closure only what the words say is one.
        assertThat(RegionalAlertExtractionPolicy.refine(closure,
            extraction("delay", "corridor", null, null, "none", "high", List.of()), "m")).isSameAs(closure);
    }

    /** Nov. 24: read, with high confidence, as a service adjustment, which hid the skipped stations. */
    @Test
    void aReadingNeverTurnsADelayIntoAServiceAdjustment() {
        RegionalAlertExtraction adjustment = extraction("service-adjustment", "listed-stations", null, null, "none", "high", List.of());
        for (RegionalAlertClassification delay : List.of(
            notice("delay", "Trains bypassing Weston", "Eastbound trains are bypassing Weston and Mount Dennis."),
            notice("delay", "UP Express - Signal issue", "The signal issue is not resolved."))) {
            RegionalAlertExtractionPolicy.Refinement kept = RegionalAlertExtractionPolicy.decide(delay, adjustment, "m");

            assertThat(kept.classification()).isSameAs(delay);
            assertThat(kept.overruled()).isEqualTo(
                new RegionalAlertExtractionPolicy.Overruled("delay-kept", "delay", "service-adjustment"));
        }
    }

    @Test
    void aReadingNeverWidensAOneTrainNoticeToTheWholeLine() {
        RegionalAlertClassification oneTrain = new RegionalAlertClassification("go-1",
            List.of(new RegionalAlertClassification.SourceReference("go-service-alerts", "M1")), List.of("regional-ki"),
            List.of("3837"), "current", "delay", null, "unknown", null, null, null,
            "Train moving - Union Station 22:34 - Kitchener GO 00:26",
            "The train is on the move and is delayed 29 minutes at Weston GO.", START, END,
            "source-active-period", START, END, START, List.of(), List.of(), Map.of(), Map.of(), "{}",
            List.of(new RegionalAlertClassification.Impact("timing-unknown", "delay", "unknown", List.of(), null, null,
                "unknown", "notice wording", "Timing not verified")));

        assertThat(RegionalAlertExtractionPolicy.refine(oneTrain,
            extraction("delay", "corridor", null, null, "none", "high", List.of()), "m")).isSameAs(oneTrain);
        // A section it names still applies.
        assertThat(RegionalAlertExtractionPolicy.refine(oneTrain,
            extraction("delay", "segment-span", "georgetown", "kitchener", "none", "high", List.of()), "m").scope())
            .isEqualTo("segment-span");
        // "... will end at Guelph GO" stops one train short; the line beyond still has service.
        RegionalAlertExtractionPolicy.Refinement shortTurn = RegionalAlertExtractionPolicy.decide(oneTrain,
            extraction("no-service", "segment-span", "guelph-central", "kitchener", "go-bus", "high", List.of()), "m");
        assertThat(shortTurn.classification()).isSameAs(oneTrain);
        assertThat(shortTurn.overruled()).isEqualTo(new RegionalAlertExtractionPolicy.Overruled("one-train", "delay", "no-service"));
    }

    @Test
    void aClosureTheWordsDoNotStateIsReportedAndShownOnlyAsAnAdvisory() {
        RegionalAlertClassification adjusted = notice("service-adjustment", "Hours change at your station",
            "Customer service hours are changing at Bloor GO.");

        RegionalAlertExtractionPolicy.Refinement refinement = RegionalAlertExtractionPolicy.decide(adjusted,
            extraction("no-service", "segment-span", "bloor", "weston", "bus", "high", List.of()), "m");

        // The classifier's answer stands for everything that draws, pushes, or counts a closure ...
        assertThat(refinement.classification().serviceEffect()).isEqualTo("service-adjustment");
        assertThat(refinement.classification().replacementService()).isNull();
        assertThat(refinement.applied(adjusted)).isFalse();
        assertThat(refinement.overruled()).isEqualTo(
            new RegionalAlertExtractionPolicy.Overruled("effect-unstated", "service-adjustment", "no-service"));
        // ... and, in case Metrolinx found a new way to say it, the notice is a possible impact without a place.
        assertThat(refinement.classification().impacts()).last().satisfies(impact -> {
            assertThat(impact.uncertainty()).isEqualTo("Effect on train service not confirmed");
            assertThat(impact.scope()).isEqualTo("unknown");
            assertThat(impact.stationIds()).isEmpty();
        });
        // A delay riders already see needs no second card.
        RegionalAlertClassification delayed = notice("delay", "UP Express delay", "You may have a longer wait.");
        assertThat(RegionalAlertExtractionPolicy.decide(delayed,
            extraction("no-service", "corridor", null, null, "none", "high", List.of()), "m").classification()).isSameAs(delayed);
        // The same reading of a notice that does say it applies.
        assertThat(RegionalAlertExtractionPolicy.refine(
            notice("service-adjustment", "UP Express", "Trains will not stop between Bloor and Weston."),
            extraction("no-service", "segment-span", "bloor", "weston", "none", "high", List.of()), "m").serviceEffect())
            .isEqualTo("no-service");
    }

    /** Sept. 26-27: posted for Unionville to Old Elm, and read as the whole Stouffville line in one run of the eval. */
    @Test
    void aWholeLineIsClosedOnlyByWordsThatCloseTheLine() {
        RegionalAlertExtraction wholeLine = extraction("no-service", "corridor", null, null, "go-bus", "high", List.of());
        RegionalAlertClassification placed = new RegionalAlertClassification("up-4",
            List.of(new RegionalAlertClassification.SourceReference("go-service-alerts", "M4")), List.of("regional-up"),
            List.of(), "planned", "no-service", null, "listed-stations", "construction", "go-bus", null,
            "UP Express Service Adjustments", "GO buses replace trains due to planned construction.", START, END,
            "text-date-range", START, END, START, List.of("bloor", "weston"), List.of(), Map.of(), Map.of(), "{}",
            List.of(new RegionalAlertClassification.Impact("window-0", "no-service", "listed-stations",
                List.of("bloor", "weston"), START, END, "text-date-range", "explicit service window", null)));

        RegionalAlertExtractionPolicy.Refinement kept = RegionalAlertExtractionPolicy.decide(placed, wholeLine, "m");

        assertThat(kept.classification()).as("the stations Metrolinx tagged stay closed, and no more").isSameAs(placed);
        assertThat(kept.overruled()).isEqualTo(
            new RegionalAlertExtractionPolicy.Overruled("whole-line-unstated", "listed-stations", "corridor"));
        // With nowhere to put it, the closure has no place, which shows as an advisory.
        assertThat(RegionalAlertExtractionPolicy.refine(
            notice("service-adjustment", "Service adjustments", "GO buses replace trains due to planned construction."),
            wholeLine, "m")).satisfies(refined -> {
                assertThat(refined.serviceEffect()).isEqualTo("no-service");
                assertThat(refined.scope()).isEqualTo("unknown");
                assertThat(refined.spanStationIds()).isEmpty();
            });
        assertThat(RegionalAlertExtractionPolicy.refine(
            notice("service-adjustment", "Service adjustments", "There will be no UP Express train service."),
            wholeLine, "m").scope()).isEqualTo("corridor");
    }

    @Test
    void aBusRidersMayTakeIsNotOneReplacingTrains() {
        RegionalAlertExtraction reading = extraction("no-service", "segment-span", "bloor", "weston", "bus", "high", List.of());

        assertThat(RegionalAlertExtractionPolicy.refine(notice("service-adjustment", "UP Express",
            "Trains will not stop between Bloor and Weston. TTC buses are available nearby."), reading, "m").replacementService()).isNull();
        assertThat(RegionalAlertExtractionPolicy.refine(notice("service-adjustment", "UP Express",
            "Trains will not stop between Bloor and Weston. Shuttle buses will run."), reading, "m").replacementService()).isEqualTo("bus");
    }

    private static RegionalAlertClassification notice(String effect, String title, String description) {
        return new RegionalAlertClassification("up-3",
            List.of(new RegionalAlertClassification.SourceReference("go-service-alerts", "M3")), List.of("regional-up"),
            List.of(), "current", effect, null, "unknown", null, null, null, title, description, START, END,
            "source-active-period", START, END, START, List.of(), List.of(), Map.of(), Map.of(), "{}", List.of());
    }

    @Test
    void explicitResolutionNoticesKeepTheirDeterministicStatus() {
        RegionalAlertClassification resolved = classification("service-resumed", "corridor", List.of(), List.of(), null);

        assertThat(RegionalAlertExtractionPolicy.refine(resolved,
            extraction("delay", "corridor", null, null, "none", "high", List.of()), "m")).isSameAs(resolved);
    }

    @Test
    void fillsAnUnknownEffectAsAnAdvisoryWithoutInventingTiming() {
        RegionalAlertClassification deterministic = new RegionalAlertClassification("up-2",
            List.of(new RegionalAlertClassification.SourceReference("up-gtfs-alerts", "2")), List.of("regional-up"),
            List.of(), "unknown", "unknown", null, "unknown", null, null, null, "UP notice",
            "You may have a longer than usual wait between UP Express trains.", null, null,
            "unknown", null, null, null, List.of(), List.of(), Map.of(), Map.of(), "{}", List.of());

        RegionalAlertClassification refined = RegionalAlertExtractionPolicy.refine(deterministic,
            extraction("delay", "segment-span", "bloor", "weston", "none", "high", List.of()), "m");

        assertThat(refined.serviceEffect()).isEqualTo("delay");
        assertThat(refined.scope()).isEqualTo("segment-span");
        assertThat(refined.impacts()).singleElement().satisfies(impact -> {
            assertThat(impact.id()).isEqualTo("timing-unknown");
            assertThat(impact.stationIds()).containsExactly("bloor", "weston");
            assertThat(impact.start()).isNull();
            assertThat(impact.uncertainty()).isEqualTo("Timing not verified");
        });
    }

    @Test
    void reportsDifferencesForShadowReview() {
        RegionalAlertClassification deterministic = classification("no-service", "segment-span",
            List.of("union", "weston"), List.of(), "go-bus");
        RegionalAlertExtractionPolicy.Reading reading = RegionalAlertExtractionPolicy.Reading.of(deterministic);

        assertThat(RegionalAlertExtractionPolicy.differences(reading,
            extraction("no-service", "segment-span", "weston", "union", "go-bus", "high", List.of()))).isEmpty();
        assertThat(RegionalAlertExtractionPolicy.differences(reading,
            extraction("no-service", "segment-span", "union", "pearson-airport", "go-bus", "high",
                List.of("weston")))).containsExactly(
            "span: union-weston vs union-pearson-airport", "skipped: [] vs [weston]");
        assertThat(RegionalAlertExtractionPolicy.differences(reading,
            extraction("delay", "corridor", null, null, "unknown", "high", List.of()))).containsExactly(
            "effect: no-service vs delay", "scope: segment-span vs corridor");
    }

    private static RegionalAlertClassification classification(
        String effect, String scope, List<String> span, List<String> stations, String replacement
    ) {
        return classification(effect, scope, span, stations, replacement, "GO buses replace UP Express trains.");
    }

    private static RegionalAlertClassification classification(
        String effect, String scope, List<String> span, List<String> stations, String replacement, String description
    ) {
        return classification(effect, scope, span, stations, replacement, description, List.of());
    }

    private static RegionalAlertClassification classification(
        String effect, String scope, List<String> span, List<String> stations, String replacement, String description,
        List<String> tripNumbers
    ) {
        List<String> impactStations = "segment-span".equals(scope) ? span : stations;
        return new RegionalAlertClassification("up-1",
            List.of(new RegionalAlertClassification.SourceReference("go-service-alerts", "M1")),
            List.of("regional-up"), tripNumbers, "planned", effect, null, scope, "construction", replacement, null,
            "Weekend service adjustments", description, START, END, "text-date-range",
            START, END, START.minusDays(1), stations, span, Map.of(), Map.of("title", List.of("go-service-alerts:M1")),
            "{}", List.of(new RegionalAlertClassification.Impact("window-0", effect, scope, impactStations,
                START, END, "text-date-range", "explicit service window", null)));
    }

    private static RegionalAlertExtraction extraction(
        String effect, String scope, String from, String to, String replacement, String confidence, List<String> skipped
    ) {
        List<String> span = from == null || to == null ? List.of() : List.of(from, to);
        return new RegionalAlertExtraction(effect, scope, span, List.of(), replacement, skipped, null, confidence);
    }

    private static JsonNode reply(String json) {
        return JSON.readTree(json);
    }
}
