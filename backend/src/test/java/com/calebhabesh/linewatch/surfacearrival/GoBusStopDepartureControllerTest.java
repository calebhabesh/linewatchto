package com.calebhabesh.linewatch.surfacearrival;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class GoBusStopDepartureControllerTest {
    private final GoBusStopDepartureService service = mock(GoBusStopDepartureService.class);
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new GoBusStopDepartureController(service)).build();

    @Test
    void unknownStopIsNotFound() throws Exception {
        when(service.departures("1")).thenReturn(Optional.empty());
        mvc.perform(get("/api/regional/bus-stops/1/departures")).andExpect(status().isNotFound());
    }
}
