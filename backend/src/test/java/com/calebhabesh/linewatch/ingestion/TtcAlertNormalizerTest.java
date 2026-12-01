package com.calebhabesh.linewatch.ingestion;

import tools.jackson.databind.json.JsonMapper;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.surface.GtfsRtServiceAlertTextParser;
import com.calebhabesh.linewatch.station.StationRepository;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.web.client.RestClient;

class TtcAlertNormalizerTest {
    private final StationRepository stationRepository = mock(StationRepository.class);
    private final GtfsRtRapidTransitStationResolver gtfsRtStationResolver =
        mock(GtfsRtRapidTransitStationResolver.class);
    private TtcAlertFeed feed;
    private TtcAlertNormalizer normalizer;

    @Test
    void websiteSingleTrackOperationNormalizesAsLimitedServiceDespitePossibleDelayWording() {
        String html = """
            <html><body>
              <h1><span class="field-routename">Line 1</span><span class="field-satitle">Vaughan Metropolitan Centre to Finch West stations – Planned single-track operation, nightly starting at 11 p.m. from Monday, September 28 to Thursday, October 1, 2026</span></h1>
              <div class="sa-effective-date"><span class="field-starteffectivedate">September 28, 2026</span><span>October 1, 2026</span></div>
              <div class="component content"><div class="u-type--body">
                <p>Subway service will operate on a single track nightly starting at 11 p.m. due to maintenance.</p>
                <p>Customers may experience delays of up to 15 minutes.</p>
                <p>Regular service will resume every morning at approximately 6 a.m.</p>
              </div></div>
            </body></html>
            """;
        TtcFetchedRecord parsed = new TtcSubwayClosureParser().parse("synthetic-single-track",
            URI.create("https://www.ttc.ca/service-advisories/subway-service/example"), html);
        NormalizedRouteAlert result = normalizer.normalizeRoute(parsed).projection().orElseThrow();
        assertThat(result.impactKind()).isEqualTo(AlertImpactKind.LIMITED_SERVICE);
        assertThat(result.type()).isEqualTo("planned-closure");
        assertThat(result.periods()).hasSize(4);
        assertThat(result.periods().getFirst().startsAt()).isEqualTo(OffsetDateTime.parse("2026-09-28T23:00:00-04:00"));
        assertThat(result.periods().getLast().endsAt()).isEqualTo(OffsetDateTime.parse("2026-10-02T06:00:00-04:00"));
        assertThat(TtcServiceState.isRestoration(result)).isFalse();
    }

    @BeforeEach
    void setUp() throws Exception {
        when(stationRepository.existsById(anyString())).thenReturn(true);
        StationAliasResolver resolver = new StationAliasResolver(stationRepository);
        normalizer = new TtcAlertNormalizer(
            resolver,
            new AlertDirectionParser(),
            gtfsRtStationResolver
        );
        String body = new String(
            getClass().getResourceAsStream("/fixtures/ttc-synthetic-alerts.json").readAllBytes(),
            StandardCharsets.UTF_8
        );
        feed = new TtcAlertClient(
            RestClient.create(),
            JsonMapper.builder().findAndAddModules().build(),
            new AlertIngestionProperties(),
            new GtfsRtServiceAlertTextParser()
        ).parse(body);
    }

    @Test
    void currentLimitedServiceWithAnEndingEarlyFollowupRemainsCurrent() {
        TtcAlertRecord record = copyServiceState(fetchedRecord("1", "Subway", null).record(),
            "ENDING EARLY - Limited service", "There is limited subway service. It will end early at 1 AM.", null, null);
        NormalizedRouteAlert normalized = normalizer.normalizeRoute(fetched(record)).projection().orElseThrow();
        assertThat(normalized.type()).isEqualTo("active-alert");
        assertThat(normalized.impactKind()).isEqualTo(AlertImpactKind.LIMITED_SERVICE);
        assertThat(TtcServiceState.isRestoration(normalized)).isFalse();
    }

    @Test
    void genericTrackWorkCauseAndSchedulingWithoutEffectEvidenceDoNotImplySuspension() {
        TtcAlertRecord record = copyServiceState(feed.routes().getFirst().record(),
            "Scheduled track work", "Track work is scheduled for tonight.", "UNKNOWN_EFFECT", null);
        assertThat(normalizer.normalizeRoute(fetched(record)).shouldPersist()).isFalse();
    }

    @Test
    void endedEarlyLimitedChildRetainsCompletionEvidenceWithoutClaimingService() {
        TtcAlertRecord record = copyServiceState(fetchedRecord("1", "Subway", null).record(),
            "ENDED EARLY - Limited service", "There was limited subway service.", null, null);
        NormalizedRouteAlert normalized = normalizer.normalizeRoute(fetched(record)).projection().orElseThrow();
        assertThat(normalized.impactKind()).isEqualTo(AlertImpactKind.LIMITED_SERVICE);
        assertThat(TtcServiceState.isRestoration(normalized)).isTrue();
    }

    @Test
    void limitedServiceOverridesGenericClosureCauseAndChangesClassificationFingerprint() {
        TtcAlertRecord original = feed.routes().getFirst().record();
        String description = "There will be limited nightly service starting 11 p.m. between Vaughan and Finch West stations due to planned track work.";
        TtcAlertRecord limited = copyServiceState(original, "Limited nightly service", description, null, null);
        NormalizedRouteAlert normalized = normalizer.normalizeRoute(fetched(limited)).projection().orElseThrow();
        assertThat(normalized.impactKind()).isEqualTo(AlertImpactKind.LIMITED_SERVICE);
        assertThat(normalized.type()).isEqualTo("planned-closure");
        assertThat(normalized.severity()).isEqualTo("planned");
        assertThat(normalized.causeDescription()).isEqualTo(original.causeDescription());
        assertThat(normalized.sourceId()).isEqualTo(original.id());
        assertThat(normalized.periods()).hasSameSizeAs(original.childAlerts());
        NormalizedRouteAlert legacy = normalizer.normalizeRoute(fetched(original)).projection().orElseThrow();
        assertThat(normalized.fingerprint()).isNotEqualTo(legacy.fingerprint());
        assertThat(TtcAlertStore.shouldAppendActiveSnapshot(legacy.fingerprint(), true, normalized.fingerprint())).isTrue();
        assertThat(TtcAlertStore.shouldAppendActiveSnapshot(normalized.fingerprint(), true, normalized.fingerprint())).isFalse();
    }

    @Test
    void standaloneCurrentLimitedServiceIsADelayWithoutInventedRszMetadata() {
        TtcAlertRecord record = copyServiceState(fetchedRecord("1", "Subway", null).record(),
            "Limited service", "There is limited subway service between Eglinton and Davisville.", null, null);
        NormalizedRouteAlert normalized = normalizer.normalizeRoute(fetched(record)).projection().orElseThrow();
        assertThat(normalized.type()).isEqualTo("active-alert");
        assertThat(normalized.severity()).isEqualTo("delay");
        assertThat(normalized.impactKind()).isEqualTo(AlertImpactKind.LIMITED_SERVICE);
        assertThat(normalized.reducedSpeed()).isNull();
        assertThat(normalized.shuttleType()).isNull();
    }

