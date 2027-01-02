package com.example.codepop.transfer;

import org.junit.Test;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collections;

import static org.junit.Assert.*;

public class GoogleMigrationCodecTest {
    private final GoogleMigrationCodec codec = new GoogleMigrationCodec();

    @Test
    public void independentlyConstructedProtobufVectorDecodesWithoutNameRewriting() {
        byte[] vector = hex(
                "0a290a1431323334353637383930313233343536373839301205616c6963651a04546573742001280130021001180120002807");

        try (GoogleMigrationPayload payload = codec.decode(uri(vector))) {
            assertEquals(1, payload.getVersion());
            assertEquals(1, payload.getBatchSize());
            assertEquals(0, payload.getBatchIndex());
            assertEquals(7, payload.getBatchId());

            GoogleOtpParameters entry = payload.getEntries().get(0);

            assertEquals("alice", entry.getName());
            assertEquals("Test", entry.getIssuer());
            assertEquals(1, entry.getAlgorithm());
            assertEquals(1, entry.getDigits());
            assertEquals(2, entry.getType());
            assertArrayEquals("12345678901234567890".getBytes(StandardCharsets.US_ASCII), entry.copySecret());
        }
    }

    @Test
    public void hotpUnknownEnumsCounterAndDuplicateEntriesArePreserved() {
        try (GoogleOtpParameters entry =
                        new GoogleOtpParameters(new byte[0], "Issuer:alice", " Issuer ", 77, -8, 1, Long.MAX_VALUE);
                GoogleMigrationPayload source =
                        new GoogleMigrationPayload(Arrays.asList(entry, entry), 99, 12, 9, -1234);
                GoogleMigrationPayload decoded = codec.decode(codec.encode(source))) {
            assertEquals(99, decoded.getVersion());
            assertEquals(12, decoded.getBatchSize());
            assertEquals(9, decoded.getBatchIndex());
            assertEquals(-1234, decoded.getBatchId());
            assertEquals(2, decoded.getEntries().size());

            GoogleOtpParameters raw = decoded.getEntries().get(0);

            assertEquals("Issuer:alice", raw.getName());
            assertEquals(" Issuer ", raw.getIssuer());
            assertEquals(77, raw.getAlgorithm());
            assertEquals(-8, raw.getDigits());
            assertEquals(1, raw.getType());
            assertEquals(Long.MAX_VALUE, raw.getCounter());
            assertEquals(0, raw.copySecret().length);
        }
    }

    @Test
    public void missingFieldsHaveProtobufZeroValuesWithoutTotpOrBatchDefaults() {
        try (GoogleMigrationPayload payload = codec.decode(uri(new byte[] {10, 0}))) {
            assertEquals(0, payload.getVersion());
            assertEquals(0, payload.getBatchSize());
            assertEquals(0, payload.getBatchIndex());
            assertEquals(0, payload.getBatchId());

            GoogleOtpParameters entry = payload.getEntries().get(0);

            assertEquals(0, entry.getAlgorithm());
            assertEquals(0, entry.getDigits());
            assertEquals(0, entry.getType());
            assertEquals(0, entry.getCounter());
            assertEquals("", entry.getName());
            assertEquals(0, entry.copySecret().length);
        }
        try (GoogleMigrationPayload empty = codec.decode(uri(new byte[0]))) {
            assertTrue(empty.getEntries().isEmpty());
        }
    }

    @Test
    public void rawPlusPercentEncodingSlashAndFragmentsHaveUriSemantics() {
        try (GoogleOtpParameters entry = new GoogleOtpParameters(
                     new byte[] {(byte) 0xfb, (byte) 0xef, (byte) 0xfb}, "用户😀", "", 1, 1, 2, 0);
                GoogleMigrationPayload payload =
                        new GoogleMigrationPayload(Collections.singletonList(entry), 1, 1, 0, 0)) {
            String encoded = codec.encode(payload);

            assertTrue(encoded.contains("%2B"));

            String raw = encoded.replace("%2B", "+").replace("offline?", "offline/?") + "#ignored";

            try (GoogleMigrationPayload decoded = codec.decode(raw.getBytes(StandardCharsets.UTF_8))) {
                assertArrayEquals(entry.copySecret(), decoded.getEntries().get(0).copySecret());
                assertEquals(entry.getName(), decoded.getEntries().get(0).getName());
            }
        }
    }

