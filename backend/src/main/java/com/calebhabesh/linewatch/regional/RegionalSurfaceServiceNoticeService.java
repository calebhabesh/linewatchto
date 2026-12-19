package com.calebhabesh.linewatch.regional;

import com.calebhabesh.linewatch.regional.RegionalSurfaceServiceNoticeReadRepository.SourceRecord;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeResponses.CategorySummary;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeResponses.NoticeDetail;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeResponses.RailAlertCopy;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeResponses.StopDetail;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeResponses.SurfaceServiceNoticesResponse;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;

@Service
public class RegionalSurfaceServiceNoticeService {
    private static final String SOURCE = "Metrolinx GO service notices";
    private static final List<String> CATEGORIES = List.of(
        "trip-cancelled", "delay", "service-change", "bypass", "detour", "no-service", "notice");
    private static final DateTimeFormatter SOURCE_TIME = DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss", Locale.CANADA);
    private static final ZoneId TORONTO = ZoneId.of("America/Toronto");
    private static final String GO_BUS = "GO Bus";
    // GO bus routes are numbered (31, 41, 94); rail lines use their catalog codes (LW, UP).
    private static final Pattern BUS_ROUTE = Pattern.compile("\\d{1,3}[A-Za-z]?");
    private static final Pattern SIGN_UP_TEXT = Pattern.compile("(?is)\\b(?:subscribe to|sign up for) on the go alerts.*");
    private static final Pattern BUS_CANCELLED = Pattern.compile("(?i)\\bcancel");
    private static final Pattern BUS_RESUMING = Pattern.compile("(?i)\\b(?:resum|back (?:in|on|to)\\b|cleared\\b)");

    private final RegionalSurfaceServiceNoticeReadRepository repository;
    private final RegionalIngestionFreshness freshness;
    private final ObjectMapper objectMapper;
    private final Clock clock;
    private final MetrolinxProperties properties;
    private final RegionalAccessibilityOutageNormalizer outages;

    public RegionalSurfaceServiceNoticeService(
        RegionalSurfaceServiceNoticeReadRepository repository,
        RegionalIngestionFreshness freshness,
        ObjectMapper objectMapper,
        Clock clock,
        MetrolinxProperties properties
    ) {
        this.repository = repository;
        this.freshness = freshness;
        this.objectMapper = objectMapper;
        this.clock = clock;
        this.properties = properties;
        this.outages = new RegionalAccessibilityOutageNormalizer(objectMapper);
    }

    /**
     * One notice as the Service Notices panel lists it, with the source record it came from (the
     * first in source order when several records give the same panel ID). {@code absorbedIds}: the
     * panel IDs of repeats listed under this one.
     */
    public record DisplayNotice(
        String sourceSystem, String sourceId, OffsetDateTime lastSeenAt, NoticeDetail detail, Set<String> absorbedIds
    ) {}

    public SurfaceServiceNoticesResponse getSurfaceNotices(String categoryFilter, String query, Integer limit) {
        String category = validateCategory(categoryFilter);
        OffsetDateTime now = OffsetDateTime.now(clock);
        if (!freshness.isFresh()) {
            return new SurfaceServiceNoticesResponse(now, false, SOURCE, List.of(), List.of());
        }

        NoticeList list = currentNoticeList(now);
        List<NoticeDetail> all = forRiders(list.listed(), now);
        Map<String, Integer> counts = new LinkedHashMap<>();
        CATEGORIES.forEach(value -> counts.put(value, 0));
        all.forEach(notice -> counts.computeIfPresent(notice.category(), (key, value) -> value + 1));
        List<CategorySummary> summaries = counts.entrySet().stream()
            .map(entry -> new CategorySummary(entry.getKey(), label(entry.getKey()), entry.getValue()))
            .toList();

        String search = query == null ? "" : query.trim().toLowerCase(Locale.CANADA);
        int resultLimit = limit == null ? Integer.MAX_VALUE : Math.max(0, Math.min(limit, 250));
        java.util.function.Predicate<NoticeDetail> wanted = notice ->
            (category == null || category.equals(notice.category())) && (search.isBlank() || matches(notice, search));
        List<NoticeDetail> notices = all.stream().filter(wanted).limit(resultLimit).toList();
        List<RailAlertCopy> railAlertCopies = forRiders(list.railAlertCopies(), now).stream().filter(wanted)
            .map(copy -> new RailAlertCopy(copy, list.railAlertIds().get(copy.id()))).toList();
        return new SurfaceServiceNoticesResponse(now, true, SOURCE, summaries, notices, railAlertCopies);
    }

    private List<NoticeDetail> forRiders(List<DisplayNotice> notices, OffsetDateTime now) {
        return notices.stream()
            .map(notice -> forRiders(notice, now))
            .sorted((left, right) -> {
                int unstated = Boolean.compare(right.effectUnstated(), left.effectUnstated());
                return unstated != 0 ? unstated : compareTimes(right.updatedAt(), left.updatedAt());
            })
            .toList();
    }

