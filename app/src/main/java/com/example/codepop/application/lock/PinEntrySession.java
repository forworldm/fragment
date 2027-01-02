package com.example.codepop.application.lock;

import java.util.Arrays;
import java.util.function.Consumer;
import java.util.function.Supplier;

/** Retains the PIN flow and task results in memory. Accessed on the UI thread. */
public final class PinEntrySession implements AutoCloseable {
    public enum Mode { UNLOCK, SETUP, VERIFY, CHANGE, DISABLE_PIN, ENABLE_BIOMETRIC, DISABLE_BIOMETRIC }
    public enum Stage { VERIFY_CURRENT, ENTER_NEW, CONFIRM_NEW, COMPLETE }
    public enum Message { NONE, WRONG_PIN, MISMATCH, STORAGE_FAILURE, CREDENTIALS_UNAVAILABLE }

    public interface Runner {
        <T> void submit(Supplier<T> task, Consumer<T> success, Consumer<RuntimeException> failure);
    }

    private enum Operation { VERIFY, SAVE, BIOMETRIC }

    private final AppLockController controller;
    private final Runner runner;
    private final Mode mode;
    private final char[] input = new char[PinHasher.PIN_LENGTH];
    private char[] pendingNewPin;
    private int inputLength;
    private Stage stage;
    private Message message = Message.NONE;
    private boolean busy;
    private boolean closed;
    private boolean biometricAutoPrompted;
    private boolean biometricActive;
    private Runnable listener;

    public PinEntrySession(AppLockController controller, Runner runner, Mode mode) {
        this.controller = controller;
        this.runner = runner;
        this.mode = mode;
        stage = mode == Mode.SETUP && !controller.isPinEnabled()
                ? Stage.ENTER_NEW : Stage.VERIFY_CURRENT;
        if (controller.getPinState() == AppLockController.PinState.UNAVAILABLE) {
            message = Message.CREDENTIALS_UNAVAILABLE;
        }
    }

    public Mode getMode() {
        return mode;
    }

    public Stage getStage() {
        return stage;
    }

    public Message getMessage() {
        return message;
    }

    public int getInputLength() {
        return inputLength;
    }

    public boolean isBusy() {
        return busy;
    }

    public void onForeground() {
        if (!busy && controller.isLocked() && stage != Stage.VERIFY_CURRENT) {
            clearInput();
            clearPendingPin();
            stage = Stage.VERIFY_CURRENT;
            message = Message.NONE;
        }
    }

    public long remainingCooldownMs() {
        return stage == Stage.VERIFY_CURRENT ? controller.remainingCooldownMs() : 0L;
    }

    public boolean canEnterPin() {
        return !closed && !busy && !biometricActive && stage != Stage.COMPLETE && remainingCooldownMs() == 0L;
    }

    public void attach(Runnable listener) {
        if (!closed) {
            this.listener = listener;
            listener.run();
        }
    }

    public void detach() {
        listener = null;
    }

    public void digit(char digit) {
        if (!canEnterPin() || digit < '0' || digit > '9' || inputLength == input.length) {
            return;
        }
        message = Message.NONE;
        input[inputLength++] = digit;
        if (inputLength == input.length) {
            submit();
        } else {
            notifyChanged();
        }
    }

    public void backspace() {
        if (canEnterPin() && inputLength > 0) {
            input[--inputLength] = '\0';
            message = Message.NONE;
            notifyChanged();
        }
    }

    private void submit() {
        char[] submitted = input.clone();
        clearInput();
        if (stage == Stage.ENTER_NEW) {
            clearPendingPin();
            pendingNewPin = submitted;
            stage = Stage.CONFIRM_NEW;
            notifyChanged();
            return;
        }
        if (stage == Stage.CONFIRM_NEW) {
            boolean matches = Arrays.equals(pendingNewPin, submitted);
            wipe(submitted);
            if (!matches) {
                message = Message.MISMATCH;
                notifyChanged();
                return;
            }
            char[] toSave = pendingNewPin;
            pendingNewPin = null;
            start(Operation.SAVE, toSave);
            return;
        }
        start(Operation.VERIFY, submitted);
    }

    private void start(Operation operation, char[] pin) {
        busy = true;
        notifyChanged();
        try {
            runner.submit(() -> {
                try {
                    return execute(operation, pin);
                } finally {
                    wipe(pin);
                }
            }, success -> {
                busy = false;
                if (!closed) {
                    accept(operation, success);
                    notifyChanged();
                }
            }, failure -> fail(operation, pin));
        } catch (RuntimeException e) {
            fail(operation, pin);
        }
    }

    private boolean execute(Operation operation, char[] pin) {
        if (operation == Operation.SAVE) {
            controller.setPin(pin);
            return true;
        }
        if (operation == Operation.BIOMETRIC) {
            return controller.markUnlockedByBiometric();
        }
        if (!controller.verifyPin(pin).success) {
            return false;
        }

        switch (mode) {
            case DISABLE_PIN:
                controller.disablePin();
                break;
            case ENABLE_BIOMETRIC:
                controller.setBiometricEnabled(true);
                break;
            case DISABLE_BIOMETRIC:
                controller.setBiometricEnabled(false);
                break;
            default:
                break;
        }
        return true;
    }

    private void accept(Operation operation, boolean success) {
        if (!success) {
            message = operation == Operation.BIOMETRIC ? Message.STORAGE_FAILURE : Message.WRONG_PIN;
        } else if (operation == Operation.VERIFY && (mode == Mode.CHANGE || mode == Mode.SETUP)) {
            stage = Stage.ENTER_NEW;
        } else {
            stage = Stage.COMPLETE;
        }
    }

    private void fail(Operation operation, char[] pin) {
        wipe(pin);
        busy = false;
        if (closed) {
            return;
        }
        if (operation == Operation.SAVE) {
            clearPendingPin();
            stage = Stage.ENTER_NEW;
        }
        message = controller.getPinState() == AppLockController.PinState.UNAVAILABLE
                ? Message.CREDENTIALS_UNAVAILABLE : Message.STORAGE_FAILURE;
        notifyChanged();
    }

    public boolean canUseBiometric() {
        return !closed && !busy && !biometricActive && mode == Mode.UNLOCK
                && stage == Stage.VERIFY_CURRENT && controller.isBiometricEnabled();
    }

    public boolean beginBiometric(boolean automatic) {
        if (!canUseBiometric() || (automatic && biometricAutoPrompted)) {
            return false;
        }
        biometricAutoPrompted = true;
        biometricActive = true;
        clearInput();
        message = Message.NONE;
        notifyChanged();
        return true;
    }

    public void biometricFinished(boolean authenticated) {
        if (closed || !biometricActive) {
            return;
        }
        biometricActive = false;
        if (authenticated) {
            start(Operation.BIOMETRIC, null);
        } else {
            notifyChanged();
        }
    }

    private void clearInput() {
        wipe(input);
        inputLength = 0;
    }

    private void clearPendingPin() {
        wipe(pendingNewPin);
        pendingNewPin = null;
    }

    private static void wipe(char[] pin) {
        if (pin != null) {
            Arrays.fill(pin, '\0');
        }
    }

    private void notifyChanged() {
        if (listener != null) {
            listener.run();
        }
    }

    @Override
    public void close() {
        closed = true;
        detach();
        clearInput();
        clearPendingPin();
    }
}
