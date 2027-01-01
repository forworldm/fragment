package com.example.codepop.storage.secrets;

/** A single account's secret is unavailable; metadata remains readable. */
public final class SecretAccessException extends RuntimeException {
    public enum Reason { ACCOUNT_NOT_FOUND, MISSING_SECRET, KEY_UNAVAILABLE, INVALID_CIPHERTEXT }

    private final Reason reason;

    public SecretAccessException(Reason reason) {
        super("Account secret unavailable: " + reason);
        this.reason = reason;
    }

    public SecretAccessException(Reason reason, Throwable cause) {
        super("Account secret unavailable: " + reason, cause);
        this.reason = reason;
    }

    public Reason getReason() { return reason; }
}
