package com.calebhabesh.linewatch.regional;

import tools.jackson.databind.json.JsonMapper;
import static org.assertj.core.api.Assertions.assertThat;

import tools.jackson.databind.ObjectMapper;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.junit.jupiter.api.Test;

class MetrolinxAlertNormalizerTest {
    private static final Clock CLOCK = Clock.fixed(
        Instant.parse("2026-07-28T18:15:00Z"),
        ZoneOffset.UTC
    );
    private final ObjectMapper objectMapper = JsonMapper.builder().findAndAddModules().build();
    private final MetrolinxAlertNormalizer normalizer = new MetrolinxAlertNormalizer(CLOCK);

    @Test
    void filtersBusMessagesAndMapsGtRailAlertsToKitchenerSegments() throws Exception {
        MetrolinxFetchedRecord rail = serviceAlert("""
            {
              "Code":"LW-SCENARIO-KI-ADJUSTMENT",
              "Status":"UPD",
              "PostedDateTime":"2026-07-28 05:01:00",
              "SubjectEnglish":"Kitchener line service adjustment",
              "BodyEnglish":"Trips are operating five minutes later than usual from 15:30 to 18:45.",
              "Category":"Service Disruption",
              "SubCategory":"Modified Trip",
              "Lines":[{"Code":"GT"}],
              "Stops":[{"Code":"BL"},{"Code":"MD"},{"Code":"WE"}]
            }
            """);
        MetrolinxFetchedRecord bus = serviceAlert("""
            {
              "Code":"M0000520098",
              "PostedDateTime":"2026-07-28 05:01:00",
              "SubjectEnglish":"Route 31 detour",
              "BodyEnglish":"A bus stop is temporarily closed.",
              "Category":"Service Disruption",
              "SubCategory":"Modified Trip - Bus Detour",
              "Lines":[{"Code":"31"}],
              "Stops":[]
            }
            """);

        List<RegionalNormalizedAlert> alerts = normalizer.normalize(
            new MetrolinxFeed(
                OffsetDateTime.parse("2026-07-28T18:12:32Z"),
                List.of(rail, bus),
                java.util.Map.of(
                    MetrolinxSourceSystem.GO_SERVICE_ALERTS, true,
                    MetrolinxSourceSystem.UP_GTFS_ALERTS, true
                )
            )
        );

        assertThat(alerts).singleElement().satisfies(alert -> {
            assertThat(alert.sourceSystem()).isEqualTo(MetrolinxSourceSystem.GO_SERVICE_ALERTS);
            assertThat(alert.lineId()).isEqualTo("regional-ki");
            assertThat(alert.impactKind()).isEqualTo("delay");
            assertThat(alert.activePeriodBasis()).isEqualTo("source-published");
            assertThat(alert.activePeriodStart()).isEqualTo(OffsetDateTime.parse("2026-07-28T05:01:00-04:00"));
            assertThat(alert.description()).isEqualTo(
                "Trips are operating five minutes later than usual from 3:30 PM to 6:45 PM."
            );
            assertThat(alert.stationIds()).containsExactly("bloor", "mount-dennis", "weston");
            assertThat(alert.affectedSegmentIds()).isEmpty();
        });
    }

    /** "No service at Union" means UP trains end at Bloor: the end section is closed, not a ring at Union. */
    @Test
    void noServiceAtALinesEndClosesItsEndSection() throws Exception {
        MetrolinxFetchedRecord union = upAlert("up-union", """
            {
              "id":"up-union",
              "is_deleted":false,
              "alert":{
                "active_period":[{"start":1785261600,"end":1785265200}],
                "effect":"NO_SERVICE",
                "header_text":{"translation":[{"text":"UP Express service modified","language":"en"}]},
                "description_text":{"translation":[{"text":"There is no UP Express service at Union Station.","language":"en"}]},
                "informed_entity":[{"stop_id":"UN"}]
              }
            }
            """);

        assertThat(normalizer.normalize(new MetrolinxFeed(OffsetDateTime.parse("2026-07-28T18:12:32Z"), List.of(union),
            java.util.Map.of(MetrolinxSourceSystem.UP_GTFS_ALERTS, true))))
            .singleElement().satisfies(alert -> {
                assertThat(RegionalAlertProjection.at(alert, CLOCK.instant()).impactKind()).isEqualTo("suspension");
                // Bloor still has trains to Pearson, so the alert does not name it as closed.
                assertThat(alert.stationIds()).containsExactly("union");
                assertThat(alert.affectedSegmentIds()).containsExactly("segment-up-union-bloor");
                assertThat(RegionalStationSpan.describe(alert).displayLocation()).isEqualTo("Union");
            });
    }

    @Test
    void normalizesDedicatedUpFeedAndSuppressesExpiredEntities() throws Exception {
        MetrolinxFetchedRecord active = upAlert("up-active", """
            {
              "id":"up-active",
              "is_deleted":false,
              "alert":{
                "active_period":[{"start":1785261600,"end":1785265200}],
                "cause":"TECHNICAL_PROBLEM",
                "effect":"NO_SERVICE",
                "header_text":{"translation":[{"text":"UP Express service suspended","language":"en"}]},
                "description_text":{"translation":[{"text":"No service between Weston and Pearson.","language":"en"}]},
                "informed_entity":[{"stop_id":"WE"},{"stop_id":"PA"}]
              }
            }
            """);
        MetrolinxFetchedRecord expired = upAlert("up-expired", """
            {
              "id":"up-expired",
              "is_deleted":false,
              "alert":{
                "active_period":[{"start":1785250000,"end":1785251000}],
                "effect":"SIGNIFICANT_DELAYS",
                "header_text":{"translation":[{"text":"Old delay","language":"en"}]},
                "description_text":{"translation":[{"text":"Expired.","language":"en"}]},
                "informed_entity":[]
              }
            }
            """);

        List<RegionalNormalizedAlert> alerts = normalizer.normalize(new MetrolinxFeed(
            OffsetDateTime.parse("2026-07-28T18:12:32Z"),
            List.of(active, expired),
            java.util.Map.of(MetrolinxSourceSystem.UP_GTFS_ALERTS, true)
        ));

        assertThat(alerts).singleElement().satisfies(alert -> {
            assertThat(alert.lineId()).isEqualTo("regional-up");
            assertThat(RegionalAlertProjection.at(alert, CLOCK.instant()).impactKind()).isEqualTo("suspension");
            assertThat(alert.stationIds()).containsExactly("weston", "pearson-airport");
            assertThat(alert.affectedSegmentIds()).containsExactly(
                "segment-up-weston-pearson-airport"
            );
        });
    }

    @Test
    void correlatesRouteWideUpBusReplacementPublishedAsServiceAndGtfsAlerts() throws Exception {
        MetrolinxFetchedRecord rest = serviceAlert("""
            {
              "Code":"M0000522063",
              "PostedDateTime":"2026-08-14 00:00:56",
              "SubjectEnglish":"Service Adjustments from Aug. 15-16",
              "BodyEnglish":"Starting late-evening tonight, and throughout the weekend, GO buses replace UP Express trains for planned construction. On Saturday, Aug. 15 and Sunday, Aug. 16, GO buses will run direct between Pearson Airport Terminal 1 and Union Station Bus Terminal. Learn more.",
              "Category":"Disruptions",
              "SubCategory":"Broadcast Message",
              "Lines":[{"Code":"UP"}],
              "Stops":[]
            }
            """);
        MetrolinxFetchedRecord gtfs = upAlert("522063", """
            {
              "id":"522063",
              "is_deleted":false,
              "alert":{
                "active_period":[{"start":1786680000,"end":1786939200}],
                "cause":"CONSTRUCTION",
                "effect":"MODIFIED_SERVICE",
                "header_text":{"translation":[{"text":"Service Adjustments from Aug. 15-16","language":"en"}]},
                "description_text":{"translation":[{"text":"Starting late-evening tonight, and throughout the weekend, GO buses replace UP Express trains for planned construction. On Saturday, Aug. 15 and Sunday, Aug. 16, GO buses will run direct between Pearson Airport Terminal 1 and Union Station Bus Terminal. Learn more.","language":"en"}]},
                "informed_entity":[{"route_id":"UP","agency_id":"UPExpress","route_type":2}]
              }
            }
            """);
        MetrolinxFeed feed = feed(gtfs, rest);
        MetrolinxAlertNormalizer augustFourteenth = new MetrolinxAlertNormalizer(Clock.fixed(
            Instant.parse("2026-08-14T16:00:00Z"), ZoneOffset.UTC
        ));

        assertThat(augustFourteenth.classify(feed)).singleElement().satisfies(classification -> {
            assertThat(classification.canonicalEventId()).isEqualTo("up-522063");
            assertThat(classification.sources())
                .extracting(RegionalAlertClassification.SourceReference::sourceSystem)
                .containsExactly(MetrolinxSourceSystem.GO_SERVICE_ALERTS, MetrolinxSourceSystem.UP_GTFS_ALERTS);
            assertThat(classification.lineIds()).containsExactly("regional-up");
            assertThat(classification.timing()).isEqualTo("planned");
            assertThat(classification.serviceEffect()).isEqualTo("no-service");
            assertThat(classification.scope()).isEqualTo("corridor");
            assertThat(classification.cause()).isEqualTo("construction");
            assertThat(classification.replacementService()).isEqualTo("go-bus");
            assertThat(classification.stationIds()).isEmpty();
            assertThat(classification.spanStationIds()).containsExactly("pearson-airport", "union");
            assertThat(classification.activePeriodBasis()).isEqualTo("text-date-range");
            assertThat(classification.activePeriodStart())
                .isEqualTo(OffsetDateTime.parse("2026-08-15T00:00:00-04:00"));
            assertThat(classification.activePeriodEnd())
                .isEqualTo(OffsetDateTime.parse("2026-08-17T00:00:00-04:00"));
        });
        assertThat(augustFourteenth.normalize(feed))
            .singleElement().satisfies(alert -> {
            assertThat(alert.sourceSystem()).isEqualTo(MetrolinxSourceSystem.GO_SERVICE_ALERTS);
            assertThat(alert.lineId()).isEqualTo("regional-up");
            assertThat(alert.impactKind()).isEqualTo("planned-closure");
            assertThat(alert.replacementService()).isEqualTo("go-bus");
            assertThat(alert.stationIds()).isEmpty();
            assertThat(alert.affectedSegmentIds()).containsExactly(
                "segment-up-union-bloor",
                "segment-up-bloor-mount-dennis",
                "segment-up-mount-dennis-weston",
                "segment-up-weston-pearson-airport"
            );
        });
    }

    @Test
    void stopsSkippedByReplacementBusesDoNotBecomeTheUpSpanEndpoint() throws Exception {
        MetrolinxFetchedRecord notice = serviceAlert("""
            {
              "Code":"LW-SYNTHETIC-UP-SKIPPED-STOPS",
              "PostedDateTime":"2026-07-28 00:00:00",
              "SubjectEnglish":"Tonight, there are some late-evening service adjustments.",
              "BodyEnglish":"This weekend, GO buses replace UP Express trains due to planned construction. GO buses will run direct between Union Station Bus Terminal and Pearson Airport Terminal 1.GO buses will not stop at Bloor, Mount Dennis or Weston stations.Please check your schedules before travelling.",
              "Category":"Disruptions",
              "SubCategory":"Broadcast Message",
              "Lines":[{"Code":"UP"}],
              "Stops":[]
            }
            """);

        assertThat(normalizer.classify(feed(notice))).singleElement().satisfies(classification -> {
            assertThat(classification.serviceEffect()).isEqualTo("no-service");
            assertThat(classification.spanStationIds()).containsExactly("union", "pearson-airport");
            assertThat(classification.scope()).isEqualTo("corridor");
            assertThat(classification.stationRoles()).containsEntry("bloor", "replacement-excluded")
                .containsEntry("mount-dennis", "replacement-excluded")
                .containsEntry("weston", "replacement-excluded");
        });
        assertThat(normalizer.normalize(feed(notice))).filteredOn(alert -> !"advisory".equals(alert.impactKind()))
            .allSatisfy(alert -> assertThat(alert.affectedSegmentIds()).contains(
                "segment-up-union-bloor", "segment-up-weston-pearson-airport"));
    }

    @Test
    void readsNoUpExpressTrainServiceAsAClosureWithReplacementBuses() throws Exception {
        MetrolinxFetchedRecord notice = serviceAlert("""
            {
              "Code":"LW-SYNTHETIC-UP-NO-TRAIN-SERVICE",
              "PostedDateTime":"2026-07-28 00:00:00",
              "SubjectEnglish":"Aug. 8-9: Service adjustments",
              "BodyEnglish":"On Saturday, Aug. 8 and Sunday, Aug. 9, planned construction is taking place on UP Express.There will be no UP Express train service.GO buses will run direct between Union Station Bus Terminal and Pearson Airport Terminal 1.",
              "Category":"Disruptions",
              "SubCategory":"Broadcast Message",
              "Lines":[{"Code":"UP"}],
              "Stops":[]
            }
            """);

        assertThat(normalizer.classify(feed(notice))).singleElement().satisfies(classification -> {
            assertThat(classification.serviceEffect()).isEqualTo("no-service");
            assertThat(classification.scope()).isEqualTo("corridor");
            assertThat(classification.replacementService()).isEqualTo("go-bus");
        });
    }

