package com.example.codepop.transfer;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** One protobuf message, not an assembled batch. Entries retain order and duplicates. */
public final class GoogleMigrationPayload implements AutoCloseable {
    private final List<GoogleOtpParameters> entries = new ArrayList<>();
    private final int version;
    private final int batchSize;
    private final int batchIndex;
    private final int batchId;
    private boolean closed;

    public GoogleMigrationPayload(
            List<GoogleOtpParameters> entries, int version, int batchSize, int batchIndex, int batchId) {
        if (entries.size() > TransferLimits.MAX_ACCOUNTS) {
            throw TransferLimits.exceeded();
        }
        this.version = version;
        this.batchSize = batchSize;
        this.batchIndex = batchIndex;
        this.batchId = batchId;

        try {
            for (GoogleOtpParameters entry : entries) {
                this.entries.add(entry.copy());
            }
        } catch (RuntimeException | Error e) {
            close();
            throw e;
        }
    }

    public List<GoogleOtpParameters> getEntries() {
        if (closed) {
            throw new IllegalStateException("Payload is closed");
        }

        return Collections.unmodifiableList(entries);
    }

    public int getVersion() {
        return version;
    }

    public int getBatchSize() {
        return batchSize;
    }

    public int getBatchIndex() {
        return batchIndex;
    }

    public int getBatchId() {
        return batchId;
    }

    @Override
    public void close() {
        entries.forEach(GoogleOtpParameters::close);
        closed = true;
    }
}
