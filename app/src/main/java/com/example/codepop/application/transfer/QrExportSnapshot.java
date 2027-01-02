package com.example.codepop.application.transfer;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;

/** Owns one export snapshot; pages are encoded only when requested. */
public final class QrExportSnapshot implements AutoCloseable {
    private final byte[] bytes;
    private final int[] starts;
    private final int[] ends;
    private boolean closed;

    public static QrExportSnapshot json(byte[] bytes) {
        return new QrExportSnapshot(bytes.clone(), new int[] {0}, new int[] {bytes.length});
    }

    public static QrExportSnapshot migration(List<String> uris) {
        byte[] bytes = String.join("\n", uris).getBytes(StandardCharsets.UTF_8);
        int[] starts = new int[uris.size()];
        int[] ends = new int[uris.size()];
        int page = 0;
        int start = 0;
        for (int i = 0; i <= bytes.length && page < starts.length; i++) {
            if (i == bytes.length || bytes[i] == '\n') {
                starts[page] = start;
                ends[page] = i;
                page++;
                start = i + 1;
            }
        }
        return new QrExportSnapshot(bytes, starts, ends);
    }

    private QrExportSnapshot(byte[] bytes, int[] starts, int[] ends) {
        this.bytes = bytes;
        this.starts = starts;
        this.ends = ends;
    }

    public int pageCount() {
        requireOpen();
        return starts.length;
    }

    public String page(int index) {
        requireOpen();
        return new String(bytes, starts[index], ends[index] - starts[index], StandardCharsets.UTF_8);
    }

    public byte[] copyFile() {
        requireOpen();
        return bytes.clone();
    }

    private void requireOpen() {
        if (closed) {
            throw new IllegalStateException("Export snapshot is closed");
        }
    }

    @Override
    public void close() {
        Arrays.fill(bytes, (byte) 0);
        closed = true;
    }
}
