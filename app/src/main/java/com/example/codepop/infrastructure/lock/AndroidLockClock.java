package com.example.codepop.infrastructure.lock;

import android.os.SystemClock;

import com.example.codepop.application.lock.LockClock;

public final class AndroidLockClock implements LockClock {
    @Override
    public long wallTimeMillis() {
        return System.currentTimeMillis();
    }

    @Override
    public long elapsedRealtimeMillis() {
        return SystemClock.elapsedRealtime();
    }
}