    @ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource(delimiter = '|', value = {
        "There is no limited subway service.|",
        "There is no longer limited subway service.|",
        "Limited subway service is no longer in effect.|",
        "There will not be limited subway service.|",
        "Limited subway service has ended.|",
        "Limited subway service may operate.|",
        "There may be limited subway service.|",
        "There could possibly be limited subway service.|",
        "There will be limited subway service tomorrow.|",
        "There is limited subway service.|NO_SERVICE",
        "There is limited subway service.|DETOUR",
        "There is limited subway service.|NO_EFFECT"
    })
    void ambiguousFutureRestoredOrContradictoryLimitedServiceStaysUnmatched(String text, String effect) {
        TtcAlertRecord record = copyServiceState(fetchedRecord("1", "Subway", null).record(), text, text, effect, null);
        assertThat(normalizer.normalizeRoute(fetched(record)).shouldPersist()).isFalse();
    }

    @Test
    void normalizesRecurringPlannedClosureWithChildPeriod() {
        TtcAlertRecord record = feed.routes().getFirst().record();
        record = copyRszMetadata(record, record.effectDesc(), "600 metres", null, null, null, null);
        NormalizationResult<NormalizedRouteAlert> result =
            normalizer.normalizeRoute(fetched(record));

        assertThat(result.status()).isEqualTo(NormalizationStatus.MATCHED);
        assertThat(result.projection()).get()
            .extracting(
                NormalizedRouteAlert::id,
                NormalizedRouteAlert::lineId,
                NormalizedRouteAlert::type,
                NormalizedRouteAlert::severity,
                NormalizedRouteAlert::impactKind
            )
            .containsExactly(
                "ttc-route-synthetic-planned-line-1",
                "line-1",
                "planned-closure",
                "planned",
                AlertImpactKind.PLANNED_CLOSURE
            );
        assertThat(result.projection().orElseThrow().periods())
            .containsExactly(new NormalizedAlertPeriod(
                "synthetic-planned-line-1-period",
                OffsetDateTime.parse("2026-06-02T03:59:00Z"),
                OffsetDateTime.parse("2026-06-02T07:30:00Z"),
                0
            ));
    }

    @Test
    void classifiesTtcWebsiteSubwayClosureSourceAsAPlannedClosure() {
        TtcFetchedRecord fetched = new TtcSubwayClosureParser().parse(
            "website-closure",
            URI.create("https://www.ttc.ca/service-advisories/subway-service/example"),
            """
                <html><body>
                  <h1>
                    <span class="field-routename">Line 2 (Bloor-Danforth)</span>
                    <span class="field-satitle">St George to Broadview stations – Nightly early closures starting at 11:59 p.m.</span>
                  </h1>
                  <div class="sa-effective-date">
                    <span class="field-starteffectivedate">August 31, 2026</span>
                    <span class="field-endeffectivedate">August 31, 2026</span>
                  </div>
                  <div class="component content"><div class="u-type--body">
                    <p>Subway service on Line 2 between St George and Broadview stations will end early at 11:59 p.m. for planned track work.</p>
                    <p>Regular subway service will resume each morning at approximately 6 a.m.</p>
                  </div></div>
                </body></html>
                """
        );

        NormalizedRouteAlert alert = normalizer.normalizeRoute(fetched)
            .projection()
            .orElseThrow();

        assertThat(alert.type()).isEqualTo("planned-closure");
        assertThat(alert.severity()).isEqualTo("planned");
        assertThat(alert.impactKind()).isEqualTo(AlertImpactKind.PLANNED_CLOSURE);
        assertThat(alert.sourceAlertType())
            .isEqualTo(TtcSubwayClosureParser.SOURCE_ALERT_TYPE);
    }

    @Test
    void appliesTheScheduledServiceOpeningToEveryNormalizedLateOpeningTimestamp() {
        TtcScheduledServiceOpeningRepository openingRepository =
            mock(TtcScheduledServiceOpeningRepository.class);
        when(openingRepository.firstDepartureSeconds(
            "line-2",
            LocalDate.parse("2026-08-23"),
            List.of("st-george", "chester")
        )).thenReturn(java.util.Optional.of(8 * 3600 + 7 * 60));
        TtcAlertNormalizer scheduleAwareNormalizer = new TtcAlertNormalizer(
            new StationAliasResolver(stationRepository),
            new AlertDirectionParser(),
            gtfsRtStationResolver,
            new TtcLateOpeningWindowResolver(openingRepository)
        );
        TtcFetchedRecord fetched = new TtcSubwayClosureParser().parse(
            "late-opening",
            URI.create("https://www.ttc.ca/service-advisories/subway-service/late-opening"),
            """
                <html><body>
                  <h1>
                    <span class="field-routename">Line 2 (Bloor-Danforth)</span>
                    <span class="field-satitle">St George to Chester stations – Late opening at 11 a.m. – Sunday, August 23, 2026</span>
                  </h1>
                  <div class="sa-effective-date">
                    <span class="field-starteffectivedate">August 23, 2026</span>
                    <span class="field-endeffectivedate">August 23, 2026</span>
                  </div>
                  <div class="component content"><div class="u-type--body">
                    Subway service on Line 2 between St George and Chester stations will start at 11 a.m. due to planned work.
                    Shuttle buses will be operating.
                  </div></div>
                </body></html>
                """
        );

        NormalizedRouteAlert alert = scheduleAwareNormalizer.normalizeRoute(fetched)
            .projection()
            .orElseThrow();

        assertThat(alert.activePeriodStart())
            .isEqualTo(OffsetDateTime.parse("2026-08-23T08:07:00-04:00"));
        assertThat(alert.activePeriodEnd())
            .isEqualTo(OffsetDateTime.parse("2026-08-23T11:00:00-04:00"));
        assertThat(alert.periods()).singleElement().satisfies(period -> {
            assertThat(period.startsAt()).isEqualTo(alert.activePeriodStart());
            assertThat(period.endsAt()).isEqualTo(alert.activePeriodEnd());
        });
    }

    @Test
    void classifiesUnexpectedTtcWebsiteDelayByItsContent() {
        TtcFetchedRecord fetched = new TtcSubwayClosureParser().parse(
            "website-delay",
            URI.create("https://www.ttc.ca/service-advisories/subway-service/delay"),
            """
                <html><body>
                  <h1>
                    <span class="field-routename">Line 2 (Bloor-Danforth)</span>
                    <span class="field-satitle">Delays between St George and Broadview stations</span>
                  </h1>
                  <div class="component content"><div class="u-type--body">
                    <p>Trains are experiencing delays between St George and Broadview stations.</p>
                  </div></div>
                </body></html>
                """
        );

        NormalizedRouteAlert alert = normalizer.normalizeRoute(fetched)
            .projection()
            .orElseThrow();

        assertThat(alert.type()).isEqualTo("active-alert");
        assertThat(alert.severity()).isEqualTo("delay");
        assertThat(alert.impactKind()).isEqualTo(AlertImpactKind.DELAY);
    }

