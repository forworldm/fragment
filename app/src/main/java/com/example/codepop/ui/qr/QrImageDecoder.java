package com.example.codepop.ui.qr;

import android.content.ContentResolver;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.LuminanceSource;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.NotFoundException;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.Result;
import com.google.zxing.common.GlobalHistogramBinarizer;
import com.google.zxing.common.HybridBinarizer;

import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.EnumMap;
import java.util.Map;

/** Decodes a single QR code from an Android image URI or grayscale luminance plane. */
public final class QrImageDecoder {
    private static final int MAX_IMAGE_DIMENSION = 2048;

    private QrImageDecoder() {
    }

    public static String decodeUri(ContentResolver resolver, Uri uri) throws IOException {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        try (InputStream in = resolver.openInputStream(uri)) {
            if (in == null) {
                throw new IOException("Cannot open image stream");
            }
            BitmapFactory.decodeStream(in, null, bounds);
        }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
            return null;
        }

        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inSampleSize = computeSampleSize(bounds.outWidth, bounds.outHeight);
        Bitmap bitmap;
        try (InputStream in = resolver.openInputStream(uri)) {
            if (in == null) {
                throw new IOException("Cannot open image stream");
            }
            bitmap = BitmapFactory.decodeStream(in, null, opts);
        }
        if (bitmap == null) {
            return null;
        }
        try {
            return decodeBitmap(bitmap);
        } finally {
            bitmap.recycle();
        }
    }

    public static String decodeBitmap(Bitmap bitmap) {
        int width = bitmap.getWidth();
        int height = bitmap.getHeight();
        int[] pixels = new int[width * height];
        bitmap.getPixels(pixels, 0, width, 0, 0, width, height);
        return decodeLuminance(new RGBLuminanceSource(width, height, pixels));
    }

    static String decodeLuminance(LuminanceSource source) {
        MultiFormatReader reader = new MultiFormatReader();
        Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
        hints.put(DecodeHintType.POSSIBLE_FORMATS, Collections.singletonList(BarcodeFormat.QR_CODE));
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        hints.put(DecodeHintType.CHARACTER_SET, "UTF-8");
        reader.setHints(hints);

        LuminanceSource[] sources = {source, source.invert()};
        for (LuminanceSource candidate : sources) {
            Result result = tryDecode(reader, new BinaryBitmap(new HybridBinarizer(candidate)));
            if (result != null) {
                return result.getText();
            }
            result = tryDecode(reader, new BinaryBitmap(new GlobalHistogramBinarizer(candidate)));
            if (result != null) {
                return result.getText();
            }
        }
        return null;
    }

    private static Result tryDecode(MultiFormatReader reader, BinaryBitmap bitmap) {
        try {
            return reader.decodeWithState(bitmap);
        } catch (NotFoundException e) {
            return null;
        } finally {
            reader.reset();
        }
    }

    private static int computeSampleSize(int width, int height) {
        int sample = 1;
        while (width / sample > MAX_IMAGE_DIMENSION || height / sample > MAX_IMAGE_DIMENSION) {
            sample *= 2;
        }
        return sample;
    }
}
