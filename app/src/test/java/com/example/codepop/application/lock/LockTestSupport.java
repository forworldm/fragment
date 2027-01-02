package com.example.codepop.application.lock;

public final class LockTestSupport {
    private LockTestSupport() {
    }

    public static final class Clock implements LockClock {
        public long wall = 1_000L;
        public long elapsed = 1_000L;

        @Override
        public long wallTimeMillis() {
            return wall;
        }

        @Override
        public long elapsedRealtimeMillis() {
            return elapsed;
        }
    }

    public static final class Store implements PinLockStore {
        public String verifier;
        public boolean biometric;
        public int failures;
        public long lockedUntil;
        public int reads;
        public boolean failRead;
        public boolean failWrite;
        public boolean failMetadata;
        public Runnable beforeRead = () -> {};

        @Override
        public boolean hasVerifier() {
            if (failMetadata) {
                throw new Failure();
            }
            return verifier != null;
        }

        @Override
        public String readVerifier() {
            reads++;
            beforeRead.run();
            if (failRead) {
                throw new Failure();
            }
            return verifier;
        }

        @Override
        public void writeVerifier(String verifier) {
            if (failWrite) {
                throw new Failure();
            }
            this.verifier = verifier;
            failures = 0;
            lockedUntil = 0L;
        }

        @Override
        public boolean isBiometricEnabled() {
            return biometric;
        }

        @Override
        public void setBiometricEnabled(boolean enabled) {
            biometric = enabled;
        }

        @Override
        public int getFailedAttempts() {
            return failures;
        }

        @Override
        public long getLockedUntilMs() {
            return lockedUntil;
        }

        @Override
        public void saveFailureState(int failedAttempts, long lockedUntilMs) {
            failures = failedAttempts;
            lockedUntil = lockedUntilMs;
        }

        @Override
        public void clearAll() {
            verifier = null;
            biometric = false;
            failures = 0;
            lockedUntil = 0L;
        }
    }
}
