package com.example.codepop.ui.common;

import androidx.lifecycle.ViewModel;

import com.example.codepop.CodePopApp;

import java.util.function.Consumer;
import java.util.function.Supplier;

/** Keeps background work independent of an Activity instance. Accessed on the main thread. */
public abstract class TransferTaskModel extends ViewModel {
    interface Runner {
        <T> void submit(Supplier<T> task, CodePopApp.Callback<T> callback);
    }

    private boolean busy;
    private RuntimeException error;
    private Runnable listener;
    private boolean cleared;

    public final void attach(Runnable listener) {
        this.listener = listener;
        listener.run();
    }

    public final void detach() {
        listener = null;
    }

    protected final <T> void run(CodePopApp app, CodePopApp.StorageTask<T> task,
            Runnable cleanup, Consumer<T> accept) {
        start(callback -> app.runStorage(task, callback), cleanup, accept);
    }

    protected final <T> void runBackground(CodePopApp app, Supplier<T> task,
            Runnable cleanup, Consumer<T> accept) {
        start(callback -> app.runBackground(task, callback), cleanup, accept);
    }

    final <T> void run(Runner runner, Supplier<T> task,
            Runnable cleanup, Consumer<T> accept) {
        start(callback -> runner.submit(task, callback), cleanup, accept);
    }

    private <T> void start(Consumer<CodePopApp.Callback<T>> submit,
            Runnable cleanup, Consumer<T> accept) {
        if (busy || cleared) {
            cleanup.run();
            return;
        }
        busy = true;
        notifyChanged();
        submit.accept(new CodePopApp.Callback<T>() {
            @Override
            public void onSuccess(T result) {
                cleanup.run();
                busy = false;
                if (cleared) {
                    closeResult(result);
                    release();
                    return;
                }
                accept.accept(result);
                notifyChanged();
            }

            @Override
            public void onError(RuntimeException failure) {
                cleanup.run();
                busy = false;
                if (cleared) {
                    release();
                    return;
                }
                error = failure;
                notifyChanged();
            }
        });
    }

    private static void closeResult(Object result) {
        if (result instanceof AutoCloseable) {
            try {
                ((AutoCloseable) result).close();
            } catch (Exception ignored) {
                // Disposal must not retain an obsolete result.
            }
        }
    }

    public final boolean isBusy() {
        return busy;
    }

    public final RuntimeException takeError() {
        RuntimeException failure = error;
        error = null;
        return failure;
    }

    protected final void notifyChanged() {
        if (listener != null) {
            listener.run();
        }
    }

    @Override
    protected final void onCleared() {
        cleared = true;
        detach();
        if (!busy) {
            release();
        }
    }

    protected abstract void release();
}
