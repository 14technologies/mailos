package com.fourteen.mailos;

/** Process-local throttle for one serial registration executor. Fingerprints change on sign-in,
 * server or FCM token rotation, so a new registration never waits for a stale cooldown. */
final class FcmRegistrationThrottle {
    private static final long SUCCESS_INTERVAL_MS = 30 * 60 * 1000L;
    private static final long FAILURE_INTERVAL_MS = 60 * 1000L;
    private String fingerprint;
    private long nextAttempt;

    boolean shouldAttempt(String fingerprint, long now) {
        return !fingerprint.equals(this.fingerprint) || now >= nextAttempt;
    }

    void record(String fingerprint, long now, boolean success) {
        this.fingerprint = fingerprint;
        this.nextAttempt = now + (success ? SUCCESS_INTERVAL_MS : FAILURE_INTERVAL_MS);
    }
}
