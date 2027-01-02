package com.example.codepop.application.transfer;

import com.example.codepop.transfer.GoogleMigrationCodec;
import com.example.codepop.transfer.GoogleMigrationPayload;
import com.example.codepop.transfer.OtpAuthUri;
import com.example.codepop.transfer.OtpAuthUriCodec;
import com.example.codepop.transfer.TotpCliDocument;
import com.example.codepop.transfer.TotpCliJsonCodec;
import com.example.codepop.transfer.TransferException;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/** Keeps scanned source documents in user order without applying import decisions. */
public final class QrScanSession {
    public enum Format { OTPAUTH, GOOGLE, JSON }
    public enum Result { ADDED, DUPLICATE, INVALID, FULL }

    private static final int MAX_PARTS = 1024;
    private static final int MAX_TEXT_BYTES = 256 * 1024;
    private final Set<String> documents = new LinkedHashSet<>();
    private int bytes;

    public Result add(String text, Format format) {
        String source = text.trim();
        if (documents.contains(source)) {
            return Result.DUPLICATE;
        }
        byte[] encoded = source.getBytes(StandardCharsets.UTF_8);
        try {
            if (documents.size() >= MAX_PARTS || encoded.length > MAX_TEXT_BYTES - bytes) {
                return Result.FULL;
            }
            if (!matches(source, encoded, format)) {
                return Result.INVALID;
            }
            documents.add(source);
            bytes += encoded.length;
            return Result.ADDED;
        } finally {
            Arrays.fill(encoded, (byte) 0);
        }
    }

    private static boolean matches(String source, byte[] bytes, Format format) {
        try {
            switch (format) {
                case OTPAUTH:
                    try (OtpAuthUri ignored = new OtpAuthUriCodec().decode(source)) {
                        return true;
                    }
                case GOOGLE:
                    try (GoogleMigrationPayload ignored = new GoogleMigrationCodec().decode(source)) {
                        return true;
                    }
                case JSON:
                    try (TotpCliDocument ignored = new TotpCliJsonCodec().decode(bytes)) {
                        return true;
                    }
                default:
                    return false;
            }
        } catch (TransferException e) {
            return false;
        }
    }

    public List<String> documents() {
        return new ArrayList<>(documents);
    }

    public int size() {
        return documents.size();
    }

    public void remove(String document) {
        if (documents.remove(document)) {
            bytes -= document.getBytes(StandardCharsets.UTF_8).length;
        }
    }

    public void clear() {
        documents.clear();
        bytes = 0;
    }
}
