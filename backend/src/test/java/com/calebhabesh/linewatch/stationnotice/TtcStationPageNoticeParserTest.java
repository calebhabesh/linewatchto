package com.calebhabesh.linewatch.stationnotice;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.calebhabesh.linewatch.stationnotice.TtcStationPageNoticeParser.DetectedNotice;
import java.net.URI;
import java.util.List;
import org.junit.jupiter.api.Test;

class TtcStationPageNoticeParserTest {
    private static final URI PAGE = URI.create("https://www.ttc.ca/subway-stations/example-station");
    private final TtcStationPageNoticeParser parser = new TtcStationPageNoticeParser();

    @Test
    void keepsTheWordsParagraphsAndOfficialDetailLink() {
        assertThat(parse(box("""
            <p><strong>Please note:</strong> The lot at Example&nbsp;Station
               closes soon.</p>
            <p>See <a href="/riding-the-ttc/parking">the parking page.</a></p>
            """))).containsExactly(new DetectedNotice(
                "",
                "Please note: The lot at Example Station closes soon.\n\nSee the parking page.",
                "https://www.ttc.ca/riding-the-ttc/parking"
            ));
    }

    @Test
    void readsEveryBoxOnThePageInOrder() {
        assertThat(parse(box("<p>The west entrance is closed.</p>")
            + "<h3>Parking</h3>" + box("<strong>Use the north lot for the elevator.</strong>")))
            .extracting(DetectedNotice::text)
            .containsExactly("The west entrance is closed.", "Use the north lot for the elevator.");
    }

    @Test
    void takesABoldFirstParagraphAsTheHeading() {
        DetectedNotice notice = parse(box("""
            <p><strong>Boarding at Example Station</strong></p><p>Follow the posted signs.</p><br />
            """)).getFirst();

        assertThat(notice.heading()).isEqualTo("Boarding at Example Station");
        assertThat(notice.text()).isEqualTo("Follow the posted signs.");
        assertThat(notice.detailUrl()).isEqualTo(PAGE.toString());
    }

    @Test
    void readsTextOutsideParagraphsAndDropsAPointerToALinkItCannotShow() {
        assertThat(parse(box("""
            <span>Route 1 boards at Other Station.</span>
            <p><a href="https://cdn.ttc.ca/map">Click here</a> to see a map.</p>
            """))).extracting(DetectedNotice::text).containsExactly("Route 1 boards at Other Station.");
    }

    @Test
    void doesNotTreatOrdinaryStationContentAsANotice() {
        assertThat(parse("<div class='component rich-text'><div class='component-content'><p>Overview</p></div></div>"))
            .isEmpty();
    }

    @Test
    void aPageWithoutStationSectionsIsAFailedReadNotAnEmptyOne() {
        assertThatThrownBy(() -> parser.parse("<main><h1>Temporarily unavailable</h1></main>", PAGE))
            .isInstanceOf(IllegalStateException.class);
    }

    private List<DetectedNotice> parse(String body) {
        return parser.parse("<main>" + body + "<h2 class='subway-station-heading'>Station features</h2></main>", PAGE);
    }

    private String box(String content) {
        return "<div class='component rich-text u-p u-bt--red o-grid__col'><div class='component-content'>"
            + content + "</div></div>";
    }
}
