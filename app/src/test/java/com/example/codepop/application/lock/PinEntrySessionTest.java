package com.example.codepop.application.lock;

import org.junit.Test;

import java.util.ArrayDeque;
import java.util.Queue;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import java.util.function.Supplier;

import static org.junit.Assert.*;

public class PinEntrySessionTest {
    private final LockTestSupport.Store store = new LockTestSupport.Store();
    private final LockTestSupport.Clock clock = new LockTestSupport.Clock();
    private final AppLockController controller = new AppLockController(store, clock);
    private final Runner runner = new Runner();

    @Test
    public void savingFailureRestartsEntryAndAllowsSuccessfulRetry() {
        PinEntrySession session = session(PinEntrySession.Mode.SETUP);
        enter(session, "123456");
        assertEquals(PinEntrySession.Stage.CONFIRM_NEW, session.getStage());
        enter(session, "123457");
        assertEquals(PinEntrySession.Message.MISMATCH, session.getMessage());
        assertFalse(controller.isPinEnabled());

        store.failWrite = true;
        enter(session, "123456");
        runner.complete();
        assertEquals(PinEntrySession.Stage.ENTER_NEW, session.getStage());
        assertEquals(PinEntrySession.Message.STORAGE_FAILURE, session.getMessage());
        assertFalse(controller.isPinEnabled());

        store.failWrite = false;
        enter(session, "654321");
        enter(session, "654321");
        runner.complete();
        assertEquals(PinEntrySession.Stage.COMPLETE, session.getStage());
        assertTrue(controller.verifyPin("654321".toCharArray()).success);
    }

    @Test
    public void recreatedScreenReceivesCompletionWithoutUpdatingOldScreen() {
        controller.setPin("123456".toCharArray());
        controller.lockNow();
        PinEntrySession session = session(PinEntrySession.Mode.UNLOCK);
        AtomicInteger oldScreen = new AtomicInteger();
        session.attach(oldScreen::incrementAndGet);
        enter(session, "123456");
        assertTrue(session.isBusy());
        session.detach();
        int oldUpdates = oldScreen.get();
        runner.complete();
        assertEquals(oldUpdates, oldScreen.get());

        AtomicInteger newScreen = new AtomicInteger();
        session.attach(() -> {
            assertEquals(PinEntrySession.Stage.COMPLETE, session.getStage());
            newScreen.incrementAndGet();
        });
        assertEquals(1, newScreen.get());
        assertFalse(session.isBusy());
    }

    @Test
    public void pendingConfirmationSurvivesScreenRebinding() {
        PinEntrySession session = session(PinEntrySession.Mode.SETUP);
        enter(session, "123456");
        session.detach();
        session.attach(() -> {});
        enter(session, "123456");
        runner.complete();
        assertEquals(PinEntrySession.Stage.COMPLETE, session.getStage());
    }

    @Test
    public void settingActionFinishesInWorkerEvenIfScreenDisappearsBeforeDelivery() {
        controller.setPin("123456".toCharArray());
        PinEntrySession session = session(PinEntrySession.Mode.DISABLE_PIN);
        enter(session, "123457");
        runner.complete();
        assertTrue(controller.isPinEnabled());
        enter(session, "123456");
        session.detach();
        runner.work.remove().run();
        assertFalse(controller.isPinEnabled());
        assertTrue(session.isBusy());
        runner.delivery.remove().run();
        assertEquals(PinEntrySession.Stage.COMPLETE, session.getStage());
    }

    @Test
    public void biometricSettingActionsRequirePinAndAreNotDeferredToSettingsScreen() {
        controller.setPin("123456".toCharArray());
        PinEntrySession enable = session(PinEntrySession.Mode.ENABLE_BIOMETRIC);
        enter(enable, "123456");
        runner.complete();
        assertTrue(controller.isBiometricEnabled());
        PinEntrySession disable = session(PinEntrySession.Mode.DISABLE_BIOMETRIC);
        enter(disable, "123456");
        runner.complete();
        assertFalse(controller.isBiometricEnabled());
    }

