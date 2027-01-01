package com.example.codepop.storage.android;

import android.content.Context;

import com.example.codepop.storage.SqliteAccountStore;
import com.example.codepop.storage.secrets.AesGcmSecretCipher;

import java.io.File;
import java.util.Objects;

/** Owns the Android database. Open, use, and close from worker threads. */
public final class AndroidAccountStorage implements AutoCloseable {
    private final AndroidSqliteDatabase database;
    private final SqliteAccountStore store;

    private AndroidAccountStorage(Context context) {
        Context app = context.getApplicationContext();
        File file = new File(app.getNoBackupFilesDir(), "codepop-accounts.db");
        database = new AndroidSqliteDatabase(app, file);
        try {
            store = new SqliteAccountStore(database,
                    new AesGcmSecretCipher(new AndroidSecretKeyProvider(app.getPackageName() + ".accounts.v1")));
        } catch (RuntimeException | Error e) {
            try { database.close(); } catch (RuntimeException closeFailure) { e.addSuppressed(closeFailure); }
            throw e;
        }
    }

    public static AndroidAccountStorage open(Context context) {
        return new AndroidAccountStorage(Objects.requireNonNull(context, "context"));
    }

    public SqliteAccountStore getStore() { return store; }

    @Override
    public void close() { database.close(); }
}
