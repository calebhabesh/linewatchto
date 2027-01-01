package com.calebhabesh.linewatch.push;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

@Timeout(30)
class PushServiceThrottleTest {
    private static final String APPLE = "https://web.push.apple.com/a";
    private static final PushDeliveryResult ACCEPTED = PushDeliveryResult.accepted(201);
    private static final PushDeliveryResult BUSY = PushDeliveryResult.failed(429, "Push service rejected the request.");

    private final PushServiceThrottle throttle = new PushServiceThrottle();
    private final AtomicInteger attempts = new AtomicInteger();

    @Test
    void waitsAsLongAsAskedAndSendsARefusedPushOnceMore() {
        long start = System.nanoTime();

        PushDeliveryResult result = throttle.send(APPLE, () ->
            attempts.incrementAndGet() == 1 ? BUSY.withRetryAfter(Duration.ofMillis(200)) : ACCEPTED);

        assertThat(result).isEqualTo(ACCEPTED);
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isGreaterThanOrEqualTo(Duration.ofMillis(200));
    }

    @Test
    void sendsOneAtATimeToAHostThatRefusedAndLeavesOtherHostsAlone() {
        throttle.send(APPLE, () -> BUSY);

        assertThat(mostTogether(APPLE)).isEqualTo(1);
        assertThat(mostTogether("https://fcm.googleapis.com/a")).isGreaterThan(1);
    }

    @Test
    void aHostThatKeepsRefusingIsNotWaitedForAgain() {
        for (int push = 0; push < 5; push++) {
            throttle.send(APPLE, () -> {
                attempts.incrementAndGet();
                return BUSY.withRetryAfter(Duration.ofMillis(100));
            });
        }

        assertThat(attempts).hasValue(6);
    }

    @Test
    void aLongWaitFailsAtOnceAsBefore() {
        PushDeliveryResult refused = BUSY.withRetryAfter(Duration.ofMinutes(5));

        assertThat(throttle.send(APPLE, () -> {
            attempts.incrementAndGet();
            return refused;
        })).isEqualTo(refused);
        assertThat(attempts).hasValue(1);
    }

    private int mostTogether(String endpoint) {
        AtomicInteger running = new AtomicInteger();
        AtomicInteger most = new AtomicInteger();
        List<CompletableFuture<Void>> sends = IntStream.range(0, 4).mapToObj(index -> CompletableFuture.runAsync(() ->
            throttle.send(endpoint, () -> {
                most.accumulateAndGet(running.incrementAndGet(), Math::max);
                try {
                    Thread.sleep(100);
                } catch (InterruptedException exception) {
                    throw new IllegalStateException(exception);
                }
                running.decrementAndGet();
                return ACCEPTED;
            }), task -> Thread.ofPlatform().start(task))).toList();
        sends.forEach(CompletableFuture::join);
        return most.get();
    }
}
