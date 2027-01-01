package com.calebhabesh.linewatch.account;

import com.calebhabesh.linewatch.station.StationRepository;
import com.calebhabesh.linewatch.station.StationResponses;
import com.calebhabesh.linewatch.station.StationService;
import com.calebhabesh.linewatch.regional.RegionalNetworkCatalog;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SavedStationService {
    private static final String TTC_NETWORK_ID = "ttc";
    private static final int MAX_STATION_ID_LENGTH = 80;

    private final SavedStationRepository savedStationRepository;
    private final StationRepository stationRepository;
    private final StationService stationService;
    private final Clock clock;

    public SavedStationService(
        SavedStationRepository savedStationRepository,
        StationRepository stationRepository,
        StationService stationService,
        Clock clock
    ) {
        this.savedStationRepository = savedStationRepository;
        this.stationRepository = stationRepository;
        this.stationService = stationService;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public SavedStationResponses.SavedStationListResponse list(AccountEntity account) {
        List<SavedStationEntity> savedStations =
            savedStationRepository.findByAccountIdOrderByCreatedAtDesc(account.getId());
        boolean hasTtcStation = savedStations.stream()
            .anyMatch(saved -> TTC_NETWORK_ID.equals(saved.getNetworkId()));
        Map<String, StationResponses.StationSummaryResponse> summariesById = hasTtcStation
            ? stationSummariesById()
            : Map.of();

        List<SavedStationResponses.SavedStationResponse> responses = savedStations.stream()
            .map(saved -> new SavedStationResponses.SavedStationResponse(
                saved.getNetworkId(),
                requireSummary(summariesById, saved.getNetworkId(), saved.getStationId()),
                saved.getCreatedAt()
            ))
            .toList();
        return new SavedStationResponses.SavedStationListResponse(responses);
    }

    @Transactional
    public SavedStationResponses.SaveResult save(AccountEntity account, String rawNetworkId, String rawStationId) {
        String networkId = validateNetworkId(rawNetworkId);
        String stationId = validateStationId(rawStationId);
        if (!stationExists(networkId, stationId)) {
            throw new AccountException(HttpStatus.NOT_FOUND, "unknown_station", "Station was not found.");
        }

        Instant now = clock.instant();
        boolean created = savedStationRepository.insertIfAbsent(account.getId(), networkId, stationId, now) > 0;
        SavedStationEntity saved = savedStationRepository
            .findByAccountIdAndNetworkIdAndStationId(account.getId(), networkId, stationId)
            .orElseThrow(() -> new IllegalStateException("Saved station insert did not produce a readable row."));
        StationResponses.StationSummaryResponse summary = requireSummary(
            TTC_NETWORK_ID.equals(networkId) ? stationSummariesById() : Map.of(),
            networkId,
            stationId
        );

        return new SavedStationResponses.SaveResult(
            new SavedStationResponses.SavedStationResponse(networkId, summary, saved.getCreatedAt()),
            created
        );
    }

    @Transactional
    public void delete(AccountEntity account, String rawNetworkId, String rawStationId) {
        String networkId = validateNetworkId(rawNetworkId);
        String stationId = validateStationId(rawStationId);
        savedStationRepository.deleteByAccountIdAndNetworkIdAndStationId(account.getId(), networkId, stationId);
    }

    private Map<String, StationResponses.StationSummaryResponse> stationSummariesById() {
        return stationService.stationSummaries().stations().stream()
            .collect(Collectors.toMap(StationResponses.StationSummaryResponse::id, Function.identity()));
    }

    private StationResponses.StationSummaryResponse requireSummary(
        Map<String, StationResponses.StationSummaryResponse> summariesById,
        String networkId,
        String stationId
    ) {
        StationResponses.StationSummaryResponse summary = TTC_NETWORK_ID.equals(networkId)
            ? summariesById.get(stationId)
            : RegionalNetworkCatalog.station(stationId).orElse(null);
        if (summary == null) {
            throw new IllegalStateException("Saved station references an unavailable station: " + stationId);
        }
        return summary;
    }

    private boolean stationExists(String networkId, String stationId) {
        return TTC_NETWORK_ID.equals(networkId)
            ? stationRepository.existsById(stationId)
            : RegionalNetworkCatalog.station(stationId).isPresent();
    }

    private String validateNetworkId(String rawNetworkId) {
        String networkId = rawNetworkId == null ? TTC_NETWORK_ID : rawNetworkId.trim().toLowerCase();
        if (!TTC_NETWORK_ID.equals(networkId) && !RegionalNetworkCatalog.NETWORK_ID.equals(networkId)) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "invalid_network", "Choose a supported transit network.");
        }
        return networkId;
    }

    private String validateStationId(String rawStationId) {
        String stationId = rawStationId == null ? "" : rawStationId.trim();
        if (stationId.isBlank()) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "invalid_station", "Choose a station.");
        }
        if (stationId.length() > MAX_STATION_ID_LENGTH) {
            throw new AccountException(
                HttpStatus.BAD_REQUEST,
                "invalid_station",
                "Station id must be 80 characters or less."
            );
        }
        return stationId;
    }
}
