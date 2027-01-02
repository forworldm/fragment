package com.example.codepop;

import android.app.Application;
import android.os.Handler;
import android.os.Looper;

import com.example.codepop.application.account.AccountOperations;
import com.example.codepop.application.lock.AppLockController;
import com.example.codepop.application.otp.OtpCodeCache;
import com.example.codepop.application.otp.OtpCodeLoader;
import com.example.codepop.application.transfer.AccountExportOperations;
import com.example.codepop.application.transfer.AccountImportOperations;
import com.example.codepop.infrastructure.lock.AndroidLockClock;
import com.example.codepop.infrastructure.lock.AppLockLifecycleCallbacks;
import com.example.codepop.infrastructure.lock.SharedPrefsPinLockStore;
import com.example.codepop.storage.SqliteAccountStore;
import com.example.codepop.storage.android.AndroidAccountStorage;
import com.example.codepop.totp.TotpGenerator;
import com.example.codepop.totp.jca.JcaTotp;
import com.example.codepop.ui.common.ClipboardHelper;

import java.time.Clock;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Supplier;

/** Application container managing storage lifetime, background execution, and shared helpers. */
public final class CodePopApp extends Application {
    public interface StorageTask<T> {
        T run(SqliteAccountStore store);
    }

    public interface Callback<T> {
        void onSuccess(T result);

        void onError(RuntimeException error);
    }

    private final ExecutorService executor = Executors.newSingleThreadExecutor(r -> {
        Thread thread = new Thread(r, "codepop-storage");
        thread.setDaemon(true);
        return thread;
    });
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService backgroundExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread thread = new Thread(r, "codepop-background");
        thread.setDaemon(true);
        return thread;
    });
    private final TotpGenerator totpGenerator = JcaTotp.createGenerator();
    private final OtpCodeCache otpCodeCache = new OtpCodeCache();

    private final AccountOperations accountOperations = new AccountOperations(otpCodeCache);
    private final AccountImportOperations importOperations = new AccountImportOperations(otpCodeCache);
    private final AccountExportOperations exportOperations = new AccountExportOperations();
    private final OtpCodeLoader otpCodeLoader = new OtpCodeLoader(otpCodeCache,
            id -> ensureStore().loadSecret(id), totpGenerator, Clock.systemUTC(),
            executor, command -> mainHandler.post(command));

    private AppSettings settings;
    private AppLockController appLock;
    private ClipboardHelper clipboardHelper;
    private AndroidAccountStorage storage;

    @Override
    public void onCreate() {
        super.onCreate();
        settings = new AppSettings(this);
        appLock = new AppLockController(new SharedPrefsPinLockStore(this), new AndroidLockClock());
        clipboardHelper = new ClipboardHelper(this);
        registerActivityLifecycleCallbacks(new AppLockLifecycleCallbacks(appLock));
    }

    public AppSettings getSettings() {
        return settings;
    }

    public AppLockController getAppLock() {
        return appLock;
    }

    public ClipboardHelper getClipboardHelper() {
        return clipboardHelper;
    }

    public TotpGenerator getTotpGenerator() {
        return totpGenerator;
    }

    public OtpCodeCache getOtpCodeCache() {
        return otpCodeCache;
    }

    public AccountOperations getAccountOperations() {
        return accountOperations;
    }

    public AccountImportOperations getImportOperations() {
        return importOperations;
    }

    public AccountExportOperations getExportOperations() {
        return exportOperations;
    }

    public OtpCodeLoader getOtpCodeLoader() {
        return otpCodeLoader;
    }

    public <T> void runStorage(StorageTask<T> task, Callback<T> callback) {
        executor.execute(() -> {
            try {
                SqliteAccountStore store = ensureStore();
                T result = task.run(store);
                mainHandler.post(() -> callback.onSuccess(result));
            } catch (RuntimeException e) {
                mainHandler.post(() -> callback.onError(e));
            }
        });
    }

    private SqliteAccountStore ensureStore() {
        if (storage == null) {
            storage = AndroidAccountStorage.open(this);
        }
        return storage.getStore();
    }

    public <T> void runBackground(Supplier<T> task, Callback<T> callback) {
        backgroundExecutor.execute(() -> {
            try {
                T result = task.get();
                mainHandler.post(() -> callback.onSuccess(result));
            } catch (RuntimeException e) {
                mainHandler.post(() -> callback.onError(e));
            }
        });
    }

    @Override
    public void onTerminate() {
        if (storage != null) {
            storage.close();
            storage = null;
        }
        executor.shutdownNow();
        backgroundExecutor.shutdownNow();
        super.onTerminate();
    }
}
