package com.example.codepop.totp;

import org.junit.Test;

import java.time.Duration;
import java.time.Instant;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

public class TotpGeneratorTest {
    private static final byte[] SECRET = {1};
    private final HotpGenerator hotp = new HotpGenerator((algorithm, secret, message) ->
            new byte[algorithm.getDigestLength()]);
    private final TotpGenerator totp = new TotpGenerator(hotp);

    @Test
    public void defaultPeriodHasPreciselyDefinedBoundaries() {
        assertCode(0, 0, 30);
        assertCode(29, 0, 1);
        assertCode(30, 1, 30);
        assertCode(59, 1, 1);
        assertCode(60, 2, 30);
    }

    private void assertCode(long timestamp, long counter, int remaining) {
        TotpCode code = totp.generate(SECRET, Instant.ofEpochSecond(timestamp));
        assertEquals("000000", code.getValue());
        assertEquals(counter, code.getCounter());
        assertEquals(Duration.ofSeconds(remaining),
                code.getTimeStep().remainingAt(Instant.ofEpochSecond(timestamp)));
    }

    @Test
    public void supportsCustomEpochPeriodAlgorithmAndDigits() {
        TotpParameters parameters = new TotpParameters(OtpAlgorithm.SHA512, 7, 60, Instant.ofEpochSecond(100));
        TotpGenerator generator = new TotpGenerator(new HotpGenerator((algorithm, secret, message) -> {
            assertEquals(OtpAlgorithm.SHA512, algorithm);
            assertArrayEquals(SECRET, secret);
            assertArrayEquals(new byte[]{0, 0, 0, 0, 0, 0, 0, 1}, message);
            return new byte[64];
        }));
        TotpCode code = generator.generate(SECRET, Instant.ofEpochSecond(160), parameters);
        assertEquals("0000000", code.getValue());
        assertEquals(1, code.getCounter());
        assertEquals(Duration.ofSeconds(60), code.getTimeStep().remainingAt(Instant.ofEpochSecond(160)));
        TotpCode previous = totp.generate(SECRET, Instant.ofEpochSecond(159), parameters);
        assertEquals(Duration.ofSeconds(1), previous.getTimeStep().remainingAt(Instant.ofEpochSecond(159)));
        assertEquals(0, totp.generate(SECRET, Instant.ofEpochSecond(100), parameters).getCounter());
    }

    @Test
    public void supportsTimestampsBeyond2038AndAtInstantLimit() {
        assertCode(20_000_000_000L, 666_666_666L, 10);
        long maxSecond = Instant.MAX.getEpochSecond();
        TotpCode code = totp.generate(SECRET, Instant.MAX);
        assertEquals(maxSecond / 30, code.getCounter());
        assertEquals(Duration.ofSeconds(30 - maxSecond % 30).minusNanos(Instant.MAX.getNano()),
                code.getTimeStep().remainingAt(Instant.MAX));
        TotpParameters parameters = new TotpParameters(OtpAlgorithm.SHA1, 6, 1,
                Instant.ofEpochSecond(maxSecond));
        assertEquals(0, totp.generate(SECRET, Instant.MAX, parameters).getCounter());
        assertEquals(Duration.ofNanos(1),
                totp.generate(SECRET, Instant.MAX, parameters).getTimeStep().remainingAt(Instant.MAX));
        assertEquals(maxSecond + 1,
                totp.generate(SECRET, Instant.MAX, parameters).getTimeStep().getValidUntilEpochSecond());
    }

    @Test
    public void encodesAllEightCounterBytesInBigEndianOrder() {
        HotpGenerator generator = new HotpGenerator((algorithm, secret, message) -> {
            assertArrayEquals(new byte[]{1, 2, 3, 4, 5, 6, 7, 8}, message);
            return new byte[20];
        });
        assertEquals("000000", generator.generate(SECRET, 0x0102030405060708L, OtpAlgorithm.SHA1, 6));
    }

    @Test
    public void truncatesAtDynamicOffsetAndClearsSignBit() {
        HotpGenerator generator = new HotpGenerator((algorithm, secret, message) -> {
            byte[] digest = new byte[20];
            digest[15] = (byte) 0xff;
            digest[16] = (byte) 0xff;
            digest[17] = (byte) 0xff;
            digest[18] = (byte) 0xff;
            digest[19] = 15;
            return digest;
        });
        assertEquals("483647", generator.generate(SECRET, 0, OtpAlgorithm.SHA1, 6));
        assertEquals("7483647", generator.generate(SECRET, 0, OtpAlgorithm.SHA1, 7));
        assertEquals("47483647", generator.generate(SECRET, 0, OtpAlgorithm.SHA1, 8));
    }

    @Test
    public void rejectsInvalidInputs() {
        assertThrows(IllegalArgumentException.class, () -> totp.generate(SECRET, Instant.ofEpochSecond(-1)));
        TotpParameters futureEpoch = new TotpParameters(OtpAlgorithm.SHA1, 6, 30, Instant.ofEpochSecond(100));
        assertThrows(IllegalArgumentException.class, () -> totp.generate(SECRET, Instant.ofEpochSecond(99), futureEpoch));
        assertThrows(IllegalArgumentException.class, () -> totp.generate(new byte[0], Instant.EPOCH));
        assertThrows(NullPointerException.class, () -> totp.generate(null, Instant.EPOCH));
        assertThrows(NullPointerException.class, () -> totp.generate(SECRET, Instant.EPOCH, null));
        assertThrows(NullPointerException.class, () -> totp.generate(SECRET, null));
        assertThrows(NullPointerException.class, () -> totp.generateForStep(SECRET, null));
        assertThrows(IllegalArgumentException.class, () -> hotp.generate(SECRET, -1, OtpAlgorithm.SHA1, 6));
        for (int digits : new int[]{5, 9, Integer.MAX_VALUE}) {
            assertThrows(IllegalArgumentException.class, () -> hotp.generate(SECRET, 0, OtpAlgorithm.SHA1, digits));
            assertThrows(IllegalArgumentException.class, () -> TotpParameters.of(OtpAlgorithm.SHA1, digits, 30));
        }
        for (int period : new int[]{0, -1}) {
            assertThrows(IllegalArgumentException.class, () -> TotpParameters.of(OtpAlgorithm.SHA1, 6, period));
        }
        assertThrows(IllegalArgumentException.class, () -> new TotpParameters(OtpAlgorithm.SHA1, 6, 30, Instant.ofEpochSecond(-1)));
        assertThrows(IllegalArgumentException.class, () -> new TotpParameters(OtpAlgorithm.SHA1, 6, 30, Instant.ofEpochSecond(0, 1)));
        assertThrows(NullPointerException.class, () -> new TotpParameters(OtpAlgorithm.SHA1, 6, 30, null));
        assertThrows(NullPointerException.class, () -> TotpParameters.of(null, 6, 30));
        assertThrows(NullPointerException.class, () -> new HotpGenerator(null));
        assertThrows(NullPointerException.class, () -> new TotpGenerator(null));
        assertThrows(NullPointerException.class, () -> hotp.generate(SECRET, 0, null, 6));
    }

    @Test
    public void rejectsBrokenHmacAdapters() {
        for (byte[] digest : new byte[][]{null, new byte[0], new byte[19], new byte[21]}) {
            HotpGenerator broken = new HotpGenerator((algorithm, secret, message) -> digest);
            assertThrows(IllegalStateException.class, () -> broken.generate(SECRET, 0, OtpAlgorithm.SHA1, 6));
        }
    }

}
