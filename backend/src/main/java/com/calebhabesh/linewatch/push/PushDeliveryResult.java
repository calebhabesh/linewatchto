package com.calebhabesh.linewatch.push;

import java.time.Duration;

/** {@code retryAfter}: how long the push service asked us to wait, when it refused a push for sending too fast. */
public record PushDeliveryResult(String status, Integer httpStatus, String message, Duration retryAfter) {
    public PushDeliveryResult(String status, Integer httpStatus, String message) {
        this(status, httpStatus, message, null);
    }

    public static PushDeliveryResult accepted(int httpStatus) {
        return new PushDeliveryResult("accepted", httpStatus, null);
    }

    public static PushDeliveryResult gone(int httpStatus) {
        return new PushDeliveryResult("gone", httpStatus, "Subscription is no longer valid.");
    }

    public static PushDeliveryResult skipped(String message) {
        return new PushDeliveryResult("skipped", null, message);
    }

    public static PushDeliveryResult failed(Integer httpStatus, String message) {
        return new PushDeliveryResult("failed", httpStatus, message);
    }

    public PushDeliveryResult withRetryAfter(Duration retryAfter) {
        return new PushDeliveryResult(status, httpStatus, message, retryAfter);
    }

    /** The push service refused the push because it is busy or we send too fast. */
    public boolean throttled() {
        return "failed".equals(status) && httpStatus != null && (httpStatus == 429 || httpStatus == 503);
    }

    public boolean accepted() {
        return "accepted".equals(status);
    }

    public boolean invalidSubscription() {
        return "gone".equals(status);
    }
}
