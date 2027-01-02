package com.example.codepop.application.lock;

import java.util.Arrays;

/** Owns authentication state; credential and persistence operations run off the UI thread. */
public final class AppLockController {
    public enum PinState { DISABLED, ENABLED, UNAVAILABLE }

    public static final class VerifyResult {
        public final boolean success;
        public final long remainingCooldownMs;

        VerifyResult(boolean success, long remainingCooldownMs) {
            this.success = success;
            this.remainingCooldownMs = remainingCooldownMs;
        }
    }

    private final PinLockStore store;
    private final LockClock clock;
    private final Object stateLock = new Object();
    private final Object operationLock = new Object();
    private PinState pinState;
    private boolean biometricEnabled;
    private boolean locked;
    private int failedAttempts;
    private long cooldownStartedMs;
    private long cooldownDurationMs;
    private boolean metadataLoaded;

    public AppLockController(PinLockStore store, LockClock clock) {
        this.store = store;
        this.clock = clock;
        loadMetadata();
        locked = isPinEnabled();
    }

    private void loadMetadata() {
        try {
            PinState state = store.hasVerifier() ? PinState.ENABLED : PinState.DISABLED;
            boolean configured = state != PinState.DISABLED;
            boolean biometric = configured && store.isBiometricEnabled();
            int failures = configured ? Math.max(0, store.getFailedAttempts()) : 0;
            long duration = configured ? PinAttemptPolicy.remainingCooldownMs(
                    store.getLockedUntilMs(), clock.wallTimeMillis()) : 0L;
            synchronized (stateLock) {
                pinState = state;
                biometricEnabled = biometric;
                failedAttempts = failures;
                cooldownDurationMs = duration;
                cooldownStartedMs = clock.elapsedRealtimeMillis();
                metadataLoaded = true;
            }
        } catch (RuntimeException e) {
            synchronized (stateLock) {
                pinState = PinState.UNAVAILABLE;
            }
        }
    }

    public PinState getPinState() {
        synchronized (stateLock) {
            return pinState;
        }
    }

    public boolean isPinEnabled() {
        return getPinState() != PinState.DISABLED;
    }

    public boolean isBiometricEnabled() {
        synchronized (stateLock) {
            return pinState == PinState.ENABLED && biometricEnabled;
        }
    }

    public boolean isLocked() {
        synchronized (stateLock) {
            return pinState != PinState.DISABLED && locked;
        }
    }

    public long remainingCooldownMs() {
        synchronized (stateLock) {
            long elapsed = Math.max(0L, clock.elapsedRealtimeMillis() - cooldownStartedMs);
            return Math.max(0L, cooldownDurationMs - elapsed);
        }
    }

    public void lockNow() {
        synchronized (stateLock) {
            if (pinState != PinState.DISABLED) {
                locked = true;
            }
        }
    }

    public boolean markUnlockedByBiometric() {
        synchronized (operationLock) {
            if (!isBiometricEnabled()) {
                return false;
            }
            store.saveFailureState(0, 0L);
            acceptAuthentication();
            return true;
        }
    }

    public void setPin(char[] pin) {
        try {
            synchronized (operationLock) {
                store.writeVerifier(PinHasher.hash(pin));
                acceptAuthentication();
            }
        } finally {
            wipe(pin);
        }
    }

    public void setBiometricEnabled(boolean enabled) {
        synchronized (operationLock) {
            boolean value = isPinEnabled() && enabled;
            store.setBiometricEnabled(value);
            synchronized (stateLock) {
                biometricEnabled = value;
            }
        }
    }

    public void disablePin() {
        synchronized (operationLock) {
            store.clearAll();
            synchronized (stateLock) {
                pinState = PinState.DISABLED;
                biometricEnabled = false;
                locked = false;
                failedAttempts = 0;
                cooldownDurationMs = 0L;
            }
        }
    }

    public VerifyResult verifyPin(char[] pin) {
        try {
            synchronized (operationLock) {
                if (!metadataLoaded) {
                    loadMetadata();
                    if (!metadataLoaded) {
                        throw new PinLockStore.Failure();
                    }
                }
                long cooldown = remainingCooldownMs();
                if (cooldown > 0L) {
                    return new VerifyResult(false, cooldown);
                }
                String verifier = readVerifier();
                if (PinHasher.verify(pin, verifier)) {
                    store.saveFailureState(0, 0L);
                    acceptAuthentication();
                    return new VerifyResult(true, 0L);
                }

                int failures;
                synchronized (stateLock) {
                    failures = failedAttempts == Integer.MAX_VALUE ? failedAttempts : failedAttempts + 1;
                }
                long delay = PinAttemptPolicy.cooldownForFailures(failures);
                store.saveFailureState(failures, delay == 0L ? 0L : clock.wallTimeMillis() + delay);
                synchronized (stateLock) {
                    failedAttempts = failures;
                    cooldownDurationMs = delay;
                    cooldownStartedMs = clock.elapsedRealtimeMillis();
                }
                return new VerifyResult(false, delay);
            }
        } finally {
            wipe(pin);
        }
    }

    private String readVerifier() {
        try {
            String verifier = store.readVerifier();
            if (verifier == null || verifier.isEmpty()) {
                throw new PinLockStore.Failure();
            }
            synchronized (stateLock) {
                pinState = PinState.ENABLED;
            }
            return verifier;
        } catch (RuntimeException e) {
            synchronized (stateLock) {
                pinState = PinState.UNAVAILABLE;
                locked = true;
            }
            throw new PinLockStore.Failure();
        }
    }

    private void acceptAuthentication() {
        synchronized (stateLock) {
            pinState = PinState.ENABLED;
            locked = false;
            failedAttempts = 0;
            cooldownDurationMs = 0L;
        }
    }

    private static void wipe(char[] pin) {
        if (pin != null) {
            Arrays.fill(pin, '\0');
        }
    }
}