    @Test
    public void changeFlowVerifiesCurrentPinAndCanRecoverFromSaveFailure() {
        controller.setPin("123456".toCharArray());
        PinEntrySession session = session(PinEntrySession.Mode.CHANGE);
        enter(session, "123456");
        runner.complete();
        assertEquals(PinEntrySession.Stage.ENTER_NEW, session.getStage());
        enter(session, "654321");
        enter(session, "654321");
        store.failWrite = true;
        runner.complete();
        assertEquals(PinEntrySession.Stage.ENTER_NEW, session.getStage());
        assertTrue(controller.verifyPin("123456".toCharArray()).success);
    }

    @Test
    public void unreadableCredentialsShowErrorAndKeepSessionIncomplete() {
        controller.setPin("123456".toCharArray());
        controller.lockNow();
        PinEntrySession session = session(PinEntrySession.Mode.UNLOCK);
        store.failRead = true;
        enter(session, "123456");
        runner.complete();
        assertEquals(PinEntrySession.Message.CREDENTIALS_UNAVAILABLE, session.getMessage());
        assertEquals(PinEntrySession.Stage.VERIFY_CURRENT, session.getStage());
        assertTrue(controller.isLocked());
        assertTrue(session.canEnterPin());
    }

    @Test
    public void biometricPromptIsNotRepeatedDuringRebindingOrAllowedDuringPinWork() {
        controller.setPin("123456".toCharArray());
        controller.setBiometricEnabled(true);
        controller.lockNow();
        PinEntrySession session = session(PinEntrySession.Mode.UNLOCK);
        assertTrue(session.beginBiometric(true));
        session.detach();
        session.attach(() -> {});
        assertFalse(session.beginBiometric(true));
        assertFalse(session.canEnterPin());
        session.biometricFinished(false);
        assertTrue(session.canEnterPin());
        assertFalse(session.beginBiometric(true));
        enter(session, "123456");
        assertFalse(session.beginBiometric(false));
        runner.complete();
        assertEquals(PinEntrySession.Stage.COMPLETE, session.getStage());
    }

    @Test
    public void completedAuthenticationMustBeRepeatedIfAppHasRelockedBeforeReturn() {
        controller.setPin("123456".toCharArray());
        PinEntrySession session = session(PinEntrySession.Mode.UNLOCK);
        enter(session, "123456");
        runner.complete();
        controller.lockNow();
        session.onForeground();
        assertEquals(PinEntrySession.Stage.VERIFY_CURRENT, session.getStage());
        assertEquals(0, session.getInputLength());
    }

    @Test
    public void clearedSessionDoesNotReceiveLateCompletionOrKeepInput() {
        controller.setPin("123456".toCharArray());
        PinEntrySession session = session(PinEntrySession.Mode.UNLOCK);
        enter(session, "123456");
        session.close();
        runner.complete();
        assertEquals(0, session.getInputLength());
        assertFalse(session.canEnterPin());
        assertNotEquals(PinEntrySession.Stage.COMPLETE, session.getStage());
    }

    private PinEntrySession session(PinEntrySession.Mode mode) {
        return new PinEntrySession(controller, runner, mode);
    }

    private static void enter(PinEntrySession session, String pin) {
        for (int i = 0; i < pin.length(); i++) {
            session.digit(pin.charAt(i));
        }
    }

    private static final class Runner implements PinEntrySession.Runner {
        final Queue<Runnable> work = new ArrayDeque<>();
        final Queue<Runnable> delivery = new ArrayDeque<>();

        @Override
        public <T> void submit(Supplier<T> task, Consumer<T> success, Consumer<RuntimeException> failure) {
            work.add(() -> {
                try {
                    T result = task.get();
                    delivery.add(() -> success.accept(result));
                } catch (RuntimeException e) {
                    delivery.add(() -> failure.accept(e));
                }
            });
        }

        void complete() {
            work.remove().run();
            delivery.remove().run();
        }
    }
}
