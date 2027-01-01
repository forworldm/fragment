package com.example.codepop.storage;

import java.util.Objects;

/** A database operation or stored metadata could not be processed safely. */
public final class StorageException extends RuntimeException {
    public enum Reason {
        DUPLICATE_ID, DUPLICATE_NAME, NOT_FOUND, INVALID_REFERENCE,
        CONSTRAINT_VIOLATION, DATABASE_BUSY, STORAGE_FULL, CORRUPT_DATABASE,
        INVALID_DATA, UNSUPPORTED_SCHEMA, TRANSACTION_ABORTED, DATABASE_ERROR
    }

    private final Reason reason;

    public StorageException(String message) { this(Reason.DATABASE_ERROR, message); }
    public StorageException(String message, Throwable cause) { this(Reason.DATABASE_ERROR, message, cause); }

    public StorageException(Reason reason, String message) {
        super(message);
        this.reason = Objects.requireNonNull(reason, "reason");
    }

    public StorageException(Reason reason, String message, Throwable cause) {
        super(message, cause);
        this.reason = Objects.requireNonNull(reason, "reason");
    }

    public Reason getReason() { return reason; }
}
