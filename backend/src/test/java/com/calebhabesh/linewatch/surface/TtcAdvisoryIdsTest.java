package com.calebhabesh.linewatch.surface;

import static org.assertj.core.api.Assertions.assertThat;

import com.calebhabesh.linewatch.ingestion.TtcFetchedRecord;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;

class TtcAdvisoryIdsTest {
    private static final String PAGES = "https://www.ttc.ca/service-advisories/Service-Changes/";
    private static final String ROSEDALE = PAGES + "82-Temporary-route-change-due-to-road-paving";
    private static final String LANSDOWNE = PAGES + "47-Temporary-route-change-due-to-storm-drain-installation";
    private static final String KIPLING = PAGES + "44-Temporary-route-change-due-to-Etobicoke-Lakeshore-Santa-Claus-Parade";

    @Test
    void aPlannedChangeKeepsItsIdWhenTheFeedRenumbersIt() {
        var before = idsByTitle(entity("105", "44", "Kipling", KIPLING), entity("106", "47", "Lansdowne", LANSDOWNE),
            entity("107", "82", "Rosedale", ROSEDALE));
        // The parade change is gone, so the others move up one.
        var after = idsByTitle(entity("105", "47", "Lansdowne", LANSDOWNE), entity("106", "82", "Rosedale", ROSEDALE));

        assertThat(before.values()).doesNotHaveDuplicates().allMatch(id -> id.matches("gtfsrt-advisory-[0-9a-f]{16}"));
        assertThat(after).containsEntry("Lansdowne", before.get("Lansdowne")).containsEntry("Rosedale", before.get("Rosedale"));
    }

    @Test
    void alertsKeepTheIdTheyShareWithLiveAlerts() {
        assertThat(idsByTitle(
            entity("81515", "29", "No link", null),
            entity("78198", "504", "Map image", "https://files.ttc.ca/public-images/public-image-639275929413969209.gif"),
            entity("81600", "29", "Alert with a page", ROSEDALE),
            entity("109", "29", "Unlinked change", null)
        )).containsExactlyInAnyOrderEntriesOf(Map.of(
            "No link", "gtfsrt-81515",
            "Map image", "gtfsrt-78198",
            "Alert with a page", "gtfsrt-81600",
            "Unlinked change", "gtfsrt-109"));
    }

    @Test
    void severalChangesOnOnePageAreToldApartInAnyOrder() {
        var first = entity("100", "501", "Queen", ROSEDALE);
        var second = entity("200", "31", "Greenwood", ROSEDALE);
        var ids = idsByTitle(first, second);
        assertThat(ids.values()).doesNotHaveDuplicates();
        assertThat(idsByTitle(entity("100", "31", "Greenwood", ROSEDALE), entity("101", "501", "Queen", ROSEDALE))).isEqualTo(ids);
    }

    @Test
    void thePageIsTheSameHoweverTheLinkIsWritten() {
        assertThat(TtcAdvisoryIds.advisoryPage(ROSEDALE)).isEqualTo(TtcAdvisoryIds.advisoryPage(
            "http://ttc.ca/service-advisories/Service-Changes/82-temporary-route-change-due-to-road-paving/?utm=feed"));
        assertThat(TtcAdvisoryIds.advisoryPage("https://www.ttc.ca/service-advisories/")).isNull();
        assertThat(TtcAdvisoryIds.advisoryPage("https://example.com/service-advisories/82")).isNull();
        assertThat(TtcAdvisoryIds.advisoryPage(null)).isNull();
    }

    private static Map<String, String> idsByTitle(String... entities) {
        List<TtcFetchedRecord> records = new ArrayList<>(new GtfsRtServiceAlertTextParser().parse(
            "header {\n  timestamp: 1796478900\n}\n" + String.join("\n", entities)));
        return TtcAdvisoryIds.stable(records).stream()
            .collect(Collectors.toMap(fetched -> fetched.record().title(), fetched -> fetched.record().id()));
    }

    private static String entity(String id, String route, String title, String url) {
        return """
            entity {
              id: "%s"
              alert {
                active_period {
                  start: 1796478900
                }
                informed_entity {
                  route_id: "%s"
                }
                effect: MODIFIED_SERVICE
                header_text {
                  translation {
                    text: "%s"
                  }
                }
                %s
              }
            }""".formatted(id, route, title, url == null ? "" : "url {\n translation {\n text: \"" + url + "\"\n }\n }");
    }
}
