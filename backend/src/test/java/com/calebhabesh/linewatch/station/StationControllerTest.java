package com.calebhabesh.linewatch.station;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

class StationControllerTest {
    private final StationService service = mock(StationService.class);
    private final StationController controller = new StationController(service);

    @Test
    void stationReturnsDetailUncachedForKnownStation() {
        StationResponses.StationDetailResponse detail = mock(StationResponses.StationDetailResponse.class);
        when(service.stationDetail("union")).thenReturn(detail);

        ResponseEntity<StationResponses.StationDetailResponse> response = controller.station("union");

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getHeaders().getCacheControl()).isEqualTo("no-store");
        assertThat(response.getBody()).isSameAs(detail);
    }

    @Test
    void stationReturnsNotFoundUncachedForUnknownStation() {
        when(service.stationDetail("missing")).thenThrow(new StationNotFoundException("missing"));

        ResponseEntity<StationResponses.StationDetailResponse> response = controller.station("missing");

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(response.getHeaders().getCacheControl()).isEqualTo("no-store");
        assertThat(response.getBody()).isNull();
    }
}