    @Test
    void doesNotTurnAWebsiteRestorationAdvisoryIntoAnActiveSuspension() {
        TtcFetchedRecord fetched = new TtcSubwayClosureParser().parse(
            "website-restoration",
            URI.create("https://www.ttc.ca/service-advisories/subway-service/restored"),
            """
                <html><body>
                  <h1>
                    <span class="field-routename">Line 2 (Bloor-Danforth)</span>
                    <span class="field-satitle">Service has resumed between St George and Broadview stations</span>
                  </h1>
                  <div class="component content"><div class="u-type--body">
                    <p>Subway service has resumed between St George and Broadview stations.</p>
                  </div></div>
                </body></html>
                """
        );

        NormalizationResult<NormalizedRouteAlert> result = normalizer.normalizeRoute(fetched);

        assertThat(result.shouldPersist()).isFalse();
    }

    @Test
    void endedEarlyWebsiteAdvisoryIsNotRepublishedFromItsOldScheduleAndShuttleCopy() {
        TtcFetchedRecord fetched = new TtcSubwayClosureParser().parse(
            "completed-weekend", URI.create("https://www.ttc.ca/service-advisories/subway-service/example"),
            """
                <html><body>
                  <h1>
                    <span class="field-routename">Line 1 (Yonge-University)</span>
                    <span class="field-satitle">ENDED EARLY - Finch to Sheppard-Yonge stations - Full weekend closure</span>
                  </h1>
                  <div class="sa-effective-date">
                    <span class="field-starteffectivedate">September 25, 2026</span>
                    <span class="field-endeffectivedate">September 27, 2026</span>
                  </div>
                  <div class="component content"><div class="u-type--body">
                    <p>Subway service will be replaced by shuttle buses for planned signal work until Sunday.</p>
                  </div></div>
                </body></html>
                """
        );

        assertThat(normalizer.normalizeRoute(fetched).shouldPersist()).isFalse();
    }

    // Dec 1, 2026 (alert 81224): TTC's title stops at the colon in "11:59 p.m.".
    @Test
    void keepsTtcTitleAndStoresTheHeaderCompleteWordingBesideIt() throws Exception {
        var json = JsonMapper.builder().findAndAddModules().build();
        String payload = """
            {
              "id": "81224", "alertType": "Planned", "route": "1", "routeType": "Subway",
              "title": "There will be no subway service between Bloor-Yonge and Osgoode stations, starting 11",
              "headerText": "Line 1 Yonge-University: There will be no subway service between Bloor-Yonge and Osgoode stations, starting 11:59 p.m., nightly Monday, November 30 to Thursday, December 3, due to planned track work. Shuttle buses will operate.",
              "description": "", "effect": "NO_SERVICE", "effectDesc": "Subway Closure - Early Closure",
              "stopStart": "Bloor-Yonge", "stopEnd": "Osgoode", "shuttleType": "Will Operate",
              "activePeriod": {"start": "2026-11-27T11:58:06Z", "end": "2026-12-03T23:59:00Z"}
            }
            """;
        TtcAlertRecord record = json.readValue(payload, TtcAlertRecord.class);
        TtcAlertRecord withoutHeader = json.readValue(payload.replaceFirst("\"headerText\": \"[^\"]*\",", ""),
            TtcAlertRecord.class);

        NormalizedRouteAlert normalized = normalizer.normalizeRoute(fetched(record)).projection().orElseThrow();
        NormalizedRouteAlert headerless = normalizer.normalizeRoute(fetched(withoutHeader)).projection().orElseThrow();

        assertThat(normalized.title())
            .isEqualTo("There will be no subway service between Bloor-Yonge and Osgoode stations, starting 11");
        assertThat(normalized.fullTitle()).isEqualTo("There will be no subway service between Bloor-Yonge and "
            + "Osgoode stations, starting 11:59 p.m., nightly Monday, November 30 to Thursday, December 3, "
            + "due to planned track work. Shuttle buses will operate.");
        assertThat(normalized.displayTitle()).isEqualTo(normalized.fullTitle());
        assertThat(headerless.fullTitle()).isNull();
        // Completing a title is not a source update: no new snapshot or history revision.
        assertThat(normalized.fingerprint()).isEqualTo(headerless.fingerprint());
        assertThat(normalized.withPeriods(normalized.periods()).fullTitle()).isEqualTo(normalized.fullTitle());
    }

    @Test
    void keepsLiveEndedEarlyClosureIdentityForItsLinkedParent() throws Exception {
        TtcAlertRecord record = JsonMapper.builder().findAndAddModules().build().readValue("""
            {
              "id": "completed-child", "alertType": "Planned", "route": "1", "routeType": "Subway",
              "title": "Line 1 – ENDED EARLY - Full weekend closure",
              "description": "Shuttle buses will replace subway service for planned track work until Sunday.",
              "effect": "NO_SERVICE", "effectDesc": "Subway closure",
              "stopStart": "Finch", "stopEnd": "Sheppard-Yonge",
              "activePeriod": {"start": "2026-09-25T00:00:00Z", "end": "2026-09-28T00:00:00Z"}
            }
            """, TtcAlertRecord.class);

        NormalizedRouteAlert normalized = normalizer.normalizeRoute(fetched(record)).projection().orElseThrow();

        assertThat(normalized.sourceId()).isEqualTo("completed-child");
        assertThat(normalized.impactKind()).isEqualTo(AlertImpactKind.PLANNED_CLOSURE);
        assertThat(TtcServiceState.isRestoration(normalized)).isTrue();
        assertThat(normalized.sourceUpdatedAt()).isNull();
    }

    @Test
    void marksExplicitCurrentParentPeriodAsContinuousWeekendClosure() throws Exception {
        String body = new String(
            getClass().getResourceAsStream(
                "/fixtures/ttc-synthetic-continuous-closure.json"
            ).readAllBytes(),
            StandardCharsets.UTF_8
        );
        TtcAlertRecord record = new TtcAlertClient(
            RestClient.create(),
            JsonMapper.builder().findAndAddModules().build(),
            new AlertIngestionProperties(),
            new GtfsRtServiceAlertTextParser()
        ).parse(body).routes().getFirst().record();

        NormalizedRouteAlert alert = normalizer.normalizeRoute(fetched(record))
            .projection()
            .orElseThrow();

        assertThat(alert.type()).isEqualTo("planned-closure");
        assertThat(alert.impactKind()).isEqualTo(AlertImpactKind.PLANNED_CLOSURE);
        assertThat(alert.periods()).containsExactly(new NormalizedAlertPeriod(
            "parent",
            OffsetDateTime.parse("2026-08-15T03:59:00Z"),
            OffsetDateTime.parse("2026-08-17T07:30:00Z"),
            0,
            true
        ));
    }

