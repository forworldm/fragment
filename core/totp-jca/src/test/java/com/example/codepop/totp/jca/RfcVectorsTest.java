package com.example.codepop.totp.jca;

import com.example.codepop.totp.Base32;
import com.example.codepop.totp.HotpGenerator;
import com.example.codepop.totp.OtpAlgorithm;
import com.example.codepop.totp.TotpGenerator;
import com.example.codepop.totp.TotpParameters;

import org.junit.Test;

import java.nio.charset.StandardCharsets;
import java.time.Instant;

import static org.junit.Assert.assertEquals;

public class RfcVectorsTest {
    @Test
    public void matchesAllTenRfc4226AppendixDHotpVectors() {
        byte[] secret = ascii("12345678901234567890");
        String[] expected = {"755224", "287082", "359152", "969429", "338314",
                "254676", "287922", "162583", "399871", "520489"};
        HotpGenerator generator = JcaTotp.createHotpGenerator();
        for (int counter = 0; counter < expected.length; counter++) {
            assertEquals("counter " + counter, expected[counter],
                    generator.generate(secret, counter, OtpAlgorithm.SHA1, 6));
        }
    }

    @Test
    public void matchesAllEighteenRfc6238AppendixBVectors() {
        long[] timestamps = {59, 1_111_111_109L, 1_111_111_111L,
                1_234_567_890L, 2_000_000_000L, 20_000_000_000L};
        OtpAlgorithm[] algorithms = {OtpAlgorithm.SHA1, OtpAlgorithm.SHA256, OtpAlgorithm.SHA512};
        byte[][] secrets = {ascii("12345678901234567890"),
                ascii("12345678901234567890123456789012"),
                ascii("1234567890123456789012345678901234567890123456789012345678901234")};
        String[][] expected = {
                {"94287082", "46119246", "90693936"},
                {"07081804", "68084774", "25091201"},
                {"14050471", "67062674", "99943326"},
                {"89005924", "91819424", "93441116"},
                {"69279037", "90698825", "38618901"},
                {"65353130", "77737706", "47863826"}
        };
        TotpGenerator generator = JcaTotp.createGenerator();
        for (int t = 0; t < timestamps.length; t++) {
            for (int a = 0; a < algorithms.length; a++) {
                TotpParameters parameters = TotpParameters.of(algorithms[a], 8, 30);
                assertEquals(algorithms[a] + " at " + timestamps[t], expected[t][a],
                        generator.generate(secrets[a], Instant.ofEpochSecond(timestamps[t]), parameters).getValue());
            }
        }
    }

    @Test
    public void generatesDefaultTotpFromBase32Secret() {
        byte[] secret = Base32.decode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
        assertEquals("287082", JcaTotp.createGenerator().generate(secret, Instant.ofEpochSecond(59)).getValue());
    }

    private static byte[] ascii(String value) {
        return value.getBytes(StandardCharsets.US_ASCII);
    }
}
