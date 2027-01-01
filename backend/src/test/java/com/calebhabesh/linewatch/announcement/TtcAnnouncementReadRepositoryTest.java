package com.calebhabesh.linewatch.announcement;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.sql.ResultSet;
import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;

@ExtendWith(MockitoExtension.class)
class TtcAnnouncementReadRepositoryTest {
    private static final OffsetDateTime START = OffsetDateTime.parse("2026-12-01T10:00:00Z");
    private static final OffsetDateTime END = OffsetDateTime.parse("2026-12-01T16:00:00Z");
    private static final OffsetDateTime UPDATED = OffsetDateTime.parse("2026-12-01T12:00:00Z");

    @Mock
    private NamedParameterJdbcTemplate jdbc;

    @InjectMocks
    private TtcAnnouncementReadRepository repository;

    @Test
    @SuppressWarnings("unchecked")
    void findActiveOmitsRawPayloadFromSelectAndLeavesRawPayloadNull() throws Exception {
        ResultSet rs = mock(ResultSet.class);
        when(rs.getString("id")).thenReturn("ttc-ann-1");
        when(rs.getString("source_id")).thenReturn("site-wide:1");
        when(rs.getString("scope")).thenReturn("site-wide");
        when(rs.getString("title")).thenReturn("Fare payment update");
        when(rs.getString("description")).thenReturn("Tap on with contactless cards.");
        when(rs.getString("url")).thenReturn("https://www.ttc.ca/service-advisories/ann-1");
        when(rs.getObject("active_period_start", OffsetDateTime.class)).thenReturn(START);
        when(rs.getObject("active_period_end", OffsetDateTime.class)).thenReturn(END);
        when(rs.getObject("source_updated_at", OffsetDateTime.class)).thenReturn(UPDATED);

        when(jdbc.query(anyString(), any(SqlParameterSource.class), any(RowMapper.class))).thenAnswer(invocation -> {
            RowMapper<TtcAnnouncement> mapper = invocation.getArgument(2, RowMapper.class);
            return List.of(mapper.mapRow(rs, 0));
        });

        List<TtcAnnouncement> announcements = repository.findActive();

        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        verify(jdbc).query(sqlCaptor.capture(), any(SqlParameterSource.class), any(RowMapper.class));
        assertThat(sqlCaptor.getValue().toLowerCase())
            .contains("from ttc_announcements")
            .doesNotContain("raw_payload");

        assertThat(announcements).singleElement().isEqualTo(new TtcAnnouncement(
            "ttc-ann-1",
            "site-wide:1",
            "site-wide",
            "Fare payment update",
            "Tap on with contactless cards.",
            "https://www.ttc.ca/service-advisories/ann-1",
            START,
            END,
            UPDATED,
            null
        ));
    }
}