    @Test
    void doesNotTrustFutureOrRecurringParentPublicationEnvelopeAsContinuous() {
        TtcAlertRecord record = new TtcAlertRecord(
            "future-parent-envelope",
            "Planned",
            OffsetDateTime.parse("2026-08-14T10:00:00Z"),
            new TtcAlertActivePeriod(
                OffsetDateTime.parse("2026-08-14T10:00:00Z"),
                OffsetDateTime.parse("2026-08-17T03:30:00Z")
            ),
            List.of("Current", "Weekend"),
            "1",
            "Subway",
            "Sheppard West",
            "St Clair West",
            List.of("Sheppard West", "St Clair West"),
            "There will be no subway service between Sheppard West and St Clair West stations "
                + "starting Saturday due to planned track work.",
            "",
            "Line 1: Weekend closure",
            "NO_SERVICE",
            "Subway closure",
            "Both ways",
            "MAINTENANCE",
            "CLOSURE - Planned Track Work",
            null,
            null,
            null,
            null,
            null,
            null,
            "Will Operate",
            null,
            null,
            null,
            null,
            List.of()
        );

        NormalizedAlertPeriod period = normalizer.normalizeRoute(fetched(record))
            .projection()
            .orElseThrow()
            .periods()
            .getFirst();

        assertThat(period.sourceCurrentContinuous()).isFalse();
    }

    @Test
    void collapsesRecurringClosureExpiryEnvelopesToTheirNightlyWindow() {
        TtcAlertRecord record = new TtcAlertRecord(
            "73253",
            "Planned",
            OffsetDateTime.parse("2026-07-31T08:56:46.83Z"),
            new TtcAlertActivePeriod(
                OffsetDateTime.parse("2026-07-31T08:56:46.83Z"),
                OffsetDateTime.parse("2026-08-06T01:00:00Z")
            ),
            List.of("Current"),
            "1",
            "Subway",
            "Lawrence West",
            "St George",
            List.of(
                "Lawrence West",
                "Glencairn",
                "Cedarvale",
                "St Clair West",
                "Dupont",
                "Spadina",
                "St George"
            ),
            "There will be no subway service between Lawrence West and St George stations, "
                + "starting 1 a.m., nightly Tuesday, August 4 to Wednesday, August 5, "
                + "due to planned track work.",
            "",
            "Line 1: nightly planned closure",
            "REDUCED_SERVICE",
            "Subway Closure - Early Access",
            "Southbound From Vaughan",
            "MAINTENANCE",
            "CLOSURE - Planned Track Work",
            null,
            null,
            null,
            null,
            null,
            null,
            "Will Operate",
            null,
            null,
            null,
            null,
            List.of(
                new TtcAlertChildPeriod(
                    "73254",
                    OffsetDateTime.parse("2026-08-04T01:00:00Z"),
                    OffsetDateTime.parse("2026-08-04T01:24:44.85Z")
                ),
                new TtcAlertChildPeriod(
                    "73255",
                    OffsetDateTime.parse("2026-08-05T01:00:00Z"),
                    OffsetDateTime.parse("2026-08-06T03:30:00Z")
                ),
                new TtcAlertChildPeriod(
                    "73256",
                    OffsetDateTime.parse("2026-08-06T01:00:00Z"),
                    OffsetDateTime.parse("2026-08-07T03:30:00Z")
                )
            )
        );

        NormalizedRouteAlert alert = normalizer.normalizeRoute(fetched(record))
            .projection()
            .orElseThrow();

        assertThat(alert.direction()).isEqualTo(AlertDirection.BIDIRECTIONAL);
        assertThat(alert.periods()).containsExactly(
            new NormalizedAlertPeriod(
                "73254",
                OffsetDateTime.parse("2026-08-04T05:00:00Z"),
                OffsetDateTime.parse("2026-08-04T05:24:44.85Z"),
                0
            ),
            new NormalizedAlertPeriod(
                "73255",
                OffsetDateTime.parse("2026-08-05T05:00:00Z"),
                OffsetDateTime.parse("2026-08-05T07:30:00Z"),
                1
            ),
            new NormalizedAlertPeriod(
                "73256",
                OffsetDateTime.parse("2026-08-06T05:00:00Z"),
                OffsetDateTime.parse("2026-08-06T07:30:00Z"),
                2
            )
        );
    }

    @Test
    void normalizesPlannedTypedMedicalEmergencyNoServiceAsActiveSuspension() {
        TtcAlertRecord record = fetchedRecord("2", "Subway", "NO_SERVICE").record();
        record = new TtcAlertRecord(
            "69218",
            "Planned",
            OffsetDateTime.parse("2026-06-02T21:13:08.967Z"),
            new TtcAlertActivePeriod(
                OffsetDateTime.parse("2026-06-02T09:11:00Z"),
                null
            ),
            List.of("Current"),
            record.route(),
            record.routeType(),
            "Broadview",
            "Woodbine",
            List.of("Broadview", "Chester", "Pape", "Donlands", "Greenwood", "Coxwell", "Woodbine"),
            "No service between Broadview and Woodbine stations while we respond to a medical emergency.",
            "",
            "Line 2 Bloor-Danforth: No service between Broadview and Woodbine stations while we respond to a medical emergency.",
            "NO_SERVICE",
            "No Service",
            "Both ways",
            "MEDICAL_EMERGENCY",
            "Medical emergency",
            null,
            null,
            null,
            null,
            null,
            null,
            "Ordered",
            "Broadview",
            "Kipling",
            null,
            null,
            List.of()
        );

        NormalizedRouteAlert alert = normalizer.normalizeRoute(fetched(record))
            .projection()
            .orElseThrow();

        assertThat(alert.type()).isEqualTo("active-alert");
        assertThat(alert.severity()).isEqualTo("suspension");
        assertThat(alert.impactKind()).isEqualTo(AlertImpactKind.SUSPENSION);
    }

    @Test
    void normalizesReducedSpeedZoneAsDelayAndDropsSentinelEnd() {
        NormalizedRouteAlert alert =
            normalizer.normalizeRoute(feed.routes().get(1)).projection().orElseThrow();

        assertThat(alert.type()).isEqualTo("active-alert");
        assertThat(alert.severity()).isEqualTo("delay");
        assertThat(alert.impactKind()).isEqualTo(AlertImpactKind.REDUCED_SPEED_ZONE);
        assertThat(alert.direction()).isEqualTo(AlertDirection.SOUTHBOUND);
        assertThat(alert.activePeriodEnd()).isNull();
        assertThat(alert.periods())
            .containsExactly(new NormalizedAlertPeriod(
                "parent",
                OffsetDateTime.parse("2026-05-26T10:00:00Z"),
                null,
                0
            ));
    }

    @Test
    void ignoresSurfaceRoutesWithoutCountingThemAsUnmatched() {
        NormalizationResult<NormalizedRouteAlert> result =
            normalizer.normalizeRoute(fetchedRecord("52", "Bus", "SIGNIFICANT_DELAYS"));

        assertThat(result.status()).isEqualTo(NormalizationStatus.IGNORED);
        assertThat(result.shouldPersist()).isFalse();
        assertThat(result.countsAsUnmatched()).isFalse();
    }

    @Test
    void recognizesDelayWordingWhenTheStructuredEffectIsMissing() {
        TtcAlertRecord record = copyServiceState(
            fetchedRecord("1", "Subway", null).record(),
            "Line 1: Minor delays between Eglinton and Davisville",
            "Allow extra travel time.",
            null,
            null
        );

        NormalizedRouteAlert alert = normalizer.normalizeRoute(fetched(record))
            .projection()
            .orElseThrow();

        assertThat(alert.impactKind()).isEqualTo(AlertImpactKind.DELAY);
    }

