package com.calebhabesh.linewatch.regional;

import tools.jackson.databind.json.JsonMapper;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.any;

import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeResponses.SurfaceServiceNoticesResponse;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class RegionalSurfaceServiceNoticeServiceTest {
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-07-30T14:00:00Z"), ZoneOffset.UTC);

    @Mock private RegionalSurfaceServiceNoticeReadRepository repository;
    @Mock private RegionalIngestionFreshness freshness;
    @Mock private MetrolinxProperties properties;

    @Test
    void completeCollectionDoesNotTruncateRouteFiltersAtOneHundredNotices() {
        when(freshness.isFresh()).thenReturn(true);
        when(properties.getMaxDashboardAge()).thenReturn(java.time.Duration.ofMinutes(10));
        when(repository.findActiveRecords(any())).thenReturn(java.util.stream.IntStream.range(0, 120)
            .mapToObj(index -> record(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "notice-" + index,
                "{\"Code\":\"notice-" + index + "\",\"SubjectEnglish\":\"Station information " + index + "\",\"Lines\":[{\"Code\":\"BR\"}]}"))
            .toList());
        assertThat(service().getSurfaceNotices(null, null, null).notices()).hasSize(120);
        assertThat(service().getSurfaceNotices(null, null, 10).notices()).hasSize(10);
    }

    @Test
    void exposesFreshInformationAndMarketingCollectionsAsSearchableNotices() {
        when(freshness.isFresh()).thenReturn(true);
        when(properties.getMaxDashboardAge()).thenReturn(java.time.Duration.ofMinutes(10));
        when(repository.findActiveRecords(any())).thenReturn(List.of(
            record(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000508515", """
                {"Code":"M0000508515","PostedDateTime":"2026-07-28 09:00:00",
                 "SubjectEnglish":"Platform construction underway",
                 "BodyEnglish":"Use the temporary platform from 06:30 to 15:30.",
                 "Category":"General Information","SubCategory":"Station General Information",
                 "Lines":[{"Code":"MI"}],"Stops":[{"Name":"Cooksville GO","Code":"CO"}]}
                """),
            record(MetrolinxSourceSystem.GO_MARKETING_ALERTS, "M0000520000", """
                {"Code":"M0000520000","PostedDateTime":"2026-07-29 10:00:00",
                 "SubjectEnglish":"Weekend service information","BodyEnglish":"Plan ahead for weekend travel.",
                 "Category":"Marketing","Lines":[{"Code":"LW"}],"Stops":[]}
                """),
            record(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000520001", """
                {"Code":"M0000520001","PostedDateTime":"2026-07-29 11:00:00",
                 "SubjectEnglish":"Old Cummer station notice","BodyEnglish":"Use the south entrance.",
                 "Category":"General Information","Lines":[{"Code":"GT"},{"Code":"RH"}],
                 "Stops":[{"Name":"OL","Code":"OL"}]}
                """),
            record(MetrolinxSourceSystem.GO_GTFS_ALERTS, "GO-BUS-31", """
                {"id":"GO-BUS-31","alert":{"cause":"CONSTRUCTION","effect":"DETOUR",
                 "header_text":{"translation":[{"text":"Route 31 buses are detouring","language":"en"}]},
                 "description_text":{"translation":[{"text":"Use temporary stops.","language":"en"}]},
                 "informed_entity":[{"route_id":"06260926-31"}]}}
                """),
            record(MetrolinxSourceSystem.GO_GTFS_ALERTS, "GO-RAIL-KI", """
                {"id":"GO-RAIL-KI","alert":{"effect":"SIGNIFICANT_DELAYS",
                 "header_text":{"translation":[{"text":"Kitchener train delay","language":"en"}]},
                 "informed_entity":[{"route_id":"06260926-KI"}]}}
                """)));

        RegionalSurfaceServiceNoticeService service = service();
        SurfaceServiceNoticesResponse response = service.getSurfaceNotices(null, null, null);

        assertThat(response.fresh()).isTrue();
        assertThat(response.source()).isEqualTo("Metrolinx GO service notices");
        assertThat(response.notices()).hasSize(4);
        assertThat(response.notices()).anySatisfy(notice -> {
            assertThat(notice.id()).isEqualTo("regional-notice-M0000508515");
            assertThat(notice.routeIds()).containsExactly("MI");
            assertThat(notice.title()).isEqualTo("Platform construction underway");
            assertThat(notice.description()).isEqualTo(
                "Use the temporary platform from 6:30 AM to 3:30 PM."
            );
            assertThat(notice.location()).isEqualTo("Cooksville GO");
            assertThat(notice.category()).isEqualTo("service-change");
        });
        assertThat(response.notices()).anySatisfy(notice -> {
            assertThat(notice.id()).isEqualTo("regional-notice-M0000520001");
            assertThat(notice.routeIds()).containsExactly("KI", "RH");
            assertThat(notice.location()).isEqualTo("Old Cummer GO");
            assertThat(notice.stops()).singleElement().satisfies(stop -> {
                assertThat(stop.stopId()).isEqualTo("OL");
                assertThat(stop.stopName()).isEqualTo("Old Cummer GO");
            });
        });
        assertThat(response.notices()).anySatisfy(notice -> {
            assertThat(notice.id()).isEqualTo("regional-notice-GO-BUS-31");
            assertThat(notice.routeType()).isEqualTo("GO Bus");
            assertThat(notice.routeIds()).containsExactly("31");
            assertThat(notice.title()).isEqualTo("Route 31 buses are detouring");
            assertThat(notice.category()).isEqualTo("detour");
        });
        assertThat(response.notices()).extracting(notice -> notice.id())
            .doesNotContain("regional-notice-GO-RAIL-KI");
    }

    @Test
    void appliesCategoryAndTextFiltersWithoutPublishingStaleRows() {
        when(freshness.isFresh()).thenReturn(true);
        when(properties.getMaxDashboardAge()).thenReturn(java.time.Duration.ofMinutes(10));
        when(repository.findActiveRecords(any())).thenReturn(List.of(
            record(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M1", """
                {"Code":"M1","SubjectEnglish":"Barrie pathway notice","BodyEnglish":"Use the east entrance.",
                 "Category":"General Information","Lines":[{"Code":"BR"}],"Stops":[]}
                """),
            record(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M2", """
                {"Code":"M2","SubjectEnglish":"Kitchener detour","BodyEnglish":"Buses are detouring.",
                 "Category":"General Information","Lines":[{"Code":"GT"}],"Stops":[]}
                """)));

        SurfaceServiceNoticesResponse filtered = service().getSurfaceNotices("detour", "kitchener", 10);
        assertThat(filtered.notices()).extracting(notice -> notice.id()).containsExactly("regional-notice-M2");

        when(freshness.isFresh()).thenReturn(false);
        SurfaceServiceNoticesResponse stale = service().getSurfaceNotices(null, null, null);
        assertThat(stale.fresh()).isFalse();
        assertThat(stale.notices()).isEmpty();
    }

    @Test
    void linksAnUntaggedStationNoticeToItsSingleCatalogCorridor() {
        when(freshness.isFresh()).thenReturn(true);
        when(properties.getMaxDashboardAge()).thenReturn(java.time.Duration.ofMinutes(10));
        when(repository.findActiveRecords(any())).thenReturn(List.of(
            record(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "KITCHENER-WORK", """
                {"Code":"KITCHENER-WORK","SubjectEnglish":"Kitchener Line Service Adjustments Sept. 19-20",
                 "BodyEnglish":"No GO train service at Kitchener GO due to planned construction.",
                 "Category":"General Information","SubCategory":"E-Ticket",
                 "Lines":[],"Stops":[{"Name":"Kitchener GO","Code":"KI"}]}
                """)));

        assertThat(service().getSurfaceNotices(null, null, null).notices())
            .singleElement().satisfies(notice -> assertThat(notice.routeIds()).containsExactly("KI"));
    }

    @Test
    void usesAnExplicitCorridorNameToDisambiguateASharedStation() {
        when(freshness.isFresh()).thenReturn(true);
        when(properties.getMaxDashboardAge()).thenReturn(java.time.Duration.ofMinutes(10));
        when(repository.findActiveRecords(any())).thenReturn(List.of(
            record(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "BLOOR-WORK", """
                {"Code":"BLOOR-WORK","SubjectEnglish":"Kitchener Line Service Adjustments Sept. 19-20",
                 "BodyEnglish":"No GO Transit service at Bloor GO due to planned construction.",
                 "Category":"General Information","SubCategory":"E-Ticket",
                 "Lines":[],"Stops":[{"Name":"Bloor GO","Code":"BL"}]}
                """)));

        assertThat(service().getSurfaceNotices(null, null, null).notices())
            .singleElement().satisfies(notice -> assertThat(notice.routeIds()).containsExactly("KI"));
    }

    @Test
    void canonicalConstructionClosureDoesNotAlsoAppearAsAnOrdinaryServiceChange() throws Exception {
        String payload = """
            {"Code":"BLOOR-CLOSURE", "PostedDateTime":"2026-07-28 09:00:00",
             "SubjectEnglish":"Kitchener Line Service Adjustments Oct. 3-4",
             "BodyEnglish":"No GO Transit service at this station due to planned construction.",
             "SubCategory":"E-Ticket", "Lines":[], "Stops":[{"Code":"BL"}]}
            """;
        var source = new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_INFORMATION_ALERTS,
            "BLOOR-CLOSURE", payload);
        var feed = new MetrolinxFeed(OffsetDateTime.now(CLOCK), List.of(source), java.util.Map.of());
        var normalizer = new MetrolinxAlertNormalizer(CLOCK);
        var classifications = normalizer.classify(feed);
        assertThat(normalizer.normalize(feed, classifications)).singleElement()
            .satisfies(alert -> assertThat(alert.impactKind()).isEqualTo("planned-closure"));
        var mapper = JsonMapper.builder().findAndAddModules().build();
        when(freshness.isFresh()).thenReturn(true);
        when(properties.getMaxDashboardAge()).thenReturn(java.time.Duration.ofMinutes(10));
        when(repository.findActiveRecords(any())).thenReturn(List.of(
            new RegionalSurfaceServiceNoticeReadRepository.SourceRecord(source.sourceSystem(),
                source.sourceId(), payload, OffsetDateTime.now(CLOCK),
                mapper.writeValueAsString(classifications.getFirst()))));
        assertThat(service().getSurfaceNotices(null, null, null).notices()).isEmpty();
    }

    private RegionalSurfaceServiceNoticeService service() {
        return service(CLOCK);
    }

    private RegionalSurfaceServiceNoticeService service(Clock clock) {
        return new RegionalSurfaceServiceNoticeService(repository, freshness,
            JsonMapper.builder().findAndAddModules().build(), clock, properties);
    }

    @Test
    void exposesRailTimetableAnnouncementsWithoutInventingStationCoverage() {
        when(freshness.isFresh()).thenReturn(true);
        when(properties.getMaxDashboardAge()).thenReturn(java.time.Duration.ofMinutes(10));
        when(repository.findActiveRecords(any())).thenReturn(List.of(
            record(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000524298", """
                {"Code":"M0000524298","SubjectEnglish":"Service changes start Sept. 8",
                 "BodyEnglish":"Weekday service will be adjusted. Trains from Allandale Waterfront GO to Union Station and Union Station to Aurora GO will not run.",
                 "SubCategory":"Train Delay","Lines":[{"Code":"BR"}],"Stops":[]}
                """),
            record(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000524291", """
                {"Code":"M0000524291","SubjectEnglish":"Service changes start Sept. 8",
                 "BodyEnglish":"Weekday service will be adjusted. Trains from Mount Joy to Union Station will not run. New trains to Old Elm GO.",
                 "SubCategory":"Train Delay","Lines":[{"Code":"ST"}],"Stops":[]}
                """),
            record(MetrolinxSourceSystem.GO_GTFS_ALERTS, "524298", """
                {"id":"524298","alert":{"effect":"SIGNIFICANT_DELAYS",
                 "header_text":{"translation":[{"language":"en","text":"Service changes start Sept. 8"}]},
                 "description_text":{"translation":[{"language":"en","text":"Weekday service will be adjusted."}]},
                 "informed_entity":[{"route_id":"09261126-BR"}]}}
                """),
            record(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "delay", """
                {"SubjectEnglish":"Track issue","BodyEnglish":"Trains delayed between Aurora and Union.",
                 "SubCategory":"Train Delay","Lines":[{"Code":"BR"}]}
                """)
        ));
        var service = new RegionalSurfaceServiceNoticeService(repository, freshness,
            JsonMapper.builder().findAndAddModules().build(), CLOCK, properties);
        var response = service.getSurfaceNotices(null, null, null);
        assertThat(response.notices()).hasSize(2).allSatisfy(notice -> {
            assertThat(notice.category()).isEqualTo("service-change");
            assertThat(notice.location()).isEmpty();
            assertThat(notice.stopIds()).isEmpty();
            assertThat(notice.routeIds()).hasSize(1);
        });
    }

    @Test
    void showsARetimedScheduleFiledAsATrainDelayAsOneTimetableNotice() {
        String title = "Nov. 30 – Dec. 13: Service Adjustment";
        String body = "Trains will arrive and depart up to two minutes earlier or later than regularly scheduled. "
            + "Please check your schedules before travelling.";
        when(freshness.isFresh()).thenReturn(true);
        when(properties.getMaxDashboardAge()).thenReturn(java.time.Duration.ofMinutes(10));
        when(repository.findActiveRecords(any())).thenReturn(List.of(
            record(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000534406", """
                {"Code":"M0000534406","SubjectEnglish":"%s","BodyEnglish":"%s",
                 "SubCategory":"Train Delay","Lines":[{"Code":"LE"}],"Stops":[]}
                """.formatted(title, body)),
            record(MetrolinxSourceSystem.GO_GTFS_ALERTS, "534406", """
                {"id":"534406","alert":{"effect":"SIGNIFICANT_DELAYS",
                 "header_text":{"translation":[{"language":"en","text":"%s"}]},
                 "description_text":{"translation":[{"language":"en","text":"%s"}]},
                 "informed_entity":[{"route_id":"11260127-LE"}]}}
                """.formatted(title, body))
        ));

        var notices = service().getSurfaceNotices(null, null, null).notices();

        assertThat(notices).singleElement().satisfies(notice -> {
            assertThat(notice.category()).isEqualTo("service-change");
            assertThat(notice.routeIds()).containsExactly("LE");
            assertThat(notice.title()).isEqualTo(title);
        });
    }

    @Test
    void gtfsOnlyTimetableNoticeRemainsVisibleAndSearchableByCorridor() {
        when(freshness.isFresh()).thenReturn(true);
        when(properties.getMaxDashboardAge()).thenReturn(java.time.Duration.ofMinutes(10));
        when(repository.findActiveRecords(any())).thenReturn(List.of(
            record(MetrolinxSourceSystem.GO_GTFS_ALERTS, "524291", """
                {"id":"524291","alert":{"effect":"SIGNIFICANT_DELAYS",
                 "header_text":{"translation":[{"language":"en","text":"Service changes start Sept. 8"}]},
                 "description_text":{"translation":[{"language":"en","text":"Weekday service will be adjusted from Mount Joy to Union Station and Old Elm."}]},
                 "informed_entity":[{"route_id":"09261126-ST"}]}}
                """)
        ));
        var service = new RegionalSurfaceServiceNoticeService(repository, freshness,
            JsonMapper.builder().findAndAddModules().build(), CLOCK, properties);
        assertThat(service.getSurfaceNotices("service-change", "ST", null).notices())
            .singleElement().satisfies(notice -> {
                assertThat(notice.routeIds()).containsExactly("ST");
                assertThat(notice.routeType()).isEqualTo("GO / UP");
                assertThat(notice.location()).isEmpty();
            });
    }

    @Test
    void busTimetableAnnouncementsRemainBusNotices() {
        when(freshness.isFresh()).thenReturn(true);
        when(properties.getMaxDashboardAge()).thenReturn(java.time.Duration.ofMinutes(10));
        when(repository.findActiveRecords(any())).thenReturn(List.of(
            record(MetrolinxSourceSystem.GO_GTFS_ALERTS, "bus-schedule", """
                {"alert":{"header_text":{"translation":[{"language":"en","text":"Service changes start Sept. 5"}]},
                 "description_text":{"translation":[{"language":"en","text":"Weekday bus schedules change."}]},
                 "informed_entity":[{"route_id":"202609-31"}]}}
                """)
        ));
        var service = new RegionalSurfaceServiceNoticeService(repository, freshness,
            JsonMapper.builder().findAndAddModules().build(), CLOCK, properties);
        assertThat(service.getSurfaceNotices(null, null, null).notices()).singleElement().satisfies(notice -> {
            assertThat(notice.routeType()).isEqualTo("GO Bus");
            assertThat(notice.routeIds()).containsExactly("31");
        });
    }

    @Test
    void holidayScheduleIsVisibleFromEitherFeedAndDeduplicatedAcrossFeeds() {
        var rest = record(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000525000", """
            {"Code":"M0000525000",
             "SubjectEnglish":"We are running on a Saturday schedule on September 7 for Labour Day",
             "BodyEnglish":"There will be no GO train service on Richmond Hill or Milton lines.GO bus service will also be running on a Saturday schedule.",
             "Lines":[{"Code":"LE"}],"Stops":[]}
            """);
        var gtfs = record(MetrolinxSourceSystem.GO_GTFS_ALERTS, "525000", """
            {"id":"525000","alert":{"effect":"NO_SERVICE",
             "header_text":{"translation":[{"language":"en","text":"We are running on a Saturday schedule on September 7 for Labour Day"}]},
             "description_text":{"translation":[{"language":"en","text":"There will be no GO train service on Richmond Hill or Milton lines."}]},
             "informed_entity":[{"route_id":"202609-LE"}]}}
            """);
        when(freshness.isFresh()).thenReturn(true);
        when(properties.getMaxDashboardAge()).thenReturn(java.time.Duration.ofMinutes(10));
        for (var records : List.of(List.of(rest), List.of(gtfs), List.of(rest, gtfs))) {
            when(repository.findActiveRecords(any())).thenReturn(records);
            assertThat(service().getSurfaceNotices("service-change", "LE", null).notices())
                .singleElement().satisfies(notice -> {
                    assertThat(notice.id()).isEqualTo("regional-notice-525000");
                    assertThat(notice.scheduleAnnouncement()).isTrue();
                    assertThat(notice.routeIds()).containsExactly("LE");
                    assertThat(notice.description()).contains("Richmond Hill or Milton");
                    assertThat(notice.location()).isEmpty();
                    assertThat(notice.stopIds()).isEmpty();
                });
        }
    }

    @Test
    void aClosureOnTheDashboardTellsItsTimetableAndUncertainClausesSoNoneIsListed() throws Exception {
        // The planned advisory card shows the notice's whole text, the Monday timetable included.
        stubRecords(upClosure());

        var response = service().getSurfaceNotices(null, null, null);

        assertThat(response.notices()).isEmpty();
        assertThat(response.railAlertCopies()).isEmpty();
        assertThat(response.categories()).allSatisfy(summary -> assertThat(summary.count()).isZero());
    }

    @Test
    void aTimetableClauseOutlastingItsClosureIsListedOnceTheClosureHasEnded() throws Exception {
        var record = upClosure();

        assertThat(service(Clock.fixed(Instant.parse("2026-09-21T12:00:00Z"), ZoneOffset.UTC))
            .displayNotices(List.of(record), OffsetDateTime.parse("2026-09-21T12:00:00Z")))
            .extracting(notice -> notice.detail().title())
            .contains("Timetable adjustment — UP Express closure September 19–20");
    }

    private static final OffsetDateTime UP_CLOSURE_SEEN = OffsetDateTime.parse("2026-09-18T14:00:00Z");

    private RegionalSurfaceServiceNoticeReadRepository.SourceRecord upClosure() throws Exception {
        String payload = """
            {"Code":"M0000528001","PostedDateTime":"2026-09-18 09:00:00",
             "SubjectEnglish":"UP Express closure September 19–20",
             "BodyEnglish":"Starting late-evening tonight, GO buses replace UP Express trains. No train service on the UP Express line September 19–20. On Monday September 21, the timetable will be adjusted.",
             "Lines":[{"Code":"UP"}],"Stops":[]}
            """;
        MetrolinxFetchedRecord record = new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528001", payload);
        var classification = new MetrolinxAlertNormalizer(CLOCK).classify(new MetrolinxFeed(
            UP_CLOSURE_SEEN, List.of(record), java.util.Map.of())).getFirst();
        return new RegionalSurfaceServiceNoticeReadRepository.SourceRecord(record.sourceSystem(), record.sourceId(),
            payload, UP_CLOSURE_SEEN, JsonMapper.builder().findAndAddModules().build().writeValueAsString(classification));
    }

    private void stubRecords(RegionalSurfaceServiceNoticeReadRepository.SourceRecord... records) {
        when(freshness.isFresh()).thenReturn(true);
        when(properties.getMaxDashboardAge()).thenReturn(java.time.Duration.ofMinutes(10));
        when(repository.findActiveRecords(any())).thenReturn(List.of(records));
    }

    @Test
    void linkedNoticesOfACrossPostListTheLinesItDescribesNotTheLinesItWasPostedFor() throws Exception {
        String payload = """
            {"Code":"M0000528002","PostedDateTime":"2026-09-18 09:00:00",
             "SubjectEnglish":"Lakeshore West closure September 19–20",
             "BodyEnglish":"Starting late-evening tonight, GO buses replace trains. No train service on Lakeshore West September 19–20. On Monday September 21, the timetable will be adjusted.",
             "Lines":[{"Code":"BR"},{"Code":"GT"}],"Stops":[]}
            """;
        MetrolinxFetchedRecord record = new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000528002", payload);
        var classification = new MetrolinxAlertNormalizer(CLOCK).classify(new MetrolinxFeed(
            OffsetDateTime.parse("2026-09-18T14:00:00Z"), List.of(record), java.util.Map.of())).getFirst();
        String json = JsonMapper.builder().findAndAddModules().build().writeValueAsString(classification);
        when(freshness.isFresh()).thenReturn(true);
        when(properties.getMaxDashboardAge()).thenReturn(java.time.Duration.ofMinutes(10));
        when(repository.findActiveRecords(any())).thenReturn(List.of(
            new RegionalSurfaceServiceNoticeReadRepository.SourceRecord(
                record.sourceSystem(), record.sourceId(), payload,
                OffsetDateTime.parse("2026-09-18T14:00:00Z"), json)));

        // While the closure is ahead its card tells the notice; after it, the timetable clause stays.
        assertThat(service().getSurfaceNotices(null, null, null).notices()).isEmpty();
        var notices = service(Clock.fixed(Instant.parse("2026-09-21T12:00:00Z"), ZoneOffset.UTC))
            .getSurfaceNotices(null, null, null).notices();

        assertThat(classification.lineIds()).containsExactly("regional-lw");
        assertThat(notices).isNotEmpty().allSatisfy(notice -> assertThat(notice.routeIds()).containsExactly("LW"));
    }

    @Test
    void anIncidentClosureAnnouncedBeforeItStartsIsListedAsANoticeUntilItStarts() {
        // The dashboard hides an incident closure until it starts (never a Planned Closure), so until then
        // its notice is the riders' advance warning; once the closure shows, the notice is a copy of it.
        Instant start = Instant.parse("2026-07-30T14:30:00Z");
        JsonMapper mapper = JsonMapper.builder().findAndAddModules().build();
        String payload = mapper.writeValueAsString(java.util.Map.of("id", "538001", "alert", java.util.Map.of(
            "active_period", List.of(java.util.Map.of("start", start.getEpochSecond(),
                "end", start.plusSeconds(7200).getEpochSecond())),
            "effect", "NO_SERVICE",
            "header_text", java.util.Map.of("translation", List.of(java.util.Map.of("language", "en",
                "text", "Barrie line service disruption"))),
            "description_text", java.util.Map.of("translation", List.of(java.util.Map.of("language", "en",
                "text", "No train service between Union Station and Downsview Park GO due to a police investigation."))),
            "informed_entity", List.of(java.util.Map.of("route_id", "BR")))));
        OffsetDateTime before = OffsetDateTime.parse("2026-07-30T14:00:00Z");
        var classification = new MetrolinxAlertNormalizer(Clock.fixed(before.toInstant(), ZoneOffset.UTC)).classify(
            new MetrolinxFeed(before, List.of(new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_GTFS_ALERTS, "538001",
                payload)), java.util.Map.of())).getFirst();
        var record = new RegionalSurfaceServiceNoticeReadRepository.SourceRecord(
            MetrolinxSourceSystem.GO_GTFS_ALERTS, "538001", payload, before, mapper.writeValueAsString(classification));

        assertThat(service(Clock.fixed(before.toInstant(), ZoneOffset.UTC)).displayNotices(List.of(record), before))
            .singleElement().satisfies(notice -> {
                assertThat(notice.detail().title()).isEqualTo("Barrie line service disruption");
                assertThat(notice.detail().routeIds()).containsExactly("BR");
                assertThat(notice.detail().effectUnstated()).isFalse();
                assertThat(notice.detail().startAt()).isEqualTo(OffsetDateTime.parse("2026-07-30T14:30:00Z"));
            });
        OffsetDateTime during = OffsetDateTime.parse("2026-07-30T14:45:00Z");
        assertThat(service(Clock.fixed(during.toInstant(), ZoneOffset.UTC)).displayNotices(List.of(record), during))
            .isEmpty();
    }

    @Test
    void aPlannedClosureIsNotRepeatedAsServiceNoticesUnderAnyOfItsNumbers() {
        // Metrolinx published the Dec. 5-6, 2026 closure under four numbers, and again as 533641 for
        // the GO buses that replace the trains. The panel listed a "Timetable adjustment — Dec. 5-6"
        // card for its Dec. 4 clause beside the planned advisory, and the GO Bus post as well.
        String body = "There will be no GO train service between Aldershot GO and Union Station due to planned construction."
            + "%sGO trains will run between Niagara Falls and Aldershot GO."
            + "There will also be some late-evening service adjustments on Friday, Dec. 4.";
        OffsetDateTime seen = OffsetDateTime.parse("2026-12-03T20:00:00Z");
        var records = new java.util.ArrayList<>(java.util.stream.Stream.of("M0000534262", "M0000533642", "M0000533640", "M0000534261")
            .map(id -> classified(id, "2026-12-01 09:00:00", "Dec. 5-6: Service adjustments",
                body.formatted(id.endsWith("2") ? " " : ""), "LW", seen))
            .toList());
        records.add(gtfsNotice("533641", "Dec. 5-6: Service adjustments",
            body.formatted("") + " Sign up for On the GO alerts.", seen, "12", "15", "18"));

        var list = service().noticeList(records, seen);

        assertThat(list.listed()).isEmpty();
        assertThat(list.railAlertCopies()).singleElement().satisfies(copy -> {
            assertThat(copy.detail().routeType()).isEqualTo("GO Bus");
            assertThat(copy.detail().routeIds()).containsExactly("12", "15", "18");
            assertThat(list.railAlertIds()).containsEntry(copy.detail().id(), "regional-go-533640-lw");
        });
    }

    @Test
    void theServiceNoticesListLeavesRailAlertCopiesToBusPanels() {
        OffsetDateTime seen = OffsetDateTime.parse("2026-12-03T20:00:00Z");
        String body = "On Saturday, Dec. 12 and Sunday, Dec. 13, planned construction is taking place on the Kitchener line. "
            + "GO trains will run between Georgetown GO and Union Station. There will be select GO buses running "
            + "between Stratford or Kitchener GO to Georgetown GO.";
        stubRecords(classified("M0000534521", "2026-12-01 09:00:00", "Dec. 12-13: Service adjustments", body, "KI", seen),
            gtfsNotice("534523", "Dec. 12-13: Service adjustments", body, seen, "30", "31"));

        var response = service().getSurfaceNotices(null, null, null);

        assertThat(response.notices()).isEmpty();
        assertThat(response.categories()).allSatisfy(summary -> assertThat(summary.count()).isZero());
        assertThat(response.railAlertCopies()).singleElement().satisfies(copy -> {
            assertThat(copy.railAlertId()).isEqualTo("regional-go-534521-ki");
            assertThat(copy.notice().id()).isEqualTo("regional-notice-534523");
        });
        // Search and category filters apply to the copies as they do to the list.
        assertThat(service().getSurfaceNotices(null, "georgetown", null).railAlertCopies()).hasSize(1);
        assertThat(service().getSurfaceNotices("detour", null, null).railAlertCopies()).isEmpty();
    }

    @Test
    void aNoticeWithAClosuresTextStaysListedOnlyForLinesTheClosureIsNotOn() {
        OffsetDateTime seen = OffsetDateTime.parse("2026-12-03T20:00:00Z");
        String title = "Dec. 5-6: Service adjustments";
        String body = "There will be no GO train service between Aldershot GO and Union Station due to planned construction.";
        String copy = """
            {"Code":"%s","SubjectEnglish":"%s","BodyEnglish":"%s","Lines":[{"Code":"%s"}],"Stops":[]}
            """;

        var notices = displayed(List.of(
            classified("M0000533640", "2026-12-01 09:00:00", title, body, "LW", seen),
            record(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000533650", copy.formatted("M0000533650", title, body, "LW")),
            record(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000533651", copy.formatted("M0000533651", title, body, "MI"))
        ), seen);

        assertThat(notices).extracting(notice -> notice.detail().id()).containsExactly("regional-notice-M0000533651");
    }

    @Test
    void copiesOfANoticeNoAlertTellsAreListedOnceUnderTheLowestNumber() {
        OffsetDateTime seen = OffsetDateTime.parse("2026-12-03T20:00:00Z");
        String body = "On Dec. 31, we've added one southbound train departing Allandale Waterfront.%s"
            + "You will not be charged a fare between 19:00 on Dec. 31 and 08:00 on Jan. 1.";
        var records = java.util.stream.Stream.of("M0000535230", "M0000535222")
            .map(id -> classified(id, "2026-12-02 09:00:00", "Ride into the new year with FREE service",
                body.formatted(id.endsWith("0") ? " " : ""), "BR", seen))
            .toList();

        assertThat(displayed(records, seen)).singleElement().satisfies(notice -> {
            assertThat(notice.sourceId()).isEqualTo("M0000535222");
            assertThat(notice.detail().title()).startsWith("Advisory — Ride into the new year");
            assertThat(notice.absorbedIds()).anyMatch(id -> id.startsWith("regional-notice-535230-"));
        });
    }

    @Test
    void oneNoticeNamingSeveralDatesIsListedOnceAcrossThoseDates() {
        OffsetDateTime seen = OffsetDateTime.parse("2026-12-03T20:00:00Z");
        var record = classified("M0000535222", "2026-12-02 09:00:00",
            "Ride into the new year with FREE service and special train service",
            "On Dec. 31, we've added one southbound train departing Allandale Waterfront. "
                + "Metrolinx has partnered with Cineplex to provide free train and bus rides from 19:00 on Dec. 31, 2026, "
                + "until 08:00 on Jan. 1, 2027. Please tap on and off as you normally would. "
                + "You will not be charged a fare between 19:00 on Dec. 31 and 08:00 on Jan. 1.", "BR", seen);

        assertThat(displayed(List.of(record), seen)).singleElement().satisfies(notice -> {
            assertThat(notice.detail().title()).startsWith("Advisory — Ride into the new year");
            assertThat(notice.detail().description()).containsOnlyOnce("Scope and effect uncertain");
            assertThat(notice.detail().startAt()).isEqualTo("2026-12-31T05:00:00Z");
            assertThat(notice.detail().endAt()).isEqualTo("2027-01-02T05:00:00Z");
            assertThat(notice.absorbedIds()).isNotEmpty();
        });
    }

    @Test
    void aClauseNoticeIsUpdatedWhenPostedAndLeavesOnceItsDatesPass() {
        // Metrolinx still served this April notice in December; its clause card was stamped with each
        // read, so it led the line's notices with "Active Apr 27 to Apr 28".
        String body = "The elevator connecting the tunnel to the north platform will be out of service from "
            + "April 27 at 9:00 until April 28 at 11:00 for repairs and will not be accessible to customers "
            + "requiring a step-free path. Customers must travel through Port Credit GO or Union Station.";
        OffsetDateTime april = OffsetDateTime.parse("2026-04-25T16:00:00Z");
        OffsetDateTime december = OffsetDateTime.parse("2026-12-03T23:43:00Z");

        assertThat(displayed(List.of(classified("M0000508874", "2026-04-24 15:51:27",
            "Elevator back in service", body, "LW", april)), april)).singleElement().satisfies(notice -> {
            assertThat(notice.detail().title()).isEqualTo("Advisory — Elevator back in service");
            assertThat(notice.detail().updatedAt()).isEqualTo("2026-04-24T15:51:27-04:00");
            assertThat(notice.detail().cause()).isEqualTo("Where or when unclear");
        });
        assertThat(displayed(List.of(classified("M0000508874", "2026-04-24 15:51:27",
            "Elevator back in service", body, "LW", december)), december)).isEmpty();
    }

    /**
     * Named trips changing put nothing on the dashboard and have no unclear clause, so the notice itself is
     * listed: on Dec. 14, 2026 "Dec. 18-19: Service adjustments" and a train running express were shown nowhere.
     */
    @Test
    void aTrainNoticeNothingElseShowsIsListedWhole() {
        OffsetDateTime seen = OffsetDateTime.parse("2026-12-14T15:18:00Z");
        String adjustments = "On Friday, Dec. 18 and Saturday, Dec. 19, trains will be adjusted on Lakeshore West due to "
            + "planned construction. If you are travelling on Friday, Dec. 18: The 12:47 AM train departing Union Station "
            + "to West Harbour GO will not run. GO bus route 18H will depart Union Station Bus Terminal, running direct to "
            + "Port Credit GO then making all stops to Oakville GO. If you are travelling on Saturday, Dec. 19: The 12:47 AM "
            + "train departing Union Station to West Harbour GO will depart 11 minutes earlier at 12:36 AM.";
        String express = "The Kitchener GO 5:15 AM - Union Station 7:05 AM train will run express from Bramalea GO to "
            + "Union Station due to an operational issue. Customers can take the next train scheduled to depart Bramalea "
            + "GO at 6:56 AM.";
        OffsetDateTime morning = OffsetDateTime.parse("2026-12-14T11:20:00Z");

        assertThat(displayed(List.of(classified("M0000535520", "2026-12-11 10:00:00",
            "Dec. 18-19: Service adjustments", adjustments, "LW", seen)), seen)).singleElement().satisfies(notice -> {
            assertThat(notice.detail().id()).isEqualTo("regional-notice-M0000535520");
            assertThat(notice.detail().title()).isEqualTo("Dec. 18-19: Service adjustments");
            assertThat(notice.detail().routeIds()).containsExactly("LW");
            assertThat(notice.detail().description()).contains("will not run");
        });
        assertThat(displayed(List.of(classified("M0000536444", "2026-12-14 06:46:00",
            "Train trip modified - Kitchener GO 5:15 AM - Union Station 7:05 AM", express, "KI", morning)), morning))
            .extracting(notice -> notice.detail().routeIds()).containsExactly(List.of("KI"));
    }

    @Test
    void anElevatorClosureIsListedUnderAccessibilityOutagesOnly() {
        OffsetDateTime seen = OffsetDateTime.parse("2026-12-03T20:00:00Z");
        String closure = """
            {"Code":"M0000526074","PostedDateTime":"2026-12-02 13:56:16","SubjectEnglish":"Elevator closures",
             "BodyEnglish":"The elevators are out of service, for major repairs and upgrades.",
             "Category":"General Information","SubCategory":"Station General Information",
             "Lines":[{"Code":"LE"}],"Stops":[{"Code":"%s"}]}
            """;
        assertThat(displayed(List.of(record(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000526074",
            closure.formatted("DA"))), seen)).isEmpty();
        assertThat(displayed(List.of(classified(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000526075",
            "2026-12-02 13:56:16", "Elevator closures", "The elevators are out of service.", "LE", seen)), seen))
            .as("a closure naming no GO station is no outage, so it stays a notice").hasSize(1);
        assertThat(displayed(List.of(record(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000526074",
            closure.formatted("00736"))), seen)).as("nor is one at a bus terminal").hasSize(1);
    }

    @Test
    void aNoticeListedInFullIsNotRepeatedByItsOwnClauses() {
        OffsetDateTime seen = OffsetDateTime.parse("2026-12-03T20:00:00Z");
        var listed = classified(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000533882", "2026-11-19 19:32:00",
            "Washroom modernization project begins Nov. 23",
            "The washrooms close for upgrades. Temporary washrooms are available until Dec. 15.", "LW", seen);

        assertThat(displayed(List.of(listed), seen)).extracting(notice -> notice.detail().id())
            .containsExactly("regional-notice-M0000533882");
    }

    @Test
    void copiesForSeveralLinesListEveryLineButOtherStationsAndBusNoticesStayApart() {
        String retiming = """
            {"Code":"%s","PostedDateTime":"2026-07-28 %s","SubjectEnglish":"Nov. 30 – Dec. 13: Service Adjustment",
             "BodyEnglish":"Trains will arrive and depart up to two minutes earlier or later than regularly scheduled.",
             "Lines":[%s],"Stops":[]}
            """;
        String parking = """
            {"Code":"%s","SubjectEnglish":"Parking system under repair",
             "BodyEnglish":"The system that counts the available parking spaces is being repaired.",
             "Lines":[{"Code":"%s"}],"Stops":[{"Name":"%s","Code":"%s"}]}
            """;
        String washroom = """
            {"Code":"%s","SubjectEnglish":"Washroom modernization project begins Nov. 23",
             "BodyEnglish":"Temporary washrooms are available.","Lines":[{"Code":"%s"}],"Stops":[]}
            """;
        var notices = displayed(List.of(
            record(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000534408",
                retiming.formatted("M0000534408", "09:30:00", "{\"Code\":\"ST\"}")),
            record(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000534406",
                retiming.formatted("M0000534406", "09:00:00", "{\"Code\":\"LE\"}")),
            record(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000534407",
                retiming.formatted("M0000534407", "09:10:00", "{\"Code\":\"88\"},{\"Code\":\"90\"}")),
            record(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000534349",
                parking.formatted("M0000534349", "BR", "Aurora GO", "AU")),
            record(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000534346",
                parking.formatted("M0000534346", "LE", "Ajax GO", "AJ")),
            record(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000533882", washroom.formatted("M0000533882", "LW")),
            record(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000533880", washroom.formatted("M0000533880", "16"))
        ), OffsetDateTime.now(CLOCK));

        assertThat(notices).extracting(notice -> notice.detail().id()).containsExactlyInAnyOrder(
            "regional-notice-534406", "regional-notice-M0000534349", "regional-notice-M0000534346",
            "regional-notice-M0000533882", "regional-notice-M0000533880");
        assertThat(notices).filteredOn(notice -> notice.detail().id().equals("regional-notice-534406"))
            .singleElement().satisfies(notice -> {
                assertThat(notice.detail().routeIds()).containsExactly("LE", "88", "90", "ST");
                assertThat(notice.detail().updatedAt()).isEqualTo("2026-07-28T13:30:00Z");
                assertThat(notice.absorbedIds()).containsExactly("regional-notice-534407", "regional-notice-534408");
            });
    }

    @Test
    void effectUnstatedNoticesLeadServiceNoticesWithCleanText() {
        OffsetDateTime seen = OffsetDateTime.parse("2026-12-07T15:00:00Z");
        String unstatedPayload = """
            {"Code":"M0000535812","PostedDateTime":"2026-12-07 09:51:35",
             "SubjectEnglish":"Update 2 - Milton – Unplanned track work",
             "BodyEnglish":"The unplanned track work between Cooksville GO and Dixie GO stations is ongoing. Our rail partners continue to work on getting the issue resolved. We will update you once we have more information.",
             "Category":"Service Disruption","SubCategory":"Train Delay",
             "Lines":[{"Code":"MI"}],"Stops":[]}
            """;
        var unstatedClassification = new MetrolinxAlertNormalizer(Clock.fixed(seen.toInstant(), ZoneOffset.UTC))
            .classify(new MetrolinxFeed(seen, List.of(new MetrolinxFetchedRecord(
                MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000535812", unstatedPayload)), java.util.Map.of()))
            .getFirst();
        assertThat(RegionalAlertExtractionPolicy.unconfirmed(unstatedClassification)).isTrue();
        var unstatedRecord = new RegionalSurfaceServiceNoticeReadRepository.SourceRecord(
            MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000535812", unstatedPayload, seen,
            JsonMapper.builder().findAndAddModules().build().writeValueAsString(unstatedClassification));
        var newerInfoRecord = record(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000535999", """
            {"Code":"M0000535999","PostedDateTime":"2026-12-07 10:30:00",
             "SubjectEnglish":"Washroom modernization project","BodyEnglish":"Temporary washrooms are open.",
             "Category":"General Information","Lines":[{"Code":"MI"}],"Stops":[]}
            """);
        stubRecords(newerInfoRecord, unstatedRecord);

        var notices = service(Clock.fixed(seen.toInstant(), ZoneOffset.UTC)).getSurfaceNotices(null, null, null).notices();

        assertThat(notices).hasSize(2);
        assertThat(notices.getFirst()).satisfies(notice -> {
            assertThat(notice.effectUnstated()).isTrue();
            assertThat(notice.title()).isEqualTo("Update 2 - Milton – Unplanned track work");
            assertThat(notice.description()).startsWith("The unplanned track work between Cooksville GO and Dixie GO")
                .doesNotContain("Effect on train service not confirmed");
            assertThat(notice.routeIds()).containsExactly("MI");
        });
        assertThat(notices.get(1).effectUnstated()).isFalse();
    }

    private List<RegionalSurfaceServiceNoticeService.DisplayNotice> displayed(
        List<RegionalSurfaceServiceNoticeReadRepository.SourceRecord> records, OffsetDateTime now
    ) {
        return service().displayNotices(records, now);
    }

    private RegionalSurfaceServiceNoticeReadRepository.SourceRecord classified(
        String id, String posted, String title, String body, String line, OffsetDateTime seen
    ) {
        return classified(MetrolinxSourceSystem.GO_SERVICE_ALERTS, id, posted, title, body, line, seen);
    }

    private RegionalSurfaceServiceNoticeReadRepository.SourceRecord classified(
        String source, String id, String posted, String title, String body, String line, OffsetDateTime seen
    ) {
        JsonMapper mapper = JsonMapper.builder().findAndAddModules().build();
        String payload = mapper.writeValueAsString(java.util.Map.of(
            "Code", id, "PostedDateTime", posted, "SubjectEnglish", title, "BodyEnglish", body,
            "Lines", List.of(java.util.Map.of("Code", line)), "Stops", List.of()));
        var classification = new MetrolinxAlertNormalizer(Clock.fixed(seen.toInstant(), ZoneOffset.UTC)).classify(
            new MetrolinxFeed(seen, List.of(new MetrolinxFetchedRecord(source, id, payload)), java.util.Map.of())).getFirst();
        return new RegionalSurfaceServiceNoticeReadRepository.SourceRecord(
            source, id, payload, seen, mapper.writeValueAsString(classification));
    }

    /** A GO GTFS-RT notice for GO bus routes, unclassified as such posts are. */
    private RegionalSurfaceServiceNoticeReadRepository.SourceRecord gtfsNotice(
        String id, String title, String body, OffsetDateTime seen, String... routes
    ) {
        JsonMapper mapper = JsonMapper.builder().findAndAddModules().build();
        String payload = mapper.writeValueAsString(java.util.Map.of("id", id, "alert", java.util.Map.of(
            "effect", "MODIFIED_SERVICE",
            "header_text", java.util.Map.of("translation", List.of(java.util.Map.of("language", "en", "text", title))),
            "description_text", java.util.Map.of("translation", List.of(java.util.Map.of("language", "en", "text", body))),
            "informed_entity", java.util.Arrays.stream(routes)
                .map(route -> java.util.Map.of("route_id", "11260127-" + route)).toList())));
        return new RegionalSurfaceServiceNoticeReadRepository.SourceRecord(
            MetrolinxSourceSystem.GO_GTFS_ALERTS, id, payload, seen);
    }

    private RegionalSurfaceServiceNoticeReadRepository.SourceRecord record(String source, String id, String payload) {
        return new RegionalSurfaceServiceNoticeReadRepository.SourceRecord(
            source, id, payload, OffsetDateTime.parse("2026-07-30T13:55:00Z")
        );
    }
}
