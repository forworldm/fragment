package com.example.codepop.transfer;

import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;

import static org.junit.Assert.*;

public class TotpCliJsonCodecTest {
    private final TotpCliJsonCodec codec = new TotpCliJsonCodec();

    @Test
    public void missingOptionalValuesRemainUnspecified() {
        byte[] source = json("[{\"name\":\"Issuer:alice\",\"secret\":\"mzxw6===\"}]");
        byte[] original = source.clone();

        try (TotpCliDocument document = codec.decode(source)) {
            TotpCliEntry entry = document.getEntries().get(0);

            assertEquals("Issuer:alice", entry.getName());
            assertArrayEquals(json("foo"), entry.copySecret());
            assertNull(entry.getIssuer());
            assertNull(entry.getAlgorithm());
            assertNull(entry.getDigits());
            assertNull(entry.getPeriodSeconds());
            assertEquals("[{\"name\":\"Issuer:alice\",\"secret\":\"MZXW6\"}]",
                    new String(codec.encode(document), StandardCharsets.UTF_8));
        }

        assertArrayEquals(original, source);
    }

    @Test
    public void rawParametersAndDuplicateEntriesAreNotInterpretedOrFiltered() {
        String record = "{\"name\":\"\",\"secret\":\"\",\"issuer\":\"  issuer  \","
                + "\"algorithm\":\"Unknown-MD5\",\"digits\":-7,\"period_sec\":9223372036854775807}";

        try (TotpCliDocument document = codec.decode(json("[" + record + "," + record + "]"));
                TotpCliDocument decoded = codec.decode(codec.encode(document))) {
            assertEquals(2, decoded.getEntries().size());

            TotpCliEntry entry = decoded.getEntries().get(0);

            assertEquals("", entry.getName());
            assertEquals("  issuer  ", entry.getIssuer());
            assertEquals("Unknown-MD5", entry.getAlgorithm());
            assertEquals(Long.valueOf(-7), entry.getDigits());
            assertEquals(Long.valueOf(Long.MAX_VALUE), entry.getPeriodSeconds());
            assertEquals(0, entry.copySecret().length);
        }
    }

    @Test
    public void explicitNullDoesNotBecomeDefaultAndPeriodSecIsPreserved() throws Exception {
        try (TotpCliDocument document = codec.decode(new ByteArrayInputStream(
                     json("[{\"name\":\"用户😀\",\"secret\":\"MY\",\"issuer\":null,\"algorithm\":\"sHa-512\","
                             + "\"digits\":7,\"period_sec\":45}]")))) {
            TotpCliEntry entry = document.getEntries().get(0);

            assertNull(entry.getIssuer());
            assertEquals("sHa-512", entry.getAlgorithm());
            assertEquals(Long.valueOf(7), entry.getDigits());
            assertEquals(Long.valueOf(45), entry.getPeriodSeconds());

            try (TotpCliDocument roundTrip = codec.decode(codec.encode(document))) {
                assertEquals(entry.getName(), roundTrip.getEntries().get(0).getName());
            }
        }
    }

    @Test
    public void malformedTypesNumbersUnicodeAndBase32NeverReturnPartialDataOrSourceInExceptions() {
        for (String record : Arrays.asList("{\"name\":\"sensitive\",\"secret\":\"bad-secret\"}",
                     "{\"name\":1,\"secret\":\"MY\"}", "{\"name\":\"sensitive\",\"secret\":\"MY\",\"digits\":6.5}",
                     "{\"name\":\"sensitive\",\"secret\":\"MY\",\"digits\":\"6\"}",
                     "{\"name\":\"sensitive\",\"name\":\"again\",\"secret\":\"MY\"}", "{\"name\":\"sensitive\"}",
                     "{\"name\":\"sensitive\",\"secret\":\"MY\",\"issuer\":false}",
                     "{\"name\":\"\\ud800\",\"secret\":\"MY\"}")) {
            TransferException error = assertThrows(TransferException.class,
                    () -> codec.decode(json("[{\"name\":\"first\",\"secret\":\"MY\"}," + record + "]")));

            assertNull(error.getCause());
            assertFalse(error.getMessage().contains("sensitive"));
        }

        assertThrows(TransferException.class, () -> codec.decode(json("[] []")));
        assertThrows(TransferException.class, () -> codec.decode(new byte[] {'[', '"', (byte) 0xff, '"', ']'}));
        assertThrows(TransferException.class, () -> codec.decode(json("[/*comment*/]")));
    }

    @Test
    public void unrecognizedFieldsAreReportedRatherThanSilentlyDiscarded() {
        TransferException error = assertThrows(TransferException.class,
                () -> codec.decode(json("[{\"name\":\"alice\",\"secret\":\"MY\"},{\"name\":\"bob\",\"secret\":\"MY\",\"extra\":1}]")));
        assertEquals(TransferException.Reason.UNSUPPORTED_FIELD, error.getReason());
        assertEquals(2, error.getPosition());
    }

    @Test
    public void secretOwnershipAndClosedObjectsAreExplicit() {
        byte[] secret = {1, 2};
        TotpCliEntry entry = new TotpCliEntry("a", secret, null, null, null, null);
        TotpCliDocument document = new TotpCliDocument(Collections.singletonList(entry));
        secret[0] = 99;
        entry.close();

        assertArrayEquals(new byte[] {1, 2}, document.getEntries().get(0).copySecret());

        TotpCliEntry owned = document.getEntries().get(0);
        document.close();

        assertThrows(IllegalStateException.class, owned::copySecret);
        assertThrows(IllegalStateException.class, () -> codec.encode(document));
        assertThrows(TransferException.class, () -> codec.decode(new byte[TransferLimits.MAX_INPUT_BYTES + 1]));
    }

    @Test
    public void base32EncodingWorksAcrossEveryBlockRemainder() {
        for (int length = 0; length < 32; length++) {
            byte[] secret = new byte[length];
            for (int i = 0; i < length; i++) {
                secret[i] = (byte) (i * 17 + length);
            }
            try (TotpCliEntry entry = new TotpCliEntry("a", secret, null, null, null, null);
                    TotpCliDocument document = new TotpCliDocument(Collections.singletonList(entry));
                    TotpCliDocument decoded = codec.decode(codec.encode(document))) {
                assertArrayEquals(secret, decoded.getEntries().get(0).copySecret());
            }
        }
    }

    private static byte[] json(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }
}