    @Test
    void doesNotTurnClearedDelayWordingBackIntoAnActiveDelay() {
        TtcAlertRecord record = copyServiceState(
            fetchedRecord("1", "Subway", null).record(),
            "Line 1 delays have cleared",
            "Service is operating normally.",
            "NO_EFFECT",
            "Delays have cleared"
        );

        NormalizationResult<NormalizedRouteAlert> result = normalizer.normalizeRoute(fetched(record));

        assertThat(result.shouldPersist()).isFalse();
        assertThat(result.status()).isEqualTo(NormalizationStatus.UNMATCHED);
    }

    @Test
    void ignoresRoutesWithoutRapidTransitType() {
        NormalizationResult<NormalizedRouteAlert> result =
            normalizer.normalizeRoute(fetchedRecord("1", null, "SIGNIFICANT_DELAYS"));

        assertThat(result.status()).isEqualTo(NormalizationStatus.IGNORED);
    }

    @Test
    void reportsUnsupportedRapidRoutesAsUnmatched() {
        NormalizationResult<NormalizedRouteAlert> result =
            normalizer.normalizeRoute(fetchedRecord("3", "Subway", "SIGNIFICANT_DELAYS"));

        assertThat(result.status()).isEqualTo(NormalizationStatus.UNMATCHED);
        assertThat(result.shouldPersist()).isFalse();
        assertThat(result.countsAsUnmatched()).isTrue();
    }

    @Test
    void reportsBlankRapidRouteSourceIdsAsUnmatched() {
        TtcAlertRecord record = fetchedRecord("1", "Subway", "SIGNIFICANT_DELAYS").record();
        NormalizationResult<NormalizedRouteAlert> result =
            normalizer.normalizeRoute(fetched(copy(record, " ", record.stopIDList(), record.title())));

        assertThat(result.status()).isEqualTo(NormalizationStatus.UNMATCHED);
    }

    @Test
    void normalizesCurrentNoServiceAsSuspension() {
        TtcAlertRecord record = fetchedRecord("2", "Subway", "NO_SERVICE").record();
        record = copyRszMetadata(record, record.effectDesc(), null, null, null, "15 km/h", null);
        NormalizedRouteAlert alert =
            normalizer.normalizeRoute(fetched(record))
                .projection()
                .orElseThrow();

        assertThat(alert.lineId()).isEqualTo("line-2");
        assertThat(alert.type()).isEqualTo("active-alert");
        assertThat(alert.severity()).isEqualTo("suspension");
        assertThat(alert.impactKind()).isEqualTo(AlertImpactKind.SUSPENSION);
    }

    @Test
    void normalizesGtfsRtLineTwoSuspensionWithResolvedStationsAndAbsoluteTimes() {
        TtcFetchedRecord fetched = gtfsRtLineTwoAlert();
        List<String> stopIds = fetched.record().stopIDList();
        when(gtfsRtStationResolver.resolve(
            eq("line-2"),
            eq(stopIds),
            contains("no service between jane and islington")
        )).thenReturn(new GtfsRtRapidTransitStationResolver.Resolution(
            List.of("islington", "royal-york", "old-mill", "jane"),
            "islington",
            "jane",
            false
        ));

        NormalizationResult<NormalizedRouteAlert> result =
            normalizer.normalizeRoute(fetched);
        NormalizedRouteAlert alert = result.projection().orElseThrow();

        assertThat(result.status()).isEqualTo(NormalizationStatus.MATCHED);
        assertThat(alert.lineId()).isEqualTo("line-2");
        assertThat(alert.impactKind()).isEqualTo(AlertImpactKind.SUSPENSION);
        assertThat(alert.startStationId()).isEqualTo("islington");
        assertThat(alert.endStationId()).isEqualTo("jane");
        assertThat(alert.stationIds())
            .containsExactly("islington", "royal-york", "old-mill", "jane");
        assertThat(alert.activePeriodStart())
            .isEqualTo(OffsetDateTime.parse("2026-06-19T16:18:00Z"));
        assertThat(alert.sourceUpdatedAt())
            .isEqualTo(OffsetDateTime.parse("2026-06-19T04:28:52Z"));
        assertThat(alert.periods()).containsExactly(new NormalizedAlertPeriod(
            "parent",
            OffsetDateTime.parse("2026-06-19T16:18:00Z"),
            null,
            0
        ));
    }

    @Test
    void retainsUnresolvedGtfsRtSuspensionAsLineWideAlert() {
        TtcFetchedRecord fetched = gtfsRtLineTwoAlert();
        when(gtfsRtStationResolver.resolve(
            eq("line-2"),
            eq(fetched.record().stopIDList()),
            anyString()
        )).thenReturn(new GtfsRtRapidTransitStationResolver.Resolution(
            List.of(),
            null,
            null,
            true
        ));

        NormalizationResult<NormalizedRouteAlert> result =
            normalizer.normalizeRoute(fetched);

        assertThat(result.status()).isEqualTo(NormalizationStatus.MATCHED_WITH_UNRESOLVED);
        assertThat(result.shouldPersist()).isTrue();
        assertThat(result.projection()).get().satisfies(alert -> {
            assertThat(alert.lineId()).isEqualTo("line-2");
            assertThat(alert.startStationId()).isNull();
            assertThat(alert.endStationId()).isNull();
            assertThat(alert.stationIds()).isEmpty();
        });
    }

    @Test
    void classifiesGtfsRtMaintenanceClosureFromStructuredCauseAndText() {
        TtcFetchedRecord fetched = new GtfsRtServiceAlertTextParser().parse("""
            header { gtfs_realtime_version: "2.0" timestamp: 1781843332 }
            entity {
              id: "planned-70483"
              alert {
                active_period { start: 1782057600 end: 1782100800 }
                informed_entity { route_id: "2" stop_id: "13784" }
                informed_entity { route_id: "2" stop_id: "13778" }
                cause: MAINTENANCE
                effect: NO_SERVICE
                header_text {
                  translation {
                    text: "Line 2: Planned closure between Jane and Islington stations due to planned track work."
                    language: "en"
                  }
                }
              }
            }
            """).getFirst();
        when(gtfsRtStationResolver.resolve(
            eq("line-2"),
            eq(fetched.record().stopIDList()),
            contains("planned closure between jane and islington")
        )).thenReturn(new GtfsRtRapidTransitStationResolver.Resolution(
            List.of("islington", "royal-york", "old-mill", "jane"),
            "islington",
            "jane",
            false
        ));

        NormalizedRouteAlert alert = normalizer.normalizeRoute(fetched)
            .projection()
            .orElseThrow();

        assertThat(alert.type()).isEqualTo("planned-closure");
        assertThat(alert.severity()).isEqualTo("planned");
        assertThat(alert.impactKind()).isEqualTo(AlertImpactKind.PLANNED_CLOSURE);
    }