    @Test
    public void codecDoesNotAssembleSplitDeduplicateOrRequireCompleteBatches() {
        try (GoogleMigrationPayload source = new GoogleMigrationPayload(Collections.emptyList(), 1, 100, 70, 3)) {
            String uri = codec.encode(source);

            try (GoogleMigrationPayload first = codec.decode(uri); GoogleMigrationPayload second = codec.decode(uri)) {
                assertEquals(70, first.getBatchIndex());
                assertEquals(70, second.getBatchIndex());
            }

            assertThrows(TransferException.class, () -> codec.decode(uri + "\n" + uri));
        }
    }

    @Test
    public void malformedWireTypesLengthsVarintsUtf8AndDuplicateScalarFieldsAreRejected() {
        for (byte[] bytes : Arrays.asList(new byte[] {0}, new byte[] {10, 127}, new byte[] {10, 1, 0},
                     new byte[] {18, 0}, new byte[] {16, 1, 16, 1}, new byte[] {10, 3, 18, 1, (byte) 0xff},
                     new byte[] {10, 4, 32, 1, 32, 1}, new byte[] {16, -1, -1, -1, -1, -1, -1, -1, -1, -1, 2},
                     new byte[] {16, -128, -128, -128, -128, 8})) {
            TransferException error = assertThrows(TransferException.class, () -> codec.decode(uri(bytes)));

            assertNull(error.getCause());
        }

        assertThrows(TransferException.class, () -> codec.decode("otpauth-migration://offline?data=%GG"));
        assertThrows(TransferException.class, () -> codec.decode("otpauth-migration://offline?data=AA==&data=AA=="));
        assertThrows(TransferException.class, () -> codec.decode("otpauth://totp/a?data=AA=="));
    }

    @Test
    public void unknownFieldsAreReportedInsteadOfSilentlyDropped() {
        assertEquals(TransferException.Reason.UNSUPPORTED_FIELD,
                assertThrows(TransferException.class, () -> codec.decode(uri(new byte[] {48, 1}))).getReason());
        assertEquals(TransferException.Reason.UNSUPPORTED_FIELD,
                assertThrows(TransferException.class,
                        () -> codec.decode("otpauth-migration://offline?data=AA==&extra=1")).getReason());
        assertEquals(TransferException.Reason.INVALID_FORMAT,
                assertThrows(TransferException.class,
                        () -> codec.decode("otpauth-migration://offline?data=AA==&flag")).getReason());
    }

    @Test
    public void closedPayloadCannotSerializeAndOwnedSecretsAreIndependent() {
        byte[] secret = {1};
        GoogleOtpParameters entry = new GoogleOtpParameters(secret, "a", "", 1, 1, 2, 0);
        GoogleMigrationPayload payload = new GoogleMigrationPayload(Collections.singletonList(entry), 1, 1, 0, 0);
        entry.close();
        secret[0] = 9;
        GoogleOtpParameters owned = payload.getEntries().get(0);

        assertArrayEquals(new byte[] {1}, owned.copySecret());

        payload.close();

        assertThrows(IllegalStateException.class, owned::copySecret);
        assertThrows(IllegalStateException.class, () -> codec.encode(payload));
        assertThrows(TransferException.class, () -> codec.decode(new byte[TransferLimits.MAX_INPUT_BYTES + 1]));
    }

    private static String uri(byte[] bytes) {
        return "otpauth-migration://offline?data=" + Base64.getEncoder().encodeToString(bytes);
    }

    private static byte[] hex(String hex) {
        byte[] bytes = new byte[hex.length() / 2];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        }

        return bytes;
    }
}
