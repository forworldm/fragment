package com.example.codepop.ui.qr;

import android.net.Uri;

import com.example.codepop.CodePopApp;
import com.example.codepop.application.transfer.QrScanSession;
import com.example.codepop.ui.common.TransferTaskModel;

import java.io.IOException;

public final class QrScanViewModel extends TransferTaskModel {
    final QrScanSession session = new QrScanSession();
    String decodedImage;
    boolean imageFinished;

    void readImage(CodePopApp app, Uri uri) {
        runBackground(app, () -> {
            try {
                return QrImageDecoder.decodeUri(app.getContentResolver(), uri);
            } catch (IOException e) {
                throw new ImageReadFailure();
            }
        }, () -> {}, text -> {
            decodedImage = text;
            imageFinished = true;
        });
    }

    @Override
    protected void release() {
        session.clear();
        decodedImage = null;
    }

    private static final class ImageReadFailure extends RuntimeException {
    }
}