    /**
     * A GTFS-RT notice with dates a rider can use. The feed's start is when Metrolinx posted the
     * notice, its end always some 19 hours after the read (see RegionalNoticeHistory#recordedEnd), and
     * it has no update time. So the posting is the update time, the start is the day the notice states
     * when that is later, and no end is claimed. The sign-up text that closes most notices is dropped,
     * as it is from rail alerts. Alert History records the feed's own values.
     */
    private static NoticeDetail forRiders(DisplayNotice notice, OffsetDateTime now) {
        NoticeDetail detail = notice.detail();
        if (!MetrolinxSourceSystem.GO_GTFS_ALERTS.equals(notice.sourceSystem()) || detail.effectUnstated()) {
            return detail;
        }
        OffsetDateTime posted = detail.startAt();
        OffsetDateTime stated = RegionalNoticeStart.statedAfter(detail.title(), detail.description(), posted);
        return new NoticeDetail(
            detail.id(), detail.category(), detail.routeType(), detail.routeIds(), detail.title(),
            SIGN_UP_TEXT.matcher(detail.description()).replaceFirst("").strip(),
            detail.location(), detail.stopIds(), detail.stops(), detail.direction(),
            detail.cause(), stated == null ? posted : stated, null,
            posted == null || posted.isAfter(now) ? detail.updatedAt() : posted,
            detail.url(), detail.source(), detail.scheduleAnnouncement(), detail.alertClass(),
            detail.effectUnstated()
        );
    }

    /**
     * Every GO/UP notice a rider can open at {@code now}, newest first, without the freshness gate:
     * the panel's list, then the rail alert copies GO bus panels show. Alert History records them
     * after each successful GO/UP apply (plan 18 N3), and lists a copy beside its rail alert only
     * where it lists no alerts. Like the panel, it reads active records seen within the dashboard
     * age, so a record whose source stopped answering drops out once it passes that age; the
     * recorder doesn't count that as a miss while the source is incomplete.
     */
    public List<DisplayNotice> currentDisplayNotices(OffsetDateTime now) {
        NoticeList list = currentNoticeList(now);
        return java.util.stream.Stream.concat(list.listed().stream(), list.railAlertCopies().stream()).toList();
    }

    private NoticeList currentNoticeList(OffsetDateTime now) {
        return noticeList(repository.findActiveRecords(now.minus(properties.getMaxDashboardAge())), now);
    }

    /**
     * The Service Notices list, and apart from it the GO Bus notices that repeat a rail alert's text
     * (see {@link SurfaceServiceNoticesResponse#railAlertCopies()}) with that alert's ID by notice ID.
     */
    record NoticeList(
        List<DisplayNotice> listed, List<DisplayNotice> railAlertCopies, Map<String, String> railAlertIds
    ) {}

    List<DisplayNotice> displayNotices(List<SourceRecord> records, OffsetDateTime now) {
        return noticeList(records, now).listed();
    }

    /**
     * Each record's notices (see {@link #normalizeAll}), the first for each panel ID. A notice with a
     * text that a closure, suspension or delay on the dashboard already tells is a copy of it, under
     * any notice number: a train notice on only that alert's lines is not listed, and a GO Bus one is
     * a rail alert copy. Copies a rider could not tell apart are then one notice.
     */
    NoticeList noticeList(List<SourceRecord> records, OffsetDateTime now) {
        List<RecordNotices> read = records.stream()
            .sorted(java.util.Comparator.comparingInt(record ->
                MetrolinxSourceSystem.GO_GTFS_ALERTS.equals(record.sourceSystem()) ? 1 : 0))
            .map(record -> normalizeAll(record, now))
            .toList();
        Map<String, Told> told = new java.util.HashMap<>();
        read.forEach(notices -> notices.told().forEach((text, alerts) -> told.merge(text, alerts, Told::with)));
        Set<String> seen = new java.util.HashSet<>();
        List<DisplayNotice> listed = new ArrayList<>();
        List<DisplayNotice> copies = new ArrayList<>();
        for (RecordNotices notices : read) {
            for (DisplayNotice notice : notices.notices()) {
                NoticeDetail detail = notice.detail();
                if (!seen.add(detail.id())) continue;
                Told alerts = told.get(textKey(detail.title(), detail.description()));
                if (alerts == null) {
                    listed.add(notice);
                } else if (isBusNotice(detail.routeType(), detail.routeIds())) {
                    copies.add(notice);
                } else if (!alerts.routes().containsAll(detail.routeIds())) {
                    // Riders of its other lines have no alert that tells it.
                    listed.add(notice);
                }
            }
        }
        List<DisplayNotice> railAlertCopies = newestFirst(foldCopies(copies));
        return new NoticeList(newestFirst(foldCopies(listed)), railAlertCopies, railAlertCopies.stream()
            .collect(Collectors.toMap(copy -> copy.detail().id(),
                copy -> told.get(textKey(copy.detail().title(), copy.detail().description())).alertId())));
    }

    private List<DisplayNotice> newestFirst(List<DisplayNotice> notices) {
        return notices.stream()
            .sorted((left, right) -> {
                int unstated = Boolean.compare(right.detail().effectUnstated(), left.detail().effectUnstated());
                return unstated != 0 ? unstated : compareTimes(right.detail().updatedAt(), left.detail().updatedAt());
            })
            .toList();
    }

    /**
     * A notice's title and text as copies compare them: case, spacing and the closing sign-up text
     * aside. Copies differ in whether a space follows a sentence ("GO bus service.There will be").
     */
    public static String textKey(String title, String description) {
        return java.util.stream.Stream.of(title, description)
            .map(value -> value == null ? "" : SIGN_UP_TEXT.matcher(value).replaceFirst(""))
            .map(value -> value.replaceAll("\\s+", "").toLowerCase(Locale.CANADA))
            .collect(Collectors.joining("\n"));
    }

