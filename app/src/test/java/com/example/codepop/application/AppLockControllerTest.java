package com.example.codepop.application;

import com.example.codepop.application.lock.AppLockController;
import com.example.codepop.application.lock.LockTestSupport;
import com.example.codepop.application.lock.PinAttemptPolicy;
import com.example.codepop.application.lock.PinHasher;
import com.example.codepop.application.lock.PinLockStore;

import org.junit.Test;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.*;

public class AppLockControllerTest {
    private final LockTestSupport.Store store = new LockTestSupport.Store();
    private final LockTestSupport.Clock clock = new LockTestSupport.Clock();

    @Test
    public void pinHasherValidatesSixDigitPinsWithRandomSalt() {
        String first = PinHasher.hash("123456".toCharArray());
        String second = PinHasher.hash("123456".toCharArray());
        assertNotEquals(first, second);
        assertTrue(PinHasher.verify("123456".toCharArray(), first));
        assertFalse(PinHasher.verify("123457".toCharArray(), first));
        assertFalse(PinHasher.verify("12345".toCharArray(), first));
        assertFalse(PinHasher.verify("12345a".toCharArray(), first));
        assertThrows(IllegalArgumentException.class, () -> PinHasher.hash("1234".toCharArray()));
        assertThrows(IllegalArgumentException.class, () -> PinHasher.hash("abcdef".toCharArray()));
    }

    @Test
    public void attemptPolicyAppliesExponentialCooldownAndClampsRestoredDuration() {
        assertEquals(0L, PinAttemptPolicy.cooldownForFailures(1));
        assertEquals(0L, PinAttemptPolicy.cooldownForFailures(4));
        assertEquals(30_000L, PinAttemptPolicy.cooldownForFailures(5));
        assertEquals(60_000L, PinAttemptPolicy.cooldownForFailures(6));
        assertEquals(120_000L, PinAttemptPolicy.cooldownForFailures(7));
        assertEquals(240_000L, PinAttemptPolicy.cooldownForFailures(8));
        assertEquals(300_000L, PinAttemptPolicy.cooldownForFailures(9));
        assertEquals(300_000L, PinAttemptPolicy.cooldownForFailures(20));
        assertEquals(300_000L, PinAttemptPolicy.cooldownForFailures(Integer.MAX_VALUE));
        assertEquals(300_000L, PinAttemptPolicy.remainingCooldownMs(1_000_000_000L, 1_000L));
        assertEquals(0L, PinAttemptPolicy.remainingCooldownMs(1_000L, 1_000L));
    }

    @Test
    public void coldStartLocksWithoutReadingCredentialsAndAuthenticationWipesInput() {
        AppLockController controller = new AppLockController(store, clock);
        assertFalse(controller.isLocked());
        controller.setPin("246810".toCharArray());
        assertTrue(controller.isPinEnabled());
        assertFalse(controller.isLocked());

        AppLockController restarted = new AppLockController(store, clock);
        assertTrue(restarted.isLocked());
        assertFalse(restarted.isBiometricEnabled());
        assertEquals(0, store.reads);

        char[] input = "246810".toCharArray();
        assertTrue(restarted.verifyPin(input).success);
        assertArrayEquals(new char[6], input);
        assertFalse(restarted.isLocked());
    }

    @Test
    public void cooldownBlocksEvenCorrectPinAndDisablingClearsBiometric() {
        AppLockController controller = configured();
        controller.setBiometricEnabled(true);
        controller.lockNow();
        for (int i = 0; i < 4; i++) {
            assertFalse(controller.verifyPin("000000".toCharArray()).success);
        }
        assertEquals(30_000L, controller.verifyPin("000000".toCharArray()).remainingCooldownMs);
        clock.elapsed = 10_000L;
        assertFalse(controller.verifyPin("654321".toCharArray()).success);
        clock.elapsed = 31_000L;
        assertTrue(controller.verifyPin("654321".toCharArray()).success);
        assertEquals(0, store.failures);
        assertFalse(controller.isLocked());

        controller.disablePin();
        assertFalse(controller.isPinEnabled());
        assertFalse(controller.isBiometricEnabled());
        assertFalse(controller.isLocked());
    }

    @Test
    public void unreadableCredentialsKeepLockEnabledAndCanBeRetried() {
        AppLockController controller = configured();
        controller.lockNow();
        store.failRead = true;
        char[] input = "654321".toCharArray();
        assertThrows(PinLockStore.Failure.class, () -> controller.verifyPin(input));
        assertArrayEquals(new char[6], input);
        assertTrue(controller.isLocked());
        assertTrue(controller.isPinEnabled());
        assertEquals(AppLockController.PinState.UNAVAILABLE, controller.getPinState());
        assertEquals(0, store.failures);

        store.failRead = false;
        assertTrue(controller.verifyPin("654321".toCharArray()).success);
        assertEquals(AppLockController.PinState.ENABLED, controller.getPinState());
    }

    @Test
    public void metadataReadFailureAlsoKeepsLockEnabledUntilRecovery() {
        store.verifier = PinHasher.hash("654321".toCharArray());
        store.failMetadata = true;
        AppLockController controller = new AppLockController(store, clock);
        assertTrue(controller.isLocked());
        assertThrows(PinLockStore.Failure.class, () -> controller.verifyPin("654321".toCharArray()));
        store.failMetadata = false;
        assertTrue(controller.verifyPin("654321".toCharArray()).success);
    }

    @Test
    public void restoredCooldownDecreasesDespiteWallClockChanges() {
        store.verifier = PinHasher.hash("654321".toCharArray());
        store.lockedUntil = 1_000_000_000L;
        AppLockController controller = new AppLockController(store, clock);
        assertEquals(300_000L, controller.remainingCooldownMs());
        clock.wall -= 86_400_000L;
        clock.elapsed += 20_000L;
        assertEquals(280_000L, controller.remainingCooldownMs());
        clock.wall += 172_800_000L;
        clock.elapsed += 280_000L;
        assertEquals(0L, controller.remainingCooldownMs());
    }

    @Test
    public void statusQueriesDoNotWaitForCredentialIo() throws Exception {
        AppLockController controller = configured();
        controller.lockNow();
        CountDownLatch entered = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        store.beforeRead = () -> {
            entered.countDown();
            try {
                assertTrue(release.await(5, TimeUnit.SECONDS));
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new AssertionError(e);
            }
        };
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<?> verification = executor.submit(() -> controller.verifyPin("654321".toCharArray()));
            assertTrue(entered.await(5, TimeUnit.SECONDS));
            assertTrue(executor.submit(controller::isLocked).get(1, TimeUnit.SECONDS));
            release.countDown();
            verification.get(5, TimeUnit.SECONDS);
        } finally {
            release.countDown();
            executor.shutdownNow();
        }
    }

    private AppLockController configured() {
        AppLockController controller = new AppLockController(store, clock);
        controller.setPin("654321".toCharArray());
        return controller;
    }
}
