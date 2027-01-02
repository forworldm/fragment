package com.example.codepop.application.lock;

/** Tracks paired activity starts and stops using a monotonic clock. */
public final class ForegroundLockPolicy {
    public static final long BACKGROUND_GRACE_MS = 30_000L;

    private int startedActivities;
    private long backgroundedAtMs;
    private boolean backgrounded;

    public boolean onActivityStarted(long elapsedMs) {
        boolean relock = startedActivities == 0 && backgrounded
                && elapsedMs - backgroundedAtMs >= BACKGROUND_GRACE_MS;
        startedActivities++;
        backgrounded = false;
        return relock;
    }

    public void onActivityStopped(long elapsedMs) {
        if (startedActivities == 0) {
            return;
        }
        startedActivities--;
        if (startedActivities == 0) {
            backgroundedAtMs = elapsedMs;
            backgrounded = true;
        }
    }
}
