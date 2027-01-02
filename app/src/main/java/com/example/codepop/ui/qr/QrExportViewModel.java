package com.example.codepop.ui.qr;

import android.graphics.Bitmap;
import android.net.Uri;

import com.example.codepop.CodePopApp;
import com.example.codepop.application.transfer.ExportRequest;
import com.example.codepop.application.transfer.QrExportSnapshot;
import com.example.codepop.ui.common.TransferDocumentIo;
import com.example.codepop.ui.common.TransferTaskModel;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

/** Retains one export snapshot and only the currently displayed QR bitmap. */
public final class QrExportViewModel extends TransferTaskModel {
    private static final int QR_SIZE_PX = 840;

    ExportRequest.Format format;
    int accountCount;
    int currentPage;
    boolean generated;
    boolean saveCompleted;
    boolean savedAsImage;
    private QrExportSnapshot snapshot;
    private RenderedPage displayed;
    private SaveRequest pendingSave;

    void generate(CodePopApp app, ExportRequest.Format targetFormat,
            List<UUID> accountIds, int batchSize) {
        if (generated || isBusy()) {
            return;
        }
        format = targetFormat;
        accountCount = accountIds.size();
        List<UUID> ids = new ArrayList<>(accountIds);
        run(app, store -> {
            if (targetFormat == ExportRequest.Format.GOOGLE) {
                return QrExportSnapshot.migration(app.getExportOperations().exportGoogleMigrationUris(
                        store, ids, batchSize, 1 + new SecureRandom().nextInt(Integer.MAX_VALUE - 1)));
            }
            byte[] bytes = app.getExportOperations().exportTotpCliJson(store, ids);
            try {
                return QrExportSnapshot.json(bytes);
            } finally {
                Arrays.fill(bytes, (byte) 0);
            }
        }, () -> {}, result -> {
            snapshot = result;
            generated = true;
            currentPage = Math.min(currentPage, Math.max(0, pageCount() - 1));
            renderCurrent(app);
        });
    }

    int pageCount() {
        return snapshot == null ? 0 : snapshot.pageCount();
    }

    void showPage(CodePopApp app, int page) {
        if (isBusy() || pendingSave != null || page < 0 || page >= pageCount()) {
            return;
        }
        currentPage = page;
        renderCurrent(app);
    }

    private void renderCurrent(CodePopApp app) {
        if (pageCount() == 0) {
            return;
        }
        String payload = snapshot.page(currentPage);
        runBackground(app, () -> {
            try {
                return new RenderedPage(QrCodeRenderer.render(payload, QR_SIZE_PX));
            } catch (QrCodeRenderer.QrCapacityException e) {
                return new RenderedPage(null);
            }
        }, () -> {}, result -> {
            RenderedPage previous = displayed;
            displayed = result;
            notifyChanged();
            if (previous != null) {
                previous.close();
            }
            savePending(app);
        });
    }

    Bitmap currentBitmap() {
        return displayed == null ? null : displayed.bitmap;
    }

    boolean hasFile() {
        return snapshot != null;
    }

    boolean hasPendingSave() {
        return pendingSave != null;
    }

    void prepareSave(boolean image) {
        if (!generated || isBusy() || pendingSave != null) {
            return;
        }
        pendingSave = new SaveRequest(image, currentPage);
    }

    void cancelSave() {
        pendingSave = null;
    }

    boolean destinationChosen(CodePopApp app, Uri uri) {
        if (pendingSave == null) {
            return false;
        }
        if (uri == null) {
            cancelSave();
            return true;
        }
        pendingSave.uri = uri;
        savePending(app);
        return true;
    }

    private void savePending(CodePopApp app) {
        if (pendingSave == null || pendingSave.uri == null || isBusy() || snapshot == null) {
            return;
        }
        SaveRequest request = pendingSave;
        Bitmap bitmap = currentBitmap();
        if (request.image && (bitmap == null || request.page != currentPage)) {
            cancelSave();
            return;
        }
        runBackground(app, () -> {
            byte[] bytes = request.image ? QrCodeRenderer.encodePng(bitmap) : snapshot.copyFile();
            try {
                TransferDocumentIo.write(app.getContentResolver(), request.uri, bytes);
                return Boolean.TRUE;
            } finally {
                Arrays.fill(bytes, (byte) 0);
            }
        }, () -> pendingSave = null, ignored -> {
            saveCompleted = true;
            savedAsImage = request.image;
        });
    }

    @Override
    protected void release() {
        if (snapshot != null) {
            snapshot.close();
            snapshot = null;
        }
        if (displayed != null) {
            displayed.close();
            displayed = null;
        }
        pendingSave = null;
    }

    private static final class SaveRequest {
        final boolean image;
        final int page;
        Uri uri;

        SaveRequest(boolean image, int page) {
            this.image = image;
            this.page = page;
        }
    }

    private static final class RenderedPage implements AutoCloseable {
        final Bitmap bitmap;

        RenderedPage(Bitmap bitmap) {
            this.bitmap = bitmap;
        }

        @Override
        public void close() {
            if (bitmap != null && !bitmap.isRecycled()) {
                bitmap.recycle();
            }
        }
    }
}
