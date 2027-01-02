package com.example.codepop.ui.common;

import androidx.lifecycle.ViewModelStore;

import com.example.codepop.CodePopApp;

import org.junit.Test;

import java.util.ArrayDeque;
import java.util.Queue;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;

import static org.junit.Assert.*;

public class TransferTaskModelTest {
    @Test
    public void detachedScreenDoesNotReceiveCompletionAndNewScreenSeesState() {
        Model model = new Model();
        Runner runner = new Runner();
        AtomicInteger oldScreen = new AtomicInteger();
        model.attach(oldScreen::incrementAndGet);
        model.run(runner, () -> 42, () -> {}, result -> model.result = result);
        model.detach();
        int updates = oldScreen.get();
        runner.complete();
        assertEquals(updates, oldScreen.get());
        assertEquals(42, model.result);
        assertFalse(model.isBusy());
        AtomicInteger newScreen = new AtomicInteger();
        model.attach(newScreen::incrementAndGet);
        assertEquals(1, newScreen.get());
    }

    @Test
    public void clearingOwnerDefersReleaseUntilWorkEndsAndDisposesLateResult() {
        Model model = new Model();
        Runner runner = new Runner();
        AtomicInteger disposed = new AtomicInteger();
        AtomicInteger accepted = new AtomicInteger();
        model.run(runner, () -> (AutoCloseable) disposed::incrementAndGet,
                () -> {}, result -> accepted.incrementAndGet());
        ViewModelStore owner = new ViewModelStore();
        owner.put("transfer", model);
        owner.clear();
        assertEquals(0, model.releases);
        runner.complete();
        assertEquals(1, disposed.get());
        assertEquals(0, accepted.get());
        assertEquals(1, model.releases);
    }

    @Test
    public void failureBeforeTaskRunsStillDisposesInput() {
        Model model = new Model();
        AtomicInteger disposed = new AtomicInteger();
        Runner runner = new Runner();
        runner.openFailure = new IllegalStateException("Store unavailable");
        model.run(runner, () -> failTask(), disposed::incrementAndGet, result -> {});
        runner.complete();
        assertEquals(1, disposed.get());
        assertSame(runner.openFailure, model.takeError());
        assertFalse(model.isBusy());
    }

    private static int failTask() {
        throw new AssertionError("Task must not run before the store is available");
    }

    private static final class Model extends TransferTaskModel {
        int result;
        int releases;

        @Override
        protected void release() {
            releases++;
        }
    }

    private static final class Runner implements TransferTaskModel.Runner {
        final Queue<Runnable> tasks = new ArrayDeque<>();
        RuntimeException openFailure;

        @Override
        public <T> void submit(Supplier<T> task, CodePopApp.Callback<T> callback) {
            tasks.add(() -> {
                if (openFailure != null) {
                    callback.onError(openFailure);
                    return;
                }
                try {
                    callback.onSuccess(task.get());
                } catch (RuntimeException failure) {
                    callback.onError(failure);
                }
            });
        }

        void complete() {
            tasks.remove().run();
        }
    }
}
