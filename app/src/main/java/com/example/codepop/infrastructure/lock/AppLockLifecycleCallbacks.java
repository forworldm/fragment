package com.example.codepop.infrastructure.lock;

import android.app.Activity;
import android.app.Application;
import android.os.Bundle;
import android.os.SystemClock;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.example.codepop.application.lock.AppLockController;
import com.example.codepop.application.lock.ForegroundLockPolicy;

/** Adapts every activity start/stop pair, including configuration changes. */
public final class AppLockLifecycleCallbacks implements Application.ActivityLifecycleCallbacks {
    private final ForegroundLockPolicy policy = new ForegroundLockPolicy();
    private final AppLockController controller;

    public AppLockLifecycleCallbacks(AppLockController controller) {
        this.controller = controller;
    }

    @Override
    public void onActivityStarted(@NonNull Activity activity) {
        if (policy.onActivityStarted(SystemClock.elapsedRealtime())) {
            controller.lockNow();
        }
    }

    @Override
    public void onActivityStopped(@NonNull Activity activity) {
        policy.onActivityStopped(SystemClock.elapsedRealtime());
    }

    @Override
    public void onActivityCreated(@NonNull Activity activity, @Nullable Bundle state) {
    }

    @Override
    public void onActivityResumed(@NonNull Activity activity) {
    }

    @Override
    public void onActivityPaused(@NonNull Activity activity) {
    }

    @Override
    public void onActivitySaveInstanceState(@NonNull Activity activity, @NonNull Bundle state) {
    }

    @Override
    public void onActivityDestroyed(@NonNull Activity activity) {
    }
}