    @Test
    void closesTheRestOfTheLineWhenANoticeSaysOnlyWhereTrainsStillRun() throws Exception {
        MetrolinxFetchedRecord notice = serviceAlert("""
            {
              "Code":"LW-SYNTHETIC-KI-TRAINS-WILL-RUN",
              "PostedDateTime":"2026-07-28 00:00:00",
              "SubjectEnglish":"Aug. 8-9: Kitchener line service adjustments",
              "BodyEnglish":"On Saturday, Aug. 8 and Sunday, Aug. 9, GO trains will run between Mount Pleasant and Mount Dennis GO. There will be select GO buses running between Kitchener GO and Hwy 407 Bus Terminal. There will be no GO Transit service at Bloor GO.",
              "Category":"Disruptions",
              "SubCategory":"Broadcast Message",
              "Lines":[{"Code":"GT"}],
              "Stops":[]
            }
            """);

        assertThat(normalizer.classify(feed(notice))).singleElement().satisfies(classification -> {
            assertThat(classification.scope()).isEqualTo("segment-span");
            // Two closed sections either side of the running section, as station pairs.
            assertThat(classification.spanStationIds())
                .containsExactly("union", "mount-dennis", "mount-pleasant", "stratford");
            assertThat(classification.fieldSources()).containsKey(MetrolinxAlertNormalizer.RUNNING_SECTION_FIELD);
        });
        assertThat(normalizer.normalize(feed(notice))).filteredOn(alert -> !"advisory".equals(alert.impactKind()))
            .singleElement().satisfies(alert -> {
                assertThat(alert.impactKind()).isEqualTo("planned-closure");
                assertThat(alert.affectedSegmentIds()).containsExactlyElementsOf(java.util.stream.Stream.concat(
                    RegionalNetworkCatalog.segmentIds("regional-ki", List.of("union", "mount-dennis")).stream(),
                    RegionalNetworkCatalog.segmentIds("regional-ki", List.of("mount-pleasant", "stratford")).stream()
                ).toList());
                // The running section stays open.
                assertThat(alert.affectedSegmentIds()).doesNotContainAnyElementsOf(
                    RegionalNetworkCatalog.segmentIds("regional-ki", List.of("mount-dennis", "mount-pleasant")));
                assertThat(RegionalStationSpan.describe(alert).displayLocation())
                    .isEqualTo("Union ⇄ Mount Dennis and Mount Pleasant ⇄ Stratford");
                assertThat(alert.sectionsLabel((from, to) -> from + " ↔ " + to))
                    .isEqualTo("Union ↔ Mount Dennis and Mount Pleasant ↔ Stratford");
            });
    }

    @Test
    void readsARunningSectionWhoseEndNamesAlternativeLastStops() throws Exception {
        // Nov. 30-Dec. 1: some trips end at Mount Joy and others continue to Old Elm, so trains run from
        // Unionville to Old Elm and only Union to Unionville is closed. Read as its first two stations
        // (Old Elm, Mount Joy), it closed Union to Mount Joy, including the running Unionville-Mount Joy.
        MetrolinxFetchedRecord notice = serviceAlert(objectMapper.writeValueAsString(java.util.Map.of(
            "Code", "M0000533127",
            "PostedDateTime", "2026-11-12 13:00:00",
            "SubjectEnglish", "Nov. 30-Dec. 1: Service adjustments",
            "BodyEnglish", "On Monday, Nov. 30 until 12:00 on Dec. 1, GO trains will run between Old Elm/Mount Joy GO "
                + "to Unionville GO. GO buses will depart Unionville GO running direct to Hwy 407 Bus Terminal to connect "
                + "to TTC Line 1 to Union Station. There will be no GO Transit service at Milliken, Agincourt and Kennedy "
                + "GO. Please be advised, on Tuesday, Dec. 1, after 12:00 PM, service will be adjusted on GO trains "
                + "departing Union Station. Learn more about this and upcoming construction on the Stouffville line.",
            "Category", "Service Disruption",
            "SubCategory", "Broadcast Message",
            "Lines", List.of(java.util.Map.of("Code", "ST")),
            "Stops", List.of())));

        assertThat(normalizer.classify(feed(notice))).singleElement().satisfies(classification -> {
            assertThat(classification.serviceEffect()).isEqualTo("no-service");
            assertThat(classification.spanStationIds()).containsExactly("union", "unionville");
            assertThat(classification.fieldSources()).containsKey(MetrolinxAlertNormalizer.RUNNING_SECTION_FIELD);
            assertThat(classification.replacementService()).isEqualTo("go-bus");
            // Trains return at noon on Dec. 1, not the next morning.
            assertThat(classification.activePeriodStart()).isEqualTo(OffsetDateTime.parse("2026-11-30T00:00:00-05:00"));
            assertThat(classification.activePeriodEnd()).isEqualTo(OffsetDateTime.parse("2026-12-01T12:00:00-05:00"));
            assertThat(classification.impacts()).noneMatch(impact -> impact.id().startsWith("unresolved-"));
        });
        assertThat(normalizer.normalize(feed(notice))).filteredOn(alert -> !"advisory".equals(alert.impactKind()))
            .singleElement().satisfies(alert -> {
                assertThat(alert.affectedSegmentIds()).containsExactlyElementsOf(
                    RegionalNetworkCatalog.segmentIds("regional-st", List.of("union", "unionville")));
                assertThat(RegionalStationSpan.describe(alert).displayLocation()).isEqualTo("Union ⇄ Unionville");
                assertThat(alert.hasDateOnlyServiceWindow()).isTrue();
                assertThat(RegionalServiceDateFormatter.format(alert.activePeriodStart(), alert.activePeriodEnd()))
                    .isEqualTo("Nov 30–Dec 1, until 12:00 PM");
            });
    }

    @Test
    void closesTheLineBeyondWhereTrainsTurnBackEvenWithoutSayingNoService() throws Exception {
        // Dec. 12-13 notices say only where trains run; buses, "only", or trains that stop short of Union
        // make them closures of the rest of the line.
        MetrolinxFetchedRecord kitchener = serviceAlert(objectMapper.writeValueAsString(java.util.Map.of(
            "Code", "M0000534522",
            "PostedDateTime", "2026-11-26 13:00:00",
            "SubjectEnglish", "Dec. 12-13: Service adjustments",
            "BodyEnglish", "On Saturday, Dec. 12 and Sunday, Dec. 13, planned construction is taking place on the "
                + "Kitchener line. GO trains will run between Guelph Central GO and Union Station. There will be select "
                + "GO buses running between Stratford or Kitchener GO to Guelph Central GO. There will also be some "
                + "late-evening service adjustments on Friday, Dec. 11.",
            "Category", "Service Disruption",
            "SubCategory", "Broadcast Message",
            "Lines", List.of(java.util.Map.of("Code", "GT")),
            "Stops", List.of())));
        // Stouffville trains turn back at Scarborough, a Lakeshore East station reached from Kennedy.
        MetrolinxFetchedRecord stouffville = serviceAlert(objectMapper.writeValueAsString(java.util.Map.of(
            "Code", "M0000534591",
            "PostedDateTime", "2026-11-26 13:00:00",
            "SubjectEnglish", "Dec. 12 and 13: Service adjustments",
            "BodyEnglish", "On Saturday, Dec. 12 and Sunday, Dec. 13, planned construction is taking place on the "
                + "Stouffville line. GO trains will run between Old Elm/Mount Joy GO and Scarborough GO. Lakeshore East "
                + "hourly train service to Union Station will be available at Scarborough GO.",
            "Category", "Service Disruption",
            "SubCategory", "Broadcast Message",
            "Lines", List.of(java.util.Map.of("Code", "ST")),
            "Stops", List.of())));
        // A running section that reaches Union, with nothing else, may describe a timetable.
        MetrolinxFetchedRecord timetable = serviceAlert(objectMapper.writeValueAsString(java.util.Map.of(
            "Code", "M0000534999",
            "PostedDateTime", "2026-11-26 13:00:00",
            "SubjectEnglish", "Barrie line schedule adjustments",
            "BodyEnglish", "Starting Monday, Dec. 14, GO trains will run between Union Station and Aurora GO every 30 minutes.",
            "Category", "Service Disruption",
            "SubCategory", "Broadcast Message",
            "Lines", List.of(java.util.Map.of("Code", "BR")),
            "Stops", List.of())));

        assertThat(normalizer.classify(feed(kitchener))).singleElement().satisfies(classification -> {
            assertThat(classification.serviceEffect()).isEqualTo("no-service");
            assertThat(classification.spanStationIds()).containsExactly("guelph-central", "stratford");
            assertThat(classification.fieldSources()).containsKey(MetrolinxAlertNormalizer.RUNNING_SECTION_FIELD);
        });
        assertThat(normalizer.classify(feed(stouffville))).singleElement().satisfies(classification -> {
            assertThat(classification.serviceEffect()).isEqualTo("no-service");
            assertThat(classification.spanStationIds()).containsExactly("union", "kennedy");
        });
        assertThat(normalizer.classify(feed(timetable))).singleElement()
            .satisfies(classification -> assertThat(classification.serviceEffect()).isNotEqualTo("no-service"));
    }

    private static final String KITCHENER_WEEKEND_BODY = "On Saturday, Aug. 8 and Sunday, Aug. 9, GO trains will run "
        + "between Mount Pleasant and Mount Dennis GO. There will be select GO buses running between Kitchener GO "
        + "and Hwy 407 Bus Terminal. There will be no GO Transit service at Bloor GO.";

    private MetrolinxFetchedRecord kitchenerNotice(String code, String title, String body, boolean tagged, String... stops)
        throws Exception {
        return serviceAlert(objectMapper.writeValueAsString(java.util.Map.of(
            "Code", code,
            "PostedDateTime", "2026-07-28 00:00:00",
            "SubjectEnglish", title,
            "BodyEnglish", body,
            "Category", "General Information",
            "SubCategory", "E-Ticket",
            "Lines", tagged ? List.of(java.util.Map.of("Code", "GT")) : List.of(),
            "Stops", java.util.Arrays.stream(stops).map(stop -> java.util.Map.of("Code", stop)).toList())));
    }

    @Test
    void foldsDifferentlyTitledStationCopiesIntoTheSectionsTheyLieIn() throws Exception {
        var line = kitchenerNotice("M0000529156", "Aug. 8-9: Service adjustments", KITCHENER_WEEKEND_BODY, true);
        // Metrolinx's station copies carry no line and a reworded title with the same dates.
        var outer = kitchenerNotice("M0000529386", "Kitchener Line Service Adjustments Aug. 8-9",
            "No GO train service at this station due to planned construction.", false, "GE", "AC", "GL", "KI", "SF");
        var bloor = kitchenerNotice("M0000529388", "Kitchener Line Service Adjustments Aug. 8-9",
            "No GO Transit service at this station due to planned construction.", false, "BL");
        // Malton is in the running section, so its closure is not part of this event.
        var running = kitchenerNotice("M0000529390", "Kitchener Line Service Adjustments Aug. 8-9",
            "No GO train service at this station due to planned construction.", false, "MA");
        var otherTopic = kitchenerNotice("M0000529391", "Kitchener Line parking changes Aug. 8-9",
            "No GO train service at this station due to planned construction.", false, "KI");

        var events = normalizer.classify(feed(line, outer, bloor, running, otherTopic));

        assertThat(events).extracting(RegionalAlertClassification::canonicalEventId)
            .containsExactlyInAnyOrder("go-529156", "go-529390", "go-529391");
        assertThat(events).filteredOn(event -> "go-529156".equals(event.canonicalEventId())).singleElement()
            .satisfies(event -> {
                assertThat(event.sources()).extracting(RegionalAlertClassification.SourceReference::sourceId)
                    .containsExactly("M0000529156", "M0000529386", "M0000529388");
                assertThat(event.spanStationIds()).containsExactly("union", "mount-dennis", "mount-pleasant", "stratford");
            });
        assertThat(normalizer.normalize(feed(line, outer, bloor)))
            .filteredOn(alert -> !"advisory".equals(alert.impactKind()))
            .singleElement()
            .satisfies(alert -> assertThat(alert.listsStationClosures()).isFalse());
    }

    @Test
    void mergesAStationTaggedRepostWhoseBodyOpensWithTheTitleLessItsLineName() throws Exception {
        // Metrolinx's Oct. 31-Nov. 1 Kitchener notices, as published (English text only).
        String body = "On Saturday, Oct. 31 and Sunday, Nov. 1, GO trains will run between Mount Pleasant and "
            + "Mount Dennis GO. There will be select GO buses running between Stratford or Kitchener GO and Hwy 407 "
            + "Bus Terminal. There will be no GO Transit service at Bloor GO. Service will be adjusted on Friday, "
            + "Oct. 30. Learn more about this and upcoming construction on the Kitchener line.";
        String title = "Oct. 31-Nov. 1: Kitchener line service adjustments";
        var line = kitchenerNotice("M0000529156", title, body, true);
        // The repost tags Bloor and opens its body with the title, less "Kitchener line".
        var repost = kitchenerNotice("M0000529157", title, "Oct. 31-Nov. 1: Service adjustments " + body, true, "BL");
        var outer = kitchenerNotice("M0000529386", "Kitchener Line Service Adjustments Oct. 31-Nov. 1",
            "No GO train service at this station due to planned construction. Sign up for On the GO alerts.",
            false, "GE", "AC", "GL", "KI", "SF");
        var bloor = kitchenerNotice("M0000529388", "Kitchener Line Service Adjustments Oct. 31-Nov. 1",
            "No GO Transit service at this station due to planned construction. Sign up for On the GO alerts.",
            false, "BL");

        // One event: the repost merges, so each station copy has one notice to fold into.
        assertThat(normalizer.classify(feed(line, repost, outer, bloor))).singleElement().satisfies(event -> {
            assertThat(event.canonicalEventId()).isEqualTo("go-529156");
            assertThat(event.sources()).extracting(RegionalAlertClassification.SourceReference::sourceId)
                .containsExactlyInAnyOrder("M0000529156", "M0000529157", "M0000529386", "M0000529388");
            assertThat(event.spanStationIds()).containsExactly("union", "mount-dennis", "mount-pleasant", "stratford");
            // "Select GO buses running between ..." names GO buses as the replacement.
            assertThat(event.replacementService()).isEqualTo("go-bus");
        });
    }

    @Test
    void keepsEveryNoServiceBetweenClauseAsItsOwnSection() throws Exception {
        MetrolinxFetchedRecord notice = serviceAlert("""
            {
              "Code":"LW-SYNTHETIC-TWO-SECTIONS",
              "PostedDateTime":"2026-07-28 00:00:00",
              "SubjectEnglish":"Aug. 8-9: Service adjustments",
              "BodyEnglish":"On Saturday, Aug. 8 and Sunday, Aug. 9, there will be no GO train service between Union Station and Weston GO. There will be no GO train service between Georgetown GO and Kitchener GO.",
              "Category":"Disruptions",
              "SubCategory":"Broadcast Message",
              "Lines":[{"Code":"GT"}],
              "Stops":[]
            }
            """);

        assertThat(normalizer.classify(feed(notice))).singleElement().satisfies(classification -> {
            assertThat(classification.scope()).isEqualTo("segment-span");
            assertThat(classification.spanStationIds()).containsExactly("union", "weston", "georgetown", "kitchener");
        });
        assertThat(normalizer.normalize(feed(notice))).filteredOn(alert -> !"advisory".equals(alert.impactKind()))
            .singleElement()
            .satisfies(alert -> assertThat(RegionalStationSpan.describe(alert).displayLocation())
                .isEqualTo("Union ⇄ Weston and Georgetown ⇄ Kitchener"));
    }

