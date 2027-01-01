package com.calebhabesh.linewatch.cache;

import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import java.time.Duration;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Predicate;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

@Service
public class DashboardCacheService {
    private static final Logger log = LoggerFactory.getLogger(DashboardCacheService.class);
    private static final String PREFIX = "linewatch:dashboard:v1:";
    /**
     * Reliability ranges that end before yesterday. Kept outside {@link #PREFIX} so ingestion
     * success, which evicts the dashboard keys, leaves them alone; the nightly derive evicts them
     * per network through {@link #evictClosedReliabilityRanges(String)}.
     */
    private static final String CLOSED_RELIABILITY_PREFIX = "linewatch:reliability-closed:v1:";

    private final StringRedisTemplate redis;
    private final ObjectMapper objectMapper;
    private final DashboardCacheProperties properties;
    private final ConcurrentMap<String, CompletableFuture<Object>> inFlight = new ConcurrentHashMap<>();
    /**
     * Key patterns whose eviction Redis has not confirmed, with the number of the latest request.
     * Until this is empty nothing is read from or written to Redis: entries from before an outage
     * can outlive it by up to six hours, and must not come back as current.
     */
    private final ConcurrentMap<String, Long> unconfirmedEvictions = new ConcurrentHashMap<>();
    private final AtomicLong evictionRequests = new AtomicLong();
    private final ReentrantLock evicting = new ReentrantLock();

    public DashboardCacheService(
        StringRedisTemplate redis,
        ObjectMapper objectMapper,
        DashboardCacheProperties properties
    ) {
        this.redis = redis;
        this.objectMapper = objectMapper;
        this.properties = properties;
    }

    /** An eviction the last process could not finish is forgotten with it, so start from empty. */
    @PostConstruct
    void evictLeftoversOnFirstUse() {
        requestEviction(PREFIX + "*");
        requestEviction(CLOSED_RELIABILITY_PREFIX + "*");
    }

    public <T> T getOrCompute(String key, TypeReference<T> type, Duration ttl, Supplier<T> supplier) {
        return getOrComputeIf(key, type, ttl, value -> true, supplier);
    }

    public <T> T getOrComputeIf(
        String key,
        TypeReference<T> type,
        Duration ttl,
        Predicate<T> shouldCache,
        Supplier<T> supplier
    ) {
        return getOrComputeRedisKey(PREFIX + key, type, ttl, shouldCache, supplier);
    }

    /**
     * Caches a closed reliability range for {@code networkId}: evicted by the nightly derive for
     * that network, never by ingestion success.
     */
    public <T> T getOrComputeClosedReliability(
        String networkId,
        String key,
        TypeReference<T> type,
        Duration ttl,
        Supplier<T> supplier
    ) {
        return getOrComputeRedisKey(
            CLOSED_RELIABILITY_PREFIX + networkId + ":" + key, type, ttl, value -> true, supplier);
    }

    private <T> T getOrComputeRedisKey(
        String redisKey,
        TypeReference<T> type,
        Duration ttl,
        Predicate<T> shouldCache,
        Supplier<T> supplier
    ) {
        if (!properties.isEnabled() || ttl == null || ttl.isNegative() || ttl.isZero()) {
            return supplier.get();
        }
        T cached = readCached(redisKey, type, shouldCache);
        if (cached != null) {
            return cached;
        }

        CompletableFuture<Object> computation = new CompletableFuture<>();
        CompletableFuture<Object> existing = inFlight.putIfAbsent(redisKey, computation);
        if (existing != null) {
            onInFlightJoined(redisKey);
            return await(existing);
        }

        try {
            // The cache may have been populated between the first read and winning
            // the in-process single-flight slot.
            cached = readCached(redisKey, type, shouldCache);
            if (cached != null) {
                computation.complete(cached);
                return cached;
            }

            T computed = supplier.get();
            if (shouldCache.test(computed) && evictionsConfirmed()) {
                try {
                    redis.opsForValue().set(
                        redisKey,
                        objectMapper.writeValueAsString(computed),
                        ttl
                    );
                } catch (FailFastRedisTemplate.SkippedException skipped) {
                    // Already logged when Redis failed.
                } catch (Exception exception) {
                    log.warn("Dashboard cache write failed for key {}", redisKey, exception);
                }
            }
            computation.complete(computed);
            return computed;
        } catch (RuntimeException | Error failure) {
            computation.completeExceptionally(failure);
            throw failure;
        } finally {
            inFlight.remove(redisKey, computation);
        }
    }

    private <T> T readCached(
        String redisKey,
        TypeReference<T> type,
        Predicate<T> shouldCache
    ) {
        if (!evictionsConfirmed()) {
            return null;
        }
        try {
            String cached = redis.opsForValue().get(redisKey);
            if (cached == null || cached.isBlank()) {
                return null;
            }
            T value = objectMapper.readValue(cached, type);
            return value != null && shouldCache.test(value) ? value : null;
        } catch (FailFastRedisTemplate.SkippedException skipped) {
            return null;
        } catch (Exception exception) {
            log.warn("Dashboard cache read failed for key {}", redisKey, exception);
            return null;
        }
    }

    @SuppressWarnings("unchecked")
    private <T> T await(CompletableFuture<Object> computation) {
        try {
            return (T) computation.join();
        } catch (CompletionException exception) {
            Throwable cause = exception.getCause();
            if (cause instanceof RuntimeException runtimeException) {
                throw runtimeException;
            }
            if (cause instanceof Error error) {
                throw error;
            }
            throw new IllegalStateException("Dashboard cache computation failed", cause);
        }
    }

    public void evictDashboard() {
        evict(PREFIX + "*");
    }

    /** Evicts {@code networkId}'s closed reliability ranges, or every network's when null. */
    public void evictClosedReliabilityRanges(String networkId) {
        evict(CLOSED_RELIABILITY_PREFIX + (networkId == null ? "" : networkId + ":") + "*");
    }

    private void evict(String pattern) {
        if (!properties.isEnabled()) {
            return;
        }
        requestEviction(pattern);
        evictionsConfirmed();
    }

    private void requestEviction(String pattern) {
        unconfirmedEvictions.put(pattern, evictionRequests.incrementAndGet());
    }

    /**
     * Whether every requested eviction has reached Redis, first trying the ones that have not. A
     * caller that finds another one evicting does not wait: it gets false and goes without Redis.
     */
    private boolean evictionsConfirmed() {
        if (unconfirmedEvictions.isEmpty()) {
            return true;
        }
        if (!evicting.tryLock()) {
            return false;
        }
        try {
            for (Map.Entry<String, Long> eviction : Map.copyOf(unconfirmedEvictions).entrySet()) {
                Set<String> keys = redis.keys(eviction.getKey());
                if (keys != null && !keys.isEmpty()) {
                    redis.delete(keys);
                }
                // Stays when it was requested again meanwhile: these keys may be older than that.
                unconfirmedEvictions.remove(eviction.getKey(), eviction.getValue());
            }
        } catch (FailFastRedisTemplate.SkippedException skipped) {
            // Already logged when Redis failed.
        } catch (Exception exception) {
            log.warn("Dashboard cache eviction failed; the cache stays unused until it succeeds", exception);
        } finally {
            evicting.unlock();
        }
        return unconfirmedEvictions.isEmpty();
    }

    void onInFlightJoined(String redisKey) {
        // Package-private hook for tests to observe a concurrent caller joining an in-flight computation.
    }
}
