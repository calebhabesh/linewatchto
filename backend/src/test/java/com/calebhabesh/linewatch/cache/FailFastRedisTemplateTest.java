package com.calebhabesh.linewatch.cache;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import io.lettuce.core.RedisCommandExecutionException;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.data.redis.RedisSystemException;
import org.springframework.data.redis.connection.RedisConnection;
import org.springframework.data.redis.connection.RedisConnectionFactory;

class FailFastRedisTemplateTest {
    private static final Duration RETRY = Duration.ofSeconds(1);

    private final AtomicLong clock = new AtomicLong(Long.MAX_VALUE - 5);
    private final AtomicInteger asked = new AtomicInteger();
    private final RedisConnectionFactory connections = mock(RedisConnectionFactory.class);
    private final FailFastRedisTemplate redis = new FailFastRedisTemplate(connections, RETRY, clock::get);

    @BeforeEach
    void connect() {
        when(connections.getConnection()).thenReturn(mock(RedisConnection.class));
    }

    @Test
    void asksOncePerRetryDelayWhileRedisFailsAndEveryTimeOnceItAnswers() {
        assertThatThrownBy(this::timeout).isInstanceOf(QueryTimeoutException.class);
        assertThatThrownBy(this::answer).isInstanceOf(FailFastRedisTemplate.SkippedException.class);
        assertThat(asked).hasValue(1);

        clock.addAndGet(RETRY.toNanos());
        assertThatThrownBy(this::timeout).isInstanceOf(QueryTimeoutException.class);
        assertThatThrownBy(this::answer).isInstanceOf(FailFastRedisTemplate.SkippedException.class);
        assertThat(asked).hasValue(2);

        clock.addAndGet(RETRY.toNanos());
        assertThat(answer()).isEqualTo("ok");
        assertThat(answer()).isEqualTo("ok");
        assertThat(asked).hasValue(4);
    }

    @Test
    void letsOneCallerTryWhileTheOthersGoWithoutRedis() {
        String result = redis.execute(connection -> {
            assertThatThrownBy(this::answer).isInstanceOf(FailFastRedisTemplate.SkippedException.class);
            return "tried";
        }, true);

        assertThat(result).isEqualTo("tried");
        assertThat(answer()).isEqualTo("ok");
    }

    @Test
    void anErrorReplyIsAnAnswer() {
        assertThatThrownBy(() -> redis.execute(connection -> {
            throw new RedisSystemException("refused", new RedisCommandExecutionException("MISCONF disk full"));
        }, true)).isInstanceOf(RedisSystemException.class);

        assertThat(answer()).isEqualTo("ok");
    }

    private String answer() {
        return redis.execute(connection -> {
            asked.incrementAndGet();
            return "ok";
        }, true);
    }

    private void timeout() {
        redis.execute(connection -> {
            asked.incrementAndGet();
            throw new QueryTimeoutException("no answer");
        }, true);
    }
}
