package com.example.codepop.ui.lock;

import androidx.lifecycle.ViewModel;

import com.example.codepop.CodePopApp;
import com.example.codepop.application.lock.PinEntrySession;

import java.util.function.Consumer;
import java.util.function.Supplier;

/** Owns the in-memory PIN session across Activity recreation. */
public final class AppLockViewModel extends ViewModel {
    private PinEntrySession session;

    PinEntrySession initialize(CodePopApp app, PinEntrySession.Mode mode) {
        if (session == null) {
            session = new PinEntrySession(app.getAppLock(), new PinEntrySession.Runner() {
                @Override
                public <T> void submit(Supplier<T> task, Consumer<T> success, Consumer<RuntimeException> failure) {
                    app.runBackground(task, new CodePopApp.Callback<T>() {
                        @Override
                        public void onSuccess(T result) {
                            success.accept(result);
                        }

                        @Override
                        public void onError(RuntimeException error) {
                            failure.accept(error);
                        }
                    });
                }
            }, mode);
        }
        return session;
    }

    @Override
    protected void onCleared() {
        if (session != null) {
            session.close();
        }
    }
}
