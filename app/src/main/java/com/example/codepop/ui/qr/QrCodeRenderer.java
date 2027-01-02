package com.example.codepop.ui.qr;

import android.graphics.Bitmap;
import android.graphics.Color;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.EncodeHintType;
import com.google.zxing.WriterException;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.QRCodeWriter;
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.EnumMap;
import java.util.Map;

/** Renders QR codes offline with ZXing and exports them as PNG bytes. */
public final class QrCodeRenderer {
    // Practical QR v40 binary byte limit with ErrorCorrectionLevel.L in UTF-8.
    private static final int MAX_UTF8_BYTES = 2953;

    private QrCodeRenderer() {
    }

    public static Bitmap render(String content, int sizePx) throws QrCapacityException {
        BitMatrix matrix = encodeMatrix(content, sizePx);
        int width = matrix.getWidth();
        int height = matrix.getHeight();
        int[] pixels = new int[width * height];
        for (int y = 0; y < height; y++) {
            int offset = y * width;
            for (int x = 0; x < width; x++) {
                pixels[offset + x] = matrix.get(x, y) ? Color.BLACK : Color.WHITE;
            }
        }

        Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        bitmap.setPixels(pixels, 0, width, 0, 0, width, height);
        return bitmap;
    }

    static BitMatrix encodeMatrix(String content, int sizePx) throws QrCapacityException {
        if (content == null || content.isEmpty()) {
            throw new QrCapacityException();
        }
        if (content.getBytes(StandardCharsets.UTF_8).length > MAX_UTF8_BYTES) {
            throw new QrCapacityException();
        }
        Map<EncodeHintType, Object> hints = new EnumMap<>(EncodeHintType.class);
        hints.put(EncodeHintType.CHARACTER_SET, "UTF-8");
        hints.put(EncodeHintType.MARGIN, 2);
        hints.put(EncodeHintType.ERROR_CORRECTION, ErrorCorrectionLevel.L);

        try {
            return new QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, sizePx, sizePx, hints);
        } catch (WriterException | IllegalArgumentException e) {
            throw new QrCapacityException();
        }
    }

    public static byte[] encodePng(Bitmap bitmap) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, out);
        return out.toByteArray();
    }

    public static final class QrCapacityException extends Exception {
    }
}