    /**
     * Metrolinx publishes one notice under several numbers (Dec. 5-6, 2026 came as 533640, 533642,
     * 534261 and 534262). Copies a rider could not tell apart are one notice, under the earliest
     * number and with every copy's lines. Train and bus copies stay apart, as the panel's service
     * filter and Alert History's modes do, except that a train timetable also posted for bus routes
     * is still one train notice. Notices that list different stations stay apart too.
     */
    private static List<DisplayNotice> foldCopies(Collection<DisplayNotice> notices) {
        return notices.stream()
            .collect(Collectors.groupingBy(CopyKey::of, LinkedHashMap::new, Collectors.toList()))
            .values().stream()
            .map(copies -> copies.size() == 1 ? copies.getFirst() : foldedCopy(copies))
            .toList();
    }

    private record CopyKey(
        boolean gtfs, boolean bus, String title, String body, Set<String> stopIds, List<java.time.Instant> window
    ) {
        static CopyKey of(DisplayNotice notice) {
            NoticeDetail detail = notice.detail();
            boolean gtfs = MetrolinxSourceSystem.GO_GTFS_ALERTS.equals(notice.sourceSystem());
            return new CopyKey(
                gtfs, !detail.scheduleAnnouncement() && isBusNotice(detail.routeType(), detail.routeIds()),
                withoutSpaces(detail.title()), withoutSpaces(detail.description()), new TreeSet<>(detail.stopIds()),
                // A GTFS-RT window is when each copy was posted; the others' come from the text.
                gtfs ? List.of() : java.util.stream.Stream.of(detail.startAt(), detail.endAt())
                    .map(time -> time == null ? java.time.Instant.MIN : time.toInstant()).toList()
            );
        }

        // Copies differ in whether a space follows a sentence ("GO bus service.There will be").
        private static String withoutSpaces(String text) {
            return text == null ? "" : text.replaceAll("\\s+", "");
        }
    }

    private static DisplayNotice foldedCopy(List<DisplayNotice> copies) {
        List<DisplayNotice> ordered = copies.stream()
            .sorted(Comparator.comparing((DisplayNotice copy) -> noticeId(copy.sourceId()).length())
                .thenComparing(copy -> noticeId(copy.sourceId())))
            .toList();
        DisplayNotice first = ordered.getFirst();
        NoticeDetail detail = first.detail();
        List<NoticeDetail> details = ordered.stream().map(DisplayNotice::detail).toList();
        Set<String> absorbed = ordered.stream()
            .flatMap(copy -> java.util.stream.Stream.concat(
                java.util.stream.Stream.of(copy.detail().id()), copy.absorbedIds().stream()))
            .filter(id -> !id.equals(detail.id()))
            .collect(Collectors.toCollection(LinkedHashSet::new));
        return new DisplayNotice(
            first.sourceSystem(), first.sourceId(), latest(ordered, DisplayNotice::lastSeenAt),
            new NoticeDetail(
                detail.id(), detail.category(), detail.routeType(),
                details.stream().flatMap(copy -> copy.routeIds().stream()).distinct().toList(),
                detail.title(), detail.description(), detail.location(), detail.stopIds(), detail.stops(),
                detail.direction(), detail.cause(),
                spanStart(details, NoticeDetail::startAt, NoticeDetail::endAt),
                spanEnd(details, NoticeDetail::startAt, NoticeDetail::endAt),
                latest(details, NoticeDetail::updatedAt), detail.url(), detail.source(),
                detail.scheduleAnnouncement(), detail.alertClass(),
                details.stream().anyMatch(NoticeDetail::effectUnstated)
            ),
            absorbed
        );
    }

    private static <T> OffsetDateTime latest(List<T> values, Function<T, OffsetDateTime> time) {
        return values.stream().map(time).filter(java.util.Objects::nonNull)
            .max(Comparator.naturalOrder()).orElse(null);
    }

    /** The earliest start, or none when a window that states an end leaves its start open. */
    private static <T> OffsetDateTime spanStart(
        List<T> values, Function<T, OffsetDateTime> start, Function<T, OffsetDateTime> end
    ) {
        if (values.stream().anyMatch(value -> start.apply(value) == null && end.apply(value) != null)) return null;
        return values.stream().map(start).filter(java.util.Objects::nonNull)
            .min(Comparator.naturalOrder()).orElse(null);
    }

    /** The latest end, or none when a window that states a start leaves its end open. */
    private static <T> OffsetDateTime spanEnd(
        List<T> values, Function<T, OffsetDateTime> start, Function<T, OffsetDateTime> end
    ) {
        if (values.stream().anyMatch(value -> end.apply(value) == null && start.apply(value) != null)) return null;
        return latest(values, end);
    }

    /**
     * GO Bus notices, and notices from Metrolinx's JSON feeds that name only GO bus routes ("Highway
     * 407 Bus Terminal - Water shut off", route 56): the panel types every JSON notice "GO / UP", but
     * nothing in those is about trains.
     */
    public static boolean isBusNotice(String routeType, List<String> routeIds) {
        return GO_BUS.equals(routeType) || !routeIds.isEmpty()
            && routeIds.stream().allMatch(route -> route != null && BUS_ROUTE.matcher(route).matches());
    }

    /**
     * Every panel ID the notice of one source record could be listed under: Metrolinx numbers a
     * notice {@code M0000534406} in its JSON feeds and {@code 534406} in GTFS-RT, and the panel uses
     * the bare number for timetable announcements, which an edit to the text can turn on or off.
     */
    public static Set<String> recordNoticeIds(String sourceId) {
        return new java.util.LinkedHashSet<>(List.of(
            "regional-notice-" + safeId(sourceId), "regional-notice-" + safeId(noticeId(sourceId))));
    }

