package com.example.codepop.application.lock;

/** Persistence contract for app lock verifier and attempt counters. */
public interface PinLockStore {
    /** Checks configuration presence without decrypting the verifier. */
    boolean hasVerifier();

    /** Returns null only when no verifier is configured; read errors must throw. */
    String readVerifier();

    /** Replaces the verifier and clears attempt counters in one durable write. */
    void writeVerifier(String verifier);

    boolean isBiometricEnabled();

    void setBiometricEnabled(boolean enabled);

    int getFailedAttempts();

    long getLockedUntilMs();

    void saveFailureState(int failedAttempts, long lockedUntilMs);

    void clearAll();

    final class Failure extends RuntimeException {
        public Failure() {
            super("Cannot access app lock configuration");
        }
    }
}
