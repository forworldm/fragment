package com.example.codepop.application.lock;

/** Separates persisted wall time from elapsed time used for in-process deadlines. */
public interface LockClock {
    long wallTimeMillis();

    long elapsedRealtimeMillis();
}