    @Test
    void treatsATriplessTrainCancellationNoticeThatClosesTheLineAsAClosure() throws Exception {
        MetrolinxFetchedRecord closure = serviceAlert("""
            {
              "Code":"UP-SYNTHETIC-CLOSURE-AS-CANCELLATION",
              "PostedDateTime":"2026-07-28 00:00:00",
              "SubjectEnglish":"Aug. 8-9: UP Express service adjustments",
              "BodyEnglish":"On Saturday, Aug. 8 and Sunday, Aug. 9, planned construction is taking place on UP Express. There will be no UP Express train service. GO buses will run direct between Union Station Bus Terminal and Pearson Airport Terminal 1.",
              "Category":"Service Disruption",
              "SubCategory":"Train Cancellation",
              "Lines":[{"Code":"UP"}],
              "Stops":[],
              "Trips":[]
            }
            """);
        MetrolinxFetchedRecord namedTrip = serviceAlert("""
            {
              "Code":"GO-SYNTHETIC-NAMED-TRIP",
              "PostedDateTime":"2026-07-28 00:00:00",
              "SubjectEnglish":"Train cancelled - Bramalea GO 07:26 - Union Station 08:05",
              "BodyEnglish":"The Bramalea GO 07:26 - Union Station 08:05 train has been cancelled.",
              "Category":"Service Disruption",
              "SubCategory":"Train Cancellation",
              "Lines":[{"Code":"GT"}],
              "Stops":[],
              "Trips":[]
            }
            """);

        assertThat(normalizer.classify(feed(closure))).singleElement().satisfies(event -> {
            assertThat(event.serviceEffect()).isEqualTo("no-service");
            assertThat(event.scope()).isEqualTo("corridor");
            assertThat(event.replacementService()).isEqualTo("go-bus");
        });
        assertThat(normalizer.classify(feed(namedTrip))).singleElement()
            .satisfies(event -> assertThat(event.serviceEffect()).isEqualTo("trip-cancellation"));
    }

    /**
     * Metrolinx files a train put back in service under Train Cancellation, as it filed the cancellation: on
     * Dec. 4, 2026 Train trip changes listed the reinstated Bramalea GO 06:56 train as cancelled. A reinstated
     * train runs, even when it starts part way along.
     */
    @Test
    void aReinstatedTrainIsNoCancelledTrip() throws Exception {
        MetrolinxFetchedRecord reinstated = serviceAlert("""
            {
              "Code":"M0000535591",
              "PostedDateTime":"2026-07-28 13:48:00",
              "SubjectEnglish":"Train reinstated - Bramalea GO 06:56 - Union Station 07:35",
              "BodyEnglish":"The Bramalea GO 06:56 - Union Station 07:35 train has been reinstated at Malton GO and will operate all stops to Union Station.",
              "Category":"Service Disruption",
              "SubCategory":"Train Cancellation",
              "Lines":[{"Code":"GT"}],
              "Stops":[],
              "Trips":[{"TripNumber":"3206"}]
            }
            """);
        MetrolinxFetchedRecord startsPartWay = serviceAlert("""
            {
              "Code":"M0000531836",
              "PostedDateTime":"2026-07-28 13:48:00",
              "SubjectEnglish":"Update 1 - Train trip reinstated -  Niagara Falls GO (VIA Station) 06:36 - Union Station 09:04",
              "BodyEnglish":"The Niagara Falls GO (VIA Station) 06:36 - Union Station 09:04 train will begin at Burlington GO at 08:12. For customers travelling from Niagara Falls GO, we have organized a GO bus shuttle to Burlington GO to connect to the next eastbound GO train.Customers at Confederation GO can board a GO bus shuttle from the bus loop next to the station building.",
              "Category":"Service Disruption",
              "SubCategory":"Train Cancellation",
              "Lines":[{"Code":"LW"}],
              "Stops":[],
              "Trips":[{"TripNumber":"1960"}]
            }
            """);

        for (MetrolinxFetchedRecord record : List.of(reinstated, startsPartWay)) {
            assertThat(normalizer.classify(feed(record))).singleElement().satisfies(event -> {
                assertThat(event.serviceEffect()).isEqualTo("service-adjustment");
                assertThat(event.operatingChange()).isNull();
            });
            assertThat(normalizer.normalize(feed(record))).isEmpty();
        }
    }

    /**
     * Metrolinx strips a notice's lines, stops and trips as it withdraws it (Nov. 20 and 27, 2026), and could post
     * one without them. A cancelled train's notice is kept without a line, for Train trip changes to match by its
     * title; a delay's or a bus's is not, since nothing says where it belongs.
     */
    @Test
    void keepsACancelledTrainsNoticeThatNamesNoLine() throws Exception {
        MetrolinxFetchedRecord cancelled = untagged("M0000534754", "Train Cancellation",
            "Train cancelled - Milton GO 08:00 - Union Station 09:03",
            "The Milton GO 08:00 - Union Station 09:03 train is cancelled due to a track switch issue. Customers can board the next train scheduled to depart Milton GO at 08:15.");
        MetrolinxFetchedRecord filedAsModified = untagged("M0000534002", "Modified Trip",
            "Update - Train cancelled –  Durham College Oshawa GO 11:09 - Union Station 12:12",
            "The Durham College Oshawa GO 11:09 - Union Station 12:12 train is cancelled due to a railway crossing issue. The next train is delayed 20 minutes and a GO shuttle bus will serve Whitby GO.");

        for (MetrolinxFetchedRecord record : List.of(cancelled, filedAsModified)) {
            assertThat(normalizer.classify(feed(record))).singleElement().satisfies(event -> {
                assertThat(event.serviceEffect()).isEqualTo("trip-cancellation");
                assertThat(event.lineIds()).isEmpty();
            });
            assertThat(normalizer.normalize(feed(record))).isEmpty();
        }
    }

    /** The days a cancellation states are what Train trip changes looks its train up on. */
    @Test
    void readsTheDaysACancelledTrainsNoticeStates() throws Exception {
        for (String[] text : List.of(
            new String[] {"Aug. 5-6: Train cancelled - Whitby GO 07:46 - Union Station 08:47",
                "The Whitby GO 07:46 - Union Station 08:47 train is cancelled."},
            new String[] {"Train cancelled - Whitby GO 07:46 - Union Station 08:47",
                "The Whitby GO 07:46 - Union Station 08:47 train is cancelled from Aug. 5 to Aug. 6."}
        )) {
            assertThat(normalizer.classify(feed(serviceAlert("""
                {
                  "Code":"M0000540000",
                  "PostedDateTime":"2026-07-28 13:48:00",
                  "SubjectEnglish":"%s",
                  "BodyEnglish":"%s",
                  "Category":"Service Disruption",
                  "SubCategory":"Train Cancellation",
                  "Lines":[{"Code":"LE"}],
                  "Stops":[],
                  "Trips":[{"TripNumber":"9709"}]
                }
                """.formatted(text[0], text[1]))))).singleElement().satisfies(event -> {
                    assertThat(event.serviceEffect()).isEqualTo("trip-cancellation");
                    assertThat(event.activePeriodBasis()).isEqualTo("text-date-range");
                    assertThat(event.activePeriodStart()).isEqualTo(OffsetDateTime.parse("2026-08-05T00:00:00-04:00"));
                    assertThat(event.activePeriodEnd()).isEqualTo(OffsetDateTime.parse("2026-08-07T00:00:00-04:00"));
                });
        }
    }

    @Test
    void dropsOtherNoticesThatNameNoLine() throws Exception {
        assertThat(normalizer.classify(feed(untagged("M0000528688", "Train Delay",
            "Train delay - Union Station 17:04 - Georgetown GO 18:08",
            "The Union Station 17:04 - Georgetown GO 18:08 train is estimated to be delayed 20 minutes.")))).isEmpty();
        assertThat(normalizer.classify(feed(untagged("M0000528517", "Bus Cancellation",
            "Trip cancelled - Union Station Bus Terminal 05:45 - Barrie South GO 07:25",
            "The 05:45 bus trip is cancelled. Customers can board the next train.")))).isEmpty();
        // A bus route is a line too, though not one on the map.
        assertThat(normalizer.classify(feed(serviceAlert("""
            {
              "Code":"M0000528518",
              "PostedDateTime":"2026-07-28 13:48:00",
              "SubjectEnglish":"Trip cancelled - Bramalea GO 05:45 - Union Station 07:25",
              "BodyEnglish":"The 05:45 trip is cancelled. Customers can board the next train.",
              "Category":"Service Disruption",
              "SubCategory":"Modified Trip",
              "Lines":[{"Code":"30"}],
              "Stops":[],
              "Trips":[]
            }
            """)))).isEmpty();
    }

    private MetrolinxFetchedRecord untagged(
        String code, String subcategory, String title, String body
    ) throws Exception {
        return serviceAlert("""
            {
              "Code":"%s",
              "PostedDateTime":"2026-07-28 13:48:00",
              "SubjectEnglish":"%s",
              "BodyEnglish":"%s",
              "Category":"Service Disruption",
              "SubCategory":"%s",
              "Lines":[],
              "Stops":[],
              "Trips":[]
            }
            """.formatted(code, title, body, subcategory));
    }

    @Test
    void readsTheTripATitleNamesByItsEndsAndTimes() {
        assertThat(MetrolinxAlertNormalizer.titledTripEnds("Train cancelled -  Whitby GO 07:46 - Union Station 08:47", "regional-le"))
            .isEqualTo(new MetrolinxAlertNormalizer.TitledTrip("whitby", java.time.LocalTime.of(7, 46), "union", java.time.LocalTime.of(8, 47)));
        assertThat(MetrolinxAlertNormalizer.titledTripEnds(
            "Update 1 - Train trip reinstated -  Niagara Falls GO (VIA Station) 06:36 - Union Station 09:04", "regional-lw"))
            .isEqualTo(new MetrolinxAlertNormalizer.TitledTrip("niagara-falls", java.time.LocalTime.of(6, 36), "union", java.time.LocalTime.of(9, 4)));
        assertThat(MetrolinxAlertNormalizer.titledTripEnds("Train cancelled - Union Station 23:47 - Kitchener GO 01:44", "regional-ki"))
            .isEqualTo(new MetrolinxAlertNormalizer.TitledTrip("union", java.time.LocalTime.of(23, 47), "kitchener", java.time.LocalTime.of(1, 44)));
        assertThat(MetrolinxAlertNormalizer.titledTripEnds("Train delayed - Stratford GO 6:16 AM - Union Station 8:47 AM", "regional-ki"))
            .isEqualTo(new MetrolinxAlertNormalizer.TitledTrip("stratford", java.time.LocalTime.of(6, 16), "union", java.time.LocalTime.of(8, 47)));
        // A time window is no trip, and a trip whose start is not on the line is not the line's.
        assertThat(MetrolinxAlertNormalizer.titledTripEnds("Union Station elevator closed 9:00 PM - 11:00 PM", "regional-ki")).isNull();
        assertThat(MetrolinxAlertNormalizer.titledTripEnds("Train cancelled - Whitby GO 07:46 - Union Station 08:47", "regional-mi")).isNull();
    }

    @Test
    void keepsVagueFutureUpChangesOutOfTheClosureBucket() throws Exception {
        MetrolinxFetchedRecord future = upAlert("up-future", """
            {
              "id":"up-future",
              "is_deleted":false,
              "alert":{
                "active_period":[{"start":1785348000,"end":1785355200}],
                "cause":"CONSTRUCTION",
                "effect":"MODIFIED_SERVICE",
                "header_text":{"translation":[{"text":"Planned UP service change","language":"en"}]},
                "description_text":{"translation":[{"text":"Service changes tomorrow.","language":"en"}]},
                "informed_entity":[]
              }
            }
            """);

        MetrolinxFeed feed = new MetrolinxFeed(
            OffsetDateTime.parse("2026-07-28T18:12:32Z"),
            List.of(future),
            java.util.Map.of(MetrolinxSourceSystem.UP_GTFS_ALERTS, true)
        );

        assertThat(normalizer.classify(feed)).singleElement().satisfies(classification -> {
            assertThat(classification.timing()).isEqualTo("planned");
            assertThat(classification.serviceEffect()).isEqualTo("service-adjustment");
            assertThat(classification.cause()).isEqualTo("construction");
            assertThat(classification.scope()).isEqualTo("unknown");
        });
        assertThat(normalizer.normalize(feed)).isEmpty();
    }