    /** JSON collections whose records list a notice for their clauses when they have none of their own. */
    private static final Set<String> CLAUSE_SOURCES = Set.of(MetrolinxSourceSystem.GO_SERVICE_ALERTS,
        MetrolinxSourceSystem.GO_INFORMATION_ALERTS, MetrolinxSourceSystem.GO_MARKETING_ALERTS);

    /**
     * One record's candidate notices, and the texts its rail alerts tell (the record's own and its
     * reading's).
     */
    private record RecordNotices(List<DisplayNotice> notices, Map<String, Told> told) {}

    /** The lines of the rail alerts that tell one text, and the first of those alerts' IDs. */
    private record Told(Set<String> routes, String alertId) {
        Told with(Told other) {
            Set<String> both = new TreeSet<>(routes);
            both.addAll(other.routes());
            return new Told(both, alertId.compareTo(other.alertId()) <= 0 ? alertId : other.alertId());
        }
    }

    /**
     * The record's own notice, or what its rail alerts leave untold. A closure, suspension or delay
     * on the dashboard shows the notice's whole text, timetable and unverified clauses included,
     * so the record adds no notice on that alert's lines. An alert the dashboard does not show yet, such
     * as an incident closure announced before it starts, tells nothing. Elsewhere a JSON record without a notice of its own, or told on some of its lines,
     * lists one notice for its timetable clauses and one for its unverified ones, on the lines that
     * remain. Each repeats the whole source text, so a text naming several dates is still one notice.
     * A train notice that is none of these, a service adjustment or a resolution, is listed whole:
     * otherwise riders would find it nowhere.
     */
    private RecordNotices normalizeAll(SourceRecord record, OffsetDateTime now) {
        if (isElevatorOutage(record, now)) return new RecordNotices(List.of(), Map.of());
        NoticeDetail ordinary = normalize(record, now);
        List<DisplayNotice> own = ordinary == null ? List.of() : List.of(new DisplayNotice(
            record.sourceSystem(), record.sourceId(), record.lastSeenAt(), ordinary, Set.of()));
        if (record.classificationJson() == null) return new RecordNotices(own, Map.of());
        RegionalAlertClassification classification;
        List<RegionalNormalizedAlert> normalized;
        try {
            classification = objectMapper.readValue(record.classificationJson(), RegionalAlertClassification.class);
            normalized = railAlerts(record, classification);
        } catch (Exception ignored) {
            // A malformed persisted classification cannot hide an ordinary source notice.
            return new RecordNotices(own, Map.of());
        }
        // Only what the dashboard shows now tells a text. An incident closure announced before it starts is
        // hidden until then (RegionalAlertProjection), so its notice is the riders' advance warning.
        List<RegionalNormalizedAlert> railAlerts = normalized.stream()
            .map(alert -> RegionalAlertProjection.at(alert, now.toInstant()))
            .filter(java.util.Objects::nonNull)
            .toList();
        List<RegionalNormalizedAlert> announced = normalized.stream()
            .filter(alert -> alert.activePeriodStart() != null && alert.activePeriodStart().isAfter(now))
            .filter(alert -> RegionalAlertProjection.at(alert, now.toInstant()) == null)
            .toList();
        Set<String> alertRoutes = railAlerts.stream()
            .map(alert -> RegionalNetworkCatalog.route(alert.lineId())
                .map(RegionalNetworkCatalog.Route::number).orElse(alert.lineId()))
            .collect(Collectors.toCollection(TreeSet::new));
        Map<String, Told> told = new java.util.HashMap<>();
        if (!railAlerts.isEmpty()) {
            Told alerts = new Told(alertRoutes, railAlerts.stream().map(RegionalNormalizedAlert::id).sorted().findFirst().orElseThrow());
            told.put(textKey(EnglishClockTextFormatter.toTwelveHourClock(classification.title()),
                EnglishClockTextFormatter.toTwelveHourClock(classification.description())), alerts);
            own.forEach(notice -> told.put(textKey(notice.detail().title(), notice.detail().description()), alerts));
        }
        List<RegionalAlertClassification.Impact> unconfirmed = classification.impacts().stream()
            .filter(impact -> RegionalAlertExtractionPolicy.UNCONFIRMED_EFFECT.equals(impact.id()))
            .filter(impact -> impact.endExclusive() == null || impact.endExclusive().isAfter(now))
            .toList();
        // The lines the notice describes, not the lines Metrolinx posted it for (RegionalLineAttribution).
        List<String> routes = classification.lineIds().stream()
            .map(RegionalNetworkCatalog::route).flatMap(java.util.Optional::stream)
            .map(RegionalNetworkCatalog.Route::number).distinct()
            .filter(route -> !alertRoutes.contains(route)).toList();
        if (CLAUSE_SOURCES.contains(record.sourceSystem()) && alertRoutes.isEmpty() && !own.isEmpty()) {
            if (unconfirmed.isEmpty()) return new RecordNotices(own, told);
            OffsetDateTime start = spanStart(unconfirmed, RegionalAlertClassification.Impact::start,
                RegionalAlertClassification.Impact::endExclusive);
            OffsetDateTime end = spanEnd(unconfirmed, RegionalAlertClassification.Impact::start,
                RegionalAlertClassification.Impact::endExclusive);
            List<DisplayNotice> flagged = own.stream().map(item -> {
                NoticeDetail detail = item.detail();
                return new DisplayNotice(item.sourceSystem(), item.sourceId(), item.lastSeenAt(),
                    new NoticeDetail(detail.id(), detail.category(), detail.routeType(),
                        routes.isEmpty() ? detail.routeIds() : routes, detail.title(), detail.description(),
                        detail.location(), detail.stopIds(), detail.stops(), detail.direction(), detail.cause(),
                        detail.startAt() != null ? detail.startAt() : start,
                        detail.endAt() != null ? detail.endAt() : end,
                        detail.updatedAt(), detail.url(), detail.source(), detail.scheduleAnnouncement(),
                        detail.alertClass(), true),
                    item.absorbedIds());
            }).toList();
            return new RecordNotices(flagged, told);
        }
        // A GTFS-RT record lists its own notice. A rail notice it alone may carry, through a GO_SERVICE_ALERTS
        // outage, is listed from it too: one whose effect is unconfirmed (at the top of Service Notices), or an
        // incident closure announced before it starts. Either shares the JSON copy's ID, so it is listed once.
        if (!CLAUSE_SOURCES.contains(record.sourceSystem())) {
            if (!own.isEmpty() || routes.isEmpty() || unconfirmed.isEmpty() && announced.isEmpty()) {
                return new RecordNotices(own, told);
            }
            OffsetDateTime posted = postedAt(record, classification);
            if (!unconfirmed.isEmpty()) {
                return new RecordNotices(List.of(railNotice(record, classification, routes,
                    unconfirmed.stream().map(impact -> new Window(impact.start(), impact.endExclusive())).toList(),
                    posted, now, true)), told);
            }
            return new RecordNotices(List.of(railNotice(record, classification, routes,
                announced.stream().map(alert -> new Window(alert.activePeriodStart(), alert.activePeriodEnd())).toList(),
                posted, now, false)), told);
        }
        if (routes.isEmpty()) return new RecordNotices(List.of(), told);
        OffsetDateTime posted = postedAt(record, classification);
        if (!unconfirmed.isEmpty()) {
            return new RecordNotices(List.of(railNotice(record, classification, routes,
                unconfirmed.stream().map(impact -> new Window(impact.start(), impact.endExclusive())).toList(),
                posted, now, true)), told);
        }
        Map<Boolean, List<RegionalAlertClassification.Impact>> clauses = classification.impacts().stream()
            .filter(impact -> isTimetableClause(impact) || impact.uncertainty() != null)
            // A clause whose dates have passed tells a rider nothing, as an ended advisory leaves its line.
            .filter(impact -> impact.endExclusive() == null || impact.endExclusive().isAfter(now))
            .collect(Collectors.partitioningBy(RegionalSurfaceServiceNoticeService::isTimetableClause));
        List<DisplayNotice> clauseNotices = java.util.stream.Stream.of(false, true)
            .filter(timetable -> !clauses.get(timetable).isEmpty())
            .map(timetable -> clauseNotice(record, classification, routes, clauses.get(timetable), timetable, posted))
            .toList();
        if (!clauseNotices.isEmpty() || !alertRoutes.isEmpty() || !listedWhole(classification, now)) {
            return new RecordNotices(clauseNotices, told);
        }
        NoticeDetail whole = readNotice(record, now, true);
        return new RecordNotices(whole == null ? List.of() : List.of(new DisplayNotice(
            record.sourceSystem(), record.sourceId(), record.lastSeenAt(), withRoutes(whole, routes), Set.of())), told);
    }

