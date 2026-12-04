package com.calebhabesh.linewatch.noticehistory;

import com.calebhabesh.linewatch.surface.SurfaceRouteCopies;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * One text a Service Notices panel lists more than once: the same title (route names aside), body,
 * place and direction under several notice IDs, for one service (bus and streetcar or train copies stay
 * apart for the panel's service filter). Routes and dates are not compared, since a card per route or
 * per date of one notice is how every repeat so far looked.
 */
public record RepeatedNotice(List<String> noticeIds, List<String> routeIds, String title) {
    static List<RepeatedNotice> find(List<NoticeHistorySnapshot> notices) {
        Map<List<String>, List<NoticeHistorySnapshot>> byText = notices.stream().collect(Collectors.groupingBy(
            notice -> List.of(comparable(notice.routeType()), SurfaceRouteCopies.comparableTitle(notice.title()),
                comparable(notice.description()), comparable(notice.location()), comparable(notice.direction())),
            LinkedHashMap::new, Collectors.toList()));
        return byText.values().stream()
            .filter(repeats -> repeats.stream().map(NoticeHistorySnapshot::key).distinct().count() > 1)
            .map(repeats -> new RepeatedNotice(
                repeats.stream().map(NoticeHistorySnapshot::key).distinct().sorted().toList(),
                repeats.stream().map(NoticeHistorySnapshot::routeIds).flatMap(Collection::stream).distinct().sorted().toList(),
                repeats.getFirst().title()))
            .toList();
    }

    private static String comparable(String value) {
        return value == null ? "" : value.toLowerCase(Locale.CANADA).replaceAll("\\s+", "");
    }
}
