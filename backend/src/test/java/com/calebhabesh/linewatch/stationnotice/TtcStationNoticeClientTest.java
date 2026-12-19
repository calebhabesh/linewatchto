package com.calebhabesh.linewatch.stationnotice;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import java.net.URI;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

class TtcStationNoticeClientTest {
    private static final URI SITEMAP = URI.create("https://www.ttc.ca/sitemap-1.xml");

    private final TtcStationNoticeMonitorProperties properties = new TtcStationNoticeMonitorProperties();

    @Test
    void readsASitemapLargerThanTheTtcsWithTheDefaultLimit() {
        String sitemap = "x".repeat(2_000_000);

        assertThat(fetch(sitemap)).isEqualTo(sitemap);
    }

    @Test
    void refusesAResponseOverTheLimit() {
        properties.setMaxResponseCharacters(10);

        assertThatThrownBy(() -> fetch("x".repeat(11)))
            .isInstanceOf(IllegalStateException.class)
            .hasMessageContaining("response limit");
    }

    private String fetch(String body) {
        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer.bindTo(builder).build()
            .expect(requestTo(SITEMAP))
            .andRespond(withSuccess(body, MediaType.APPLICATION_XML));
        return new TtcStationNoticeClient(builder.build(), properties).fetch(SITEMAP);
    }
}
