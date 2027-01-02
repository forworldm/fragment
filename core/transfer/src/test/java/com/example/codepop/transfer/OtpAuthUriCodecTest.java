package com.example.codepop.transfer;

import org.junit.Test;

import static org.junit.Assert.*;

public class OtpAuthUriCodecTest {
    private final OtpAuthUriCodec codec = new OtpAuthUriCodec();

    @Test
    public void parsesStandardTotpUriWithIssuerPrefixAndCustomParams() {
        String uri = "otpauth://totp/GitHub:alice%40example.com"
                + "?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA256&digits=7&period=45&image=https%3A%2F%2Fexample.com%2Fi.png";
        try (OtpAuthUri parsed = codec.decode(uri)) {
            assertEquals("totp", parsed.getType());
            assertEquals("GitHub", parsed.getIssuer());
            assertEquals("alice@example.com", parsed.getLabel());
            assertEquals("SHA256", parsed.getAlgorithm());
            assertEquals(Integer.valueOf(7), parsed.getDigits());
            assertEquals(Integer.valueOf(45), parsed.getPeriodSeconds());
            assertNull(parsed.getCounter());
            assertEquals("https://example.com/i.png", parsed.getExtraParameters().get("image"));
            assertTrue(parsed.copySecret().length > 0);
        }
    }

    @Test
    public void keepsOptionalParametersNullAndPreservesHotpAndMd5() {
        try (OtpAuthUri minimal = codec.decode("otpauth://totp/My%20Service:bob?secret=JBSWY3DPEHPK3PXP")) {
            assertEquals("My Service", minimal.getIssuer());
            assertEquals("bob", minimal.getLabel());
            assertNull(minimal.getAlgorithm());
            assertNull(minimal.getDigits());
            assertNull(minimal.getPeriodSeconds());
        }

        try (OtpAuthUri hotp = codec.decode("otpauth://hotp/Bank:carol?secret=JBSWY3DPEHPK3PXP&algorithm=MD5&counter=42")) {
            assertEquals("hotp", hotp.getType());
            assertEquals("MD5", hotp.getAlgorithm());
            assertEquals(Long.valueOf(42L), hotp.getCounter());
        }
    }

    @Test
    public void preservesEmptySecretAndRejectsMissingOrInvalidFields() {
        try (OtpAuthUri empty = codec.decode("otpauth://totp/Test?secret=")) {
            assertEquals(0, empty.copySecret().length);
        }

        assertThrows(TransferException.class, () -> codec.decode("https://example.com"));
        assertThrows(TransferException.class, () -> codec.decode("otpauth://totp/Test"));
        assertThrows(TransferException.class, () -> codec.decode("otpauth://totp/Test?secret=!!!"));
        assertThrows(TransferException.class, () -> codec.decode("otpauth://totp/Test?secret=JBSWY3DPEHPK3PXP&digits=abc"));
        assertThrows(TransferException.class, () -> codec.decode("otpauth://totp/Test?secret=MY&secret=OTHER"));
    }

    @Test
    public void acceptsPlatformExtensionsEmptySegmentsAndRepeatedParameters() {
        try (OtpAuthUri parsed = codec.decode("OTPAUTH://TOTP/Work:alice+test"
                + "?secret=%20my%20&&issuer=Work&issuer=Other&digits=%206%20&period=&vendor&")) {
            assertEquals("Work", parsed.getIssuer());
            assertEquals("alice+test", parsed.getLabel());
            assertEquals(Integer.valueOf(6), parsed.getDigits());
            assertNull(parsed.getPeriodSeconds());
            assertEquals("", parsed.getExtraParameters().get("vendor"));
            assertArrayEquals(new byte[] {102}, parsed.copySecret());
        }
    }

    @Test
    public void preservesRawAndPercentEncodedUnicode() {
        for (String label : new String[] {"服务:😀账户", "%E6%9C%8D%E5%8A%A1:%F0%9F%98%80%E8%B4%A6%E6%88%B7"}) {
            try (OtpAuthUri parsed = codec.decode("otpauth://totp/" + label + "?secret=MY")) {
                assertEquals("服务", parsed.getIssuer());
                assertEquals("😀账户", parsed.getLabel());
            }
        }
    }

    @Test
    public void closingWipesSecretAndBlocksFurtherReads() {
        OtpAuthUri parsed = codec.decode("otpauth://totp/Test?secret=JBSWY3DPEHPK3PXP");
        parsed.close();
        assertThrows(IllegalStateException.class, parsed::copySecret);
    }
}
