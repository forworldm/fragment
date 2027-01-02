package com.example.codepop.transfer;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Owns independent copies of entries, in caller-supplied order, including duplicates. */
public final class TotpCliDocument implements AutoCloseable {
    private final List<TotpCliEntry> entries = new ArrayList<>();
    private boolean closed;

    public TotpCliDocument(List<TotpCliEntry> entries) {
        if (entries.size() > TransferLimits.MAX_ACCOUNTS) {
            throw TransferLimits.exceeded();
        }
        try {
            for (TotpCliEntry entry : entries) {
                this.entries.add(entry.copy());
            }
        } catch (RuntimeException | Error e) {
            close();
            throw e;
        }
    }

    public List<TotpCliEntry> getEntries() {
        if (closed) {
            throw new IllegalStateException("Document is closed");
        }

        return Collections.unmodifiableList(entries);
    }

    @Override
    public void close() {
        entries.forEach(TotpCliEntry::close);
        closed = true;
    }
}