    @Test
    void normalizesSignificantDelayWithoutRszMetadataAsOrdinaryDelay() {
        NormalizedRouteAlert alert =
            normalizer.normalizeRoute(fetchedRecord("1", "Subway", "SIGNIFICANT_DELAYS"))
                .projection()
                .orElseThrow();

        assertThat(alert.impactKind()).isEqualTo(AlertImpactKind.DELAY);
    }

    @Test
    void normalizesRouteSourceTimestampsAsTorontoWallClockInstants() {
        OffsetDateTime sourceTime = OffsetDateTime.parse("2026-06-02T23:41:26.170Z");
        TtcAlertRecord base = fetchedRecord("2", "Subway", "SIGNIFICANT_DELAYS").record();
        TtcAlertRecord record = new TtcAlertRecord(
            "69235",
            "Planned",
            sourceTime,
            new TtcAlertActivePeriod(sourceTime, OffsetDateTime.parse("0001-01-01T00:00:00Z")),
            List.of("Current"),
            base.route(),
            base.routeType(),
            "Keele",
            "Keele",
            List.of("Keele"),
            "Delays westbound at Keele station while we respond to an emergency alarm.",
            "",
            "Line 2 Bloor-Danforth: Delays westbound at Keele station while we respond to an emergency alarm.",
            "SIGNIFICANT_DELAYS",
            "Delays",
            "Westbound",
            "MEDICAL_EMERGENCY",
            "Emergency alarm",
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            List.of()
        );

        NormalizedRouteAlert alert = normalizer.normalizeRoute(fetched(record))
            .projection()
            .orElseThrow();

        OffsetDateTime expectedInstant = OffsetDateTime.parse("2026-06-03T03:41:26.170Z");
        assertThat(alert.activePeriodStart()).isEqualTo(expectedInstant);
        assertThat(alert.sourceUpdatedAt()).isEqualTo(expectedInstant);
        assertThat(alert.periods()).containsExactly(new NormalizedAlertPeriod(
            "parent",
            expectedInstant,
            null,
            0
        ));
    }

