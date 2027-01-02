package com.example.codepop.ui.transfer;

import android.net.Uri;

import com.example.codepop.CodePopApp;
import com.example.codepop.R;
import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountQuery;
import com.example.codepop.application.transfer.ExportRequest;
import com.example.codepop.ui.common.TransferDocumentIo;
import com.example.codepop.ui.common.TransferTaskModel;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

public final class ExportViewModel extends TransferTaskModel {
    AccountCatalog catalog;
    final Set<UUID> selectedIds = new LinkedHashSet<>();
    ExportRequest request;
    Uri destination;
    int[] completed;
    ExportRequest.Format completedFormat;
    int busyMessageRes = R.string.transfer_working;
    boolean selectionInitialized;
    int filterMode;
    UUID filterGroupId;
    final Set<UUID> filterTags = new LinkedHashSet<>();
    AccountQuery.TagMatch filterTagMatch = AccountQuery.TagMatch.ALL;
    String keyword = "";

    void load(CodePopApp app) {
        if (catalog != null || isBusy()) {
            return;
        }
        busyMessageRes = R.string.transfer_working;
        run(app, store -> store.loadCatalog(), () -> {}, loaded -> {
            catalog = loaded;
            if (!selectionInitialized) {
                loaded.search(AccountQuery.builder().build()).forEach(a -> selectedIds.add(a.getId()));
                selectionInitialized = true;
            }
        });
    }

    void export(CodePopApp app, Uri uri) {
        if (isBusy()) {
            destination = uri;
            return;
        }
        ExportRequest active = request;
        request = null;
        destination = null;
        busyMessageRes = active.format == ExportRequest.Format.BACKUP
                ? R.string.transfer_encrypting : R.string.transfer_working;
        run(app, store -> {
            byte[] bytes;
            int parts = 1;
            switch (active.format) {
                case BACKUP:
                    char[] password = active.copyPassword();
                    try {
                        bytes = app.getExportOperations().exportBackup(store, active.accountIds,
                                password, Instant.now());
                    } finally {
                        Arrays.fill(password, '\0');
                    }
                    break;
                case JSON:
                    bytes = app.getExportOperations().exportTotpCliJson(store, active.accountIds);
                    break;
                case GOOGLE:
                    List<String> uris = app.getExportOperations().exportGoogleMigrationUris(
                            store, active.accountIds, active.batchSize,
                            new SecureRandom().nextInt(Integer.MAX_VALUE));
                    parts = uris.size();
                    bytes = String.join("\n", uris).getBytes(StandardCharsets.UTF_8);
                    break;
                default:
                    throw new IllegalArgumentException("Unknown format");
            }
            try {
                TransferDocumentIo.write(app.getContentResolver(), uri, bytes);
                return new int[] {active.accountIds.size(), parts};
            } finally {
                Arrays.fill(bytes, (byte) 0);
            }
        }, active::close, result -> {
            completed = result;
            completedFormat = active.format;
        });
    }

    @Override
    protected void release() {
        if (request != null) {
            request.close();
            request = null;
        }
    }
}
