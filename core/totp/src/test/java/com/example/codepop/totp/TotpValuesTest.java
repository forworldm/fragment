package com.example.codepop.totp;

import org.junit.Test;

import java.time.Instant;
import java.util.HashSet;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

public class TotpValuesTest {
    @Test
    public void equalParametersWorkAsCacheKeys() {
        TotpParameters copy = TotpParameters.of(OtpAlgorithm.SHA1, 6, 30);
        assertEquals(TotpParameters.DEFAULT, copy);
        Set<TotpParameters> keys = new HashSet<>();
        keys.add(TotpParameters.DEFAULT);
        assertTrue(keys.contains(copy));
        assertNotEquals(copy, TotpParameters.of(OtpAlgorithm.SHA256, 6, 30));
        assertNotEquals(copy, TotpParameters.of(OtpAlgorithm.SHA1, 7, 30));
        assertNotEquals(copy, TotpParameters.of(OtpAlgorithm.SHA1, 6, 60));
        assertNotEquals(copy, new TotpParameters(OtpAlgorithm.SHA1, 6, 30, Instant.ofEpochSecond(1)));
        assertNotEquals(copy, null);
        assertTrue(copy.toString().contains("SHA1"));
    }

    @Test
    public void publicFixturesHaveValueEqualityAndRedactedDiagnostics() {
        TotpTimeStep firstStep = TotpTimeStep.at(Instant.ofEpochSecond(59), TotpParameters.DEFAULT);
        TotpTimeStep secondStep = TotpTimeStep.at(Instant.ofEpochSecond(59),
                TotpParameters.of(OtpAlgorithm.SHA1, 6, 30));
        TotpCode first = new TotpCode("287082", firstStep);
        TotpCode second = new TotpCode("287082", secondStep);
        assertEquals(firstStep, secondStep);
        assertEquals(firstStep.hashCode(), secondStep.hashCode());
        assertEquals(first, second);
        assertEquals(first.hashCode(), second.hashCode());
        assertFalse(first.toString().contains(first.getValue()));
        assertNotEquals(first, new TotpCode("000000", firstStep));
        TotpTimeStep later = TotpTimeStep.at(Instant.ofEpochSecond(59, 1), TotpParameters.DEFAULT);
        assertEquals(firstStep, later);
        assertEquals(first, new TotpCode("287082", later));
        TotpTimeStep next = TotpTimeStep.at(Instant.ofEpochSecond(60), TotpParameters.DEFAULT);
        assertNotEquals(firstStep, next);
        assertNotEquals(first, new TotpCode("287082", next));
    }

    @Test
    public void rejectsMalformedFixtures() {
        TotpTimeStep step = TotpTimeStep.at(Instant.EPOCH, TotpParameters.DEFAULT);
        assertThrows(IllegalArgumentException.class, () -> new TotpCode("12345", step));
        assertThrows(IllegalArgumentException.class, () -> new TotpCode("1234567", step));
        assertThrows(IllegalArgumentException.class, () -> new TotpCode("12345x", step));
        assertThrows(IllegalArgumentException.class, () -> new TotpCode("１２３４５６", step));
        assertThrows(NullPointerException.class, () -> new TotpCode(null, step));
        assertThrows(NullPointerException.class, () -> new TotpCode("123456", null));
    }
}
