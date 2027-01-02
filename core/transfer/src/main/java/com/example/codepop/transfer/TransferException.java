package com.example.codepop.transfer;

/** Safe to display/log: contains positions and reasons, never source text or secrets. */
public final class TransferException extends RuntimeException {
    public enum Reason {
        INVALID_FORMAT,
        LIMIT_EXCEEDED,
        UNSUPPORTED_VERSION,
        UNSUPPORTED_FIELD,
        AUTHENTICATION_FAILED,
        CRYPTO_UNAVAILABLE
    }

    private final Reason reason;
    private final int position;

    public TransferException(Reason reason) {
        this(reason, -1);
    }

    /** Position is a one-based source line or entry, or -1 when not applicable. */
    public TransferException(Reason reason, int position) {
        super("Transfer failed: " + reason + (position < 0 ? "" : " at position " + position));
        this.reason = java.util.Objects.requireNonNull(reason, "reason");
        this.position = position;
    }

    public Reason getReason() {
        return reason;
    }

    public int getPosition() {
        return position;
    }
}
