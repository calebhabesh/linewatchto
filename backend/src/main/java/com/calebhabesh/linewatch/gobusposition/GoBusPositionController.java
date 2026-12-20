package com.calebhabesh.linewatch.gobusposition;

import com.calebhabesh.linewatch.streetcarposition.BusPositionResponses;
import com.calebhabesh.linewatch.streetcarposition.BusPositionResponses.Bounds;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Live GO bus positions (plan 13, S9). The GO/UP Map View asks only for the area it shows, or, while a
 * GO bus route panel is open, for that route's buses wherever they are ({@code route}).
 */
@RestController
@RequestMapping("/api/regional/buses")
public class GoBusPositionController {
    private final GoBusPositionService service;

    public GoBusPositionController(GoBusPositionService service) {
        this.service = service;
    }

    @GetMapping("/positions")
    public ResponseEntity<GoBusPositionResponses.PositionsResponse> positions(
        @RequestParam(name = "bbox", required = false) String bbox,
        @RequestParam(name = "route", required = false) String route
    ) {
        Bounds bounds;
        try {
            bounds = bbox == null || bbox.isBlank() ? null : Bounds.parse(bbox);
        } catch (IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid bbox");
        }
        String routeFilter;
        try {
            routeFilter = BusPositionResponses.routeFilter(route);
        } catch (IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid route");
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.positions(bounds, routeFilter));
    }
}
