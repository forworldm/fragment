package com.example.codepop.transfer;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;

public final class TransferLimits {
    public static final int MAX_INPUT_BYTES = 4 * 1024 * 1024;
    public static final int MAX_ACCOUNTS = 10_000;
    public static final int MAX_SECRET_BYTES = 4096;
    static final int MAX_TEXT_BYTES = 64 * 1024;

    private TransferLimits() {
    }

    static TransferException invalid() {
        return new TransferException(TransferException.Reason.INVALID_FORMAT);
    }

    static TransferException exceeded() {
        return new TransferException(TransferException.Reason.LIMIT_EXCEEDED);
    }

    static void input(byte[] bytes) {
        if (bytes.length > MAX_INPUT_BYTES) {
            throw exceeded();
        }
    }

    static void text(String text) {
        int size = 0;
        for (int i = 0; i < text.length(); i++) {
            char value = text.charAt(i);
            if (Character.isHighSurrogate(value)) {
                if (++i >= text.length() || !Character.isLowSurrogate(text.charAt(i))) {
                    throw invalid();
                }
                size += 4;
            } else if (Character.isLowSurrogate(value)) {
                throw invalid();
            } else {
                size += value <= 0x7f ? 1 : value <= 0x7ff ? 2 : 3;
            }
            if (size > MAX_TEXT_BYTES) {
                throw exceeded();
            }
        }
    }

    /** Reads a bounded stream without closing the caller's stream. */
    static byte[] read(InputStream input) throws IOException {
        byte[] chunk = new byte[8192];

        try (WipingBuffer output = new WipingBuffer()) {
            int n;
            while ((n = input.read(chunk)) != -1) {
                if (n == 0) {
                    int next = input.read();
                    if (next == -1) {
                        break;
                    }
                    output.write(next);
                } else {
                    output.write(chunk, 0, n);
                }
            }

            return output.toByteArray();
        } finally {
            Arrays.fill(chunk, (byte) 0);
        }
    }

    static final class WipingBuffer extends ByteArrayOutputStream {
        private void requireCapacityFor(int count) {
            if (count < 0 || this.count > MAX_INPUT_BYTES - count) {
                throw exceeded();
            }
            if (this.count + count > buf.length) {
                byte[] old = buf;
                buf = Arrays.copyOf(old, Math.min(MAX_INPUT_BYTES, Math.max(this.count + count, old.length * 2)));
                Arrays.fill(old, (byte) 0);
            }
        }

        @Override
        public synchronized void write(int value) {
            requireCapacityFor(1);
            super.write(value);
        }

        @Override
        public synchronized void write(byte[] bytes, int offset, int length) {
            requireCapacityFor(length);
            super.write(bytes, offset, length);
        }

        @Override
        public void close() {
            Arrays.fill(buf, (byte) 0);
            reset();
        }
    }
}
