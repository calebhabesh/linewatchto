package com.calebhabesh.linewatch.stationnotice;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.jsoup.nodes.Node;
import org.jsoup.nodes.TextNode;
import org.springframework.stereotype.Component;

/** Reads the red-bordered notice boxes of a TTC station page, in page order and in the TTC's own words. */
@Component
public class TtcStationPageNoticeParser {
    static final String PARAGRAPH_BREAK = "\n\n";
    private static final int MAX_NOTICE_CHARACTERS = 8_000;
    private static final int MAX_HEADING_CHARACTERS = 300;

    /**
     * A page may hold several boxes: one at its top, others beside the section they are about.
     *
     * @throws IllegalStateException when the page is not a station page as we know it, so that a changed
     *     layout counts as a failed read and never as every notice being taken down
     */
    public List<DetectedNotice> parse(String html, URI stationPageUri) {
        Document document = Jsoup.parse(html == null ? "" : html, stationPageUri.toString());
        if (document.selectFirst(".subway-station-heading") == null) {
            throw new IllegalStateException("TTC station page has no station sections");
        }
        return document.select(".component.rich-text[class*=u-bt--red] .component-content").stream()
            .map(content -> read(content, stationPageUri))
            .filter(notice -> !notice.text().isBlank())
            .distinct()
            .toList();
    }

    private DetectedNotice read(Element content, URI stationPageUri) {
        List<String> paragraphs = new ArrayList<>();
        StringBuilder open = new StringBuilder();
        collect(content, open, paragraphs);
        flush(open, paragraphs);
        // "Click here to see a map": the words are of no use without the link inside them.
        paragraphs.removeIf(paragraph -> paragraph.regionMatches(true, 0, "click here", 0, 10));

        String heading = heading(content, paragraphs);
        if (!heading.isEmpty()) paragraphs.removeFirst();
        String text = String.join(PARAGRAPH_BREAK, paragraphs);
        if (text.length() > MAX_NOTICE_CHARACTERS) text = text.substring(0, MAX_NOTICE_CHARACTERS).trim();

        String detailUrl = content.select("a[href]").stream()
            .map(link -> link.absUrl("href"))
            .filter(value -> value.startsWith("https://www.ttc.ca/"))
            .findFirst()
            .orElse(stationPageUri.toString());
        return new DetectedNotice(heading, text, detailUrl);
    }

    /** The first paragraph when the TTC set all of it in bold over more text, else empty. */
    private String heading(Element content, List<String> paragraphs) {
        if (paragraphs.size() < 2 || paragraphs.getFirst().length() > MAX_HEADING_CHARACTERS) return "";
        Element bold = content.selectFirst("h2, h3, h4, strong, b");
        return bold != null && clean(bold.text()).equals(paragraphs.getFirst()) ? paragraphs.getFirst() : "";
    }

    private void collect(Node node, StringBuilder open, List<String> paragraphs) {
        for (Node child : node.childNodes()) {
            if (child instanceof TextNode text) {
                open.append(text.getWholeText());
            } else if (child instanceof Element element && element.isBlock()) {
                flush(open, paragraphs);
                collect(element, open, paragraphs);
                flush(open, paragraphs);
            } else if (child instanceof Element element) {
                if (element.normalName().equals("br")) open.append(' ');
                collect(element, open, paragraphs);
            }
        }
    }

    private void flush(StringBuilder open, List<String> paragraphs) {
        String paragraph = clean(open.toString());
        if (!paragraph.isEmpty()) paragraphs.add(paragraph);
        open.setLength(0);
    }

    private String clean(String value) {
        return value.replace('\u00a0', ' ').replaceAll("\\s+", " ").trim();
    }

    /** @param heading the TTC's own heading, empty when it gave none */
    public record DetectedNotice(String heading, String text, String detailUrl) {}
}