    private record Window(OffsetDateTime start, OffsetDateTime end) {}

    /**
     * A rail notice in the provider's words over these windows: one whose effect Metrolinx did not state
     * ({@code effectUnstated}, leading Service Notices), or an incident closure not yet in effect.
     */
    private DisplayNotice railNotice(
        SourceRecord record, RegionalAlertClassification classification, List<String> routes,
        List<Window> windows, OffsetDateTime posted, OffsetDateTime now, boolean effectUnstated
    ) {
        NoticeDetail base = CLAUSE_SOURCES.contains(record.sourceSystem()) ? readNotice(record, now, true) : null;
        String title = EnglishClockTextFormatter.toTwelveHourClock(firstNonBlank(classification.title(), "Metrolinx notice"));
        String description = EnglishClockTextFormatter.toTwelveHourClock(firstNonBlank(classification.description(), title));
        String searchable = String.join(" ", title, description, base == null ? "" : firstNonBlank(base.cause(), ""))
            .toLowerCase(Locale.CANADA);
        return new DisplayNotice(
            record.sourceSystem(), record.sourceId(), record.lastSeenAt(),
            new NoticeDetail(
                "regional-notice-" + safeId(noticeId(record.sourceId())),
                classify(searchable), "GO / UP", routes,
                title, description,
                base == null ? "" : base.location(),
                base == null ? List.of() : base.stopIds(),
                base == null ? List.of() : base.stops(),
                null,
                classification.statedCause() != null ? classification.statedCause()
                    : base != null && base.cause() != null && !base.cause().isBlank() ? base.cause()
                    : firstNonBlank(humanize(classification.cause()), "Metrolinx notice"),
                spanStart(windows, Window::start, Window::end),
                spanEnd(windows, Window::start, Window::end),
                posted, null, SOURCE, false, null, effectUnstated
            ),
            Set.of()
        );
    }

    /**
     * A train notice nothing else shows, still current. Train trip changes lists trip cancellations, and
     * a notice whose stated dates have passed tells a rider nothing.
     */
    private static boolean listedWhole(RegionalAlertClassification classification, OffsetDateTime now) {
        if ("trip-cancellation".equals(classification.serviceEffect())) return false;
        if (classification.activePeriodEnd() != null && !classification.activePeriodEnd().isAfter(now)) return false;
        return classification.impacts().isEmpty() || classification.impacts().stream()
            .anyMatch(impact -> impact.endExclusive() == null || impact.endExclusive().isAfter(now));
    }

