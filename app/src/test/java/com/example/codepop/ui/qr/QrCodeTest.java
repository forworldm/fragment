package com.example.codepop.ui.qr;

import com.example.codepop.transfer.GoogleMigrationCodec;
import com.example.codepop.transfer.GoogleMigrationPayload;
import com.example.codepop.transfer.GoogleOtpParameters;
import com.google.zxing.LuminanceSource;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.common.BitMatrix;

import org.junit.Test;

import java.util.Collections;

import static org.junit.Assert.*;

public class QrCodeTest {
    @Test
    public void exportedMigrationQrDecodesToOriginalPayload() throws Exception {
        try (GoogleOtpParameters entry = new GoogleOtpParameters(
                new byte[] {102}, "alice", "Work", 1, 1, 2, 0);
             GoogleMigrationPayload payload = new GoogleMigrationPayload(
                     Collections.singletonList(entry), 1, 1, 0, 42)) {
            String uri = new GoogleMigrationCodec().encode(payload);
            assertEquals(uri, QrImageDecoder.decodeLuminance(qrSource(uri)));
        }
    }

    @Test
    public void unicodeAndInvertedQrCodesRoundTrip() throws Exception {
        for (String text : new String[] {
                "otpauth://totp/服务:😀账户?secret=MY&issuer=服务",
                "{\"name\":\"服务😀\"}"
        }) {
            LuminanceSource source = qrSource(text);
            assertEquals(text, QrImageDecoder.decodeLuminance(source));
            assertEquals(text, QrImageDecoder.decodeLuminance(source.invert()));
        }
    }

    @Test
    public void oversizedPayloadReportsCapacityFailure() {
        String payload = String.join("", Collections.nCopies(4000, "a"));
        assertThrows(QrCodeRenderer.QrCapacityException.class,
                () -> QrCodeRenderer.encodeMatrix(payload, 840));
    }

    private static LuminanceSource qrSource(String text) throws Exception {
        BitMatrix matrix = QrCodeRenderer.encodeMatrix(text, 840);
        int width = matrix.getWidth();
        int height = matrix.getHeight();
        int[] pixels = new int[width * height];
        for (int y = 0; y < height; y++) {
            for (int x = 0; x < width; x++) {
                pixels[y * width + x] = matrix.get(x, y) ? 0xFF000000 : 0xFFFFFFFF;
            }
        }
        return new RGBLuminanceSource(width, height, pixels);
    }
}