    @Test
    void normalizesExplicitReducedSpeedZoneDescription() {
        TtcAlertRecord record = fetchedRecord("1", "Subway", "UNKNOWN").record();
        record = copyRszMetadata(record, "Reduced Speed Zone", null, null, null, null, null);

        NormalizedRouteAlert alert = normalizer.normalizeRoute(fetched(record))
            .projection()
            .orElseThrow();

        assertThat(alert.impactKind()).isEqualTo(AlertImpactKind.REDUCED_SPEED_ZONE);
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("rszMetadata")
    void normalizesRszSpecificMetadataWithoutReducedSpeedZoneDescription(
        String metadataName,
        String rszLength,
        String distance,
        String trackPercent,
        String reducedSpeed,
        String averageSpeed
    ) {
        TtcAlertRecord record = fetchedRecord("1", "Subway", "SIGNIFICANT_DELAYS").record();
        record = copyRszMetadata(
            record,
            "Service change",
            rszLength,
            distance,
            trackPercent,
            reducedSpeed,
            averageSpeed
        );

        NormalizedRouteAlert alert = normalizer.normalizeRoute(fetched(record))
            .projection()
            .orElseThrow();

        assertThat(alert.impactKind()).isEqualTo(AlertImpactKind.REDUCED_SPEED_ZONE);
    }

    @Test
    void reportsUnrelatedSupportedRapidTransitRecordAsUnmatched() {
        NormalizationResult<NormalizedRouteAlert> result =
            normalizer.normalizeRoute(fetchedRecord("1", "Subway", "UNKNOWN"));

        assertThat(result.status()).isEqualTo(NormalizationStatus.UNMATCHED);
    }

    @Test
    void reportsUnrelatedSupportedRapidTransitRecordWithRszMetadataAsUnmatched() {
        TtcAlertRecord record = fetchedRecord("1", "Subway", "UNKNOWN").record();
        record = copyRszMetadata(record, "Service change", "600 metres", null, null, null, null);

        NormalizationResult<NormalizedRouteAlert> result =
            normalizer.normalizeRoute(fetched(record));

        assertThat(result.status()).isEqualTo(NormalizationStatus.UNMATCHED);
    }

    @Test
    void normalizesLrtLineWithoutConfusingItWithSurfaceRouteNumber() {
        NormalizedRouteAlert alert =
            normalizer.normalizeRoute(fetchedRecord("5", "LRT", "SIGNIFICANT_DELAYS"))
                .projection()
                .orElseThrow();

        assertThat(alert.lineId()).isEqualTo("line-5");
    }

    @Test
    void preservesResolvedStopListOrderWithoutDuplicates() {
        TtcAlertRecord record = fetchedRecord("1", "Subway", "SIGNIFICANT_DELAYS").record();
        record = copy(record, record.id(), List.of("Davisville", "Eglinton", "Davisville"), record.title());

        NormalizedRouteAlert alert = normalizer.normalizeRoute(fetched(record))
            .projection()
            .orElseThrow();

        assertThat(alert.startStationId()).isEqualTo("eglinton");
        assertThat(alert.endStationId()).isEqualTo("davisville");
        assertThat(alert.stationIds()).containsExactly("davisville", "eglinton");
    }

    @Test
    void usesResolvedRouteBoundsWhenTtcOmitsStopList() {
        TtcAlertRecord record = fetchedRecord("1", "Subway", "SIGNIFICANT_DELAYS").record();
        record = copy(record, record.id(), List.of(), record.title());

        NormalizedRouteAlert alert = normalizer.normalizeRoute(fetched(record))
            .projection()
            .orElseThrow();

        assertThat(alert.stationIds()).containsExactly("eglinton", "davisville");
    }

    @Test
    void assignsStableFallbackIdWhenChildPeriodOmitsSourceId() {
        TtcAlertRecord record = feed.routes().getFirst().record();
        record = copyChildAlerts(record, List.of(new TtcAlertChildPeriod(
            null,
            OffsetDateTime.parse("2026-06-01T23:59:00Z"),
            OffsetDateTime.parse("2026-06-02T03:30:00Z")
        )));

        NormalizedRouteAlert alert = normalizer.normalizeRoute(fetched(record))
            .projection()
            .orElseThrow();

        assertThat(alert.periods()).containsExactly(new NormalizedAlertPeriod(
            "child-0",
            OffsetDateTime.parse("2026-06-02T03:59:00Z"),
            OffsetDateTime.parse("2026-06-02T07:30:00Z"),
            0
        ));
    }

    @Test
    void normalizesElevatorOutageFromHeaderPrefix() {
        NormalizedAccessibilityOutage outage =
            normalizer.normalizeAccessibility(feed.accessibility().getFirst())
                .projection()
                .orElseThrow();

        assertThat(outage.id()).isEqualTo("ttc-accessibility-synthetic-elevator-warden");
        assertThat(outage.assetType()).isEqualTo("elevator");
        assertThat(outage.stationIds()).containsExactly("warden");
        assertThat(outage.cause()).isEqualTo("Technical issue");
        assertThat(outage.activePeriodEnd()).isNull();
    }

    @Test
    void marksAccessibilityWithoutStationPrefixAsUnmatched() {
        NormalizationResult<NormalizedAccessibilityOutage> result =
            normalizer.normalizeAccessibility(fetchedAccessibility("Elevator unavailable"));

        assertThat(result.status()).isEqualTo(NormalizationStatus.UNMATCHED);
    }

    @Test
    void ignoresUnsupportedAccessibilityAssets() {
        TtcAlertRecord record = fetchedAccessibility("Warden: Ramp unavailable").record();
        record = copyRouteType(record, "Ramp");

        NormalizationResult<NormalizedAccessibilityOutage> result =
            normalizer.normalizeAccessibility(fetched(record));

        assertThat(result.status()).isEqualTo(NormalizationStatus.IGNORED);
        assertThat(result.countsAsUnmatched()).isFalse();
    }

    @Test
    void ignoresAccessibilityWithoutAssetType() {
        TtcAlertRecord record = fetchedAccessibility("Warden: Elevator unavailable").record();
        record = copyRouteType(record, null);

        NormalizationResult<NormalizedAccessibilityOutage> result =
            normalizer.normalizeAccessibility(fetched(record));

        assertThat(result.status()).isEqualTo(NormalizationStatus.IGNORED);
    }

    @Test
    void persistsResolvableRouteMetadataWhileReportingUnknownStation() {
        when(stationRepository.existsById("imaginary-station")).thenReturn(false);
        TtcFetchedRecord fetched = fetchedRecord("1", "Subway", "SIGNIFICANT_DELAYS");
        TtcAlertRecord record = fetched.record();
        fetched = fetched(new TtcAlertRecord(
            record.id(), record.alertType(), record.lastUpdated(), record.activePeriod(),
            record.activePeriodGroup(), record.route(), record.routeType(),
            "Eglinton", "Imaginary Station", List.of("Eglinton", "Imaginary Station"),
            record.title(), record.description(), record.headerText(), record.effect(),
            record.effectDesc(), record.direction(), record.cause(), record.causeDescription(),
            record.targetRemoval(), record.rszLength(), record.distance(), record.trackPercent(),
            record.reducedSpeed(), record.averageSpeed(), record.shuttleType(), record.shuttleStart(),
            record.shuttleEnd(),
            record.elevatorCode(), record.escalatorCode(), record.childAlerts()
        ));

        NormalizationResult<NormalizedRouteAlert> result = normalizer.normalizeRoute(fetched);

        assertThat(result.status()).isEqualTo(NormalizationStatus.MATCHED_WITH_UNRESOLVED);
        assertThat(result.shouldPersist()).isTrue();
        assertThat(result.countsAsUnmatched()).isTrue();
        assertThat(result.projection().orElseThrow().stationIds()).containsExactly("eglinton");
    }

    @Test
    void hashesRiderVisibleValuesAndOrderedStations() {
        TtcAlertRecord record = fetchedRecord("1", "Subway", "SIGNIFICANT_DELAYS").record();
        NormalizedRouteAlert original = normalizer.normalizeRoute(fetched(record))
            .projection()
            .orElseThrow();
        NormalizedRouteAlert changedTitle = normalizer.normalizeRoute(fetched(
            copy(record, record.id(), record.stopIDList(), "Changed rider-visible title")
        )).projection().orElseThrow();
        NormalizedRouteAlert changedStationOrder = normalizer.normalizeRoute(fetched(
            copy(record, record.id(), List.of("Davisville", "Eglinton"), record.title())
        )).projection().orElseThrow();

        assertThat(original.fingerprint()).isNotEqualTo(changedTitle.fingerprint());
        assertThat(original.fingerprint()).isNotEqualTo(changedStationOrder.fingerprint());
        assertThat(AlertFingerprint.sha256("abc"))
            .isEqualTo("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    @Test
    void hashesReducedSpeedZoneMetadata() {
        TtcAlertRecord record = fetchedRecord("1", "Subway", "SIGNIFICANT_DELAYS").record();
        record = copyRszMetadata(
            record,
            "Reduced Speed Zone",
            "600 metres",
            null,
            null,
            null,
            null
        );
        NormalizedRouteAlert original = normalizer.normalizeRoute(fetched(record))
            .projection()
            .orElseThrow();
        NormalizedRouteAlert changedRszLength = normalizer.normalizeRoute(fetched(
            copyRszMetadata(record, record.effectDesc(), "700 metres", null, null, null, null)
        )).projection().orElseThrow();

        assertThat(original.fingerprint()).isNotEqualTo(changedRszLength.fingerprint());
    }

    @Test
    void fillsRequiredTextFieldsWhenTtcOmitsOptionalDescriptions() {
        TtcAlertRecord route = copyTextFields(
            fetchedRecord("1", "Subway", "SIGNIFICANT_DELAYS").record(),
            null,
            null
        );
        TtcAlertRecord accessibility = copyTextFields(
            fetchedAccessibility("Warden: Elevator unavailable").record(),
            null,
            null
        );

        NormalizedRouteAlert alert = normalizer.normalizeRoute(fetched(route))
            .projection()
            .orElseThrow();
        NormalizedAccessibilityOutage outage = normalizer.normalizeAccessibility(
            fetched(accessibility)
        ).projection().orElseThrow();

        assertThat(alert.title()).isEqualTo(route.headerText());
        assertThat(alert.description()).isEmpty();
        assertThat(outage.title()).isEqualTo(accessibility.headerText());
        assertThat(outage.description()).isEmpty();
    }

    @Test
    void normalizationResultFactoriesExposePersistenceAndUnmatchedSemantics() {
        assertThat(NormalizationResult.matched("value").shouldPersist()).isTrue();
        assertThat(NormalizationResult.matched("value").countsAsUnmatched()).isFalse();
        assertThat(NormalizationResult.matchedWithUnresolved("value").shouldPersist()).isTrue();
        assertThat(NormalizationResult.matchedWithUnresolved("value").countsAsUnmatched()).isTrue();
        assertThat(NormalizationResult.ignored().shouldPersist()).isFalse();
        assertThat(NormalizationResult.ignored().countsAsUnmatched()).isFalse();
        assertThat(NormalizationResult.unmatched().shouldPersist()).isFalse();
        assertThat(NormalizationResult.unmatched().countsAsUnmatched()).isTrue();
    }

    private TtcFetchedRecord fetchedRecord(String route, String routeType, String effect) {
        return fetched(new TtcAlertRecord(
            "source-" + route,
            "Live",
            OffsetDateTime.parse("2026-06-01T07:00:00Z"),
            new TtcAlertActivePeriod(
                OffsetDateTime.parse("2026-06-01T07:00:00Z"),
                null
            ),
            List.of("Current"),
            route,
            routeType,
            "Eglinton",
            "Davisville",
            List.of("Eglinton", "Davisville"),
            "Test route alert",
            "",
            "Line " + route + ": Test route alert",
            effect,
            effect,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            List.of()
        ));
    }

    private TtcFetchedRecord gtfsRtLineTwoAlert() {
        return new GtfsRtServiceAlertTextParser().parse("""
            header {
              gtfs_realtime_version: "2.0"
              incrementality: FULL_DATASET
              timestamp: 1781843332
            }
            entity {
              id: "70483"
              alert {
                active_period { start: 1781885880 }
                informed_entity { route_id: "2" stop_id: "13784" }
                informed_entity { route_id: "2" stop_id: "13783" }
                informed_entity { route_id: "2" stop_id: "13781" }
                informed_entity { route_id: "2" stop_id: "13782" }
                informed_entity { route_id: "2" stop_id: "13780" }
                informed_entity { route_id: "2" stop_id: "13779" }
                informed_entity { route_id: "2" stop_id: "13777" }
                informed_entity { route_id: "2" stop_id: "13778" }
                cause: POLICE_ACTIVITY
                effect: NO_SERVICE
                header_text {
                  translation {
                    text: "Line 2 Bloor-Danforth: No service between Jane and Islington stations due to a security incident."
                    language: "en"
                  }
                }
                description_text {
                  translation {
                    text: "at Old Mill Station."
                    language: "en"
                  }
                }
              }
            }
            """).getFirst();
    }

    private TtcFetchedRecord fetchedAccessibility(String headerText) {
        return fetched(new TtcAlertRecord(
            "source-accessibility",
            "Live",
            OffsetDateTime.parse("2026-06-01T07:00:00Z"),
            new TtcAlertActivePeriod(
                OffsetDateTime.parse("2026-06-01T07:00:00Z"),
                null
            ),
            List.of("Current"),
            null,
            "Elevator",
            null,
            null,
            List.of(),
            "Elevator unavailable",
            "",
            headerText,
            "ACCESSIBILITY_ISSUE",
            "Out of service",
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            "TEST",
            null,
            List.of()
        ));
    }

    private TtcFetchedRecord fetched(TtcAlertRecord record) {
        return new TtcFetchedRecord(record, "{\"id\":\"" + record.id() + "\"}");
    }

    private static Stream<Arguments> rszMetadata() {
        return Stream.of(
            Arguments.of("rsz length", "600 metres", null, null, null, null),
            Arguments.of("distance", null, "900 metres", null, null, null),
            Arguments.of("track percent", null, null, "67%", null, null),
            Arguments.of("reduced speed", null, null, null, "15 km/h", null),
            Arguments.of("average speed", null, null, null, null, "35 km/h")
        );
    }

    private TtcAlertRecord copy(
        TtcAlertRecord record,
        String id,
        List<String> stopIDList,
        String title
    ) {
        return new TtcAlertRecord(
            id, record.alertType(), record.lastUpdated(), record.activePeriod(),
            record.activePeriodGroup(), record.route(), record.routeType(),
            record.stopStart(), record.stopEnd(), stopIDList,
            title, record.description(), record.headerText(), record.effect(),
            record.effectDesc(), record.direction(), record.cause(), record.causeDescription(),
            record.targetRemoval(), record.rszLength(), record.distance(), record.trackPercent(),
            record.reducedSpeed(), record.averageSpeed(), record.shuttleType(), record.shuttleStart(),
            record.shuttleEnd(),
            record.elevatorCode(), record.escalatorCode(), record.childAlerts()
        );
    }

    private TtcAlertRecord copyRouteType(TtcAlertRecord record, String routeType) {
        return new TtcAlertRecord(
            record.id(), record.alertType(), record.lastUpdated(), record.activePeriod(),
            record.activePeriodGroup(), record.route(), routeType,
            record.stopStart(), record.stopEnd(), record.stopIDList(),
            record.title(), record.description(), record.headerText(), record.effect(),
            record.effectDesc(), record.direction(), record.cause(), record.causeDescription(),
            record.targetRemoval(), record.rszLength(), record.distance(), record.trackPercent(),
            record.reducedSpeed(), record.averageSpeed(), record.shuttleType(), record.shuttleStart(),
            record.shuttleEnd(),
            record.elevatorCode(), record.escalatorCode(), record.childAlerts()
        );
    }

    private TtcAlertRecord copyServiceState(
        TtcAlertRecord record,
        String title,
        String description,
        String effect,
        String effectDescription
    ) {
        return new TtcAlertRecord(
            record.id(), record.alertType(), record.lastUpdated(), record.activePeriod(),
            record.activePeriodGroup(), record.route(), record.routeType(),
            record.stopStart(), record.stopEnd(), record.stopIDList(),
            title, description, title, effect,
            effectDescription, record.direction(), record.cause(), record.causeDescription(),
            record.targetRemoval(), record.rszLength(), record.distance(), record.trackPercent(),
            record.reducedSpeed(), record.averageSpeed(), record.shuttleType(), record.shuttleStart(),
            record.shuttleEnd(), record.elevatorCode(), record.escalatorCode(), record.childAlerts()
        );
    }

    private TtcAlertRecord copyRszMetadata(
        TtcAlertRecord record,
        String effectDesc,
        String rszLength,
        String distance,
        String trackPercent,
        String reducedSpeed,
        String averageSpeed
    ) {
        return new TtcAlertRecord(
            record.id(), record.alertType(), record.lastUpdated(), record.activePeriod(),
            record.activePeriodGroup(), record.route(), record.routeType(),
            record.stopStart(), record.stopEnd(), record.stopIDList(),
            record.title(), record.description(), record.headerText(), record.effect(),
            effectDesc, record.direction(), record.cause(), record.causeDescription(),
            record.targetRemoval(), rszLength, distance, trackPercent,
            reducedSpeed, averageSpeed, record.shuttleType(), record.shuttleStart(),
            record.shuttleEnd(),
            record.elevatorCode(), record.escalatorCode(), record.childAlerts()
        );
    }

    private TtcAlertRecord copyChildAlerts(
        TtcAlertRecord record,
        List<TtcAlertChildPeriod> childAlerts
    ) {
        return new TtcAlertRecord(
            record.id(), record.alertType(), record.lastUpdated(), record.activePeriod(),
            record.activePeriodGroup(), record.route(), record.routeType(),
            record.stopStart(), record.stopEnd(), record.stopIDList(),
            record.title(), record.description(), record.headerText(), record.effect(),
            record.effectDesc(), record.direction(), record.cause(), record.causeDescription(),
            record.targetRemoval(), record.rszLength(), record.distance(), record.trackPercent(),
            record.reducedSpeed(), record.averageSpeed(), record.shuttleType(), record.shuttleStart(),
            record.shuttleEnd(),
            record.elevatorCode(), record.escalatorCode(), childAlerts
        );
    }

    private TtcAlertRecord copyTextFields(TtcAlertRecord record, String title, String description) {
        return new TtcAlertRecord(
            record.id(), record.alertType(), record.lastUpdated(), record.activePeriod(),
            record.activePeriodGroup(), record.route(), record.routeType(),
            record.stopStart(), record.stopEnd(), record.stopIDList(),
            title, description, record.headerText(), record.effect(),
            record.effectDesc(), record.direction(), record.cause(), record.causeDescription(),
            record.targetRemoval(), record.rszLength(), record.distance(), record.trackPercent(),
            record.reducedSpeed(), record.averageSpeed(), record.shuttleType(), record.shuttleStart(),
            record.shuttleEnd(),
            record.elevatorCode(), record.escalatorCode(), record.childAlerts()
        );
    }
}