    /** The notice on the lines it describes rather than the lines Metrolinx posted it for. */
    private static NoticeDetail withRoutes(NoticeDetail detail, List<String> routes) {
        return new NoticeDetail(detail.id(), detail.category(), detail.routeType(), routes, detail.title(),
            detail.description(), detail.location(), detail.stopIds(), detail.stops(), detail.direction(),
            detail.cause(), detail.startAt(), detail.endAt(), detail.updatedAt(), detail.url(), detail.source(),
            detail.scheduleAnnouncement(), detail.alertClass(), detail.effectUnstated());
    }

    /** Listed under Accessibility Outages, at its station, and not again here. */
    private boolean isElevatorOutage(SourceRecord record, OffsetDateTime now) {
        if (MetrolinxSourceSystem.GO_GTFS_ALERTS.equals(record.sourceSystem())) return false;
        try {
            return outages.normalize(record.sourceId(), objectMapper.readTree(record.rawPayload()), record.lastSeenAt(), now)
                .filter(outage -> !outage.restoration()).isPresent();
        } catch (Exception ignored) {
            return false;
        }
    }

    /**
     * When Metrolinx posted the record's notice: its own PostedDateTime, else its reading's. A clause
     * notice is updated then, not each time the record is read, so the newest notices list first.
     */
    private OffsetDateTime postedAt(SourceRecord record, RegionalAlertClassification classification) {
        OffsetDateTime fallback = classification.publishedAt() == null ? record.lastSeenAt() : classification.publishedAt();
        try {
            return parseTime(text(objectMapper.readTree(record.rawPayload()), "PostedDateTime"), fallback);
        } catch (Exception ignored) {
            return fallback;
        }
    }

    /**
     * The closures, suspensions and delays the record's reading puts on the dashboard: the reading
     * stored with the record is the one the dashboard's alerts come from, model reading and folds
     * included.
     */
    private List<RegionalNormalizedAlert> railAlerts(SourceRecord record, RegionalAlertClassification classification) {
        var feed = new MetrolinxFeed(record.lastSeenAt(), List.of(), Map.of());
        return new MetrolinxAlertNormalizer(objectMapper, clock).normalize(feed, List.of(classification));
    }

    private static boolean isTimetableClause(RegionalAlertClassification.Impact impact) {
        return "service-adjustment".equals(impact.serviceEffect()) && impact.id().startsWith("timetable-");
    }

    private static DisplayNotice clauseNotice(
        SourceRecord record, RegionalAlertClassification classification, List<String> routes,
        List<RegionalAlertClassification.Impact> clauses, boolean timetable, OffsetDateTime posted
    ) {
        String title = (timetable ? "Timetable adjustment — " : "Advisory — ") + classification.title();
        String lead = timetable ? "Separate timetable adjustment mentioned in this Metrolinx notice"
            : clauses.stream().map(RegionalAlertClassification.Impact::uncertainty).distinct()
                .collect(Collectors.joining(". "));
        List<String> ids = clauses.stream()
            .map(clause -> "regional-notice-" + safeId(noticeId(record.sourceId())) + "-" + safeId(clause.id()))
            .toList();
        return new DisplayNotice(
            record.sourceSystem(), record.sourceId(), record.lastSeenAt(),
            new NoticeDetail(
                ids.getFirst(), timetable ? "service-change" : "notice", "GO / UP", routes,
                EnglishClockTextFormatter.toTwelveHourClock(title),
                EnglishClockTextFormatter.toTwelveHourClock(lead + ". " + classification.description()),
                "", List.of(), List.of(), null, timetable ? "Timetable" : "Where or when unclear",
                spanStart(clauses, RegionalAlertClassification.Impact::start, RegionalAlertClassification.Impact::endExclusive),
                spanEnd(clauses, RegionalAlertClassification.Impact::start, RegionalAlertClassification.Impact::endExclusive),
                posted, null, SOURCE, timetable, null
            ),
            new LinkedHashSet<>(ids.subList(1, ids.size()))
        );
    }

    private NoticeDetail normalize(SourceRecord record, OffsetDateTime now) {
        return readNotice(record, now, false);
    }

