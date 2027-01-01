package com.example.codepop;

import androidx.test.ext.junit.runners.AndroidJUnit4;

import com.example.codepop.totp.Base32;
import com.example.codepop.totp.TotpCode;
import com.example.codepop.totp.jca.JcaTotp;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.time.Duration;
import java.time.Instant;

import static org.junit.Assert.assertEquals;

/** Exercises java.time desugaring and the crypto provider on the device. */
@RunWith(AndroidJUnit4.class)
public class TotpCompatibilityTest {
    @Test
    public void generatesTotpWithSubsecondTimeOnAndroid() {
        byte[] secret = Base32.decode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
        TotpCode code = JcaTotp.createGenerator().generate(secret, Instant.ofEpochMilli(59_750));
        assertEquals("287082", code.getValue());
        assertEquals(60, code.getTimeStep().getValidUntilEpochSecond());
        assertEquals(Duration.ofMillis(250),
                code.getTimeStep().remainingAt(Instant.ofEpochMilli(59_750)));
        assertEquals(Duration.ZERO, code.getTimeStep().remainingAt(Instant.ofEpochSecond(60)));
    }
}
