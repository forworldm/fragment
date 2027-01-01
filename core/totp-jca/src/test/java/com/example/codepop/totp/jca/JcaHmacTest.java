package com.example.codepop.totp.jca;

import com.example.codepop.totp.OtpAlgorithm;
import com.example.codepop.totp.TotpGenerator;

import org.junit.Test;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

public class JcaHmacTest {
    @Test
    public void doesNotModifyCallerArrays() {
        byte[] secret = {1, 2, 3};
        byte[] message = {4, 5, 6};
        for (OtpAlgorithm algorithm : OtpAlgorithm.values()) {
            new JcaHmac().compute(algorithm, secret, message);
        }
        assertArrayEquals(new byte[]{1, 2, 3}, secret);
        assertArrayEquals(new byte[]{4, 5, 6}, message);
    }

    @Test
    public void rejectsInvalidInputs() {
        JcaHmac hmac = new JcaHmac();
        assertThrows(NullPointerException.class, () -> hmac.compute(null, new byte[]{1}, new byte[0]));
        assertThrows(NullPointerException.class, () -> hmac.compute(OtpAlgorithm.SHA1, null, new byte[0]));
        assertThrows(NullPointerException.class, () -> hmac.compute(OtpAlgorithm.SHA1, new byte[]{1}, null));
        assertThrows(IllegalArgumentException.class, () -> hmac.compute(OtpAlgorithm.SHA1, new byte[0], new byte[0]));
    }

    @Test
    public void sharedGeneratorSupportsConcurrentCalls() throws Exception {
        TotpGenerator generator = JcaTotp.createGenerator();
        byte[] secret = "12345678901234567890".getBytes(StandardCharsets.US_ASCII);
        ExecutorService executor = Executors.newFixedThreadPool(4);
        try {
            List<Callable<String>> calls = new ArrayList<>();
            for (int i = 0; i < 100; i++) {
                calls.add(() -> generator.generate(secret, Instant.ofEpochSecond(59)).getValue());
            }
            for (Future<String> result : executor.invokeAll(calls)) {
                assertEquals("287082", result.get());
            }
        } finally {
            executor.shutdownNow();
        }
    }
}