    /**
     * The record as one notice. A GO service alert is its own notice only as a timetable announcement,
     * unless {@code wholeTrainNotice}: its other texts are told as alerts or clauses (see {@link #normalizeAll}).
     */
    private NoticeDetail readNotice(SourceRecord record, OffsetDateTime now, boolean wholeTrainNotice) {
        try {
            JsonNode message = objectMapper.readTree(record.rawPayload());
            if (MetrolinxSourceSystem.GO_GTFS_ALERTS.equals(record.sourceSystem())) {
                return normalizeGtfsNotice(record, message, now);
            }
            String title = text(message, "SubjectEnglish");
            String description = text(message, "BodyEnglish");
            if (title.isBlank() && description.isBlank()) return null;
            if (MetrolinxSourceSystem.GO_SERVICE_ALERTS.equals(record.sourceSystem()) && !wholeTrainNotice
                && !RegionalScheduleAnnouncement.matches(title, description)) return null;
            List<String> routes = values(message.path("Lines"), "Code").stream()
                .map(this::canonicalRouteCode)
                .distinct()
                .toList();
            List<StopDetail> stops = elements(message.path("Stops")).stream()
                .map(stop -> {
                    String code = text(stop, "Code");
                    return new StopDetail(code, riderFacingStopName(code, text(stop, "Name")));
                })
                .filter(stop -> !stop.stopId().isBlank() || !stop.stopName().isBlank())
                .toList();
            if (routes.isEmpty()) {
                routes = singleCatalogRoute(stops);
            }
            if (routes.isEmpty()) {
                routes = explicitlyNamedRoutes(title, description);
            }
            String sourceId = firstNonBlank(text(message, "Code"), record.sourceId());
            boolean schedule = RegionalScheduleAnnouncement.matches(title, description);
            String searchable = String.join(" ", title, description, text(message, "SubCategory")).toLowerCase(Locale.CANADA);
            OffsetDateTime updatedAt = parseTime(text(message, "PostedDateTime"), record.lastSeenAt());
            return new NoticeDetail(
                "regional-notice-" + safeId(schedule ? noticeId(sourceId) : sourceId), schedule ? "service-change" : classify(searchable), "GO / UP", routes,
                EnglishClockTextFormatter.toTwelveHourClock(firstNonBlank(title, "Metrolinx notice")),
                EnglishClockTextFormatter.toTwelveHourClock(description),
                stops.stream().map(StopDetail::stopName).filter(value -> !value.isBlank()).distinct().reduce((a, b) -> a + " to " + b).orElse(""),
                stops.stream().map(StopDetail::stopId).filter(value -> !value.isBlank()).toList(), stops,
                null, firstNonBlank(text(message, "SubCategory"), text(message, "Category")),
                null, null, updatedAt, null, SOURCE, schedule, null
            );
        } catch (Exception ignored) {
            return null;
        }
    }

    private NoticeDetail normalizeGtfsNotice(SourceRecord record, JsonNode entity, OffsetDateTime now) {
        JsonNode alert = entity.path("alert");
        if (entity.path("is_deleted").asBoolean(false) || !alert.isObject()) return null;
        String title = translation(alert.path("header_text"), "GO service notice");
        String description = translation(alert.path("description_text"), title);
        boolean schedule = RegionalScheduleAnnouncement.matches(title, description)
            && elements(alert.path("informed_entity")).stream()
                .anyMatch(node -> railRouteCode(text(node, "route_id")) != null);
        List<String> routes = elements(alert.path("informed_entity")).stream()
            .map(node -> schedule ? railRouteCode(text(node, "route_id")) : busRouteId(text(node, "route_id")))
            .filter(java.util.Objects::nonNull)
            .distinct()
            .toList();
        if (routes.isEmpty()) return null;

        List<JsonNode> periods = elements(alert.path("active_period"));
        OffsetDateTime startsAt = periods.stream().map(period -> epoch(period.get("start")))
            .filter(java.util.Objects::nonNull).min(OffsetDateTime::compareTo).orElse(null);
        OffsetDateTime endsAt = periods.stream().map(period -> epoch(period.get("end")))
            .filter(java.util.Objects::nonNull).max(OffsetDateTime::compareTo).orElse(null);
        if (endsAt != null && !endsAt.isAfter(now)) return null;

        String effect = text(alert, "effect");
        String cause = firstNonBlank(humanize(text(alert, "cause")), humanize(effect));
        String searchable = String.join(" ", title, description, effect, cause).toLowerCase(Locale.CANADA);
        return new NoticeDetail(
            "regional-notice-" + safeId(schedule ? noticeId(record.sourceId()) : record.sourceId()), schedule ? "service-change" : classifyBus(title, effect, searchable), schedule ? "GO / UP" : GO_BUS, routes,
            EnglishClockTextFormatter.toTwelveHourClock(title),
            EnglishClockTextFormatter.toTwelveHourClock(description),
            "", List.of(), List.of(), null, cause,
            startsAt, endsAt, record.lastSeenAt(), null, SOURCE, schedule, null
        );
    }

    private String validateCategory(String value) {
        if (value == null || value.isBlank()) return null;
        String category = value.toLowerCase(Locale.CANADA);
        if (!Set.copyOf(CATEGORIES).contains(category)) throw new IllegalArgumentException("Invalid category: " + value);
        return category;
    }

    /**
     * Metrolinx files delayed and cancelled buses under one effect, and the notice that a route is back
     * on schedule too, so the title tells them apart.
     */
    private String classifyBus(String title, String effect, String searchable) {
        if (!"SIGNIFICANT_DELAYS".equals(effect)) return classify(searchable);
        if (BUS_RESUMING.matcher(title).find()) return "notice";
        return BUS_CANCELLED.matcher(title).find() ? "trip-cancelled" : "delay";
    }

    private String classify(String value) {
        if (value.contains("no train service") || value.contains("no bus service") || value.contains("trains not running")) return "no-service";
        if (value.contains("bypass")) return "bypass";
        if (value.contains("detour")) return "detour";
        if (value.contains("construction") || value.contains("service change") || value.contains("service adjustment") || value.contains("closed")) return "service-change";
        return "notice";
    }

    private boolean matches(NoticeDetail notice, String query) {
        return fields(notice).stream().filter(java.util.Objects::nonNull)
            .anyMatch(value -> value.toLowerCase(Locale.CANADA).contains(query));
    }

    private List<String> fields(NoticeDetail notice) {
        List<String> fields = new ArrayList<>(List.of(notice.title(), notice.description(), notice.location()));
        fields.addAll(notice.routeIds());
        notice.stops().forEach(stop -> { fields.add(stop.stopId()); fields.add(stop.stopName()); });
        return fields;
    }

