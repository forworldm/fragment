package com.example.codepop.ui.transfer;

import android.net.Uri;

import com.example.codepop.CodePopApp;
import com.example.codepop.R;
import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.application.transfer.AccountImportOperations;
import com.example.codepop.application.transfer.ImportDecoder;
import com.example.codepop.application.transfer.ImportSession;
import com.example.codepop.ui.common.TransferDocumentIo;
import com.example.codepop.ui.common.TransferTaskModel;

import java.time.Instant;
import java.util.Arrays;

public final class ImportViewModel extends TransferTaskModel {
    ImportSession.Format format = ImportSession.Format.CPBK_V1;
    ImportSession session;
    AccountCatalog catalog;
    AccountImportOperations.ImportSummary summary;
    Uri pendingSource;
    int busyMessageRes = R.string.transfer_working;

    void read(CodePopApp app, Uri uri, byte[] supplied, char[] password) {
        ImportSession.Format requestedFormat = format;
        busyMessageRes = requestedFormat == ImportSession.Format.CPBK_V1
                ? R.string.transfer_decrypting : R.string.transfer_working;
        run(app, store -> {
            byte[] bytes = supplied == null ? TransferDocumentIo.read(app.getContentResolver(), uri) : supplied;
            try {
                AccountCatalog existing = store.loadCatalog();
                ImportSession decoded = new ImportDecoder().decode(requestedFormat, bytes, password, existing);
                return new Review(decoded, existing);
            } finally {
                Arrays.fill(bytes, (byte) 0);
            }
        }, () -> {
            Arrays.fill(password, '\0');
            if (supplied != null) {
                Arrays.fill(supplied, (byte) 0);
            }
        }, review -> {
            discard();
            session = review.session;
            catalog = review.catalog;
        });
    }

    void commit(CodePopApp app) {
        ImportSession active = session;
        busyMessageRes = R.string.transfer_working;
        run(app, store -> app.getImportOperations().applyImport(store, active, Instant.now()),
                () -> {}, result -> {
                    summary = result;
                    discard();
                });
    }

    void discard() {
        if (session != null) {
            session.close();
            session = null;
        }
    }

    @Override
    protected void release() {
        discard();
    }

    private static final class Review implements AutoCloseable {
        final ImportSession session;
        final AccountCatalog catalog;

        Review(ImportSession session, AccountCatalog catalog) {
            this.session = session;
            this.catalog = catalog;
        }

        @Override
        public void close() {
            session.close();
        }
    }
}
