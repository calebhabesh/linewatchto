package com.calebhabesh.linewatch.cache;

import io.lettuce.core.RedisCommandExecutionException;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.LongSupplier;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;

/**
 * The template every Redis user shares, so an outage costs a request one short timeout rather than
 * one per operation. After a failure, operations are refused at once with {@link SkippedException};
 * each retry delay one caller tries Redis, and any answer opens it to everyone again.
 *
 * <p>Startup counts as unproven, so callers never queue behind each other's connection attempts.
 */
public class FailFastRedisTemplate extends StringRedisTemplate {
    private static final Logger log = LoggerFactory.getLogger(FailFastRedisTemplate.class);

    private final long retryDelayNanos;
    private final LongSupplier nanoTime;
    private final AtomicBoolean trying = new AtomicBoolean();
    private volatile boolean answering;
    private volatile boolean failureLogged;
    private volatile long retryAt;

    public FailFastRedisTemplate(RedisConnectionFactory connectionFactory, Duration retryDelay) {
        this(connectionFactory, retryDelay, System::nanoTime);
    }

    FailFastRedisTemplate(RedisConnectionFactory connectionFactory, Duration retryDelay, LongSupplier nanoTime) {
        super(connectionFactory);
        this.retryDelayNanos = retryDelay.toNanos();
        this.nanoTime = nanoTime;
        this.retryAt = nanoTime.getAsLong();
    }

    @Override
    public <T> @Nullable T execute(RedisCallback<T> action, boolean exposeConnection, boolean pipeline) {
        if (answering) {
            return attempt(action, exposeConnection, pipeline);
        }
        if (nanoTime.getAsLong() - retryAt < 0 || !trying.compareAndSet(false, true)) {
            throw new SkippedException();
        }
        try {
            // A caller that read the old retry time just before the last try ended must not try too.
            if (!answering && nanoTime.getAsLong() - retryAt < 0) {
                throw new SkippedException();
            }
            return attempt(action, exposeConnection, pipeline);
        } finally {
            trying.set(false);
        }
    }

    private <T> @Nullable T attempt(RedisCallback<T> action, boolean exposeConnection, boolean pipeline) {
        try {
            T result = super.execute(action, exposeConnection, pipeline);
            answered();
            return result;
        } catch (RuntimeException exception) {
            if (isErrorReply(exception)) {
                answered();
            } else {
                failed(exception);
            }
            throw exception;
        }
    }

    /** An error reply, such as a refused write, still means Redis is there and quick to answer. */
    private static boolean isErrorReply(RuntimeException exception) {
        return !(exception instanceof RedisConnectionFailureException)
            && exception.getCause() instanceof RedisCommandExecutionException;
    }

    private void answered() {
        if (!answering) {
            answering = true;
            if (failureLogged) {
                failureLogged = false;
                log.info("Redis is answering again");
            }
        }
    }

    private void failed(RuntimeException exception) {
        retryAt = nanoTime.getAsLong() + retryDelayNanos;
        answering = false;
        if (!failureLogged) {
            failureLogged = true;
            log.warn("Redis is not answering; working without it until it does", exception);
        }
    }

    /** Redis was not asked, because it failed a moment ago. The failure itself is already logged. */
    public static class SkippedException extends DataAccessResourceFailureException {
        SkippedException() {
            super("Redis skipped after a recent failure");
        }

        @Override
        public synchronized Throwable fillInStackTrace() {
            return this;
        }
    }
}
