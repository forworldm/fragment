package com.example.codepop.ui.transfer;

import androidx.lifecycle.ViewModel;

import com.example.codepop.CodePopApp;

import java.util.function.Consumer;

/** Keeps background work independent of an Activity instance. Accessed on the main thread. */
public abstract class TransferTaskModel extends ViewModel {
    interface Runner {
        <T> void submit(CodePopApp.StorageTask<T> task, CodePopApp.Callback<T> callback);
    }

    boolean busy;
    RuntimeException error;
    private Runnable listener;
    private boolean cleared;

    final void attach(Runnable listener) {
        this.listener = listener;
        listener.run();
    }

    final void detach() {
        listener = null;
    }

    final <T> void run(CodePopApp app, CodePopApp.StorageTask<T> task,
            Runnable cleanup, Consumer<T> accept) {
        run(app::runStorage, task, cleanup, accept);
    }

    final <T> void run(Runner runner, CodePopApp.StorageTask<T> task,
            Runnable cleanup, Consumer<T> accept) {
        if (busy || cleared) {
            cleanup.run();
            return;
        }
        busy = true;
        notifyChanged();
        runner.submit(store -> {
            try {
                return task.run(store);
            } finally {
                cleanup.run();
            }
        }, new CodePopApp.Callback<T>() {
            @Override
            public void onSuccess(T result) {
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

    private void notifyChanged() {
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
