package com.example.codepop.application.lock;

import org.junit.Test;

import static org.junit.Assert.*;

public class ForegroundLockPolicyTest {
    @Test
    public void pairedConfigurationChangesDoNotAccumulateStartedActivities() {
        ForegroundLockPolicy policy = new ForegroundLockPolicy();
        assertFalse(policy.onActivityStarted(0L));
        for (int i = 0; i < 3; i++) {
            policy.onActivityStopped(1_000L + i * 1_000L);
            assertFalse(policy.onActivityStarted(1_100L + i * 1_000L));
        }
        policy.onActivityStopped(5_000L);
        assertTrue(policy.onActivityStarted(35_000L));
    }

    @Test
    public void foregroundTransitionsAndShortAbsencesKeepSessionOpen() {
        ForegroundLockPolicy policy = new ForegroundLockPolicy();
        policy.onActivityStarted(1_000L);
        assertFalse(policy.onActivityStarted(2_000L));
        policy.onActivityStopped(3_000L);
        assertFalse(policy.onActivityStarted(60_000L));
        policy.onActivityStopped(61_000L);
        policy.onActivityStopped(62_000L);
        assertFalse(policy.onActivityStarted(91_999L));
        policy.onActivityStopped(92_000L);
        assertTrue(policy.onActivityStarted(122_000L));
    }
}
