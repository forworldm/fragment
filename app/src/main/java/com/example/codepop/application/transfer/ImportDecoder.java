package com.example.codepop.application.transfer;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.transfer.BackupCodec;
import com.example.codepop.transfer.BackupDocument;
import com.example.codepop.transfer.GoogleMigrationCodec;
import com.example.codepop.transfer.GoogleMigrationPayload;
import com.example.codepop.transfer.TotpCliDocument;
import com.example.codepop.transfer.TotpCliJsonCodec;
import com.example.codepop.transfer.TransferException;
import com.example.codepop.transfer.TransferLimits;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/** Converts documents into review sessions without choosing any import strategy. */
public final class ImportDecoder {
    public ImportSession decode(ImportSession.Format format, byte[] bytes, char[] password,
            AccountCatalog existing) {
        switch (format) {
            case CPBK_V1:
                try (BackupDocument document = new BackupCodec().decode(bytes, password)) {
                    return ImportSession.fromBackup(document, existing);
                }
            case TOTP_CLI_JSON:
                try (TotpCliDocument document = new TotpCliJsonCodec().decode(bytes)) {
                    return ImportSession.fromTotpCli(document, existing);
                }
            case GOOGLE_MIGRATION:
                return decodeGoogle(bytes, existing);
            default:
                throw new IllegalArgumentException("Unknown document format");
        }
    }

    private ImportSession decodeGoogle(byte[] bytes, AccountCatalog existing) {
        if (bytes.length > TransferLimits.MAX_INPUT_BYTES) {
            throw new TransferException(TransferException.Reason.LIMIT_EXCEEDED);
        }
        List<GoogleMigrationPayload> payloads = new ArrayList<>();
        int count = 0;
        try {
            String[] lines = new String(bytes, StandardCharsets.UTF_8).split("\\r?\\n");
            for (int i = 0; i < lines.length; i++) {
                String line = lines[i].trim();
                if (line.isEmpty()) {
                    continue;
                }
                GoogleMigrationPayload payload;
                try {
                    payload = new GoogleMigrationCodec().decode(line);
                } catch (TransferException e) {
                    throw new LineException(i + 1, e);
                }
                payloads.add(payload);
                count += payload.getEntries().size();
                if (count > TransferLimits.MAX_ACCOUNTS) {
                    throw new TransferException(TransferException.Reason.LIMIT_EXCEEDED);
                }
            }
            return ImportSession.fromGooglePayloads(payloads, existing);
        } finally {
            payloads.forEach(GoogleMigrationPayload::close);
        }
    }

    public static final class LineException extends RuntimeException {
        public final int line;
        public final TransferException problem;

        LineException(int line, TransferException problem) {
            this.line = line;
            this.problem = problem;
        }
    }
}
