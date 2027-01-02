package com.example.codepop.transfer;

import java.time.Instant;

/** Authenticated document metadata and owned plaintext archive; close after use. */
public final class BackupDocument implements AutoCloseable {
    private final Instant exportedAt;
    private final TransferArchive archive;

    BackupDocument(Instant exportedAt, TransferArchive archive) {
        this.exportedAt = exportedAt;
        this.archive = archive;
    }

    public Instant getExportedAt() {
        return exportedAt;
    }

    public TransferArchive getArchive() {
        archive.requireOpen();
        return archive;
    }

    @Override
    public void close() {
        archive.close();
    }
}
