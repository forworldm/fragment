package com.example.codepop.application.lock;

/** Exponential cooldown policy limiting brute-force guesses on a 6-digit PIN. */
public final class PinAttemptPolicy {
    public static final int FREE_ATTEMPTS = 4;
    public static final long BASE_COOLDOWN_MS = 30_000L;
    public static final long MAX_COOLDOWN_MS = 300_000L;

    private PinAttemptPolicy() {
    }

    public static long cooldownForFailures(int failedAttempts) {
        if (failedAttempts <= FREE_ATTEMPTS) {
            return 0L;
        }
        int step = Math.min(failedAttempts - FREE_ATTEMPTS - 1, 4);
        long delay = BASE_COOLDOWN_MS << step;
        return Math.min(delay, MAX_COOLDOWN_MS);
    }

    public static long remainingCooldownMs(long lockedUntilMs, long nowMs) {
        if (lockedUntilMs <= 0L) {
            return 0L;
        }
        if (lockedUntilMs <= nowMs) {
            return 0L;
        }
        long remaining = lockedUntilMs - nowMs;
        if (remaining < 0L) {
            return MAX_COOLDOWN_MS;
        }
        // The controller anchors this restored duration to elapsed time once.
        return Math.min(remaining, MAX_COOLDOWN_MS);
    }
}
