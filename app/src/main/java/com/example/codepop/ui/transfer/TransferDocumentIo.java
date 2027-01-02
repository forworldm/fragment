package com.example.codepop.ui.transfer;

import android.content.ContentResolver;
import android.net.Uri;

import com.example.codepop.transfer.TransferException;
import com.example.codepop.transfer.TransferLimits;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Arrays;

/** SAF adapter; called only by background tasks. */
final class TransferDocumentIo {
    private TransferDocumentIo() {
    }

    static byte[] read(ContentResolver resolver, Uri uri) {
        try (InputStream input = resolver.openInputStream(uri);
             WipingBuffer output = new WipingBuffer()) {
            if (input == null) {
                throw new IOException();
            }
            byte[] buffer = new byte[8192];
            try {
                int read;
                while ((read = input.read(buffer)) != -1) {
                    if (read > TransferLimits.MAX_INPUT_BYTES - output.size()) {
                        throw new TransferException(TransferException.Reason.LIMIT_EXCEEDED);
                    }
                    output.write(buffer, 0, read);
                }
                return output.toByteArray();
            } finally {
                Arrays.fill(buffer, (byte) 0);
            }
        } catch (IOException | SecurityException | IllegalArgumentException e) {
            throw new Failure(false);
        }
    }

    static void write(ContentResolver resolver, Uri uri, byte[] bytes) {
        try (OutputStream output = resolver.openOutputStream(uri, "wt")) {
            if (output == null) {
                throw new IOException();
            }
            output.write(bytes);
            output.flush();
        } catch (IOException | SecurityException | IllegalArgumentException e) {
            throw new Failure(true);
        }
    }

    static final class Failure extends RuntimeException {
        final boolean writing;

        Failure(boolean writing) {
            this.writing = writing;
        }
    }

    private static final class WipingBuffer extends ByteArrayOutputStream {
        @Override
        public synchronized void write(byte[] bytes, int offset, int length) {
            byte[] previous = buf;
            super.write(bytes, offset, length);
            if (previous != buf) {
                Arrays.fill(previous, (byte) 0);
            }
        }

        @Override
        public void close() {
            Arrays.fill(buf, (byte) 0);
            reset();
        }
    }
}