    @Test
    void correlatesBarrieRestAndGtfsRecordsAndTreatsStopsAsReplacementContext() throws Exception {
        MetrolinxFetchedRecord rest = new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_INFORMATION_ALERTS,
            "M0000521190",
            """
                {
                  "Code":"M0000521190",
                  "PostedDateTime":"2026-07-28 10:00:00",
                  "SubjectEnglish":"Barrie weekend service adjustment",
                  "BodyEnglish":"No GO train service on the Barrie line due to planned construction. GO buses replace trains at Rutherford, Maple, King City, Aurora, Newmarket, East Gwillimbury, Bradford, Barrie South and Allandale Waterfront. Buses will not serve Union Station or Downsview Park GO.",
                  "Category":"General Information",
                  "SubCategory":"E-Ticket",
                  "Lines":[{"Code":"BR"}],
                  "Stops":[{"Code":"RU"},{"Code":"MP"},{"Code":"KC"},{"Code":"AU"},{"Code":"NE"},{"Code":"EA"},{"Code":"BD"},{"Code":"BA"},{"Code":"AD"}]
                }
                """
        );
        MetrolinxFetchedRecord gtfs = new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_GTFS_ALERTS,
            "521190",
            """
                {
                  "id":"521190",
                  "alert":{
                    "active_period":[{"start":1785348000,"end":1785434400}],
                    "cause":"CONSTRUCTION",
                    "effect":"OTHER_EFFECT",
                    "header_text":{"translation":[{"text":"Barrie service change","language":"en"}]},
                    "description_text":{"translation":[{"text":"No GO train service on the Barrie line.","language":"en"}]},
                    "informed_entity":[{"stop_id":"RU"},{"stop_id":"AD"}]
                  }
                }
                """
        );
        MetrolinxFeed feed = feed(rest, gtfs);

        assertThat(normalizer.classify(feed)).singleElement().satisfies(classification -> {
            assertThat(classification.canonicalEventId()).isEqualTo("go-521190");
            assertThat(classification.sources()).extracting(RegionalAlertClassification.SourceReference::sourceSystem)
                .containsExactly(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, MetrolinxSourceSystem.GO_GTFS_ALERTS);
            assertThat(classification.timing()).isEqualTo("planned");
            assertThat(classification.serviceEffect()).isEqualTo("no-service");
            assertThat(classification.scope()).isEqualTo("corridor");
            assertThat(classification.cause()).isEqualTo("construction");
            assertThat(classification.replacementService()).isEqualTo("go-bus");
            assertThat(classification.stationRoles())
                .containsEntry("rutherford", "replacement-served")
                .containsEntry("union", "replacement-excluded")
                .containsEntry("downsview-park", "replacement-excluded");
            assertThat(classification.fieldSources().get("activePeriod"))
                .containsExactly(MetrolinxSourceSystem.GO_GTFS_ALERTS + ":521190");
        });
        assertThat(normalizer.normalize(feed)).singleElement().satisfies(alert -> {
            assertThat(alert.impactKind()).isEqualTo("planned-closure");
            assertThat(alert.stationIds()).isEmpty();
            assertThat(alert.affectedSegmentIds()).hasSize(10);
        });

        MetrolinxAlertNormalizer activeWindowNormalizer = new MetrolinxAlertNormalizer(Clock.fixed(
            Instant.parse("2026-07-29T20:00:00Z"), ZoneOffset.UTC
        ));
        assertThat(activeWindowNormalizer.normalize(feed)).singleElement()
            .extracting(alert -> RegionalAlertProjection.at(alert, Instant.parse("2026-07-29T20:00:00Z")).impactKind())
            .isEqualTo("suspension");
    }

    @Test
    void bucketsReducedSpeedDelayAndExtractsTextSpanAndMaximumDelay() throws Exception {
        MetrolinxFetchedRecord record = serviceAlert("""
            {
              "Code":"M0000522000",
              "PostedDateTime":"2026-07-28 12:00:00",
              "SubjectEnglish":"Reduced speeds on the Kitchener line",
              "BodyEnglish":"Trains are operating at reduced speeds between Kitchener GO and Stratford GO. Delays of up to 20 minutes.",
              "Category":"Service Disruption",
              "SubCategory":"Modified Trip",
              "Lines":[{"Code":"GT"}],
              "Stops":[]
            }
            """);
        MetrolinxFeed feed = feed(record);

        assertThat(normalizer.classify(feed)).singleElement().satisfies(classification -> {
            assertThat(classification.timing()).isEqualTo("current");
            assertThat(classification.serviceEffect()).isEqualTo("delay");
            assertThat(classification.operatingChange()).isEqualTo("reduced-speed");
            assertThat(classification.scope()).isEqualTo("segment-span");
            assertThat(classification.spanStationIds()).containsExactly("kitchener", "stratford");
            assertThat(classification.maximumDelayMinutes()).isEqualTo(20);
        });
        assertThat(normalizer.normalize(feed)).singleElement().satisfies(alert -> {
            assertThat(alert.impactKind()).isEqualTo("delay");
            assertThat(alert.activePeriodBasis()).isEqualTo("source-published");
            assertThat(alert.maximumDelayMinutes()).isEqualTo(20);
            assertThat(alert.stationIds()).containsExactly("kitchener", "stratford");
            assertThat(alert.affectedSegmentIds()).isNotEmpty();
        });
    }

    @Test
    void keepsASingleTrainCancellationOutOfDelayStatusAndTopologyOverlays() throws Exception {
        MetrolinxFetchedRecord record = serviceAlert("""
            {
              "Code":"M0000522196",
              "PostedDateTime":"2026-07-28 15:31:22",
              "SubjectEnglish":"Train cancelled - Union Station 17:35 - Appleby GO 18:29",
              "BodyEnglish":"The Union Station 17:35 - Appleby GO 18:29 train has been cancelled due to crew constraints. Please consider the following train options: By GO train: Union Station 17:53 - West Harbour GO 19:15. Subscribe to On the GO alerts and receive customized, real-time alerts for schedule changes, construction updates and more.",
              "Category":"Service Disruption",
              "SubCategory":"Train Cancellation",
              "Lines":[{"Code":"LW"}],
              "Stops":[{"Code":"EX"},{"Code":"MI"},{"Code":"LO"},{"Code":"PO"},{"Code":"CL"},{"Code":"OA"},{"Code":"BO"},{"Code":"AP"}],
              "Trips":[{"TripNumber":"1327"}]
            }
            """);
        MetrolinxFeed feed = feed(record);

        assertThat(normalizer.classify(feed)).singleElement().satisfies(classification -> {
            assertThat(classification.serviceEffect()).isEqualTo("trip-cancellation");
            assertThat(classification.operatingChange()).isEqualTo("cancelled-trip");
            assertThat(classification.scope()).isEqualTo("scheduled-trip");
            assertThat(classification.tripNumbers()).containsExactly("1327");
            assertThat(classification.stationIds()).contains("appleby");
            assertThat(classification.spanStationIds()).isEmpty();
            assertThat(classification.cause()).isEqualTo("crew constraints");
            assertThat(classification.description())
                .doesNotContain("Subscribe to On the GO alerts")
                .doesNotContain("construction updates");
        });
        assertThat(normalizer.normalize(feed)).isEmpty();
    }

    @Test
    void structuredTrainCancellationWinsOverAGroupedNoServiceEffect() throws Exception {
        MetrolinxFetchedRecord riderAlert = serviceAlert("""
            {
              "Code":"M0000522229",
              "PostedDateTime":"2026-07-28 15:31:22",
              "SubjectEnglish":"Train cancelled - Union Station 17:12 - Old Elm GO 18:24",
              "BodyEnglish":"The Union Station 17:12 train has been cancelled.",
              "Category":"Service Disruption",
              "SubCategory":"Train Cancellation",
              "Lines":[{"Code":"ST"}],
              "Stops":[{"Code":"UN"},{"Code":"LI"}],
              "Trips":[{"TripNumber":"6712"}]
            }
            """);
        MetrolinxFetchedRecord correlatedGtfs = new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_GTFS_ALERTS,
            "522229",
            """
                {
                  "id":"522229",
                  "alert":{
                    "effect":"NO_SERVICE",
                    "header_text":{"translation":[{"text":"Train cancellation","language":"en"}]},
                    "description_text":{"translation":[{"text":"This scheduled train will not operate.","language":"en"}]},
                    "informed_entity":[{"route_id":"ST"}]
                  }
                }
                """
        );
        MetrolinxFeed feed = feed(riderAlert, correlatedGtfs);

        assertThat(normalizer.classify(feed)).singleElement().satisfies(classification -> {
            assertThat(classification.serviceEffect()).isEqualTo("trip-cancellation");
            assertThat(classification.scope()).isEqualTo("scheduled-trip");
            assertThat(classification.tripNumbers()).containsExactly("6712");
        });
        assertThat(normalizer.normalize(feed)).isEmpty();
    }

    @Test
    void doesNotConfuseUnionvilleWithUnionWhenExtractingAStouffvilleAlertSpan() throws Exception {
        MetrolinxFetchedRecord record = serviceAlert("""
            {
              "Code":"M0000522001",
              "PostedDateTime":"2026-07-28 08:18:00",
              "SubjectEnglish":"Stouffville Line - Railway Crossing Issue",
              "BodyEnglish":"There is a railway crossing issue between Centennial GO and Unionville GO. All trains travelling through the area are estimated to arrive at their destination 5 to 10 minutes later than usual.",
              "Category":"Service Disruption",
              "SubCategory":"Construction",
              "Lines":[{"Code":"ST"}],
              "Stops":[]
            }
            """);
        MetrolinxFeed feed = feed(record);

        assertThat(normalizer.classify(feed)).singleElement().satisfies(classification -> {
            assertThat(classification.scope()).isEqualTo("segment-span");
            assertThat(classification.spanStationIds()).containsExactly("centennial", "unionville");
            assertThat(classification.spanStationIds()).doesNotContain("union");
        });
        assertThat(normalizer.normalize(feed)).singleElement().satisfies(alert -> {
            assertThat(alert.impactKind()).isEqualTo("delay");
            assertThat(alert.stationIds()).containsExactly("centennial", "unionville");
            assertThat(alert.affectedSegmentIds()).containsExactly("segment-st-unionville-centennial");
        });
    }

    @Test
    void bucketsVaguePlannedLakeshoreAdjustmentWithoutInventingAClosure() throws Exception {
        MetrolinxFetchedRecord record = new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_INFORMATION_ALERTS,
            "M0000523000",
            """
                {
                  "Code":"M0000523000",
                  "SubjectEnglish":"Lakeshore West service adjusted this weekend",
                  "BodyEnglish":"Service adjusted at Oakville and Bronte due to planned construction.",
                  "Category":"General Information",
                  "Lines":[{"Code":"LW"}],
                  "Stops":[{"Code":"OA"},{"Code":"BO"}]
                }
                """
        );
        MetrolinxFeed feed = feed(record);

        assertThat(normalizer.classify(feed)).singleElement().satisfies(classification -> {
            assertThat(classification.timing()).isEqualTo("planned");
            assertThat(classification.serviceEffect()).isEqualTo("service-adjustment");
            assertThat(classification.scope()).isEqualTo("listed-stations");
            assertThat(classification.stationIds()).containsExactly("oakville", "bronte");
        });
        assertThat(normalizer.normalize(feed)).isEmpty();
    }

    @Test
    void explicitServiceDatesOverrideAContradictoryGtfsNoticeVisibilityPeriod() {
        MetrolinxFetchedRecord rest = new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_INFORMATION_ALERTS,
            "M0000521190",
            """
                {
                  "Code":"M0000521190",
                  "PostedDateTime":"2026-08-07 00:01:43",
                  "SubjectEnglish":"Barrie line service adjustments Aug. 15- 16",
                  "BodyEnglish":"No GO train service on the Barrie line due to planned construction. GO buses replace trains at all stations except Downsview Park GO and Union Station.",
                  "Category":"General Information",
                  "Lines":[{"Code":"BR"}],
                  "Stops":[{"Code":"RU"},{"Code":"AD"}]
                }
                """
        );
        MetrolinxFetchedRecord gtfs = new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_GTFS_ALERTS,
            "521190",
            """
                {
                  "id":"521190",
                  "alert":{
                    "active_period":[{"start":1786075260,"end":1786310233}],
                    "effect":"OTHER_EFFECT",
                    "header_text":{"translation":[{"text":"Barrie line service adjustments Aug. 15- 16","language":"en"}]},
                    "description_text":{"translation":[{"text":"No GO train service on the Barrie line due to planned construction.","language":"en"}]},
                    "informed_entity":[{"stop_id":"RU"},{"stop_id":"AD"}]
                  }
                }
                """
        );
        MetrolinxFeed feed = feed(rest, gtfs);
        MetrolinxAlertNormalizer augustEighth = new MetrolinxAlertNormalizer(Clock.fixed(
            Instant.parse("2026-08-08T16:00:00Z"), ZoneOffset.UTC
        ));

        assertThat(augustEighth.classify(feed)).singleElement().satisfies(classification -> {
            assertThat(classification.timing()).isEqualTo("planned");
            assertThat(classification.activePeriodBasis()).isEqualTo("text-date-range");
            assertThat(classification.activePeriodStart())
                .isEqualTo(OffsetDateTime.parse("2026-08-15T00:00:00-04:00"));
            assertThat(classification.activePeriodEnd())
                .isEqualTo(OffsetDateTime.parse("2026-08-17T00:00:00-04:00"));
            assertThat(classification.sourceActivePeriodStart())
                .isEqualTo(OffsetDateTime.parse("2026-08-07T04:01:00Z"));
            assertThat(classification.sourceActivePeriodEnd())
                .isEqualTo(OffsetDateTime.parse("2026-08-09T21:17:13Z"));
            assertThat(classification.fieldSources()).containsKey("serviceDateRange");
        });
        assertThat(augustEighth.normalize(feed)).singleElement()
            .extracting(RegionalNormalizedAlert::impactKind).isEqualTo("planned-closure");

        MetrolinxAlertNormalizer duringClosure = new MetrolinxAlertNormalizer(Clock.fixed(
            Instant.parse("2026-08-15T16:00:00Z"), ZoneOffset.UTC
        ));
        assertThat(duringClosure.normalize(feed)).singleElement()
            .extracting(alert -> RegionalAlertProjection.at(alert, Instant.parse("2026-08-15T16:00:00Z")).impactKind())
            .isEqualTo("suspension");

        MetrolinxAlertNormalizer afterClosure = new MetrolinxAlertNormalizer(Clock.fixed(
            Instant.parse("2026-08-17T04:00:00Z"), ZoneOffset.UTC
        ));
        assertThat(afterClosure.normalize(feed)).isEmpty();
    }

    @Test
    void timetableAnnouncementsDoNotInventSegmentsOrCurrentDelays() throws Exception {
        for (String route : List.of("BR", "ST", "LW", "LE")) {
            String description = route.equals("BR")
                ? "Weekday service will be adjusted. The train from Allandale Waterfront GO to Union Station will not run. The train from Union Station to Aurora GO will not run."
                : "Weekday and weekend train service will be adjusted. Trains from Mount Joy to Union Station will not run. New trains from Union Station to Old Elm GO.";
            MetrolinxFetchedRecord rest = serviceAlert("""
                {"Code":"M0000524295","SubjectEnglish":"Service changes start Sept. 8",
                 "BodyEnglish":%s,"SubCategory":"Train Delay","Lines":[{"Code":"%s"}],"Stops":[]}
                """.formatted(objectMapper.writeValueAsString(description), route));
            MetrolinxFetchedRecord gtfs = new MetrolinxFetchedRecord(
                MetrolinxSourceSystem.GO_GTFS_ALERTS, "524295", """
                {"id":"524295","alert":{"effect":"SIGNIFICANT_DELAYS",
                 "header_text":{"translation":[{"language":"en","text":"Service changes start Sept. 8"}]},
                 "description_text":{"translation":[{"language":"en","text":%s}]},
                 "informed_entity":[{"route_id":"09261126-%s"}]}}
                """.formatted(objectMapper.writeValueAsString(description), route));
            for (MetrolinxFeed input : List.of(feed(rest), feed(gtfs), feed(rest, gtfs))) {
                assertThat(normalizer.classify(input)).singleElement().satisfies(event -> {
                    assertThat(event.serviceEffect()).isEqualTo("service-adjustment");
                    assertThat(event.scope()).isEqualTo("corridor");
                    assertThat(event.spanStationIds()).isEmpty();
                });
                assertThat(normalizer.normalize(input)).isEmpty();
            }
        }
    }

    @Test
    void holidaySchedulesStayInformationalDespiteOtherCorridorsHavingNoService() throws Exception {
        String title = "We are running on a Saturday schedule on September 7 for Labour Day";
        String description = "There will be no GO train service on Richmond Hill or Milton lines."
            + "GO bus service will also be running on a Saturday schedule.";
        MetrolinxFetchedRecord rest = serviceAlert("""
            {"Code":"M0000525000","SubjectEnglish":%s,"BodyEnglish":%s,
             "SubCategory":"Train Delay","Lines":[{"Code":"LE"}],"Stops":[]}
            """.formatted(objectMapper.writeValueAsString(title), objectMapper.writeValueAsString(description)));
        MetrolinxFetchedRecord gtfs = new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_GTFS_ALERTS, "525000", """
            {"id":"525000","alert":{"effect":"NO_SERVICE",
             "header_text":{"translation":[{"language":"en","text":%s}]},
             "description_text":{"translation":[{"language":"en","text":%s}]},
             "informed_entity":[{"route_id":"202609-LE"}]}}
            """.formatted(objectMapper.writeValueAsString(title), objectMapper.writeValueAsString(description)));
        for (MetrolinxFeed input : List.of(feed(rest), feed(gtfs), feed(rest, gtfs))) {
            assertThat(normalizer.classify(input)).singleElement().satisfies(event -> {
                assertThat(event.serviceEffect()).isEqualTo("service-adjustment");
                assertThat(event.lineIds()).containsExactly("regional-le");
                assertThat(event.spanStationIds()).isEmpty();
            });
            assertThat(normalizer.normalize(input)).isEmpty();
        }
    }

    @Test
    void closureMentioningReplacementBusScheduleStillProducesAnOverlay() throws Exception {
        var input = feed(serviceAlert("""
            {"Code":"M0000525001","PostedDateTime":"2026-07-28 09:00:00",
             "SubjectEnglish":"Lakeshore East planned closure September 7",
             "BodyEnglish":"No GO train service on the Lakeshore East line. Replacement buses are running on a Saturday schedule.",
             "Lines":[{"Code":"LE"}],"Stops":[]}
            """));
        assertThat(normalizer.normalize(input)).singleElement().satisfies(alert -> {
            assertThat(alert.impactKind()).isEqualTo("planned-closure");
            assertThat(alert.lineId()).isEqualTo("regional-le");
            assertThat(alert.affectedSegmentIds()).isNotEmpty();
        });
    }

    @Test
    void keepsSeptemberWeekendClosureSeparateFromMondayScheduleAndEarlierUncertainStart() throws Exception {
        MetrolinxFetchedRecord notice = serviceAlert("""
            {"Code":"M0000528001","PostedDateTime":"2026-09-18 09:00:00",
             "SubjectEnglish":"UP Express closure September 19–20",
             "BodyEnglish":"Starting late-evening tonight, GO buses replace UP Express trains. No train service on the UP Express line September 19–20. On Monday September 21, the timetable will be adjusted.",
             "Lines":[{"Code":"UP"}],"Stops":[]}
            """);
        MetrolinxFeed input = feed(notice);
        var classified = normalizer.classify(input).getFirst();
        assertThat(classified.impacts()).extracting(RegionalAlertClassification.Impact::serviceEffect)
            .contains("no-service", "service-adjustment");
        assertThat(classified.impacts()).filteredOn(impact -> "late-evening".equals(impact.id()))
            .singleElement().satisfies(impact -> {
                assertThat(impact.start()).isNull();
                assertThat(impact.uncertainty()).contains("exact time unknown");
            });
        assertThat(normalizer.normalize(input)).filteredOn(alert -> "planned-closure".equals(alert.impactKind()))
            .singleElement().satisfies(alert -> {
                assertThat(alert.activePeriodStart()).isEqualTo(OffsetDateTime.parse("2026-09-19T00:00:00-04:00"));
                assertThat(alert.activePeriodEnd()).isEqualTo(OffsetDateTime.parse("2026-09-21T00:00:00-04:00"));
                assertThat(RegionalAlertProjection.at(alert, Instant.parse("2026-09-18T20:00:00Z")).impactKind())
                    .isEqualTo("planned-closure");
                assertThat(RegionalAlertProjection.at(alert, Instant.parse("2026-09-19T04:00:00Z")).impactKind())
                    .isEqualTo("suspension");
                assertThat(RegionalAlertProjection.at(alert, Instant.parse("2026-09-21T04:00:00Z"))).isNull();
            });
    }

    @Test
    void preservesTwoBarriePeriodsAndOnlyClosesTheExplicitlyDisruptedSpan() throws Exception {
        MetrolinxFetchedRecord notice = new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_GTFS_ALERTS, "two-periods", """
            {"id":"two-periods","alert":{
             "active_period":[
                {"start":1791028800,"end":1791050400},
                {"start":1791115200,"end":1791136800}],
             "effect":"NO_SERVICE",
             "header_text":{"translation":[{"language":"en","text":"Barrie closure"}]},
             "description_text":{"translation":[{"language":"en","text":"No train service between Union Station and Downsview Park GO. Trains run between Aurora GO and Downsview Park GO."}]},
             "informed_entity":[{"route_id":"BR"}]}}
            """);
        List<RegionalNormalizedAlert> alerts = normalizer.normalize(feed(notice));
        assertThat(alerts).hasSize(2);
        assertThat(alerts).allSatisfy(alert -> {
            assertThat(alert.stationIds()).containsExactly("union", "downsview-park");
            assertThat(alert.affectedSegmentIds()).doesNotContain("segment-br-downsview-park-rutherford");
        });
        // Nothing says this is planned work (no wording, no posting time), so it is an incident: the later
        // period is hidden until it starts, never an upcoming Planned Closure.
        assertThat(alerts).extracting(RegionalNormalizedAlert::impactKind).containsOnly("suspension");
        assertThat(alerts.stream().map(alert -> RegionalAlertProjection.at(alert,
            Instant.parse("2026-10-03T15:00:00Z"))).filter(java.util.Objects::nonNull)
            .map(RegionalNormalizedAlert::impactKind)).containsExactly("suspension");
        assertThat(alerts.stream().map(alert -> RegionalAlertProjection.at(alert,
            Instant.parse("2026-10-03T23:00:00Z"))).filter(java.util.Objects::nonNull)
            .map(RegionalNormalizedAlert::impactKind)).doesNotContain("suspension");
    }

    @Test
    void dateOnlyWindowUsesTorontoMidnightAcrossFallDstAndMissingContextStaysUnknown() {
        var parsed = RegionalAlertTextDateParser.ranges("October 31–November 1", OffsetDateTime.parse("2026-10-30T12:00:00-04:00"));
        assertThat(parsed).singleElement().satisfies(range -> {
            assertThat(range.start()).isEqualTo(OffsetDateTime.parse("2026-10-31T00:00:00-04:00"));
            assertThat(range.endExclusive()).isEqualTo(OffsetDateTime.parse("2026-11-02T00:00:00-05:00"));
        });
        assertThat(RegionalAlertTextDateParser.ranges("October 31–November 1", null)).isEmpty();
    }

    @Test
    void openEndedLiveIncidentStartsAtSourceStartWithItsOverlay() {
        MetrolinxFetchedRecord notice = upAlert("partial-start", """
            {"id":"partial-start","alert":{
             "active_period":[{"start":1785348000}],"effect":"NO_SERVICE",
             "header_text":{"translation":[{"language":"en","text":"UP service notice"}]},
             "description_text":{"translation":[{"language":"en","text":"No train service between Weston and Pearson."}]},
             "informed_entity":[{"stop_id":"WE"},{"stop_id":"PA"}]}}
            """);
        assertThat(normalizer.normalize(feed(notice))).singleElement().satisfies(alert -> {
            assertThat(alert.impactKind()).isEqualTo("suspension");
            assertThat(alert.activePeriodStart()).isEqualTo(OffsetDateTime.parse("2026-07-29T18:00:00Z"));
            assertThat(alert.activePeriodEnd()).isNull();
            assertThat(alert.affectedSegmentIds()).containsExactly("segment-up-weston-pearson-airport");
        });
    }

    @Test
    void constructionStationClosuresUseCanonicalPlannedAndActiveWindows() throws Exception {
        for (String wording : List.of("No GO train service", "No GO Transit service")) {
            var notice = new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "construction-station", """
                {"Code":"construction-station", "PostedDateTime":"2026-09-28 04:41:00",
                 "SubjectEnglish":"Kitchener Line Service Adjustments Oct. 3-4",
                 "BodyEnglish":"%s at this station due to planned construction. Sign up for On the GO alerts.",
                 "Category":"Service Disruption", "SubCategory":"E-Ticket.",
                 "Lines":[], "Stops":[{"Code":"BL"}]}
                """.formatted(wording));
            assertThat(normalizer.normalize(feed(notice))).singleElement().satisfies(alert -> {
                assertThat(alert.impactKind()).isEqualTo("planned-closure");
                assertThat(alert.stationIds()).containsExactly("bloor");
                assertThat(alert.affectedSegmentIds()).isEmpty();
                assertThat(RegionalAlertProjection.at(alert, Instant.parse("2026-10-03T03:59:59Z"))
                    .impactKind()).isEqualTo("planned-closure");
                assertThat(RegionalAlertProjection.at(alert, Instant.parse("2026-10-03T04:00:00Z"))
                    .impactKind()).isEqualTo("suspension");
                assertThat(RegionalAlertProjection.at(alert, Instant.parse("2026-10-05T04:00:00Z")))
                    .isNull();
            });
        }
    }

    @Test
    void untaggedConstructionAdjustmentsAndAmbiguousStationsDoNotInventClosures() throws Exception {
        for (String title : List.of("Kitchener Line Service Adjustments Oct. 3-4", "Service Adjustments Oct. 3-4")) {
            var notice = serviceAlert("""
                {"Code":"adjustment", "PostedDateTime":"2026-09-28 04:41:00",
                 "SubjectEnglish":"%s",
                 "BodyEnglish":"GO train service is adjusted due to planned construction.",
                 "Lines":[], "Stops":[{"Code":"BL"}]}
                """.formatted(title));
            assertThat(normalizer.normalize(feed(notice))).isEmpty();
        }
        var bus = serviceAlert("""
            {"Code":"bus", "PostedDateTime":"2026-09-28 04:41:00",
             "SubjectEnglish":"Kitchener Line Service Adjustments Oct. 3-4",
             "BodyEnglish":"No GO Transit service at this station due to planned construction.",
             "Lines":[{"Code":"30"}], "Stops":[{"Code":"BL"}]}
            """);
        assertThat(normalizer.normalize(feed(bus))).isEmpty();
        var ambiguous = serviceAlert(bus.rawPayload()
            .replace("Kitchener Line Service", "Service").replace("{\"Code\":\"30\"}", ""));
        assertThat(normalizer.normalize(feed(ambiguous))).isEmpty();
    }

    @Test
    void finalNoticeReportingResolvedServiceIsNotACurrentImpact() throws Exception {
        var resolved = incidentNotice("LW-RESOLVED", "Final - Lakeshore West - Signal issue",
            "The signal issue between Oakville GO and Bronte GO has been resolved and trains have resumed regular service.");

        assertThat(normalizer.normalize(feed(resolved))).isEmpty();
        assertThat(normalizer.classify(feed(resolved))).singleElement()
            .satisfies(event -> assertThat(event.serviceEffect()).isEqualTo("service-resumed"));
    }

    @Test
    void resolvedTitleStatusesCompleteTheIncident() throws Exception {
        for (String title : List.of(
            "Final update - Lakeshore West - Signal issue",
            "Lakeshore West - Signal Issue Resolved",
            "Final update - Lakeshore West - Regular service resumes"
        )) {
            var resolved = incidentNotice("LW-" + title.length(), title,
                "The signal issue between Oakville GO and Bronte GO has been repaired. No further delays are expected.");
            assertThat(normalizer.normalize(feed(resolved))).as(title).isEmpty();
        }
    }

    @Test
    void finalNoticeWithResidualDelaysBecomesAResidualDelayWithoutAnOverlay() throws Exception {
        var recovering = incidentNotice("LW-RECOVERING", "Final - Lakeshore West - Signal issue",
            "The signal issue between Oakville GO and Bronte GO has been repaired. "
                + "There may be residual delays as we return to full service.");

        assertThat(normalizer.normalize(feed(recovering))).singleElement().satisfies(alert -> {
            assertThat(alert.impactKind()).isEqualTo("delay");
            assertThat(alert.residualDelays()).isTrue();
            assertThat(alert.locationUnknown()).isTrue();
            assertThat(alert.description()).startsWith("The signal issue");
            assertThat(alert.stationIds()).isEmpty();
            assertThat(alert.affectedSegmentIds()).isEmpty();
            assertThat(RegionalStationSpan.describe(alert).displayLocation())
                .isEqualTo(RegionalStationSpan.EXACT_LOCATION_NOT_GIVEN);
        });
    }

    @Test
    void finalNoticeThatStillDescribesAnImpactKeepsItsClassification() throws Exception {
        String ongoing = "The signal issue between Oakville GO and Bronte GO has been resolved. "
            + "Trains will continue to operate at reduced speeds with delays of up to 15 minutes.";
        var finalNotice = incidentNotice("LW-FINAL", "Final - Lakeshore West - Signal issue", ongoing);
        var updateNotice = incidentNotice("LW-UPDATE", "Update 2 - Lakeshore West - Signal issue", ongoing);

        assertThat(normalizer.normalize(feed(finalNotice))).extracting(RegionalNormalizedAlert::impactKind)
            .isNotEmpty()
            .isEqualTo(normalizer.normalize(feed(updateNotice)).stream().map(RegionalNormalizedAlert::impactKind).toList());
    }

    @Test
    void resolutionWordingWithoutAnExplicitTitleStatusIsNotACompletion() throws Exception {
        var update = incidentNotice("LW-PARTIAL", "Update 1 - Lakeshore West - Signal issue",
            "The signal issue at Oakville GO has been resolved; trains west of Bronte GO are delayed up to 20 minutes.");

        assertThat(normalizer.classify(feed(update))).singleElement()
            .satisfies(event -> assertThat(event.serviceEffect()).isNotIn("service-resumed", "service-recovering"));
    }

    @Test
    void mergesLineAdvisoryWithItsStationInformationRepost() throws Exception {
        // Reposts can also differ in letter case ("Service adjustments" / "service adjustments").
        var stationRepost = weekendAdvisory(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000530060",
            STOUFFVILLE_TITLE.replace("Service", "service"), "AG", "KE", "MK");
        var lineNotice = weekendAdvisory(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000530377",
            STOUFFVILLE_TITLE);

        for (MetrolinxFeed feed : List.of(feed(stationRepost, lineNotice), feed(lineNotice, stationRepost))) {
            assertThat(normalizer.classify(feed)).singleElement().satisfies(event -> {
                // The line notice supplies the content by source priority, while the event keeps the
                // earlier repost's lower ID so a later higher-priority copy is not a new event.
                assertThat(event.canonicalEventId()).isEqualTo("go-530060");
                assertThat(event.title()).isEqualTo(STOUFFVILLE_TITLE);
                assertThat(event.sources()).extracting(RegionalAlertClassification.SourceReference::sourceId)
                    .containsExactly("M0000530377", "M0000530060");
            });
            assertThat(normalizer.normalize(feed))
                .filteredOn(alert -> "planned-closure".equals(alert.impactKind()))
                .extracting(RegionalNormalizedAlert::id)
                .containsExactly("regional-go-530060-st");
        }
    }

    @Test
    void mergesIdenticalNoticesFromOneSourceUnderTheLowestNoticeId() throws Exception {
        var later = weekendAdvisory(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000529157", STOUFFVILLE_TITLE);
        var earlier = weekendAdvisory(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000529156", STOUFFVILLE_TITLE);

        assertThat(normalizer.classify(feed(later, earlier))).singleElement()
            .satisfies(event -> assertThat(event.canonicalEventId()).isEqualTo("go-529156"));
    }

    @Test
    void keepsFollowUpNoticesOtherLinesAndOtherStationsSeparate() throws Exception {
        var original = weekendAdvisory(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000530377", STOUFFVILLE_TITLE);
        var update = weekendAdvisory(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000530380",
            "Update: " + STOUFFVILLE_TITLE);
        var otherLine = lineAdvisory(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000530381", "LE",
            STOUFFVILLE_TITLE);
        var agincourtRepost = weekendAdvisory(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000530390",
            STOUFFVILLE_TITLE, "AG");
        var kennedyRepost = weekendAdvisory(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000530391",
            STOUFFVILLE_TITLE, "KE");

        assertThat(normalizer.classify(feed(update, otherLine, agincourtRepost, kennedyRepost)))
            .extracting(RegionalAlertClassification::canonicalEventId)
            .containsExactly("go-530380", "go-530381", "go-530390", "go-530391");
        assertThat(normalizer.classify(feed(original, update)))
            .extracting(RegionalAlertClassification::canonicalEventId)
            .containsExactly("go-530377", "go-530380");
    }

    @Test
    void mergesRepostThatRepeatsTheTitleAndDropsTheFinalStop() throws Exception {
        var lineNotice = goNotice(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000528122", LAKESHORE_TITLE,
            LAKESHORE_BODY + ".", "Information");
        var repost = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000531107", LAKESHORE_TITLE,
            LAKESHORE_TITLE + " " + LAKESHORE_BODY, "Information");

        assertThat(normalizer.classify(feed(lineNotice, repost))).singleElement().satisfies(event -> {
            assertThat(event.canonicalEventId()).isEqualTo("go-528122");
            assertThat(event.description()).isEqualTo(LAKESHORE_BODY);
        });
    }

    @Test
    void foldsStationClosureListsIntoTheLineNoticeThatCoversThem() throws Exception {
        var lineNotice = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528122", LAKESHORE_TITLE,
            LAKESHORE_BODY, "Information");
        var stationList = goNotice(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000528100",
            LAKESHORE_TITLE.replace("service", "Service"),
            "There is no GO train service at this station due to planned construction.", "E-Ticket",
            "CL", "OA", "BU");
        var outsideSpan = goNotice(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000528102", LAKESHORE_TITLE,
            "There is no GO train service at this station due to planned construction.", "E-Ticket", "WR");
        var otherTitle = goNotice(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000528103",
            "Aug. 8-9: Station parking changes",
            "There is no GO train service at this station due to planned construction.", "E-Ticket", "OA");

        var events = normalizer.classify(feed(lineNotice, stationList, outsideSpan, otherTitle));

        assertThat(events).extracting(RegionalAlertClassification::canonicalEventId)
            .containsExactly("go-528122", "go-528102", "go-528103");
        assertThat(events.getFirst().sources()).extracting(RegionalAlertClassification.SourceReference::sourceId)
            .containsExactly("M0000528122", "M0000528100");
        assertThat(events.getFirst().description()).isEqualTo(LAKESHORE_BODY);
    }

    @Test
    void foldsATopRedBannerIntoTheNoticeItRestates() throws Exception {
        var lineNotice = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528122", LAKESHORE_TITLE,
            LAKESHORE_BODY, "Information");
        var banner = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528641",
            "This weekend, service will be adjusted on Lakeshore West due to planned construction.",
            "On Saturday, Aug. 8 and Sunday, Aug. 9, there will be no GO train service between Aldershot GO "
                + "and Union Station. Please plan ahead.", "Top Red Banner");
        var otherSpanBanner = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528642",
            "This weekend, service will be adjusted on Lakeshore West due to planned construction.",
            "On Saturday, Aug. 8 and Sunday, Aug. 9, there will be no GO train service between Burlington GO "
                + "and Hamilton GO. Please plan ahead.", "Top Red Banner");

        // Banners take their window from the paired GTFS record, which starts when the banner is posted.
        var bannerWindow = bannerPeriod("528641");
        var otherBannerWindow = bannerPeriod("528642");

        assertThat(normalizer.classify(feed(banner, bannerWindow, lineNotice, otherSpanBanner, otherBannerWindow)))
            .extracting(RegionalAlertClassification::canonicalEventId)
            .containsExactly("go-528122", "go-528642");
        assertThat(normalizer.classify(feed(banner, lineNotice)))
            .as("a banner without a known window is not folded")
            .hasSize(2);

        var extraStationBanner = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528643",
            "This weekend, service will be adjusted on Lakeshore West due to planned construction.",
            "On Saturday, Aug. 8 and Sunday, Aug. 9, there will be no GO train service between Aldershot GO "
                + "and Union Station. There will be no GO Transit service at Exhibition GO.", "Top Red Banner");
        var replacementBanner = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528644",
            "This weekend, service will be adjusted on Lakeshore West due to planned construction.",
            "On Saturday, Aug. 8 and Sunday, Aug. 9, there will be no GO train service between Aldershot GO "
                + "and Union Station. Shuttle buses replace trains.", "Top Red Banner");
        assertThat(normalizer.classify(feed(lineNotice, extraStationBanner, bannerPeriod("528643"))))
            .as("a banner naming a station its notice does not is not folded")
            .hasSize(2);
        assertThat(normalizer.classify(feed(lineNotice, replacementBanner, bannerPeriod("528644"))))
            .as("a banner stating a replacement service its notice does not is not folded")
            .hasSize(2);
    }

    @Test
    void recordsWhyEachNoticeWasConsolidated() throws Exception {
        var lineNotice = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528122", LAKESHORE_TITLE,
            LAKESHORE_BODY, "Information");
        var repost = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000531107", LAKESHORE_TITLE,
            LAKESHORE_TITLE + " " + LAKESHORE_BODY, "Information");
        var stationList = goNotice(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000528100", LAKESHORE_TITLE,
            "There is no GO train service at this station due to planned construction.", "E-Ticket",
            "CL", "OA", "BU");
        var banner = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528641",
            "This weekend, service will be adjusted on Lakeshore West due to planned construction.",
            "On Saturday, Aug. 8 and Sunday, Aug. 9, there will be no GO train service between Aldershot GO "
                + "and Union Station. Please plan ahead.", "Top Red Banner");

        var result = normalizer.consolidate(feed(lineNotice, repost, stationList, banner, bannerPeriod("528641")));

        assertThat(result.events()).extracting(RegionalAlertClassification::canonicalEventId)
            .containsExactly("go-528122");
        assertThat(result.merges()).containsExactly(
            new MetrolinxNoticeConsolidator.Merge("go-528122", "go-531107",
                MetrolinxNoticeConsolidator.MergeReason.REPUBLISHED),
            new MetrolinxNoticeConsolidator.Merge("go-528122", "go-528100",
                MetrolinxNoticeConsolidator.MergeReason.STATION_LIST),
            new MetrolinxNoticeConsolidator.Merge("go-528122", "go-528641",
                MetrolinxNoticeConsolidator.MergeReason.BANNER));
        assertThat(result.nearDuplicates()).isEmpty();
    }

    @Test
    void foldsARestatedLineNoticeSoItsStationCopiesHaveOneNoticeToFoldInto() throws Exception {
        // Metrolinx's Nov. 7-8 Stouffville and Lakeshore East closures, as published (English text only):
        // each line notice was restated under a later ID with one sentence changed ("If you are taking
        // the TTC ..."), and each line had two station copies listing its stops. Before restatements
        // folded, every stop showed three stacked closures.
        var normalizer = new MetrolinxAlertNormalizer(
            Clock.fixed(Instant.parse("2026-11-07T18:00:00Z"), ZoneOffset.UTC));
        String stouffville = "On Saturday, Nov. 7 and Sunday, Nov. 8, planned construction is taking place on the "
            + "Stouffville line.There will be no GO train service on the Stouffville line.GO buses will serve Old Elm "
            + "GO making all stops to Unionville GO, then running direct to Union Station Bus Terminal.There will be "
            + "no GO Transit service at Milliken, Agincourt, and Kennedy GO.";
        String lakeshoreEast = "There will be no GO train service on Lakeshore East. GO buses will replace train "
            + "service.There will be no GO Transit service at Rouge Hill, Guildwood, Eglinton, Scarborough or "
            + "Danforth GO.";
        String ttc = "If you are taking the TTC, please note there is a Line 2 service adjustment. Visit their "
            + "website for details.";
        String learnMore = "Learn more about this and upcoming construction on ";
        String trainStation = "No GO train service at this station due to planned construction. Sign up for On the GO alerts.";
        String transitStation = "No GO Transit service at this station due to planned construction. Sign up for On the GO alerts.";
        var feed = new MetrolinxFeed(OffsetDateTime.parse("2026-11-07T17:48:27Z"), List.of(
            publishedNotice(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000530060", "Station General Information",
                "ST", "2026-10-15 18:10:53", "Nov. 7-8: Service adjustments",
                stouffville + learnMore + "the Stouffville line.", "AG", "KE", "MK"),
            publishedNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000530377", "Information",
                "ST", "2026-11-07 12:17:14", "Nov. 7- 8: Service adjustments",
                stouffville + ttc + learnMore + "the Stouffville line."),
            publishedNotice(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000530068", "Station General Information",
                "LE", "2026-10-15 18:13:01", "Nov. 7-8: Service adjustments",
                lakeshoreEast + "There will also be some late-evening service adjustments on Friday, Nov. 6."
                    + learnMore + "Lakeshore East.", "DA", "SC", "EG", "GU", "RO"),
            publishedNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000530261", "Information",
                "LE", "2026-11-07 11:35:39", "Nov. 7-8: Service adjustments",
                lakeshoreEast + ttc + learnMore + "Lakeshore East."),
            publishedNotice(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000531881", "E-Ticket", null,
                "2026-11-02 14:31:25", "Lakeshore East Service Adjustments Nov. 7-8", trainStation,
                "PIN", "AJ", "WH", "OS"),
            publishedNotice(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000531885", "E-Ticket", null,
                "2026-11-02 14:31:56", "Lakeshore East Service Adjustments Nov. 7-8 ", transitStation,
                "DA", "SC", "EG", "GU", "RO"),
            publishedNotice(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000531887", "E-Ticket", null,
                "2026-11-02 14:31:46", "Stouffville Line Service Adjustments Nov. 7-8", trainStation,
                "UI", "CE", "MR", "MJ", "ST", "LI"),
            publishedNotice(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000531889", "E-Ticket", null,
                "2026-11-02 14:31:35", "Stouffville Line Service Adjustments Nov. 7-8", transitStation,
                "KE", "AG", "MK")
        ), java.util.Map.of());

        var result = normalizer.consolidate(feed);

        assertThat(result.events()).extracting(RegionalAlertClassification::canonicalEventId)
            .containsExactlyInAnyOrder("go-530060", "go-530068");
        assertThat(result.merges()).containsExactlyInAnyOrder(
            new MetrolinxNoticeConsolidator.Merge("go-530060", "go-530377",
                MetrolinxNoticeConsolidator.MergeReason.RESTATED),
            new MetrolinxNoticeConsolidator.Merge("go-530068", "go-530261",
                MetrolinxNoticeConsolidator.MergeReason.RESTATED),
            new MetrolinxNoticeConsolidator.Merge("go-530060", "go-531887",
                MetrolinxNoticeConsolidator.MergeReason.STATION_LIST),
            new MetrolinxNoticeConsolidator.Merge("go-530060", "go-531889",
                MetrolinxNoticeConsolidator.MergeReason.STATION_LIST),
            new MetrolinxNoticeConsolidator.Merge("go-530068", "go-531881",
                MetrolinxNoticeConsolidator.MergeReason.STATION_LIST),
            new MetrolinxNoticeConsolidator.Merge("go-530068", "go-531885",
                MetrolinxNoticeConsolidator.MergeReason.STATION_LIST));
        assertThat(result.nearDuplicates()).isEmpty();
        assertThat(result.events()).filteredOn(event -> "go-530068".equals(event.canonicalEventId())).singleElement()
            .satisfies(event -> {
                assertThat(event.scope()).isEqualTo("corridor");
                assertThat(event.sources()).extracting(RegionalAlertClassification.SourceReference::sourceId)
                    .contains("M0000530068", "M0000530261", "M0000531881", "M0000531885");
            });
        // One closure per line on the map, with no station rings stacked on it.
        assertThat(normalizer.normalize(feed)).filteredOn(alert -> !"advisory".equals(alert.impactKind()))
            .hasSize(2)
            .allSatisfy(alert -> assertThat(alert.listsStationClosures()).isFalse());
    }

    @Test
    void keepsLineNoticesThatShareATitleButStateDifferentFactsSeparate() throws Exception {
        var lineNotice = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528122", LAKESHORE_TITLE,
            LAKESHORE_BODY, "Information");
        String closureOnly = "On Saturday, Aug. 8 and Sunday, Aug. 9, there will be no GO train service between "
            + "Aldershot GO and Union Station.";
        var closure = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528120", LAKESHORE_TITLE,
            closureOnly, "Information");
        var shuttle = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528130", LAKESHORE_TITLE,
            closureOnly + " GO buses will replace trains.", "Information");
        var extraStation = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528131", LAKESHORE_TITLE,
            LAKESHORE_BODY + " There will be no GO Transit service at Exhibition GO.", "Information");
        var restated = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528132", LAKESHORE_TITLE,
            LAKESHORE_BODY + " Please plan ahead.", "Information");

        assertThat(normalizer.consolidate(feed(closure, shuttle)).events())
            .as("a later notice stating a replacement service the earlier one does not stays separate")
            .hasSize(2);
        assertThat(normalizer.consolidate(feed(lineNotice, extraStation)).events())
            .as("a later notice naming a station the earlier one does not stays separate")
            .hasSize(2);
        assertThat(normalizer.consolidate(feed(restated, lineNotice)).merges()).containsExactly(
            new MetrolinxNoticeConsolidator.Merge("go-528122", "go-528132",
                MetrolinxNoticeConsolidator.MergeReason.RESTATED));
    }

    @Test
    void reportsDifferentlyWordedNoticesForOneEventWithoutMergingThem() throws Exception {
        var lineNotice = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528122", LAKESHORE_TITLE,
            LAKESHORE_BODY, "Information");
        var reworded = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528130",
            "Aug. 8-9: Weekend construction on Lakeshore West",
            "On Saturday, Aug. 8 and Sunday, Aug. 9, there will be no GO train service between Oakville GO "
                + "and Union Station.", "Information");
        var elsewhere = goNotice(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528131",
            "Aug. 8-9: Weekend construction near Niagara",
            "On Saturday, Aug. 8 and Sunday, Aug. 9, there will be no GO train service between "
                + "St. Catharines GO and Niagara Falls GO.", "Information");

        var result = normalizer.consolidate(feed(lineNotice, reworded, elsewhere));

        assertThat(result.events()).hasSize(3);
        assertThat(result.nearDuplicates()).containsExactly(
            new MetrolinxNoticeConsolidator.NearDuplicate("go-528122", "go-528130"));
        // The poll keeps them for /api/health/regional-ingestion.
        var poll = feed(lineNotice, reworded, elsewhere);
        normalizer.settle(poll, normalizer.classify(poll));
        assertThat(normalizer.possibleDuplicates()).containsExactly(new MetrolinxAlertNormalizer.PossibleDuplicate(
            "go-528122", "go-528130", List.of("regional-lw"), "no-service"));
    }

    @Test
    void stationClosureListsMarkStationsWithoutClosingTheTrackBetweenThem() throws Exception {
        var stationList = goNotice(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000528100",
            "Aug. 8-9: Station closures",
            "There is no GO train service at this station due to planned construction.", "E-Ticket",
            "CL", "OA", "BU");
        var betweenTwoStops = goNotice(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000528110",
            "Aug. 8-9: Lakeshore West disruption",
            "There is no GO train service between these stations due to planned construction.", "E-Ticket",
            "CL", "BU");

        assertThat(normalizer.normalize(feed(stationList, betweenTwoStops)))
            .filteredOn(alert -> "planned-closure".equals(alert.impactKind()))
            .satisfiesExactly(
                closures -> {
                    assertThat(closures.stationIds()).containsExactly("clarkson", "oakville", "burlington");
                    assertThat(closures.affectedSegmentIds()).isEmpty();
                },
                span -> {
                    assertThat(span.stationIds()).containsExactly("clarkson", "burlington");
                    assertThat(span.affectedSegmentIds()).isNotEmpty();
                });
    }

    @Test
    void noTrainServiceOnANamedRouteClosesTheWholeRoute() throws Exception {
        var notice = lineAdvisory(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000530068", "LE",
            "Aug. 8-9: Service adjustments", "DA", "SC");
        var record = new MetrolinxFetchedRecord(notice.sourceSystem(), notice.sourceId(), notice.rawPayload()
            .replaceAll("\"BodyEnglish\":\"[^\"]*\"", "\"BodyEnglish\":\"On Saturday, Aug. 8 and Sunday, Aug. 9, "
                + "there will be no GO train service on Lakeshore East. GO buses will replace train service. There "
                + "will be no GO Transit service at Scarborough or Danforth GO.\""));

        assertThat(normalizer.classify(feed(record))).singleElement()
            .satisfies(event -> assertThat(event.scope()).isEqualTo("corridor"));
    }

    // Metrolinx's Nov. 14-15 UP notices, as published (English text only). 532111 is a Broadcast
    // Message whose title is about Friday night while its body restates the weekend closure.
    private static final String UP_WEEKEND_BODY = "On Saturday, Nov. 14 and Sunday, Nov. 15, planned construction is "
        + "taking place on UP Express.There will be no UP Express train service.GO buses will run direct between Union "
        + "Station Bus Terminal and Pearson Airport Terminal 1.There will be no UP Express service at Bloor, Mount "
        + "Dennis or Weston stations.There are some late-night service adjustments on Friday, Nov. 13.Learn more about "
        + "these and upcoming service adjustments on UP Express.";
    private static final String UP_BROADCAST_BODY = "This weekend, GO buses replace UP Express trains due to planned "
        + "construction. GO buses will run direct between Union Station Bus Terminal and Pearson Airport Terminal 1.GO "
        + "buses will not stop at Bloor, Mount Dennis or Weston stations.Please check your schedules before "
        + "travelling.Learn more about these and upcoming service adjustments on UP Express.";

    private MetrolinxFetchedRecord upNotice(
        String code, String posted, String category, String subcategory, String title, String body
    ) throws Exception {
        return serviceAlert(objectMapper.writeValueAsString(java.util.Map.of(
            "Code", code, "Status", "INIT", "PostedDateTime", posted, "SubjectEnglish", title, "BodyEnglish", body,
            "Category", category, "SubCategory", subcategory, "Lines", List.of(java.util.Map.of("Code", "UP")),
            "Stops", List.of(), "Trips", List.of())));
    }

    private MetrolinxFetchedRecord upPeriod(String id, String title, String body, long start, long end) throws Exception {
        return upAlert(id, objectMapper.writeValueAsString(java.util.Map.of("id", id, "is_deleted", false,
            "alert", java.util.Map.of(
                "active_period", List.of(java.util.Map.of("start", start, "end", end)),
                "effect", "MODIFIED_SERVICE",
                "header_text", java.util.Map.of("translation", List.of(java.util.Map.of("text", title, "language", "en"))),
                "description_text", java.util.Map.of("translation", List.of(java.util.Map.of("text", body, "language", "en"))),
                "informed_entity", List.of(java.util.Map.of("route_id", "UP", "agency_id", "UPExpress"))))));
    }

    @Test
    void foldsADifferentlyTitledBroadcastThatRestatesADatedClosure() throws Exception {
        String weekendTitle = "Nov. 14-15: Service adjustments";
        String broadcastTitle = "Tonight, there are some late-evening service adjustments.";
        var weekend = upNotice("M0000530822", "2026-11-13 20:01:01", "Service Disruption", "Information",
            weekendTitle, UP_WEEKEND_BODY);
        var weekendGtfs = upPeriod("530822", weekendTitle, UP_WEEKEND_BODY, 1794600000L, 1794793916L);
        var broadcast = upNotice("M0000532111", "2026-11-13 03:01:59", "Disruptions", "Broadcast Message",
            broadcastTitle, UP_BROADCAST_BODY);
        // The GTFS copy's window starts when the broadcast was posted, Friday 3:01 AM, while UP still ran.
        var broadcastGtfs = upPeriod("532111", broadcastTitle, UP_BROADCAST_BODY, 1794556860L, 1794793916L);
        var saturday = OffsetDateTime.parse("2026-11-14T00:00:00-05:00");
        var monday = OffsetDateTime.parse("2026-11-16T00:00:00-05:00");
        var sundayNight = new MetrolinxAlertNormalizer(Clock.fixed(Instant.parse("2026-11-15T06:50:00Z"), ZoneOffset.UTC));

        // Alone, "This weekend" dates the broadcast to Saturday and Sunday of the week it was posted.
        assertThat(sundayNight.classify(feed(broadcast, broadcastGtfs))).singleElement().satisfies(event -> {
            assertThat(event.serviceEffect()).isEqualTo("no-service");
            assertThat(event.activePeriodBasis()).isEqualTo("text-date-range");
            assertThat(event.activePeriodStart()).isEqualTo(saturday);
            assertThat(event.activePeriodEnd()).isEqualTo(monday);
        });

        var result = sundayNight.consolidate(feed(weekend, weekendGtfs, broadcast, broadcastGtfs));
        assertThat(result.events()).singleElement().satisfies(event -> {
            assertThat(event.canonicalEventId()).isEqualTo("up-530822");
            assertThat(event.title()).isEqualTo(weekendTitle);
            assertThat(event.sources()).extracting(RegionalAlertClassification.SourceReference::sourceId)
                .contains("M0000530822", "530822", "M0000532111", "532111");
        });
        assertThat(result.merges()).containsExactly(new MetrolinxNoticeConsolidator.Merge("up-530822", "up-532111",
            MetrolinxNoticeConsolidator.MergeReason.RESTATED));
        assertThat(result.nearDuplicates()).isEmpty();
        assertThat(sundayNight.normalize(feed(weekend, weekendGtfs, broadcast, broadcastGtfs)))
            .filteredOn(alert -> "planned-closure".equals(alert.impactKind()))
            .extracting(RegionalNormalizedAlert::id).containsExactly("regional-up-530822-up");

        // A broadcast about another weekend stays separate.
        var otherFacts = upNotice("M0000532112", "2026-11-13 03:01:59", "Disruptions", "Broadcast Message",
            broadcastTitle, UP_BROADCAST_BODY.replace("This weekend", "On Saturday, Nov. 21 and Sunday, Nov. 22"));
        assertThat(sundayNight.classify(feed(weekend, otherFacts))).hasSize(2);
    }

    // Metrolinx's Nov. 14 Kitchener train delay, as published (English text only): one late train,
    // listing the stops it still had to serve.
    private static final String KITCHENER_DELAY_TITLE = "Final - Train moving - Union Station 22:34 - Kitchener GO 00:31";
    private static final String KITCHENER_DELAY_BODY = "The Union Station 22:34 - Kitchener GO 00:31 train is on the "
        + "move and is delayed 47 minutes at Georgetown GO due to freight train traffic. Subscribe to On the GO alerts "
        + "and receive customized, real-time alerts for schedule changes, construction updates and more. Sign up for "
        + "On The GO alerts here.";

    private MetrolinxFeed kitchenerDelay(String title, String body, String posted, String... stops) throws Exception {
        var rest = serviceAlert(objectMapper.writeValueAsString(java.util.Map.of(
            "Code", "M0000533340", "Status", "UPD", "PostedDateTime", posted, "SubjectEnglish", title,
            "BodyEnglish", body, "Category", "Service Disruption", "SubCategory", "Train Delay",
            "Lines", List.of(java.util.Map.of("Code", "GT")),
            "Stops", java.util.Arrays.stream(stops).map(stop -> java.util.Map.of("Code", stop)).toList(),
            "Trips", List.of(java.util.Map.of("TripNumber", "3837")))));
        // Metrolinx leaves the delay with a rolling end, here a day after the train arrived.
        var gtfs = new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_GTFS_ALERTS, "533340",
            objectMapper.writeValueAsString(java.util.Map.of("id", "533340", "is_deleted", false,
                "alert", java.util.Map.of(
                    "active_period", List.of(java.util.Map.of("start", 1794633720L, "end", 1794794037L)),
                    "effect", "SIGNIFICANT_DELAYS",
                    "header_text", java.util.Map.of("translation", List.of(java.util.Map.of("text", title, "language", "en"))),
                    "description_text", java.util.Map.of("translation", List.of(java.util.Map.of("text", body, "language", "en"))),
                    "informed_entity", List.of(java.util.Map.of("route_id", "09261126-GT", "agency_id", "GO"))))));
        return feed(rest, gtfs);
    }

    @Test
    void drawsOneLateTrainAsTheStretchItStillCoversAndEndsItWithTheTrip() throws Exception {
        var feed = kitchenerDelay(KITCHENER_DELAY_TITLE, KITCHENER_DELAY_BODY, "2026-11-14 00:27:14", "AC", "GL", "KI");
        var whileLate = new MetrolinxAlertNormalizer(Clock.fixed(Instant.parse("2026-11-14T05:40:00Z"), ZoneOffset.UTC));
        // Arrival 00:31 plus the stated 47 minutes plus the 90-minute grace.
        var tripEnd = OffsetDateTime.parse("2026-11-14T02:48:00-05:00");

        assertThat(whileLate.classify(feed)).singleElement().satisfies(event -> {
            assertThat(event.serviceEffect()).isEqualTo("delay");
            // The listed stops and where the train is held bound one stretch, not three station delays.
            assertThat(event.scope()).isEqualTo("segment-span");
            assertThat(event.spanStationIds()).containsExactly("georgetown", "kitchener");
            assertThat(event.fieldSources()).containsKeys(MetrolinxAlertNormalizer.TRIP_SPAN_FIELD, "tripEnd");
            assertThat(event.activePeriodEnd()).isEqualTo(tripEnd);
            assertThat(event.impacts()).allSatisfy(impact -> assertThat(impact.endExclusive()).isEqualTo(tripEnd));
        });
        assertThat(whileLate.normalize(feed)).singleElement().satisfies(alert -> {
            assertThat(alert.impactKind()).isEqualTo("delay");
            assertThat(alert.affectedSegmentIds()).containsExactlyElementsOf(
                RegionalNetworkCatalog.segmentIds("regional-ki", List.of("georgetown", "kitchener")));
            assertThat(alert.listsStationClosures()).isFalse();
            var span = RegionalStationSpan.describe(alert);
            assertThat(span.displayLocation()).isEqualTo("Georgetown → Kitchener");
            assertThat(span.displayDirection()).isEqualTo("Towards Kitchener");
        });

        // A day later the train has long arrived; the rolling source end no longer keeps it up.
        var nextNight = new MetrolinxAlertNormalizer(Clock.fixed(Instant.parse("2026-11-15T06:48:00Z"), ZoneOffset.UTC));
        assertThat(nextNight.normalize(feed)).isEmpty();
        assertThat(nextNight.classify(feed)).singleElement()
            .satisfies(event -> assertThat(event.timing()).isEqualTo("ended"));
    }

    @Test
    void aOneTripDelayKeepsASingleStopAndEndsWithTheNextRunOfThatTrip() throws Exception {
        // Posted the afternoon before, about the next morning's trip: that run bounds the window.
        var feed = kitchenerDelay("Train delay - Stratford GO 06:16 - Union Station 08:47",
            "The Stratford GO 06:16 - Union Station 08:47 train is estimated to be delayed 30 minutes from Stratford GO "
                + "due to an operational issue.", "2026-11-13 15:00:00", "SF");
        var afternoon = new MetrolinxAlertNormalizer(Clock.fixed(Instant.parse("2026-11-13T20:30:00Z"), ZoneOffset.UTC));

        assertThat(afternoon.classify(feed)).singleElement().satisfies(event -> {
            assertThat(event.scope()).isEqualTo("listed-stations");
            assertThat(event.stationIds()).containsExactly("stratford");
            // Posted Nov. 13 at 3 PM, after that day's run had arrived, so the Nov. 14 run is meant.
            assertThat(event.activePeriodEnd()).isEqualTo(OffsetDateTime.parse("2026-11-14T10:47:00-05:00"));
        });
    }

    @Test
    void aOneTripDelayWithoutStopsRunsFromWhereItIsHeldToItsDestinationNotTheWholeLine() throws Exception {
        // "Train delay - Stratford GO 6:16 AM - Union Station 8:47 AM" was drawn over the entire line:
        // its terminals bounded the span as if every train were late.
        var feed = kitchenerDelay("Train delay - Stratford GO 06:16 - Union Station 08:47",
            "The Stratford GO 06:16 - Union Station 08:47 train is estimated to be delayed 30 minutes from Guelph "
                + "Central GO due to an operational issue.", "2026-11-14 06:40:00");
        var morning = new MetrolinxAlertNormalizer(Clock.fixed(Instant.parse("2026-11-14T11:45:00Z"), ZoneOffset.UTC));

        assertThat(morning.classify(feed)).singleElement().satisfies(event -> {
            assertThat(event.scope()).isEqualTo("segment-span");
            assertThat(event.spanStationIds()).containsExactly("union", "guelph-central");
        });
        assertThat(morning.normalize(feed)).singleElement().satisfies(alert -> {
            var span = RegionalStationSpan.describe(alert);
            assertThat(span.displayLocation()).isEqualTo("Guelph Central → Union");
            assertThat(span.displayDirection()).isEqualTo("Towards Union Station");
            assertThat(RegionalStationSpan.coversWholeLine(alert)).isFalse();
        });

        // A holding train is placed where it holds.
        var holding = kitchenerDelay("Train holding - Union Station 22:34 - Kitchener GO 00:31",
            "The Union Station 22:34 - Kitchener GO 00:31 train will hold at Acton GO until further notice due to a "
                + "person being struck by train. Customers may board a GO bus shuttle.", "2026-11-14 00:27:14");
        assertThat(new MetrolinxAlertNormalizer(Clock.fixed(Instant.parse("2026-11-14T05:40:00Z"), ZoneOffset.UTC))
            .classify(holding)).singleElement()
            .satisfies(event -> assertThat(event.spanStationIds()).containsExactly("acton", "kitchener"));

        // Nowhere named: a delay with unknown location, never drawn on the whole line.
        var unplaced = kitchenerDelay("Train delay - Stratford GO 06:16 - Union Station 08:47",
            "The Stratford GO 06:16 - Union Station 08:47 train is delayed due to an operational issue.",
            "2026-11-14 06:40:00");
        assertThat(morning.classify(unplaced)).singleElement()
            .satisfies(event -> assertThat(event.scope()).isEqualTo("unknown"));
        assertThat(morning.normalize(unplaced)).singleElement().satisfies(alert -> {
            assertThat(alert.impactKind()).isEqualTo("delay");
            assertThat(alert.locationUnknown()).isTrue();
            assertThat(alert.stationIds()).isEmpty();
            assertThat(alert.affectedSegmentIds()).isEmpty();
            assertThat(RegionalStationSpan.describe(alert).displayLocation())
                .isEqualTo(RegionalStationSpan.EXACT_LOCATION_NOT_GIVEN);
        });
    }

    @Test
    void aClosureNamingNoPlaceIsASuspensionWithoutAPlaceNotNothing() throws Exception {
        // A stated closure with no place is as certain as a stated delay: it sets the line's status and
        // reads "Exact location not given", with nothing drawn and never the whole corridor.
        var unplaced = kitchenerDelay("Service disruption",
            "Kitchener line trains are not running due to a police investigation.", "2026-11-14 06:40:00");
        var morning = new MetrolinxAlertNormalizer(Clock.fixed(Instant.parse("2026-11-14T11:45:00Z"), ZoneOffset.UTC));

        assertThat(morning.classify(unplaced)).singleElement().satisfies(event -> {
            assertThat(event.serviceEffect()).isEqualTo("no-service");
            assertThat(event.scope()).isEqualTo("unknown");
        });
        assertThat(morning.normalize(unplaced)).singleElement().satisfies(alert -> {
            assertThat(alert.impactKind()).isEqualTo("suspension");
            assertThat(alert.locationUnknown()).isTrue();
            assertThat(alert.stationIds()).isEmpty();
            assertThat(alert.affectedSegmentIds()).isEmpty();
            assertThat(RegionalStationSpan.describe(alert).displayLocation())
                .isEqualTo(RegionalStationSpan.EXACT_LOCATION_NOT_GIVEN);
        });
    }

    @Test
    void clockTimesInHoursAreNotADelay() throws Exception {
        // "23:45 hrs" is a clock time; read as 45 hours it would keep the delay up for two days.
        var feed = kitchenerDelay("Train holding - Union Station 22:34 - Kitchener GO 00:31",
            "The Union Station 22:34 - Kitchener GO 00:31 train will hold at Acton GO until further notice. GO buses "
                + "depart Union Station between 23:45 hrs until 02:30 hrs.", "2026-11-14 00:27:14", "GL", "KI");

        assertThat(new MetrolinxAlertNormalizer(Clock.fixed(Instant.parse("2026-11-14T05:40:00Z"), ZoneOffset.UTC))
            .classify(feed)).singleElement()
            .satisfies(event -> assertThat(event.activePeriodEnd()).isEqualTo(OffsetDateTime.parse("2026-11-14T02:01:00-05:00")));
    }

    @Test
    void aTimeWindowInATitleIsNotATrip() throws Exception {
        var feed = kitchenerDelay("Kitchener line delays 21:00 - 23:30",
            "Trains are delayed up to 20 minutes between Bramalea GO and Georgetown GO.", "2026-11-14 00:27:14");

        assertThat(new MetrolinxAlertNormalizer(Clock.fixed(Instant.parse("2026-11-14T05:40:00Z"), ZoneOffset.UTC))
            .classify(feed)).singleElement().satisfies(event -> {
                assertThat(event.fieldSources()).doesNotContainKey("tripEnd");
                assertThat(event.activePeriodEnd()).isEqualTo(OffsetDateTime.parse("2026-11-16T01:53:57Z"));
            });
    }

    private MetrolinxFetchedRecord bannerPeriod(String id) {
        return new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_GTFS_ALERTS, id, """
            {"id":"%s","alert":{"active_period":[{"start":1786183200}],
             "informed_entity":[{"route_id":"09261126-LW","agency_id":"GO"}]}}
            """.formatted(id));
    }

    private static final String LAKESHORE_TITLE = "Aug. 8-9: Lakeshore West service adjustments";
    private static final String LAKESHORE_BODY = "On Saturday, Aug. 8 and Sunday, Aug. 9, GO trains will run between "
        + "Niagara Falls and Aldershot GO. There will be no GO train service between Aldershot GO and Union Station. "
        + "GO buses will run between West Harbour GO and Union Station Bus Terminal";

    private MetrolinxFetchedRecord publishedNotice(
        String sourceSystem, String code, String subcategory, String line, String posted, String title, String body,
        String... stops
    ) throws Exception {
        String json = objectMapper.writeValueAsString(java.util.Map.of(
            "Code", code,
            "Status", "INIT",
            "PostedDateTime", posted,
            "SubjectEnglish", title,
            "BodyEnglish", body,
            "Category", GO_INFORMATION_ALERTS_CATEGORY.getOrDefault(sourceSystem, "Service Disruption"),
            "SubCategory", subcategory,
            "Lines", line == null ? List.of() : List.of(java.util.Map.of("Code", line)),
            "Stops", java.util.Arrays.stream(stops).map(stop -> java.util.Map.of("Code", stop)).toList()
        ));
        return new MetrolinxFetchedRecord(sourceSystem, code, json);
    }

    private static final java.util.Map<String, String> GO_INFORMATION_ALERTS_CATEGORY =
        java.util.Map.of(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "General Information");

    private MetrolinxFetchedRecord goNotice(
        String sourceSystem, String code, String title, String body, String subcategory, String... stops
    ) throws Exception {
        String json = objectMapper.writeValueAsString(java.util.Map.of(
            "Code", code,
            "Status", "INIT",
            "PostedDateTime", "2026-07-28 09:00:00",
            "SubjectEnglish", title,
            "BodyEnglish", body,
            "Category", "General Information",
            "SubCategory", subcategory,
            "Lines", List.of(java.util.Map.of("Code", "LW")),
            "Stops", java.util.Arrays.stream(stops).map(stop -> java.util.Map.of("Code", stop)).toList()
        ));
        return new MetrolinxFetchedRecord(sourceSystem, code, json);
    }

    private static final String STOUFFVILLE_TITLE = "Aug. 8-9: Service adjustments";

    private MetrolinxFetchedRecord weekendAdvisory(String sourceSystem, String code, String title, String... stops)
        throws Exception {
        return lineAdvisory(sourceSystem, code, "ST", title, stops);
    }

    private MetrolinxFetchedRecord lineAdvisory(
        String sourceSystem, String code, String line, String title, String... stops
    ) throws Exception {
        String json = objectMapper.writeValueAsString(java.util.Map.of(
            "Code", code,
            "Status", "INIT",
            "PostedDateTime", "2026-07-28 09:00:00",
            "SubjectEnglish", title,
            "BodyEnglish", "On Saturday, Aug. 8 and Sunday, Aug. 9, planned construction is taking place on the "
                + "Stouffville line. There will be no GO train service on the Stouffville line. GO buses will "
                + "replace trains. There will be no GO Transit service at Milliken, Agincourt, and Kennedy GO.",
            "Category", "Service Disruption",
            "SubCategory", "Information",
            "Lines", List.of(java.util.Map.of("Code", line)),
            "Stops", java.util.Arrays.stream(stops).map(stop -> java.util.Map.of("Code", stop)).toList()
        ));
        return new MetrolinxFetchedRecord(sourceSystem, code, json);
    }

    private MetrolinxFetchedRecord incidentNotice(String code, String title, String body) throws Exception {
        return serviceAlert(objectMapper.writeValueAsString(java.util.Map.of(
            "Code", code,
            "Status", "UPD",
            "PostedDateTime", "2026-07-28 13:50:00",
            "SubjectEnglish", title,
            "BodyEnglish", body,
            "Category", "Service Disruption",
            "SubCategory", "Delay",
            "Lines", List.of(java.util.Map.of("Code", "LW")),
            "Stops", List.of()
        )));
    }

    private MetrolinxFeed feed(MetrolinxFetchedRecord... records) {
        return new MetrolinxFeed(
            OffsetDateTime.parse("2026-07-28T18:12:32Z"),
            List.of(records),
            java.util.Map.of()
        );
    }

    private MetrolinxFetchedRecord serviceAlert(String json) throws Exception {
        return new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_SERVICE_ALERTS,
            objectMapper.readTree(json).path("Code").asText(),
            json
        );
    }

    private MetrolinxFetchedRecord upAlert(String id, String json) {
        return new MetrolinxFetchedRecord(MetrolinxSourceSystem.UP_GTFS_ALERTS, id, json);
    }
}
