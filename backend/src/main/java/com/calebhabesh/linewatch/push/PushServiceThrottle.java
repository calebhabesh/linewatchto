package com.calebhabesh.linewatch.push;

import java.net.URI;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Supplier;

/**
 * Keeps side-by-side sends polite. When a push service answers 429 or 503, pushes to that host go one at
 * a time for as long as it asked, at least a minute. A push refused before that slowdown is also sent once
 * more if the asked wait is short, because a current alert whose send failed is not sent again later.
 */
final class PushServiceThrottle {
    static final Duration LONGEST_WAIT = Duration.ofSeconds(10);
    private static final Duration SHORTEST_SLOWDOWN = Duration.ofMinutes(1);
    private static final Duration LONGEST_SLOWDOWN = Duration.ofHours(1);

    private final Map<String, Host> hosts = new ConcurrentHashMap<>();

    PushDeliveryResult send(String endpoint, Supplier<PushDeliveryResult> push) {
        Host host = hosts.computeIfAbsent(hostOf(endpoint), name -> new Host());
        boolean oneAtATime = host.slowed();
        PushDeliveryResult result = oneAtATime ? host.alone(push) : push.get();
        if (!result.throttled()) return result;
        host.slowDown(result.retryAfter());
        Duration wait = result.retryAfter();
        if (oneAtATime || wait == null || wait.compareTo(LONGEST_WAIT) > 0) return result;
        try {
            Thread.sleep(wait);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            return result;
        }
        return host.alone(push);
    }

    private static String hostOf(String endpoint) {
        try {
            String host = URI.create(endpoint).getHost();
            return host == null ? "" : host;
        } catch (IllegalArgumentException | NullPointerException exception) {
            return "";
        }
    }

    private static final class Host {
        private final ReentrantLock turn = new ReentrantLock(true);
        private volatile long slowUntil = System.nanoTime();

        boolean slowed() {
            return slowUntil - System.nanoTime() > 0;
        }

        synchronized void slowDown(Duration asked) {
            Duration slowdown = asked == null || asked.compareTo(SHORTEST_SLOWDOWN) < 0 ? SHORTEST_SLOWDOWN
                : asked.compareTo(LONGEST_SLOWDOWN) > 0 ? LONGEST_SLOWDOWN : asked;
            long until = System.nanoTime() + slowdown.toNanos();
            if (until - slowUntil > 0) slowUntil = until;
        }

        PushDeliveryResult alone(Supplier<PushDeliveryResult> push) {
            turn.lock();
            try {
                return push.get();
            } finally {
                turn.unlock();
            }
        }
    }
}