    private int compareTimes(OffsetDateTime left, OffsetDateTime right) {
        if (left == null && right == null) return 0;
        if (left == null) return 1;
        if (right == null) return -1;
        return left.compareTo(right);
    }

    private String label(String category) {
        return switch (category) {
            case "trip-cancelled" -> "Cancelled trips";
            case "delay" -> "Delays";
            case "service-change" -> "Service changes";
            case "bypass" -> "Bypasses";
            case "detour" -> "Detours";
            case "no-service" -> "No service";
            default -> "Notices";
        };
    }

    private OffsetDateTime parseTime(String value, OffsetDateTime fallback) {
        try {
            return value.isBlank() ? fallback : LocalDateTime.parse(value, SOURCE_TIME).atZone(TORONTO).toOffsetDateTime();
        } catch (DateTimeParseException ignored) {
            return fallback;
        }
    }

    private List<String> values(JsonNode array, String field) {
        return elements(array).stream().map(node -> text(node, field)).filter(value -> !value.isBlank()).distinct().toList();
    }

    private List<JsonNode> elements(JsonNode array) {
        if (array == null || !array.isArray()) return List.of();
        List<JsonNode> values = new ArrayList<>();
        array.forEach(values::add);
        return values;
    }

    private String text(JsonNode node, String field) {
        JsonNode value = node == null ? null : node.get(field);
        return value == null || value.isNull() ? "" : value.asText("").trim();
    }

    private String firstNonBlank(String first, String fallback) {
        return first == null || first.isBlank() ? fallback : first;
    }

    private static String noticeId(String sourceId) {
        var matcher = java.util.regex.Pattern.compile("(?i)^M0*(\\d+)$").matcher(sourceId);
        return matcher.matches() ? matcher.group(1) : sourceId;
    }

    private String railRouteCode(String sourceRouteId) {
        String[] parts = sourceRouteId.toUpperCase(Locale.CANADA).split("[-_:]");
        String code = parts[parts.length - 1];
        return RegionalNetworkCatalog.lineIdForSourceCode(code)
            .flatMap(RegionalNetworkCatalog::route).map(RegionalNetworkCatalog.Route::number).orElse(null);
    }

    private String canonicalRouteCode(String sourceCode) {
        return RegionalNetworkCatalog.lineIdForSourceCode(sourceCode)
            .flatMap(RegionalNetworkCatalog::route)
            .map(RegionalNetworkCatalog.Route::number)
            .orElse(sourceCode);
    }

    private String busRouteId(String sourceRouteId) {
        if (sourceRouteId == null || sourceRouteId.isBlank()) return null;
        java.util.regex.Matcher matcher = java.util.regex.Pattern
            .compile("(?:^|[-_:])(\\d{1,3}[A-Za-z]?)$")
            .matcher(sourceRouteId.trim());
        return matcher.find() ? matcher.group(1).toUpperCase(Locale.CANADA) : null;
    }

    private OffsetDateTime epoch(JsonNode value) {
        if (value == null || !value.canConvertToLong()) return null;
        return OffsetDateTime.ofInstant(java.time.Instant.ofEpochSecond(value.asLong()), java.time.ZoneOffset.UTC);
    }

    private String translation(JsonNode translated, String fallback) {
        List<JsonNode> translations = elements(translated.path("translation"));
        return translations.stream()
            .filter(value -> "en".equalsIgnoreCase(text(value, "language")))
            .map(value -> text(value, "text"))
            .filter(value -> !value.isBlank())
            .findFirst()
            .orElseGet(() -> translations.stream().map(value -> text(value, "text"))
                .filter(value -> !value.isBlank()).findFirst().orElse(fallback));
    }

    private String humanize(String value) {
        if (value == null || value.isBlank()) return "";
        String normalized = value.trim().replace('_', ' ').toLowerCase(Locale.CANADA);
        return normalized.substring(0, 1).toUpperCase(Locale.CANADA) + normalized.substring(1);
    }

    private String riderFacingStopName(String stopCode, String sourceName) {
        if (sourceName != null && !sourceName.isBlank() && !sourceName.equalsIgnoreCase(stopCode)) {
            return sourceName;
        }
        return RegionalNetworkCatalog.stationIdForStopCode(stopCode)
            .flatMap(RegionalNetworkCatalog::station)
            .map(station -> station.name() + " GO")
            .orElse(firstNonBlank(sourceName, stopCode));
    }

    private List<String> singleCatalogRoute(List<StopDetail> stops) {
        List<String> stationIds = stops.stream()
            .map(StopDetail::stopId)
            .map(RegionalNetworkCatalog::stationIdForStopCode)
            .flatMap(java.util.Optional::stream)
            .distinct()
            .toList();
        if (stationIds.isEmpty()) return List.of();
        List<String> routes = RegionalNetworkCatalog.routes().stream()
            .filter(route -> route.stationIds().containsAll(stationIds))
            .map(RegionalNetworkCatalog.Route::number)
            .toList();
        return routes.size() == 1 ? routes : List.of();
    }

    private List<String> explicitlyNamedRoutes(String title, String description) {
        String text = (title + " " + description).toLowerCase(Locale.CANADA);
        return RegionalNetworkCatalog.routes().stream()
            .filter(route -> text.contains(route.name().toLowerCase(Locale.CANADA) + " line")
                || ("UP".equals(route.number()) && text.contains("up express")))
            .map(RegionalNetworkCatalog.Route::number)
            .distinct()
            .toList();
    }

    private static String safeId(String value) {
        return value == null ? "unknown" : value.replaceAll("[^A-Za-z0-9_-]", "-");
    }
}
