package com.example.codepop.application.transfer;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

/** Frozen user selection; passwords are held only in memory and explicitly disposable. */
public final class ExportRequest implements AutoCloseable {
    public enum Format { BACKUP, JSON, GOOGLE }

    public final Format format;
    public final List<UUID> accountIds;
    public final int batchSize;
    private final char[] password;
    private boolean closed;

    public ExportRequest(Format format, Collection<UUID> ids, int batchSize, char[] password) {
        if (ids.isEmpty() || (format == Format.GOOGLE && batchSize <= 0)) {
            throw new IllegalArgumentException("Empty selection or invalid batch size");
        }
        this.format = format;
        this.accountIds = Collections.unmodifiableList(new ArrayList<>(ids));
        this.batchSize = batchSize;
        this.password = password == null ? new char[0] : password.clone();
    }

    public char[] copyPassword() {
        requireOpen();
        return password.clone();
    }

    public boolean needsPassword() {
        requireOpen();
        return format == Format.BACKUP && password.length == 0;
    }

    private void requireOpen() {
        if (closed) {
            throw new IllegalStateException("Export request is closed");
        }
    }

    @Override
    public void close() {
        Arrays.fill(password, '\0');
        closed = true;
    }
}
